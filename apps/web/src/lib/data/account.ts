import {
  type Argon2idFn,
  createAccountMaterial,
  type DataKeys,
  DEFAULT_KDF,
  DEFAULT_SETTINGS,
  derivePasswordKeys,
  fromBase64Url,
  importDataKeys,
  type KdfParams,
  kdfParamsSchema,
  type PasswordMaterial,
  type RecoveryMaterial,
  toBase64Url,
  unwrapDataKey,
  wrappedKeySchema,
} from '@journal/core';
import type { Api } from './api.ts';
import { type AccountMaterial, getMeta, type JournalDb, setMeta } from './db.ts';
import { Journal } from './journal.ts';

// Opérations de compte côté client (ADR 0002) : création, connexion, déverrouillage hors
// connexion, déconnexion. Le mot de passe ne quitte jamais l'appareil ; `data_key` n'existe
// qu'en mémoire, sous forme de clés non extractibles.

/** Première (et unique) génération de `data_key` ; la rotation l'incrémentera. */
export const FIRST_KID = 1;

/** Argon2id (WASM, ~800 Kio) chargé seulement quand il sert. */
export const loadArgon2id = async (): Promise<Argon2idFn> =>
  (await import('@journal/core/argon2id')).argon2id;

/** Matériel préparé à l'étape « mot de passe » de la création du compte. */
export interface PreparedAccount {
  readonly dataKey: Uint8Array<ArrayBuffer>;
  readonly password: PasswordMaterial;
  readonly recovery: RecoveryMaterial & { readonly recoveryKey: Uint8Array<ArrayBuffer> };
}

export function prepareAccount(
  argon2id: Argon2idFn,
  password: string,
  kdf: KdfParams = DEFAULT_KDF,
): Promise<PreparedAccount> {
  return createAccountMaterial(argon2id, password, kdf);
}

interface SessionResponse {
  readonly deviceId: string;
  /** Présent seulement sous Capacitor (Bearer). */
  readonly token?: string;
}

export interface Opened {
  readonly journal: Journal;
  readonly keys: DataKeys;
  /** Jeton Bearer à ranger dans le stockage sécurisé (Capacitor) ; absent sur le web. */
  readonly token?: string | undefined;
}

export interface SetupInput {
  readonly invite: string;
  readonly identifier: string;
  readonly prepared: PreparedAccount;
  readonly totpSecret: string;
  readonly totp: string;
  readonly deviceName: string;
}

/** `now` : horloge de l'appareil, injectable pour les tests. */
export async function setupAccount(
  api: Api,
  db: JournalDb,
  input: SetupInput,
  now: () => number = Date.now,
): Promise<Opened> {
  const { prepared } = input;
  const session = await api.request<SessionResponse>('POST', '/api/auth/setup', {
    invite: input.invite,
    identifier: input.identifier,
    salt: prepared.password.salt,
    kdf: prepared.password.kdf,
    authKey: prepared.password.authKey,
    wrappedPassword: prepared.password.wrappedPassword,
    recoveryAuthKey: prepared.recovery.recoveryAuthKey,
    wrappedRecovery: prepared.recovery.wrappedRecovery,
    totpSecret: input.totpSecret,
    totp: input.totp,
  });
  const keys = await importDataKeys(prepared.dataKey, FIRST_KID);
  const journal = await initialise(
    db,
    keys,
    session.deviceId,
    {
      identifier: normaliseIdentifier(input.identifier),
      salt: prepared.password.salt,
      kdf: prepared.password.kdf,
      wrappedPassword: prepared.password.wrappedPassword,
    },
    now,
  );
  await journal.saveSettings(DEFAULT_SETTINGS);
  await journal.put('device_name', session.deviceId, {
    deviceId: session.deviceId,
    name: input.deviceName,
  });
  return { journal, keys, token: session.token };
}

export interface LoginInput {
  readonly identifier: string;
  readonly password: string;
  readonly totp: string;
  readonly deviceName: string;
}

export async function login(
  api: Api,
  db: JournalDb,
  argon2id: Argon2idFn,
  input: LoginInput,
  now: () => number = Date.now,
): Promise<Opened> {
  const identifier = normaliseIdentifier(input.identifier);
  const pre = await api.request<{ salt: string; kdf: unknown }>('POST', '/api/auth/prelogin', {
    identifier,
  });
  const kdf = kdfParamsSchema.parse(pre.kdf);
  const derived = await derivePasswordKeys(argon2id, input.password, fromBase64Url(pre.salt), kdf);
  const session = await api.request<SessionResponse & { wrappedPassword: unknown }>(
    'POST',
    '/api/auth/login',
    { identifier, authKey: toBase64Url(derived.authKey), totp: input.totp },
  );
  const wrappedPassword = wrappedKeySchema.parse(session.wrappedPassword);
  const dataKey = await unwrapDataKey(derived.wrapKey, wrappedPassword, 'password');
  const keys = await importDataKeys(dataKey, FIRST_KID);
  dataKey.fill(0);
  const journal = await initialise(
    db,
    keys,
    session.deviceId,
    {
      identifier,
      salt: pre.salt,
      kdf,
      wrappedPassword,
    },
    now,
  );
  await journal.put('device_name', session.deviceId, {
    deviceId: session.deviceId,
    name: input.deviceName,
  });
  return { journal, keys, token: session.token };
}

/**
 * Déverrouille hors connexion avec le mot de passe, à partir de l'enveloppe gardée localement.
 * Mauvais mot de passe : `UnwrapError`.
 */
export async function unlock(
  db: JournalDb,
  argon2id: Argon2idFn,
  password: string,
): Promise<Opened> {
  const [account, deviceId] = await Promise.all([getMeta(db, 'account'), getMeta(db, 'deviceId')]);
  if (account === undefined || deviceId === undefined) throw new Error('aucun compte local');
  const derived = await derivePasswordKeys(
    argon2id,
    password,
    fromBase64Url(account.salt),
    account.kdf,
  );
  const dataKey = await unwrapDataKey(derived.wrapKey, account.wrappedPassword, 'password');
  const keys = await importDataKeys(dataKey, FIRST_KID);
  dataKey.fill(0);
  return { journal: await Journal.open(db, keys, deviceId), keys };
}

/** Rouvre sans mot de passe si les clés ont été gardées (verrouillage local désactivé). */
export async function resume(db: JournalDb): Promise<Opened | null> {
  const [row, deviceId] = await Promise.all([db.keys.get('data'), getMeta(db, 'deviceId')]);
  if (row === undefined || deviceId === undefined) return null;
  const keys: DataKeys = { kid: row.kid, enc: row.enc, ids: row.ids };
  return { journal: await Journal.open(db, keys, deviceId), keys };
}

/**
 * Garde les clés (non extractibles) dans IndexedDB pour rouvrir sans mot de passe, ou les
 * efface quand le verrouillage local est activé.
 */
export async function rememberKeys(
  db: JournalDb,
  keys: DataKeys,
  remember: boolean,
): Promise<void> {
  if (remember) await db.keys.put({ slot: 'data', kid: keys.kid, enc: keys.enc, ids: keys.ids });
  else await db.keys.delete('data');
}

export async function hasLocalAccount(db: JournalDb): Promise<boolean> {
  return (await getMeta(db, 'account')) !== undefined;
}

/**
 * Reprend l'enveloppe « password » du serveur : après un changement de mot de passe fait sur un
 * autre appareil, le déverrouillage local accepte le nouveau.
 */
export async function refreshAccount(api: Api, db: JournalDb): Promise<void> {
  const remote = await api.request<{ salt: string; kdf: unknown; wrappedPassword: unknown }>(
    'GET',
    '/api/account',
  );
  const local = await getMeta(db, 'account');
  if (local === undefined) return;
  await setMeta(db, 'account', {
    identifier: local.identifier,
    salt: remote.salt,
    kdf: kdfParamsSchema.parse(remote.kdf),
    wrappedPassword: wrappedKeySchema.parse(remote.wrappedPassword),
  });
}

/** Déconnexion : révoque l'appareil si le serveur répond, puis efface tout localement. */
export async function signOut(api: Api, db: JournalDb): Promise<void> {
  try {
    await api.request('POST', '/api/auth/logout');
  } catch {
    // Hors connexion ou déjà révoqué : l'effacement local suffit, l'appareil reste révocable
    // depuis un autre.
  }
  await db.delete();
}

/** Nom proposé pour l'appareil (modifiable dans les réglages) : navigateur et système. */
export function defaultDeviceName(userAgent: string): string {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : 'Navigateur';
  const os = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPad/.test(userAgent)
      ? 'iOS'
      : /Windows/.test(userAgent)
        ? 'Windows'
        : /Mac OS X/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : 'système inconnu';
  return `${browser} · ${os}`;
}

export const normaliseIdentifier = (s: string): string => s.normalize('NFKC').trim().toLowerCase();

async function initialise(
  db: JournalDb,
  keys: DataKeys,
  deviceId: string,
  account: AccountMaterial,
  now: () => number,
): Promise<Journal> {
  await db.meta.bulkPut([
    { key: 'account', value: account },
    { key: 'deviceId', value: deviceId },
  ]);
  return Journal.open(db, keys, deviceId, now);
}
