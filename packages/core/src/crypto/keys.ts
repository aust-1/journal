import { encodeParts, randomBytes, toBase64Url } from './bytes.ts';
import { HKDF_INFO, hkdfAesKey, hkdfHmacKey, KEY_LENGTH } from './kdf.ts';

// Clés de données : `data_key` (32 octets aléatoires, créés une fois) n'est jamais utilisée
// directement. On en dérive `enc_key` (AES-256-GCM des enregistrements) et `id_key` (HMAC des
// identifiants opaques), toutes deux non extractibles.

export interface DataKeys {
  /** Génération de `data_key` (rotation, ADR 0002). */
  readonly kid: number;
  readonly enc: CryptoKey;
  readonly ids: CryptoKey;
}

export const generateDataKey = (): Uint8Array<ArrayBuffer> => randomBytes(KEY_LENGTH);

export async function importDataKeys(raw: Uint8Array<ArrayBuffer>, kid: number): Promise<DataKeys> {
  const [enc, ids] = await Promise.all([
    hkdfAesKey(raw, HKDF_INFO.enc),
    hkdfHmacKey(raw, HKDF_INFO.ids),
  ]);
  return { kid, enc, ids };
}

/** HMAC-SHA-256. */
export async function hmac(key: CryptoKey, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}

const OPAQUE_ID_LENGTH = 16;

async function opaqueId(ids: CryptoKey, parts: readonly string[]): Promise<string> {
  return toBase64Url((await hmac(ids, encodeParts(parts))).slice(0, OPAQUE_ID_LENGTH));
}

/** Identifiant d'une cellule : le serveur ne connaît ni sa date ni son champ. */
export const cellId = (keys: DataKeys, date: string, fieldId: string): Promise<string> =>
  opaqueId(keys.ids, ['cell', date, fieldId]);

/** Identifiant de l'enregistrement unique des réglages. */
export const settingsId = (keys: DataKeys): Promise<string> => opaqueId(keys.ids, ['settings']);
