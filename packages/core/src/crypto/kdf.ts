import { z } from 'zod';
import { utf8 } from './bytes.ts';

// Dérivations de clés (ADR 0002, « Hiérarchie des clés »). Argon2id pour le mot de passe,
// HKDF-SHA-256 pour toutes les sous-clés. WebCrypto partout ; Argon2id est fourni par
// l'appelant (module `argon2id.ts`, WASM chargé à la demande).

/** Paramètres Argon2id stockés avec le compte et versionnés, pour pouvoir les durcir. */
export const kdfParamsSchema = z.strictObject({
  alg: z.literal('argon2id'),
  v: z.literal(1),
  /** Mémoire en Kio : 19 Mio (plancher OWASP) à 1 Gio. */
  mKib: z.int().min(19_456).max(1_048_576),
  t: z.int().min(2).max(10),
  /** libsodium (WASM, mono-fil) n'accepte qu'un seul fil. */
  p: z.literal(1),
});

export type KdfParams = z.infer<typeof kdfParamsSchema>;

/** Valeurs de départ ; calibrées sur appareil réel (Samsung S26 ≤ 0,4 s, ADR 0002). */
export const DEFAULT_KDF: KdfParams = { alg: 'argon2id', v: 1, mKib: 65_536, t: 3, p: 1 };

export const SALT_LENGTH = 16;
export const KEY_LENGTH = 32;

export type Argon2idFn = (
  password: Uint8Array,
  salt: Uint8Array,
  params: KdfParams,
) => Promise<Uint8Array<ArrayBuffer>>;

/** Étiquettes HKDF : une par usage, versionnées (séparation de domaines). */
export const HKDF_INFO = {
  auth: 'journal/v1/auth',
  wrap: 'journal/v1/wrap',
  recoveryAuth: 'journal/v1/recovery-auth',
  recoveryWrap: 'journal/v1/recovery-wrap',
  enc: 'journal/v1/enc',
  ids: 'journal/v1/ids',
} as const;

export class KdfError extends Error {
  override readonly name = 'KdfError';
}

/**
 * `master_key = Argon2id(mot de passe, sel)`. Le mot de passe est normalisé en NFKC : saisi
 * sur deux claviers différents (« é » composé ou précomposé), il donne la même clé.
 */
export async function deriveMasterKey(
  argon2id: Argon2idFn,
  password: string,
  salt: Uint8Array,
  params: KdfParams,
): Promise<Uint8Array<ArrayBuffer>> {
  if (salt.length !== SALT_LENGTH) throw new KdfError(`sel de ${salt.length} octets`);
  const key = await argon2id(utf8(password.normalize('NFKC')), salt, kdfParamsSchema.parse(params));
  if (key.length !== KEY_LENGTH) throw new KdfError(`clé maître de ${key.length} octets`);
  return key;
}

const hkdfParams = (info: string): HkdfParams => ({
  name: 'HKDF',
  hash: 'SHA-256',
  // Sel vide : les entrées (sortie d'Argon2id, clés aléatoires) sont déjà uniformes.
  salt: new Uint8Array(0),
  info: utf8(info),
});

/** HKDF-SHA-256 générique (RFC 5869). */
export async function hkdf(
  ikm: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

function assertKeyLength(ikm: Uint8Array): void {
  if (ikm.length !== KEY_LENGTH) throw new KdfError(`clé source de ${ikm.length} octets`);
}

function importHkdf(ikm: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  assertKeyLength(ikm);
  return crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
}

/** Sous-clé brute de 32 octets (envoyée au serveur : `auth_key`, `recovery_auth_key`). */
export async function hkdfBytes(
  ikm: Uint8Array<ArrayBuffer>,
  info: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertKeyLength(ikm);
  return hkdf(ikm, new Uint8Array(0), utf8(info), KEY_LENGTH);
}

/** Clé AES-256-GCM non extractible. */
export async function hkdfAesKey(ikm: Uint8Array<ArrayBuffer>, info: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    hkdfParams(info),
    await importHkdf(ikm),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Clé HMAC-SHA-256 non extractible. */
export async function hkdfHmacKey(ikm: Uint8Array<ArrayBuffer>, info: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    hkdfParams(info),
    await importHkdf(ikm),
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
}
