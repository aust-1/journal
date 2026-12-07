import { describe, expect, it } from 'vitest';
import {
  createAccountMaterial,
  derivePasswordKeys,
  isPasswordLongEnough,
  passwordMaterial,
  recoveryMaterial,
  unlockWithPassword,
  unlockWithRecovery,
} from './account.ts';
import { argon2id } from './argon2id.ts';
import { fromBase64Url, randomBytes, utf8 } from './bytes.ts';
import { open, seal } from './envelope.ts';
import type { KdfParams } from './kdf.ts';
import { importDataKeys } from './keys.ts';
import { formatRecoveryKey, parseRecoveryKey, RecoveryKeyError } from './recovery.ts';
import { UnwrapError, unwrapDataKey, wrapDataKey, wrappedKeySchema } from './wrap.ts';

const FAST: KdfParams = { alg: 'argon2id', v: 1, mKib: 19_456, t: 2, p: 1 };
const PASSWORD = 'cheval agrafe batterie correcte';

describe('compte', () => {
  it('crée deux enveloppes de data_key, ouvrables par le mot de passe et la récupération', async () => {
    const account = await createAccountMaterial(argon2id, PASSWORD, FAST);
    const salt = fromBase64Url(account.password.salt);
    expect(salt).toHaveLength(16);
    expect(wrappedKeySchema.safeParse(account.password.wrappedPassword).success).toBe(true);

    expect(
      await unlockWithPassword(argon2id, PASSWORD, salt, FAST, account.password.wrappedPassword),
    ).toEqual(account.dataKey);
    expect(
      await unlockWithRecovery(account.recovery.recoveryKey, account.recovery.wrappedRecovery),
    ).toEqual(account.dataKey);
  });

  it("n'envoie au serveur qu'une auth_key dérivée, distincte de la clé d'enveloppement", async () => {
    const account = await createAccountMaterial(argon2id, PASSWORD, FAST);
    const authKey = fromBase64Url(account.password.authKey);
    expect(authKey).toHaveLength(32);
    expect(account.password.authKey).not.toContain(PASSWORD);
    // La même dérivation redonne la même auth_key : c'est elle que le serveur vérifie.
    const again = await derivePasswordKeys(
      argon2id,
      PASSWORD,
      fromBase64Url(account.password.salt),
      FAST,
    );
    expect(again.authKey).toEqual(authKey);
    expect(account.recovery.recoveryAuthKey).not.toBe(account.password.authKey);
  });

  it('refuse un mauvais mot de passe', async () => {
    const account = await createAccountMaterial(argon2id, PASSWORD, FAST);
    await expect(
      unlockWithPassword(
        argon2id,
        'cheval agrafe batterie correctE',
        fromBase64Url(account.password.salt),
        FAST,
        account.password.wrappedPassword,
      ),
    ).rejects.toThrow(UnwrapError);
  });

  it('refuse une mauvaise clé de récupération', async () => {
    const account = await createAccountMaterial(argon2id, PASSWORD, FAST);
    await expect(
      unlockWithRecovery(randomBytes(32), account.recovery.wrappedRecovery),
    ).rejects.toThrow(UnwrapError);
  });

  it('change de mot de passe sans rechiffrer ni perdre aucune donnée', async () => {
    const account = await createAccountMaterial(argon2id, PASSWORD, FAST);
    const keys = await importDataKeys(account.dataKey, 1);
    const meta = { type: 'cell', id: 'x', hlc: 'h', deleted: false, deviceId: 'd' };
    const env = await seal(keys, meta, utf8('Journal du 7 décembre'));

    const changed = await passwordMaterial(
      argon2id,
      account.dataKey,
      'nouveau mot de passe sûr',
      FAST,
    );
    expect(changed.salt).not.toBe(account.password.salt);
    const reopened = await unlockWithPassword(
      argon2id,
      'nouveau mot de passe sûr',
      fromBase64Url(changed.salt),
      FAST,
      changed.wrappedPassword,
    );
    const reKeys = await importDataKeys(reopened, 1);
    expect(new TextDecoder().decode(await open(() => reKeys, meta, env))).toBe(
      'Journal du 7 décembre',
    );
    await expect(
      unlockWithPassword(
        argon2id,
        PASSWORD,
        fromBase64Url(changed.salt),
        FAST,
        changed.wrappedPassword,
      ),
    ).rejects.toThrow(UnwrapError);
  });

  it('récupère le compte par la clé recopiée, puis régénère la clé de récupération', async () => {
    const account = await createAccountMaterial(argon2id, PASSWORD, FAST);
    const typed = formatRecoveryKey(account.recovery.recoveryKey).toLowerCase().replace(/-/g, ' ');
    const dataKey = await unlockWithRecovery(
      parseRecoveryKey(typed),
      account.recovery.wrappedRecovery,
    );
    expect(dataKey).toEqual(account.dataKey);

    const fresh = await recoveryMaterial(dataKey);
    expect(fresh.recoveryKey).not.toEqual(account.recovery.recoveryKey);
    expect(await unlockWithRecovery(fresh.recoveryKey, fresh.wrappedRecovery)).toEqual(dataKey);
    await expect(
      unlockWithRecovery(account.recovery.recoveryKey, fresh.wrappedRecovery),
    ).rejects.toThrow(UnwrapError);
  });

  it('exige 12 caractères, comptés après normalisation', () => {
    expect(isPasswordLongEnough('a'.repeat(11))).toBe(false);
    expect(isPasswordLongEnough('a'.repeat(12))).toBe(true);
    expect(isPasswordLongEnough('🐢'.repeat(6))).toBe(false);
  });
});

describe('enveloppes de clé', () => {
  it("n'ouvrent pas une enveloppe « recovery » comme une enveloppe « password »", async () => {
    const wrapKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const dataKey = randomBytes(32);
    const wrapped = await wrapDataKey(wrapKey, dataKey, 'recovery');
    expect(await unwrapDataKey(wrapKey, wrapped, 'recovery')).toEqual(dataKey);
    await expect(unwrapDataKey(wrapKey, wrapped, 'password')).rejects.toThrow(UnwrapError);
  });

  it('refusent une clé de données de mauvaise taille et une enveloppe mal formée', async () => {
    const wrapKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await expect(wrapDataKey(wrapKey, randomBytes(16), 'password')).rejects.toThrow(UnwrapError);
    await expect(
      unwrapDataKey(wrapKey, { v: 1, nonce: 'AAAA', ct: 'AAAA' }, 'password'),
    ).rejects.toThrow(/mal formée/);
  });
});

describe('clé de récupération', () => {
  it('s affiche en 14 groupes de Crockford base32 avec un symbole de contrôle', () => {
    const formatted = formatRecoveryKey(randomBytes(32));
    const groups = formatted.split('-');
    expect(groups).toHaveLength(14);
    expect(groups.slice(0, 13).every((g) => /^[0-9A-HJKMNP-TV-Z]{4}$/.test(g))).toBe(true);
    expect(groups[13]).toMatch(/^[0-9A-HJKMNP-TV-Z*~$=U]$/);
  });

  it('fait un aller-retour, y compris pour les clés extrêmes', () => {
    for (const bytes of [new Uint8Array(32), new Uint8Array(32).fill(255), randomBytes(32)]) {
      expect(parseRecoveryKey(formatRecoveryKey(bytes))).toEqual(bytes);
    }
  });

  it('tolère casse, espaces, tirets et les confusions I/L → 1, O → 0', () => {
    const bytes = randomBytes(32);
    const formatted = formatRecoveryKey(bytes);
    const sloppy = formatted
      .replace(/1/g, 'l')
      .replace(/0/g, 'o')
      .toLowerCase()
      .replace(/-/g, '  ');
    expect(parseRecoveryKey(sloppy)).toEqual(bytes);
  });

  it('détecte une faute de frappe avant tout appel réseau', () => {
    const formatted = formatRecoveryKey(randomBytes(32));
    const i = 5;
    const ch = formatted.charAt(i);
    const typo = formatted.slice(0, i) + (ch === '7' ? '8' : '7') + formatted.slice(i + 1);
    expect(() => parseRecoveryKey(typo)).toThrow(RecoveryKeyError);
  });

  it('refuse une longueur, un symbole ou des bits de fin invalides', () => {
    expect(() => parseRecoveryKey('ABCD')).toThrow(/53 symboles/);
    expect(() => parseRecoveryKey('U'.repeat(53))).toThrow(/symbole invalide/);
    expect(() => parseRecoveryKey(`${'0'.repeat(51)}10`)).toThrow(/invalide/);
    expect(() => formatRecoveryKey(randomBytes(16))).toThrow(RecoveryKeyError);
  });
});
