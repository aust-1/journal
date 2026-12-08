import {
  type Argon2idFn,
  createAccountMaterial,
  type DataKeys,
  DEFAULT_KDF,
  DEFAULT_SETTINGS,
  derivePasswordKeys,
  deriveRecoveryKeys,
  formatRecoveryKey,
  fromBase64Url,
  importDataKeys,
  type KdfParams,
  kdfParamsSchema,
  parseRecoveryKey,
  type PasswordMaterial,
  passwordMaterial,
  type RecoveryMaterial,
  recoveryMaterial,
  toBase64Url,
  unwrapDataKey,
  wrappedKeySchema,
} from '@journal/core';
import type { Api } from './api.ts';
import { type AccountMaterial, getMeta, type JournalDb, setMeta } from './db.ts';
import { Journal } from './journal.ts';
import type { Vault } from './vault.ts';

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
  /** Octets de `data_key`, rendus seulement sur demande (`retainKey`, stockage natif). */
  readonly rawKey?: Uint8Array<ArrayBuffer> | undefined;
}

/** Garder les octets de `data_key` après l'ouverture (voir `Vault.needsRawKey`). */
interface RetainKey {
  readonly retainKey?: boolean;
}

export interface SetupInput extends RetainKey {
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
      wrappedRecovery: prepared.recovery.wrappedRecovery,
    },
    now,
  );
  await journal.saveSettings(DEFAULT_SETTINGS);
  await journal.put('device_name', session.deviceId, {
    deviceId: session.deviceId,
    name: input.deviceName,
  });
  return {
    journal,
    keys,
    token: session.token,
    rawKey: input.retainKey === true ? prepared.dataKey.slice() : undefined,
  };
}

export interface LoginInput extends RetainKey {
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
  const rawKey = keep(dataKey, input.retainKey === true);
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
  return { journal, keys, token: session.token, rawKey };
}

export interface RecoverInput extends RetainKey {
  readonly identifier: string;
  readonly recoveryKey: string;
  readonly totp: string;
  /** Nouveau mot de passe. */
  readonly password: string;
  readonly deviceName: string;
}

/**
 * Mot de passe perdu : la clé de récupération et le TOTP rouvrent `data_key`, ré-enveloppée
 * par un nouveau mot de passe ; aucune donnée n'est rechiffrée. Le serveur révoque alors tous
 * les appareils existants : celui-ci devient le seul connecté. Clé mal recopiée :
 * `RecoveryKeyError`, avant tout appel au serveur.
 */
export async function recoverAccount(
  api: Api,
  db: JournalDb,
  argon2id: Argon2idFn,
  input: RecoverInput,
  kdf: KdfParams = DEFAULT_KDF,
  now: () => number = Date.now,
): Promise<Opened> {
  const identifier = normaliseIdentifier(input.identifier);
  const recoveryKey = parseRecoveryKey(input.recoveryKey);
  const recovery = await deriveRecoveryKeys(recoveryKey);
  recoveryKey.fill(0);
  const start = await api.request<{ recoveryToken: string; wrappedRecovery: unknown }>(
    'POST',
    '/api/auth/recover/start',
    { identifier, recoveryAuthKey: toBase64Url(recovery.authKey), totp: input.totp },
  );
  const wrappedRecovery = wrappedKeySchema.parse(start.wrappedRecovery);
  const dataKey = await unwrapDataKey(recovery.wrapKey, wrappedRecovery, 'recovery');
  const next = await passwordMaterial(argon2id, dataKey, input.password, kdf);
  const session = await api.request<SessionResponse>('POST', '/api/auth/recover/finish', {
    recoveryToken: start.recoveryToken,
    ...next,
  });
  const keys = await importDataKeys(dataKey, FIRST_KID);
  const rawKey = keep(dataKey, input.retainKey === true);
  const journal = await initialise(
    db,
    keys,
    session.deviceId,
    {
      identifier,
      salt: next.salt,
      kdf: next.kdf,
      wrappedPassword: next.wrappedPassword,
      wrappedRecovery,
    },
    now,
  );
  await journal.put('device_name', session.deviceId, {
    deviceId: session.deviceId,
    name: input.deviceName,
  });
  return { journal, keys, token: session.token, rawKey };
}

/**
 * Déverrouille hors connexion avec le mot de passe, à partir de l'enveloppe gardée localement.
 * Mauvais mot de passe : `UnwrapError`.
 */
export async function unlock(
  db: JournalDb,
  argon2id: Argon2idFn,
  password: string,
  retainKey = false,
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
  const rawKey = keep(dataKey, retainKey);
  return { journal: await Journal.open(db, keys, deviceId), keys, rawKey };
}

/** Rouvre sans mot de passe si les clés ont été gardées (verrouillage local désactivé). */
export async function resume(db: JournalDb, vault: Vault): Promise<Opened | null> {
  const [stored, deviceId] = await Promise.all([vault.loadKeys(), getMeta(db, 'deviceId')]);
  if (stored === null || deviceId === undefined) return null;
  const { keys, raw } = stored;
  return { journal: await Journal.open(db, keys, deviceId), keys, rawKey: raw ?? undefined };
}

/** Rend les octets de `data_key` si demandé, sinon les efface. */
function keep(
  dataKey: Uint8Array<ArrayBuffer>,
  retain: boolean,
): Uint8Array<ArrayBuffer> | undefined {
  if (retain) return dataKey;
  dataKey.fill(0);
  return undefined;
}

export async function hasLocalAccount(db: JournalDb): Promise<boolean> {
  return (await getMeta(db, 'account')) !== undefined;
}

/**
 * Reprend l'enveloppe « password » du serveur : après un changement de mot de passe fait sur un
 * autre appareil, le déverrouillage local accepte le nouveau.
 */
export async function refreshAccount(api: Api, db: JournalDb): Promise<void> {
  const remote = await api.request<{
    salt: string;
    kdf: unknown;
    wrappedPassword: unknown;
    wrappedRecovery: unknown;
  }>('GET', '/api/account');
  const local = await getMeta(db, 'account');
  if (local === undefined) return;
  await setMeta(db, 'account', {
    identifier: local.identifier,
    salt: remote.salt,
    kdf: kdfParamsSchema.parse(remote.kdf),
    wrappedPassword: wrappedKeySchema.parse(remote.wrappedPassword),
    wrappedRecovery: wrappedKeySchema.parse(remote.wrappedRecovery),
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

/**
 * Nom proposé pour l'appareil (modifiable dans les réglages) : navigateur et système. La
 * WebView Android (`; wv)`) est l'application Capacitor.
 */
export function defaultDeviceName(userAgent: string): string {
  const browser = /; wv\)/.test(userAgent)
    ? 'Application'
    : /Edg\//.test(userAgent)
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

/**
 * Rouvre les octets de `data_key` avec le mot de passe actuel, pour les ré-envelopper. Renvoie
 * aussi la clé d'authentification actuelle, que le serveur exige pour toute modification.
 */
async function reopen(
  db: JournalDb,
  argon2id: Argon2idFn,
  password: string,
): Promise<{ dataKey: Uint8Array<ArrayBuffer>; authKey: string; account: AccountMaterial }> {
  const account = await getMeta(db, 'account');
  if (account === undefined) throw new Error('aucun compte local');
  const derived = await derivePasswordKeys(
    argon2id,
    password,
    fromBase64Url(account.salt),
    account.kdf,
  );
  const dataKey = await unwrapDataKey(derived.wrapKey, account.wrappedPassword, 'password');
  return { dataKey, authKey: toBase64Url(derived.authKey), account };
}

export interface PasswordChange {
  readonly current: string;
  readonly next: string;
  readonly totp: string;
  readonly revokeOtherDevices: boolean;
}

/**
 * Change le mot de passe : seule l'enveloppe « password » de `data_key` change, aucune donnée
 * n'est rechiffrée. Mauvais mot de passe actuel : `UnwrapError`, avant tout appel au serveur.
 */
export async function changePassword(
  api: Api,
  db: JournalDb,
  argon2id: Argon2idFn,
  change: PasswordChange,
  kdf: KdfParams = DEFAULT_KDF,
): Promise<void> {
  const { dataKey, authKey, account } = await reopen(db, argon2id, change.current);
  const next = await passwordMaterial(argon2id, dataKey, change.next, kdf);
  dataKey.fill(0);
  await api.request('POST', '/api/account/password', {
    current: { authKey, totp: change.totp },
    next,
    revokeOtherDevices: change.revokeOtherDevices,
  });
  await setMeta(db, 'account', {
    ...account,
    salt: next.salt,
    kdf: next.kdf,
    wrappedPassword: next.wrappedPassword,
  });
}

/** Nouvelle clé de récupération ; l'ancienne ne rouvre plus rien. Renvoie la clé à afficher. */
export async function regenerateRecovery(
  api: Api,
  db: JournalDb,
  argon2id: Argon2idFn,
  input: { readonly password: string; readonly totp: string },
): Promise<string> {
  const { dataKey, authKey, account } = await reopen(db, argon2id, input.password);
  const next = await recoveryMaterial(dataKey);
  dataKey.fill(0);
  await api.request('POST', '/api/account/recovery', {
    current: { authKey, totp: input.totp },
    next: { recoveryAuthKey: next.recoveryAuthKey, wrappedRecovery: next.wrappedRecovery },
  });
  await setMeta(db, 'account', { ...account, wrappedRecovery: next.wrappedRecovery });
  return formatRecoveryKey(next.recoveryKey);
}

export interface Device {
  readonly id: string;
  readonly transport: 'cookie' | 'bearer';
  readonly createdAt: number;
  readonly lastUsedAt: number;
  readonly current: boolean;
}

export async function listDevices(api: Api): Promise<Device[]> {
  return (await api.request<{ devices: Device[] }>('GET', '/api/devices')).devices;
}

export async function revokeDevice(api: Api, id: string): Promise<void> {
  await api.request('DELETE', `/api/devices/${encodeURIComponent(id)}`);
}
