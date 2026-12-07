import { randomBytes, toBase64Url } from './bytes.ts';
import { generateDataKey } from './keys.ts';
import {
  type Argon2idFn,
  DEFAULT_KDF,
  deriveMasterKey,
  HKDF_INFO,
  hkdfAesKey,
  hkdfBytes,
  type KdfParams,
  SALT_LENGTH,
} from './kdf.ts';
import { generateRecoveryKey } from './recovery.ts';
import { unwrapDataKey, wrapDataKey, type WrappedKey } from './wrap.ts';

// Opérations de compte côté client (ADR 0002) : création, connexion, changement de mot de
// passe, récupération. Le mot de passe ne quitte jamais l'appareil : seules `auth_key` et
// `recovery_auth_key` partent au serveur, qui les re-hache.

export const PASSWORD_MIN_LENGTH = 12;

/** Longueur minimale, comptée en caractères (et non en unités UTF-16) après normalisation. */
export const isPasswordLongEnough = (password: string): boolean =>
  [...password.normalize('NFKC')].length >= PASSWORD_MIN_LENGTH;

/** Ce que la connexion par mot de passe dérive : de quoi s'authentifier et ouvrir `data_key`. */
export interface PasswordKeys {
  readonly authKey: Uint8Array<ArrayBuffer>;
  readonly wrapKey: CryptoKey;
}

export async function derivePasswordKeys(
  argon2id: Argon2idFn,
  password: string,
  salt: Uint8Array,
  params: KdfParams,
): Promise<PasswordKeys> {
  const master = await deriveMasterKey(argon2id, password, salt, params);
  try {
    const [authKey, wrapKey] = await Promise.all([
      hkdfBytes(master, HKDF_INFO.auth),
      hkdfAesKey(master, HKDF_INFO.wrap),
    ]);
    return { authKey, wrapKey };
  } finally {
    master.fill(0);
  }
}

export async function deriveRecoveryKeys(
  recoveryKey: Uint8Array<ArrayBuffer>,
): Promise<PasswordKeys> {
  const [authKey, wrapKey] = await Promise.all([
    hkdfBytes(recoveryKey, HKDF_INFO.recoveryAuth),
    hkdfAesKey(recoveryKey, HKDF_INFO.recoveryWrap),
  ]);
  return { authKey, wrapKey };
}

/** Matériel d'authentification par mot de passe, tel que le serveur le stocke. */
export interface PasswordMaterial {
  readonly salt: string;
  readonly kdf: KdfParams;
  readonly authKey: string;
  readonly wrappedPassword: WrappedKey;
}

export interface RecoveryMaterial {
  readonly recoveryAuthKey: string;
  readonly wrappedRecovery: WrappedKey;
}

/** Nouveau mot de passe : nouveau sel, nouvelle `auth_key`, `data_key` ré-enveloppée. */
export async function passwordMaterial(
  argon2id: Argon2idFn,
  dataKey: Uint8Array<ArrayBuffer>,
  password: string,
  params: KdfParams = DEFAULT_KDF,
): Promise<PasswordMaterial> {
  const salt = randomBytes(SALT_LENGTH);
  const { authKey, wrapKey } = await derivePasswordKeys(argon2id, password, salt, params);
  return {
    salt: toBase64Url(salt),
    kdf: params,
    authKey: toBase64Url(authKey),
    wrappedPassword: await wrapDataKey(wrapKey, dataKey, 'password'),
  };
}

/** Nouvelle clé de récupération : à afficher une seule fois, jamais stockée ni transmise. */
export async function recoveryMaterial(
  dataKey: Uint8Array<ArrayBuffer>,
): Promise<RecoveryMaterial & { readonly recoveryKey: Uint8Array<ArrayBuffer> }> {
  const recoveryKey = generateRecoveryKey();
  const { authKey, wrapKey } = await deriveRecoveryKeys(recoveryKey);
  return {
    recoveryKey,
    recoveryAuthKey: toBase64Url(authKey),
    wrappedRecovery: await wrapDataKey(wrapKey, dataKey, 'recovery'),
  };
}

/** Création du compte : `data_key` neuve, enveloppée par le mot de passe et la récupération. */
export async function createAccountMaterial(
  argon2id: Argon2idFn,
  password: string,
  params: KdfParams = DEFAULT_KDF,
): Promise<{
  readonly dataKey: Uint8Array<ArrayBuffer>;
  readonly password: PasswordMaterial;
  readonly recovery: RecoveryMaterial & { readonly recoveryKey: Uint8Array<ArrayBuffer> };
}> {
  const dataKey = generateDataKey();
  const [pw, recovery] = await Promise.all([
    passwordMaterial(argon2id, dataKey, password, params),
    recoveryMaterial(dataKey),
  ]);
  return { dataKey, password: pw, recovery };
}

/** Ouvre `data_key` avec le mot de passe ; mauvais mot de passe : `UnwrapError`. */
export async function unlockWithPassword(
  argon2id: Argon2idFn,
  password: string,
  salt: Uint8Array,
  params: KdfParams,
  wrapped: WrappedKey,
): Promise<Uint8Array<ArrayBuffer>> {
  const { wrapKey } = await derivePasswordKeys(argon2id, password, salt, params);
  return unwrapDataKey(wrapKey, wrapped, 'password');
}

/** Ouvre `data_key` avec la clé de récupération ; mauvaise clé : `UnwrapError`. */
export async function unlockWithRecovery(
  recoveryKey: Uint8Array<ArrayBuffer>,
  wrapped: WrappedKey,
): Promise<Uint8Array<ArrayBuffer>> {
  const { wrapKey } = await deriveRecoveryKeys(recoveryKey);
  return unwrapDataKey(wrapKey, wrapped, 'recovery');
}
