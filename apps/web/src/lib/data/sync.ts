import { type Api, ApiError, NetworkError } from './api.ts';
import { getMeta, type JournalDb, type OutboxEntry } from './db.ts';
import type { Journal, SyncItem } from './journal.ts';

// Moteur de synchronisation (ADR 0001, « Protocole de synchronisation ») : envoie l'outbox par
// lots, reçoit tout ce qui a changé depuis le curseur, page par page. Une seule synchro à la
// fois ; en cas d'échec, nouvel essai avec une attente qui double (plafond 5 min).

export const BATCH_SIZE = 500;
export const DEBOUNCE_MS = 2000;
export const PERIOD_MS = 5 * 60 * 1000;
export const MAX_BACKOFF_MS = 5 * 60 * 1000;

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'error' | 'signed_out';

export interface SyncStatus {
  readonly phase: SyncPhase;
  /** Fin de la dernière synchro réussie (ms). */
  readonly lastSyncedAt: number | null;
  /** Modifications locales pas encore confirmées par le serveur. */
  readonly pending: number;
}

interface SyncResponse {
  readonly applied: readonly string[];
  readonly changes: readonly SyncItem[];
  readonly cursor: number;
  readonly hasMore: boolean;
  readonly serverHlc: string;
}

export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SyncOptions {
  readonly db: JournalDb;
  readonly journal: Journal;
  readonly api: Api;
  readonly now?: () => number;
  readonly scheduler?: Scheduler;
}

export class SyncEngine {
  readonly #db: JournalDb;
  readonly #journal: Journal;
  readonly #api: Api;
  readonly #now: () => number;
  readonly #scheduler: Scheduler;
  readonly #listeners = new Set<(s: SyncStatus) => void>();
  #status: SyncStatus = { phase: 'idle', lastSyncedAt: null, pending: 0 };
  #running: Promise<void> | null = null;
  #again = false;
  #timer: unknown = null;
  #failures = 0;
  #stopped = false;

  constructor(options: SyncOptions) {
    this.#db = options.db;
    this.#journal = options.journal;
    this.#api = options.api;
    this.#now = options.now ?? Date.now;
    this.#scheduler = options.scheduler ?? {
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
    };
  }

  get status(): SyncStatus {
    return this.#status;
  }

  subscribe(listener: (s: SyncStatus) => void): () => void {
    this.#listeners.add(listener);
    listener(this.#status);
    return () => this.#listeners.delete(listener);
  }

  /** Synchronise maintenant ; si une synchro tourne déjà, une autre suivra juste après. */
  sync(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#cancelTimer();
    this.#running = this.#loop().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  /** Après une saisie : synchro 2 s après la dernière modification. */
  schedule(delay = DEBOUNCE_MS): void {
    if (this.#stopped || this.#status.phase === 'signed_out') return;
    this.#cancelTimer();
    this.#timer = this.#scheduler.setTimeout(() => {
      this.#timer = null;
      void this.sync();
    }, delay);
    void this.#refreshPending();
  }

  stop(): void {
    this.#stopped = true;
    this.#cancelTimer();
  }

  async #loop(): Promise<void> {
    do {
      this.#again = false;
      await this.#once();
    } while (this.#again && !this.#stopped);
  }

  async #once(): Promise<void> {
    this.#emit({ phase: 'syncing' });
    try {
      for (;;) {
        const outbox = await this.#db.outbox.orderBy('order').limit(BATCH_SIZE).toArray();
        const cursor = (await getMeta(this.#db, 'cursor')) ?? 0;
        const res = await this.#post(cursor, outbox);
        if (res === null) continue; // horloge recalée : nouvel essai avec l'outbox rechiffrée
        await this.#db.outbox.bulkDelete([...res.applied]);
        await this.#journal.applyRemote(res.changes, res.cursor, res.serverHlc);
        const remaining = await this.#db.outbox.count();
        if (!res.hasMore && remaining === 0) break;
      }
      this.#failures = 0;
      this.#emit({
        phase: 'idle',
        lastSyncedAt: this.#now(),
        pending: await this.#db.outbox.count(),
      });
      this.#plan(PERIOD_MS);
    } catch (err) {
      await this.#fail(err);
    }
  }

  async #post(cursor: number, outbox: readonly OutboxEntry[]): Promise<SyncResponse | null> {
    const changes = outbox.map((e) => ({
      changeId: e.changeId,
      id: e.id,
      type: e.type,
      hlc: e.hlc,
      baseHlc: e.baseHlc,
      deleted: e.deleted,
      env: e.env,
    }));
    try {
      return await this.#api.request<SyncResponse>('POST', '/api/sync', { cursor, changes });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'clock_drift') {
        // Horloge du serveur jointe à la réponse ; illisible, le rechiffrement échoue (erreur).
        await this.#journal.restamp(String(err.body['serverHlc']));
        return null;
      }
      throw err;
    }
  }

  async #fail(err: unknown): Promise<void> {
    const pending = await this.#db.outbox.count();
    if (err instanceof ApiError && err.status === 401) {
      // Appareil révoqué ou session perdue : plus aucun essai, il faut se reconnecter.
      this.#emit({ phase: 'signed_out', pending });
      return;
    }
    this.#failures += 1;
    this.#emit({ phase: err instanceof NetworkError ? 'offline' : 'error', pending });
    this.#plan(Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.#failures));
  }

  #plan(ms: number): void {
    if (this.#stopped) return;
    this.#cancelTimer();
    this.#timer = this.#scheduler.setTimeout(() => {
      this.#timer = null;
      void this.sync();
    }, ms);
  }

  #cancelTimer(): void {
    if (this.#timer !== null) this.#scheduler.clearTimeout(this.#timer);
    this.#timer = null;
  }

  async #refreshPending(): Promise<void> {
    this.#emit({ pending: await this.#db.outbox.count() });
  }

  #emit(change: Partial<SyncStatus>): void {
    this.#status = { ...this.#status, ...change };
    for (const listener of this.#listeners) listener(this.#status);
  }
}

/** Texte de l'indicateur, en mono, sans étiquette (charte p. 05). */
export function describeSync(status: SyncStatus, timeFormat: (ms: number) => string): string {
  if (status.phase === 'signed_out') return 'déconnecté · reconnexion requise';
  if (status.phase === 'offline') {
    return status.pending > 0
      ? `hors connexion · ${pendingText(status.pending)}`
      : 'hors connexion';
  }
  if (status.phase === 'syncing') return 'synchronisation…';
  if (status.pending > 0) return pendingText(status.pending);
  if (status.phase === 'error') return 'synchro en échec · nouvel essai bientôt';
  return status.lastSyncedAt === null
    ? 'jamais synchronisé'
    : `synchronisé · ${timeFormat(status.lastSyncedAt)}`;
}

const pendingText = (n: number): string =>
  n === 1 ? '1 modification en attente' : `${n} modifications en attente`;
