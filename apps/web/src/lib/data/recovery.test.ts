import { argon2id } from '@journal/core/argon2id';
import { formatRecoveryKey, generateRecoveryKey, RecoveryKeyError } from '@journal/core';
import { describe, expect, it } from 'vitest';
import { listDevices, login, recoverAccount, unlock } from './account.ts';
import { FIELD, TEST_KDF, withAccount } from './testing.ts';

const NEW_PASSWORD = 'nouvelle phrase de passe bien longue';

describe('récupération du compte (mot de passe perdu)', () => {
  it('rouvre data_key avec la clé de récupération, sous un nouveau mot de passe', async () => {
    const ctx = await withAccount();
    await ctx.opened.journal.setCell('2026-12-08', FIELD, 3);
    await ctx.engine(ctx.first).sync();
    ctx.h.advance();

    const d = ctx.server.device();
    const opened = await recoverAccount(
      d.api,
      d.db,
      argon2id,
      {
        identifier: ' ELIOTT ',
        recoveryKey: formatRecoveryKey(ctx.prepared.recovery.recoveryKey),
        totp: ctx.h.code(),
        password: NEW_PASSWORD,
        deviceName: 'Application · Android',
        retainKey: true,
      },
      TEST_KDF,
      ctx.h.now,
    );
    expect(opened.rawKey).toEqual(ctx.prepared.dataKey);
    d.setToken(opened.token);
    const engine = ctx.engine(d, opened.journal);
    await engine.sync();
    expect(opened.journal.state.days.get('2026-12-08')?.get(FIELD)).toBe(3);

    // Tous les autres appareils sont révoqués ; celui-ci est le seul connecté.
    const devices = await listDevices(d.api);
    expect(devices.map((x) => x.current)).toEqual([true]);
    await expect(listDevices(ctx.first.api)).rejects.toMatchObject({ status: 401 });

    // Le nouveau mot de passe déverrouille localement et connecte un autre appareil.
    expect((await unlock(d.db, argon2id, NEW_PASSWORD)).keys.kid).toBe(1);
    ctx.h.advance();
    const other = ctx.server.device();
    const again = await login(other.api, other.db, argon2id, {
      identifier: 'eliott',
      password: NEW_PASSWORD,
      totp: ctx.h.code(),
      deviceName: 'x',
    });
    expect(again.rawKey).toBeUndefined();
  });

  it('refuse une clé mal recopiée sans rien envoyer, et une clé fausse', async () => {
    const ctx = await withAccount();
    const d = ctx.server.device();
    const input = {
      identifier: 'eliott',
      totp: ctx.h.code(),
      password: NEW_PASSWORD,
      deviceName: 'x',
    };
    await expect(
      recoverAccount(d.api, d.db, argon2id, { ...input, recoveryKey: 'pas une clé' }, TEST_KDF),
    ).rejects.toBeInstanceOf(RecoveryKeyError);
    const wrong = formatRecoveryKey(generateRecoveryKey());
    const attempt = recoverAccount(
      d.api,
      d.db,
      argon2id,
      { ...input, recoveryKey: wrong },
      TEST_KDF,
    );
    await expect(attempt).rejects.toMatchObject({ code: 'invalid_credentials' });
    const opened = await recoverAccount(
      d.api,
      d.db,
      argon2id,
      { ...input, recoveryKey: formatRecoveryKey(ctx.prepared.recovery.recoveryKey) },
      TEST_KDF,
    );
    expect(opened.rawKey).toBeUndefined();
  });
});
