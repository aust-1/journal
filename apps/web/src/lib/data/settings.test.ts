import { parseRecoveryKey, unlockWithRecovery, UnwrapError } from '@journal/core';
import { argon2id } from '@journal/core/argon2id';
import { describe, expect, it } from 'vitest';
import {
  changePassword,
  listDevices,
  login,
  refreshAccount,
  regenerateRecovery,
  revokeDevice,
  unlock,
} from './account.ts';
import { getMeta } from './db.ts';
import { PASSWORD, secondDevice, TEST_KDF, withAccount } from './testing.ts';

const NEXT = 'nouvelle phrase de passe bien longue';

describe('réglages du compte', () => {
  it("change le mot de passe : l'ancien n'ouvre plus rien, ici comme au serveur", async () => {
    const ctx = await withAccount();
    await changePassword(
      ctx.first.api,
      ctx.first.db,
      argon2id,
      { current: PASSWORD, next: NEXT, totp: ctx.h.code(), revokeOtherDevices: false },
      TEST_KDF,
    );
    ctx.h.advance();
    await expect(unlock(ctx.first.db, argon2id, PASSWORD)).rejects.toBeInstanceOf(UnwrapError);
    const reopened = await unlock(ctx.first.db, argon2id, NEXT);
    expect(reopened.journal.state.settings.theme).toBe('system');

    const d = ctx.server.device();
    const input = { identifier: 'eliott', totp: ctx.h.code(), deviceName: 'x' };
    await expect(
      login(d.api, d.db, argon2id, { ...input, password: PASSWORD }, ctx.h.now),
    ).rejects.toMatchObject({ code: 'invalid_credentials' });
    ctx.h.advance();
    const fresh = await login(
      d.api,
      d.db,
      argon2id,
      { ...input, totp: ctx.h.code(), password: NEXT },
      ctx.h.now,
    );
    expect(fresh.journal.deviceId).not.toBe(ctx.opened.journal.deviceId);
  });

  it('refuse un mauvais mot de passe actuel avant tout appel au serveur', async () => {
    const ctx = await withAccount();
    const change = { current: 'pas le bon', next: NEXT, totp: '000000', revokeOtherDevices: true };
    await expect(
      changePassword(ctx.first.api, ctx.first.db, argon2id, change),
    ).rejects.toBeInstanceOf(UnwrapError);
  });

  it('exige un compte local', async () => {
    const ctx = await withAccount();
    const empty = ctx.server.device();
    await expect(
      regenerateRecovery(ctx.first.api, empty.db, argon2id, { password: PASSWORD, totp: '1' }),
    ).rejects.toThrow(/aucun compte/);
  });

  it('peut révoquer les autres appareils en changeant le mot de passe', async () => {
    const ctx = await withAccount();
    const second = await secondDevice(ctx);
    await changePassword(
      ctx.first.api,
      ctx.first.db,
      argon2id,
      { current: PASSWORD, next: NEXT, totp: ctx.h.code(), revokeOtherDevices: true },
      TEST_KDF,
    );
    await second.engine.sync();
    expect(second.engine.status.phase).toBe('signed_out');
  });

  it("régénère la clé de récupération : la nouvelle ouvre data_key, l'enveloppe locale suit", async () => {
    const ctx = await withAccount();
    const key = await regenerateRecovery(ctx.first.api, ctx.first.db, argon2id, {
      password: PASSWORD,
      totp: ctx.h.code(),
    });
    const account = await getMeta(ctx.first.db, 'account');
    if (account?.wrappedRecovery === undefined) throw new Error('enveloppe attendue');
    const raw = await unlockWithRecovery(parseRecoveryKey(key), account.wrappedRecovery);
    expect(raw).toEqual(ctx.prepared.dataKey);
    // Le serveur a la même : un autre appareil la reprend.
    await refreshAccount(ctx.first.api, ctx.first.db);
    expect((await getMeta(ctx.first.db, 'account'))?.wrappedRecovery).toEqual(
      account.wrappedRecovery,
    );
  });

  it('liste les appareils et en révoque un', async () => {
    const ctx = await withAccount();
    const second = await secondDevice(ctx);
    const devices = await listDevices(ctx.first.api);
    expect(devices.map((d) => d.current)).toEqual([true, false]);
    expect(devices[1]?.id).toBe(second.opened.journal.deviceId);
    await revokeDevice(ctx.first.api, second.opened.journal.deviceId);
    expect(await listDevices(ctx.first.api)).toHaveLength(1);
    await second.engine.sync();
    expect(second.engine.status.phase).toBe('signed_out');
  });
});
