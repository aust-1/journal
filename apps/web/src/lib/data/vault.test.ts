import { argon2id } from '@journal/core/argon2id';
import { cellId, type DataKeys } from '@journal/core';
import { describe, expect, it } from 'vitest';
import { login, resume, setupAccount, unlock } from './account.ts';
import { FIELD, PASSWORD, prepare, testServer, withAccount } from './testing.ts';
import { browserVault, nativeVault, type SecureStore, VAULT_KEYS } from './vault.ts';

/** Stockage sécurisé en mémoire, à la place du Keystore. */
function memoryStore(): SecureStore & { readonly entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    get: (key) => Promise.resolve(entries.get(key) ?? null),
    set: (key, value) => {
      entries.set(key, value);
      return Promise.resolve();
    },
    remove: (key) => {
      entries.delete(key);
      return Promise.resolve();
    },
  };
}

/** Deux jeux de clés sont les mêmes s'ils dérivent les mêmes identifiants opaques. */
const sameKeys = async (a: DataKeys, b: DataKeys): Promise<boolean> =>
  (await cellId(a, '2026-12-08', FIELD)) === (await cellId(b, '2026-12-08', FIELD));

describe('coffre du navigateur', () => {
  it('garde des clés non extractibles, sans jeton : le cookie suffit', async () => {
    const { first, opened } = await withAccount();
    const vault = browserVault(first.db);
    expect(vault.needsRawKey).toBe(false);
    expect(await vault.loadKeys()).toBeNull();
    await vault.saveKeys(opened.keys, null);
    const loaded = await vault.loadKeys();
    expect(loaded?.raw).toBeNull();
    expect(loaded?.keys.enc.extractable).toBe(false);
    expect(await sameKeys(loaded!.keys, opened.keys)).toBe(true);
    await vault.saveToken('ignoré');
    expect(await vault.loadToken()).toBeNull();
    await vault.clear();
    await vault.forgetKeys();
    expect(await vault.loadKeys()).toBeNull();
  });
});

describe('coffre natif (Keystore)', () => {
  it('garde les octets de data_key et les réimporte en non extractible', async () => {
    const store = memoryStore();
    const vault = nativeVault(store);
    const ctx = await withAccount();
    const d = ctx.server.device();
    const opened = await login(d.api, d.db, argon2id, {
      identifier: 'eliott',
      password: PASSWORD,
      totp: ctx.h.code(),
      deviceName: 'Application · Android',
      retainKey: true,
    });
    expect(vault.needsRawKey).toBe(true);
    expect(await vault.loadKeys()).toBeNull();
    await expect(vault.saveKeys(opened.keys, null)).rejects.toThrow(/requis/);
    await vault.saveKeys(opened.keys, opened.rawKey!);
    const loaded = await vault.loadKeys();
    expect(loaded?.raw).toEqual(opened.rawKey);
    expect(loaded?.keys.enc.extractable).toBe(false);
    expect(loaded?.keys.kid).toBe(opened.keys.kid);
    expect(await sameKeys(loaded!.keys, ctx.opened.keys)).toBe(true);
    // Rouvert depuis le Keystore, le journal garde les octets pour un prochain enregistrement.
    expect((await resume(d.db, vault))?.rawKey).toEqual(opened.rawKey);
    await vault.forgetKeys();
    expect(await vault.loadKeys()).toBeNull();
  });

  it('garde le jeton Bearer et oublie tout à la déconnexion', async () => {
    const store = memoryStore();
    const vault = nativeVault(store);
    expect(await vault.loadToken()).toBeNull();
    await vault.saveToken('jeton');
    await store.set(VAULT_KEYS.dataKey, '{}');
    expect(await vault.loadToken()).toBe('jeton');
    await vault.clear();
    expect(store.entries.size).toBe(0);
  });
});

describe('octets de data_key', () => {
  it('ne les rend que sur demande, à la création, la connexion et le déverrouillage', async () => {
    const server = testServer();
    const { h } = server;
    const first = server.device();
    const prepared = await prepare();
    const created = await setupAccount(first.api, first.db, {
      invite: h.invite(),
      identifier: 'eliott',
      prepared,
      totpSecret: h.totpSecret,
      totp: h.code(),
      deviceName: 'Application · Android',
      retainKey: true,
    });
    expect(created.rawKey).toEqual(prepared.dataKey);
    expect(created.rawKey).not.toBe(prepared.dataKey);

    expect((await unlock(first.db, argon2id, PASSWORD)).rawKey).toBeUndefined();
    const unlocked = await unlock(first.db, argon2id, PASSWORD, true);
    expect(unlocked.rawKey).toEqual(prepared.dataKey);

    h.advance();
    const d = server.device();
    const logged = await login(d.api, d.db, argon2id, {
      identifier: 'eliott',
      password: PASSWORD,
      totp: h.code(),
      deviceName: 'x',
    });
    expect(logged.rawKey).toBeUndefined();
  });
});
