import { hash, verify } from '@node-rs/argon2';
import { decodeBase32, decodeBase64Url, KEY_LENGTH, toBase64Url } from '@journal/core';
import { z } from 'zod';
import type { ServerArgon2 } from '../context.ts';
import { verifyTotp } from './totp.ts';

// Vérification des secrets présentés par le client : `auth_key` (ou `recovery_auth_key`),
// re-hachée Argon2id côté serveur, et code TOTP.

/** Clé d'authentification : 32 octets en base64url canonique. */
export const authKeySchema = z
  .string()
  .refine((s) => decodeBase64Url(s)?.length === KEY_LENGTH, 'clé de 32 octets attendue');

export const totpCodeSchema = z.string().regex(/^\d{6}$/);

/** Identifiant libre (pseudo), comparé après normalisation : NFKC, espaces bordants, casse. */
export const identifierSchema = z
  .string()
  .transform((s) => s.normalize('NFKC').trim().toLowerCase())
  .pipe(z.string().min(1).max(64));

// La clé est hachée sous sa forme base64url : canonique (validée par `authKeySchema`), donc
// une seule écriture par clé, et en UTF-8 valide, seule entrée qu'accepte `verify`.
export const hashAuthKey = (key: string, params: ServerArgon2): Promise<string> =>
  hash(key, { ...params, parallelism: 1 });

export const verifyAuthKey = (stored: string, key: string): Promise<boolean> => verify(stored, key);

/** Haché d'une clé aléatoire : vérifié pour un identifiant inconnu, à coût égal. */
export const decoyHash = (params: ServerArgon2): Promise<string> =>
  hashAuthKey(toBase64Url(crypto.getRandomValues(new Uint8Array(KEY_LENGTH))), params);

/** Pas TOTP reconnu, ou null. Le secret stocké a été validé à l'enregistrement. */
export function checkTotp(
  secret: string,
  code: string,
  now: number,
  lastStep: number,
): number | null {
  const bytes = decodeBase32(secret);
  return bytes === null ? null : verifyTotp(bytes, code, now, lastStep);
}
