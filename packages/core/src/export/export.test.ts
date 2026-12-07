import { describe, expect, it } from 'vitest';
import { createAccountMaterial } from '../crypto/account.ts';
import { argon2id } from '../crypto/argon2id.ts';
import { generateDataKey, importDataKeys } from '../crypto/keys.ts';
import { type FieldDefinition, JOURNAL_FIELD } from '../fields/registry.ts';
import type { Day } from '../filters/filter.ts';
import { formatHlc } from '../hlc.ts';
import { DEFAULT_SETTINGS, sealRecord } from '../records.ts';
import { ENCRYPTED_EXPORT_FORMAT, encryptedExportSchema } from './encrypted.ts';
import { buildPlainExport, parseExport, plainExportSchema } from './plain.ts';

const SPORT = '11111111-1111-4111-8111-111111111111';
const FIELDS: FieldDefinition[] = [
  {
    id: SPORT,
    key: 'sport',
    label: 'Sport',
    type: 'boolean',
    options: {},
    position: 0,
    archivedAt: null,
  },
];
const day = (date: string, values: Record<string, unknown>): Day => ({
  date,
  values: new Map(Object.entries(values)),
});

const plain = buildPlainExport({
  exportedAt: '2026-12-07T10:00:00.000Z',
  settings: DEFAULT_SETTINGS,
  fields: FIELDS,
  filters: [],
  days: [
    day('2026-12-02', { [SPORT]: false }),
    day('2026-12-03', {}),
    day('2026-12-01', { [SPORT]: true, [JOURNAL_FIELD.id]: 'Bonne journée.' }),
  ],
});

describe('export JSON en clair', () => {
  it('trie les jours, omet les jours vides, et se relit à l identique', () => {
    expect(plain.days.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02']);
    expect(plain.days[0]?.values).toEqual({ [SPORT]: true, [JOURNAL_FIELD.id]: 'Bonne journée.' });
    expect(parseExport(plainExportSchema, JSON.stringify(plain))).toEqual({
      ok: true,
      data: plain,
    });
  });

  it('refuse un fichier illisible', () => {
    expect(parseExport(plainExportSchema, '{ pas du json')).toEqual({
      ok: false,
      errors: ['fichier JSON illisible'],
    });
  });

  it.each([
    [
      'une valeur invalide pour son champ',
      { days: [{ date: '2026-12-01', values: { [SPORT]: 'oui' } }] },
    ],
    ['une valeur vide', { days: [{ date: '2026-12-01', values: { [JOURNAL_FIELD.id]: '  ' } }] }],
    [
      'un champ inconnu',
      { days: [{ date: '2026-12-01', values: { '99999999-9999-4999-8999-999999999999': true } }] },
    ],
    [
      'une date en double',
      {
        days: [
          { date: '2026-12-01', values: {} },
          { date: '2026-12-01', values: {} },
        ],
      },
    ],
    ['un champ en double', { fields: [FIELDS[0], { ...FIELDS[0], key: 'sport_2' }] }],
    [
      'une clé en double',
      { fields: [FIELDS[0], { ...FIELDS[0], id: '22222222-2222-4222-8222-222222222222' }] },
    ],
    [
      'un filtre en double',
      {
        filters: [
          { id: SPORT, name: 'a', filter: { match: 'all', conditions: [] } },
          { id: SPORT, name: 'b', filter: { match: 'all', conditions: [] } },
        ],
      },
    ],
    ['un autre format', { format: 'autre' }],
  ])('refuse en bloc un fichier qui contient %s', (_, change) => {
    const r = parseExport(plainExportSchema, JSON.stringify({ ...plain, ...change }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
  });
});

describe('export JSON chiffré', () => {
  it('se relit et refuse les doublons', async () => {
    const account = await createAccountMaterial(argon2id, 'cheval agrafe batterie', {
      alg: 'argon2id',
      v: 1,
      mKib: 19_456,
      t: 2,
      p: 1,
    });
    const keys = await importDataKeys(generateDataKey(), 1);
    const deviceId = '0b0e9f3c-1d2a-4c5e-8f60-7a1b2c3d4e5f';
    const hlc = formatHlc({ millis: 1_796_000_000_000, counter: 0, deviceId });
    const meta = { type: 'settings', id: 'reglages', hlc, deleted: false, deviceId } as const;
    const record = { ...meta, env: await sealRecord(keys, meta, DEFAULT_SETTINGS) };
    const exported = {
      format: ENCRYPTED_EXPORT_FORMAT,
      version: 1,
      exportedAt: '2026-12-07T10:00:00.000Z',
      account: {
        salt: account.password.salt,
        kdf: account.password.kdf,
        wrappedPassword: account.password.wrappedPassword,
        wrappedRecovery: account.recovery.wrappedRecovery,
      },
      records: [record],
    };
    expect(parseExport(encryptedExportSchema, JSON.stringify(exported)).ok).toBe(true);
    const dup = { ...exported, records: [record, record] };
    expect(parseExport(encryptedExportSchema, JSON.stringify(dup))).toEqual({
      ok: false,
      errors: ['enregistrements en double'],
    });
  });
});
