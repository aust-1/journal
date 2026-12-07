import {
  cellId,
  compareHlc,
  type DataKeys,
  type Day,
  DEFAULT_SETTINGS,
  type Envelope,
  type FieldDefinition,
  formatHlc,
  type Hlc,
  type Keyring,
  openRecord,
  parseHlc,
  type Payload,
  receive,
  type RecordType,
  type SavedFilter,
  sealRecord,
  type Settings,
  settingsId,
  tick,
} from '@journal/core';
import { getMeta, type JournalDb, type OutboxEntry } from './db.ts';

// Journal local déverrouillé : écrit des enregistrements chiffrés (base + outbox dans la même
// transaction), intègre ceux reçus du serveur, et tient en mémoire l'index déchiffré sur
// lequel travaillent l'interface, les filtres et l'export. L'index n'est jamais persisté.

/** Élément renvoyé par /api/sync. */
export interface SyncItem {
  readonly kind: 'record' | 'conflict';
  readonly seq: number;
  readonly id: string;
  readonly type: RecordType;
  readonly hlc: string;
  readonly deviceId: string;
  readonly deleted: boolean;
  readonly env: Envelope;
}

/** Version écartée d'un enregistrement, déchiffrée, en attente de traitement. */
export interface ConflictVersion<T extends RecordType = RecordType> {
  readonly key: string;
  readonly id: string;
  readonly type: T;
  readonly hlc: string;
  readonly deviceId: string;
  readonly payload: Payload<T> | null;
}

export interface JournalState {
  readonly fields: ReadonlyMap<string, FieldDefinition>;
  /** date → identifiant de champ → valeur. Un jour sans valeur n'y figure pas. */
  readonly days: ReadonlyMap<string, ReadonlyMap<string, unknown>>;
  readonly filters: ReadonlyMap<string, SavedFilter>;
  readonly settings: Settings;
  readonly deviceNames: ReadonlyMap<string, string>;
  /** Conflits non traités, du plus récent au plus ancien. */
  readonly conflicts: readonly ConflictVersion[];
  /** Enregistrements impossibles à ouvrir (altérés, ou clé inconnue). */
  readonly unreadable: number;
}

const conflictKey = (id: string, hlc: string): string => `${id}|${hlc}`;

type Decoded = { [T in RecordType]: { type: T; payload: Payload<T> | null } }[RecordType];

/** Une écriture locale : `payload` null pour une suppression. */
export type Write = {
  [T in RecordType]: { readonly type: T; readonly id: string; readonly payload: Payload<T> | null };
}[RecordType];

/** Les jours renseignés, sous la forme qu'attendent filtres, tri et exports. */
export const dayList = (state: JournalState): Day[] =>
  [...state.days].map(([date, values]) => ({ date, values }));

/** Version stockée à déchiffrer : enregistrement courant ou version écartée. */
interface Sealed {
  readonly id: string;
  readonly type: RecordType;
  readonly hlc: string;
  readonly deviceId: string;
  readonly deleted: boolean;
  readonly env: Envelope;
}

export class Journal {
  readonly deviceId: string;
  readonly #db: JournalDb;
  readonly #keys: DataKeys;
  readonly #keyring: Keyring;
  readonly #now: () => number;
  readonly #settingsId: string;
  readonly #listeners = new Set<() => void>();
  /** Dernière version déchiffrée de chaque enregistrement. */
  readonly #decoded = new Map<string, Decoded>();
  readonly #conflicts = new Map<string, ConflictVersion>();
  /** Versions impossibles à ouvrir, par enregistrement ou par conflit. */
  readonly #unreadable = new Set<string>();
  #state: JournalState = {
    fields: new Map(),
    days: new Map(),
    filters: new Map(),
    settings: DEFAULT_SETTINGS,
    deviceNames: new Map(),
    conflicts: [],
    unreadable: 0,
  };
  /** Écritures sérialisées : l'horloge et l'ordre de l'outbox restent monotones. */
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(
    db: JournalDb,
    keys: DataKeys,
    deviceId: string,
    now: () => number,
    settings: string,
  ) {
    this.#db = db;
    this.#keys = keys;
    this.deviceId = deviceId;
    this.#now = now;
    this.#settingsId = settings;
    this.#keyring = (kid) => (kid === keys.kid ? keys : undefined);
  }

  /** Ouvre le journal : déchiffre tout ce qui est stocké localement. */
  static async open(
    db: JournalDb,
    keys: DataKeys,
    deviceId: string,
    now: () => number = Date.now,
  ): Promise<Journal> {
    const journal = new Journal(db, keys, deviceId, now, await settingsId(keys));
    const [records, conflicts] = await Promise.all([db.records.toArray(), db.conflicts.toArray()]);
    for (const r of records) await journal.#decode(r);
    for (const c of conflicts) await journal.#decodeConflict(c);
    journal.#rebuild();
    return journal;
  }

  get state(): JournalState {
    return this.#state;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Écrit une version locale ; `payload` null pour une suppression. */
  put<T extends RecordType>(type: T, id: string, payload: Payload<T> | null): Promise<void> {
    return this.putMany([{ type, id, payload } as Write]);
  }

  /** Plusieurs écritures d'un coup (import, purge d'un champ, conversion) : une transaction. */
  putMany(writes: readonly Write[]): Promise<void> {
    return this.#serial(() => this.#write(writes));
  }

  /** Identifiant opaque de la cellule d'un jour et d'un champ. */
  cellId(date: string, fieldId: string): Promise<string> {
    return cellId(this.#keys, date, fieldId);
  }

  /** Écrit une cellule ; null l'efface (suppression synchronisée). */
  setCell(date: string, fieldId: string, value: NonNullable<unknown> | null): Promise<void> {
    // L'identifiant est calculé dans la file : deux saisies rapides gardent leur ordre.
    return this.#serial(async () => {
      const id = await this.cellId(date, fieldId);
      await this.#write([
        { type: 'cell', id, payload: value === null ? null : { date, fieldId, value } },
      ]);
    });
  }

  saveSettings(settings: Settings): Promise<void> {
    return this.put('settings', this.#settingsId, settings);
  }

  /** Un conflit traité (fusionné ou écarté) n'est plus signalé, sur aucun appareil. */
  resolveConflict(conflict: Pick<ConflictVersion, 'id' | 'hlc'>): Promise<void> {
    return this.put('conflict_resolution', crypto.randomUUID(), {
      recordId: conflict.id,
      hlc: conflict.hlc,
    });
  }

  /**
   * Intègre une page reçue du serveur et avance le curseur, en une transaction. Une version
   * plus ancienne que la version locale est ignorée : la locale, encore dans l'outbox, gagnera
   * chez le serveur, qui renverra l'autre comme conflit.
   */
  async applyRemote(items: readonly SyncItem[], cursor: number, serverHlc: string): Promise<void> {
    const db = this.#db;
    const accepted: { conflict: boolean; version: Sealed }[] = [];
    await db.transaction('rw', [db.records, db.conflicts, db.meta], async () => {
      for (const { kind, id, type, hlc, deviceId, deleted, env } of items) {
        const version: Sealed = { id, type, hlc, deviceId, deleted, env };
        if (kind === 'conflict') {
          await db.conflicts.put({ ...version, key: conflictKey(id, hlc) });
          accepted.push({ conflict: true, version });
          continue;
        }
        const local = await db.records.get(id);
        if (local !== undefined && compareHlc(hlc, local.hlc) <= 0) continue;
        await db.records.put({ ...version, baseHlc: null });
        accepted.push({ conflict: false, version });
      }
      const remote = parseHlc(serverHlc);
      // Le serveur fait foi : une horloge locale en retard est recalée sur la sienne.
      const next = receive(await this.#clock(), remote, Math.max(this.#now(), remote.millis));
      await db.meta.bulkPut([
        { key: 'cursor', value: cursor },
        { key: 'hlc', value: formatHlc(next) },
      ]);
    });
    for (const { conflict, version } of accepted) {
      if (conflict) await this.#decodeConflict(version);
      else await this.#decode(version);
    }
    this.#rebuild();
  }

  /**
   * Horloge refusée par le serveur (trop en avance) : chaque changement en attente est
   * rechiffré sous une horloge recalée sur la sienne (l'horloge est dans les données associées).
   */
  restamp(serverHlc: string): Promise<void> {
    return this.#serial(async () => {
      const db = this.#db;
      const remote = parseHlc(serverHlc);
      let clock = { ...remote, deviceId: this.deviceId };
      const entries = await db.outbox.orderBy('order').toArray();
      const updates: { entry: OutboxEntry; oldHlc: string }[] = [];
      for (const entry of entries) {
        clock = tick(clock, remote.millis);
        const hlc = formatHlc(clock);
        const meta = { ...entry, deviceId: this.deviceId };
        const payload = await openRecord(this.#keyring, meta, entry.env);
        const env = await sealRecord<RecordType>(this.#keys, { ...meta, hlc }, payload);
        updates.push({ entry: { ...entry, hlc, env }, oldHlc: entry.hlc });
      }
      await db.transaction('rw', [db.records, db.outbox, db.meta], async () => {
        for (const { entry, oldHlc } of updates) {
          await db.outbox.put(entry);
          // Seule la dernière version locale d'un enregistrement est la version courante.
          const current = await db.records.get(entry.id);
          if (current?.hlc !== oldHlc) continue;
          await db.records.put({ ...current, hlc: entry.hlc, env: entry.env });
        }
        await db.meta.put({ key: 'hlc', value: formatHlc(clock) });
      });
    });
  }

  /** Enchaîne une écriture après les précédentes ; un échec n'arrête pas les suivantes. */
  #serial(task: () => Promise<void>): Promise<void> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #clock(): Promise<Hlc> {
    const stored = await getMeta(this.#db, 'hlc');
    return stored === undefined
      ? { millis: 0, counter: 0, deviceId: this.deviceId }
      : parseHlc(stored);
  }

  /** Scelle chaque écriture sous sa propre horloge, puis enregistre tout en une transaction. */
  async #write(writes: readonly Write[]): Promise<void> {
    const db = this.#db;
    let clock = await this.#clock();
    const now = this.#now();
    const sealed: { write: Write; hlc: string; env: Envelope }[] = [];
    for (const write of writes) {
      clock = tick(clock, now);
      const hlc = formatHlc(clock);
      const meta = { type: write.type, id: write.id, hlc, deleted: write.payload === null };
      const env = await sealRecord<RecordType>(
        this.#keys,
        { ...meta, deviceId: this.deviceId },
        write.payload,
      );
      sealed.push({ write, hlc, env });
    }
    await db.transaction('rw', [db.records, db.outbox, db.meta], async () => {
      let order = (await getMeta(db, 'outboxOrder')) ?? 0;
      for (const { write, hlc, env } of sealed) {
        order += 1;
        const { type, id } = write;
        const deleted = write.payload === null;
        const baseHlc = (await db.records.get(id))?.hlc ?? null;
        await db.records.put({ type, id, hlc, deleted, deviceId: this.deviceId, baseHlc, env });
        await db.outbox.add({
          changeId: crypto.randomUUID(),
          order,
          id,
          type,
          hlc,
          baseHlc,
          deleted,
          env,
        });
      }
      await db.meta.bulkPut([
        { key: 'hlc', value: formatHlc(clock) },
        { key: 'outboxOrder', value: order },
      ]);
    });
    for (const { type, id, payload } of writes) this.#decoded.set(id, { type, payload } as Decoded);
    this.#rebuild();
  }

  async #decode(record: Sealed): Promise<void> {
    try {
      const payload = await openRecord(this.#keyring, record, record.env);
      this.#decoded.set(record.id, { type: record.type, payload } as Decoded);
      this.#unreadable.delete(record.id);
    } catch {
      this.#unreadable.add(record.id);
    }
  }

  async #decodeConflict(c: Sealed): Promise<void> {
    const key = conflictKey(c.id, c.hlc);
    try {
      const payload = await openRecord(this.#keyring, c, c.env);
      const { id, type, hlc, deviceId } = c;
      this.#conflicts.set(key, { key, id, type, hlc, deviceId, payload });
    } catch {
      this.#unreadable.add(key);
    }
  }

  /** Reconstruit l'index à partir des versions déchiffrées (quelques milliers : immédiat). */
  #rebuild(): void {
    const fields = new Map<string, FieldDefinition>();
    const days = new Map<string, Map<string, unknown>>();
    const filters = new Map<string, SavedFilter>();
    const deviceNames = new Map<string, string>();
    const resolved = new Set<string>();
    let settings = DEFAULT_SETTINGS;
    for (const [id, d] of this.#decoded) {
      if (d.payload === null) continue;
      switch (d.type) {
        case 'cell': {
          const day = days.get(d.payload.date) ?? new Map<string, unknown>();
          day.set(d.payload.fieldId, d.payload.value);
          days.set(d.payload.date, day);
          break;
        }
        case 'field':
          fields.set(id, d.payload);
          break;
        case 'filter':
          filters.set(id, d.payload);
          break;
        case 'settings':
          // Un seul enregistrement de réglages : son identifiant est dérivé de la clé.
          settings = d.payload;
          break;
        case 'device_name':
          deviceNames.set(d.payload.deviceId, d.payload.name);
          break;
        case 'conflict_resolution':
          resolved.add(conflictKey(d.payload.recordId, d.payload.hlc));
          break;
      }
    }
    const conflicts = [...this.#conflicts.values()]
      .filter((c) => !resolved.has(c.key))
      .sort((a, b) => compareHlc(b.hlc, a.hlc));
    const unreadable = this.#unreadable.size;
    this.#state = { fields, days, filters, settings, deviceNames, conflicts, unreadable };
    for (const listener of this.#listeners) listener();
  }
}
