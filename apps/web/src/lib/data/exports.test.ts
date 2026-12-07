import {
  encryptedExportSchema,
  formatHlc,
  formatRecoveryKey,
  JOURNAL_FIELD,
  parseExport,
  plainExportSchema,
  RecoveryKeyError,
  UnwrapError,
} from '@journal/core';
import { argon2id } from '@journal/core/argon2id';
import { describe, expect, it } from 'vitest';
import { setMeta } from './db.ts';
import {
  encryptedExport,
  ExportError,
  importEncrypted,
  importPlain,
  plainExport,
} from './exports.ts';
import { createField } from './fields.ts';
import { PASSWORD, prepare, testServer, withAccount } from './testing.ts';
import { setupAccount } from './account.ts';

const NOW = new Date('2026-12-08T09:00:00Z');

/** Un compte avec un champ, deux jours renseignés, un filtre et des réglages modifiés. */
async function filled() {
  const ctx = await withAccount();
  const j = ctx.opened.journal;
  const sleep = await createField(j, {
    label: 'Sommeil',
    type: 'rating',
    options: { min: 1, max: 5 },
  });
  await j.setCell('2026-12-01', sleep.id, 4);
  await j.setCell('2026-12-01', JOURNAL_FIELD.id, 'Première page.');
  await j.setCell('2026-12-02', sleep.id, 2);
  const filter = {
    id: crypto.randomUUID(),
    name: 'Bonnes nuits',
    filter: { match: 'all' as const, conditions: [] },
  };
  await j.put('filter', filter.id, filter);
  await j.saveSettings({ ...j.state.settings, theme: 'dark', rollover: '05:00' });
  return { ...ctx, sleep, filter };
}

/** Un autre compte, vide, sur un autre serveur : la destination d'une restauration. */
async function emptyAccount() {
  const server = testServer();
  const d = server.device();
  const opened = await setupAccount(
    d.api,
    d.db,
    {
      invite: server.h.invite(),
      identifier: 'autre',
      prepared: await prepare(),
      totpSecret: server.h.totpSecret,
      totp: server.h.code(),
      deviceName: 'x',
    },
    server.h.now,
  );
  return { ...d, journal: opened.journal };
}

describe('export en clair', () => {
  it("produit un fichier valide que l'import restaure à l'identique", async () => {
    const src = await filled();
    const file = JSON.stringify(plainExport(src.opened.journal.state, NOW));
    const parsed = parseExport(plainExportSchema, file);
    if (!parsed.ok) throw new Error(parsed.errors.join());
    expect(parsed.data.days.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02']);

    const dst = await emptyAccount();
    const summary = await importPlain(dst.journal, parsed.data);
    expect(summary).toEqual({ written: 6, unreadable: 0 });
    const state = dst.journal.state;
    expect(state.days.get('2026-12-01')?.get(src.sleep.id)).toBe(4);
    expect(state.days.get('2026-12-01')?.get(JOURNAL_FIELD.id)).toBe('Première page.');
    expect(state.fields.get(src.sleep.id)?.label).toBe('Sommeil');
    expect(state.filters.get(src.filter.id)?.name).toBe('Bonnes nuits');
    expect(state.settings.theme).toBe('dark');
  });
});

describe('export chiffré', () => {
  it('ne contient aucune donnée en clair', async () => {
    const src = await filled();
    const file = JSON.stringify(await encryptedExport(src.first.db, NOW));
    expect(parseExport(encryptedExportSchema, file).ok).toBe(true);
    for (const leak of ['Sommeil', 'Première', '2026-12-01', 'Bonnes', 'dark']) {
      expect(file).not.toContain(leak);
    }
  });

  it('se restaure dans un autre compte avec le mot de passe, ou la clé de récupération', async () => {
    const src = await filled();
    const data = await encryptedExport(src.first.db, NOW);

    const byPassword = await emptyAccount();
    const summary = await importEncrypted(byPassword.journal, data, {
      password: PASSWORD,
      argon2id,
    });
    expect(summary).toEqual({ written: 6, unreadable: 0 });
    expect(byPassword.journal.state.days.get('2026-12-02')?.get(src.sleep.id)).toBe(2);
    expect(byPassword.journal.state.settings.rollover).toBe('05:00');

    // La clé de récupération du compte d'origine : celle de `prepare()`, gardée par le banc.
    const recoveryKey = formatRecoveryKey(src.prepared.recovery.recoveryKey);
    const byRecovery = await emptyAccount();
    await importEncrypted(byRecovery.journal, data, { recoveryKey });
    expect(byRecovery.journal.state.filters.get(src.filter.id)?.name).toBe('Bonnes nuits');
  });

  it('refuse un mauvais secret, et compte les enveloppes altérées sans les importer', async () => {
    const src = await filled();
    const data = await encryptedExport(src.first.db, NOW);
    const dst = await emptyAccount();
    await expect(
      importEncrypted(dst.journal, data, { password: 'mauvais mot de passe', argon2id }),
    ).rejects.toBeInstanceOf(UnwrapError);
    await expect(
      importEncrypted(dst.journal, data, { recoveryKey: 'AAAA' }),
    ).rejects.toBeInstanceOf(RecoveryKeyError);

    const [first, ...rest] = data.records;
    if (first === undefined) throw new Error('enregistrement attendu');
    // Horloge changée : les données associées ne correspondent plus.
    const hlc = formatHlc({ millis: 1, counter: 0, deviceId: first.deviceId });
    const tampered = { ...data, records: [{ ...first, hlc }, ...rest] };
    const summary = await importEncrypted(dst.journal, tampered, {
      password: PASSWORD,
      argon2id,
    });
    expect(summary.unreadable).toBe(1);
  });

  it("ignore les suppressions, et exige l'enveloppe de récupération", async () => {
    const src = await filled();
    await src.opened.journal.setCell('2026-12-02', src.sleep.id, null);
    const data = await encryptedExport(src.first.db, NOW);
    const dst = await emptyAccount();
    await importEncrypted(dst.journal, data, { password: PASSWORD, argon2id });
    expect(dst.journal.state.days.has('2026-12-02')).toBe(false);

    const account = data.account;
    await setMeta(src.first.db, 'account', {
      identifier: 'eliott',
      salt: account.salt,
      kdf: account.kdf,
      wrappedPassword: account.wrappedPassword,
    });
    await expect(encryptedExport(src.first.db, NOW)).rejects.toBeInstanceOf(ExportError);

    // Sans réglages dans le fichier, ceux du compte de destination restent.
    const other = await emptyAccount();
    const withoutSettings = { ...data, records: data.records.filter((r) => r.type !== 'settings') };
    const summary = await importEncrypted(other.journal, withoutSettings, {
      password: PASSWORD,
      argon2id,
    });
    expect(summary.written).toBe(4);
    expect(other.journal.state.settings.theme).toBe('system');
  });
});
