import { type DataKeys, fromBase64Url, importDataKeys, toBase64Url } from '@journal/core';
import type { JournalDb } from './db.ts';

// Ce que l'appareil garde entre deux lancements, hors des données (ADR 0002, « Sur
// l'appareil ») : les clés de données quand le verrouillage local est désactivé, et le jeton
// d'appareil sous Capacitor.
//
// - Web : `CryptoKey` non extractibles dans IndexedDB ; le jeton est un cookie `HttpOnly`,
//   invisible au JavaScript.
// - Capacitor : octets de `data_key` et jeton Bearer dans le stockage sécurisé natif
//   (Keystore Android). Le Keystore ne range que des chaînes : la clé y entre donc en octets,
//   et n'est réimportée en non extractible qu'au lancement.

/** Stockage sécurisé natif, réduit à ce qui sert ici. `get` : null si la clé est absente. */
export interface SecureStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Clés gardées ; `raw` : octets de `data_key`, seulement depuis le stockage natif. */
export interface StoredKeys {
  readonly keys: DataKeys;
  readonly raw: Uint8Array<ArrayBuffer> | null;
}

export interface Vault {
  /** Garder les clés demande les octets de `data_key` (stockage natif). */
  readonly needsRawKey: boolean;
  loadKeys(): Promise<StoredKeys | null>;
  /** `raw` : octets de `data_key`, exigés si `needsRawKey`. */
  saveKeys(keys: DataKeys, raw: Uint8Array | null): Promise<void>;
  forgetKeys(): Promise<void>;
  /** Jeton Bearer ; toujours null sur le web. */
  loadToken(): Promise<string | null>;
  saveToken(token: string): Promise<void>;
  /** Déconnexion : n'oublie rien de ce que la base locale ne contient pas déjà. */
  clear(): Promise<void>;
}

export function browserVault(db: JournalDb): Vault {
  return {
    needsRawKey: false,
    async loadKeys() {
      const row = await db.keys.get('data');
      if (row === undefined) return null;
      return { keys: { kid: row.kid, enc: row.enc, ids: row.ids }, raw: null };
    },
    async saveKeys(keys) {
      await db.keys.put({ slot: 'data', kid: keys.kid, enc: keys.enc, ids: keys.ids });
    },
    async forgetKeys() {
      await db.keys.delete('data');
    },
    loadToken: () => Promise.resolve(null),
    // Le cookie est posé par le serveur : rien à garder ici.
    saveToken: () => Promise.resolve(),
    // Les clés vivent dans la base locale, effacée par la déconnexion.
    clear: () => Promise.resolve(),
  };
}

/** Entrées du stockage sécurisé natif. */
export const VAULT_KEYS = { dataKey: 'journal.data-key', token: 'journal.device-token' } as const;

export function nativeVault(store: SecureStore): Vault {
  return {
    needsRawKey: true,
    async loadKeys() {
      const saved = await store.get(VAULT_KEYS.dataKey);
      if (saved === null) return null;
      const { kid, key } = JSON.parse(saved) as { kid: number; key: string };
      const raw = fromBase64Url(key);
      // Les octets restent disponibles pour réenregistrer les clés si le réglage change.
      return { keys: await importDataKeys(raw, kid), raw };
    },
    async saveKeys(keys, raw) {
      if (raw === null) throw new Error('octets de data_key requis');
      await store.set(VAULT_KEYS.dataKey, JSON.stringify({ kid: keys.kid, key: toBase64Url(raw) }));
    },
    forgetKeys: () => store.remove(VAULT_KEYS.dataKey),
    loadToken: () => store.get(VAULT_KEYS.token),
    saveToken: (token) => store.set(VAULT_KEYS.token, token),
    async clear() {
      await store.remove(VAULT_KEYS.dataKey);
      await store.remove(VAULT_KEYS.token);
    },
  };
}
