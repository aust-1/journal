import type { DataKeys, Envelope, KdfParams, RecordType, WrappedKey } from '@journal/core';
import { Dexie, type EntityTable } from 'dexie';

// Stockage local (ADR 0001, « Stockage ») : IndexedDB via Dexie, identique dans le navigateur
// et dans la WebView Capacitor. Tout y reste chiffré : enveloppes telles que synchronisées,
// clés non extractibles. Rien n'y est jamais écrit en clair.

/** Un enregistrement tel que synchronisé : métadonnées en clair, contenu dans `env`. */
export interface StoredRecord {
  readonly id: string;
  readonly type: RecordType;
  readonly hlc: string;
  /** Version que cet appareil avait sous les yeux en écrivant ; null pour une version reçue. */
  readonly baseHlc: string | null;
  readonly deviceId: string;
  readonly deleted: boolean;
  readonly env: Envelope;
}

/** Changement local pas encore confirmé par le serveur (une entrée par écriture). */
export interface OutboxEntry {
  readonly changeId: string;
  /** Ordre d'écriture local, pour envoyer les changements dans l'ordre. */
  readonly order?: number;
  readonly id: string;
  readonly type: RecordType;
  readonly hlc: string;
  readonly baseHlc: string | null;
  readonly deleted: boolean;
  readonly env: Envelope;
}

/** Version écartée par la fusion, gardée chiffrée jusqu'à son traitement. */
export interface StoredConflict {
  /** `<id>|<hlc>` : une version donnée d'un enregistrement donné. */
  readonly key: string;
  readonly id: string;
  readonly type: RecordType;
  readonly hlc: string;
  readonly deviceId: string;
  readonly deleted: boolean;
  readonly env: Envelope;
}

/** Ce qu'il faut pour rouvrir `data_key` hors connexion : rien de secret. */
export interface AccountMaterial {
  readonly identifier: string;
  readonly salt: string;
  readonly kdf: KdfParams;
  readonly wrappedPassword: WrappedKey;
  /** Pour l'export chiffré ; repris du serveur après une connexion. */
  readonly wrappedRecovery?: WrappedKey;
}

export interface Meta {
  account: AccountMaterial;
  deviceId: string;
  /** Dernier `seq` reçu du serveur. */
  cursor: number;
  /** Horloge hybride locale, sérialisée. */
  hlc: string;
  /** Prochain numéro d'ordre de l'outbox. */
  outboxOrder: number;
}

export type MetaKey = keyof Meta;

interface MetaRow {
  readonly key: MetaKey;
  readonly value: Meta[MetaKey];
}

/** Clés de données non extractibles, gardées seulement si le verrouillage local est désactivé. */
export interface KeyRow extends DataKeys {
  readonly slot: 'data';
}

export type JournalDb = Dexie & {
  records: EntityTable<StoredRecord, 'id'>;
  outbox: EntityTable<OutboxEntry, 'changeId'>;
  conflicts: EntityTable<StoredConflict, 'key'>;
  meta: EntityTable<MetaRow, 'key'>;
  keys: EntityTable<KeyRow, 'slot'>;
};

export const DB_NAME = 'journal';

export function openJournalDb(name = DB_NAME): JournalDb {
  const db = new Dexie(name) as JournalDb;
  db.version(1).stores({
    records: 'id',
    outbox: 'changeId, order, id',
    conflicts: 'key, id',
    meta: 'key',
    keys: 'slot',
  });
  return db;
}

export async function getMeta<K extends MetaKey>(
  db: JournalDb,
  key: K,
): Promise<Meta[K] | undefined> {
  const row = await db.meta.get(key);
  return row?.value as Meta[K] | undefined;
}

export async function setMeta<K extends MetaKey>(
  db: JournalDb,
  key: K,
  value: Meta[K],
): Promise<void> {
  await db.meta.put({ key, value });
}
