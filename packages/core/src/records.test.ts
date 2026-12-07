import { describe, expect, it } from 'vitest';
import { utf8 } from './crypto/bytes.ts';
import { seal } from './crypto/envelope.ts';
import { generateDataKey, importDataKeys } from './crypto/keys.ts';
import { formatHlc } from './hlc.ts';
import { DEFAULT_SETTINGS, hlcSchema, openRecord, RecordError, sealRecord } from './records.ts';

const DEVICE = '0b0e9f3c-1d2a-4c5e-8f60-7a1b2c3d4e5f';
const FIELD = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b';
const HLC = formatHlc({ millis: 1_796_000_000_000, counter: 0, deviceId: DEVICE });
const meta = <T extends string>(type: T, deleted = false) =>
  ({ type, id: 'opaque', hlc: HLC, deleted, deviceId: DEVICE }) as const;

async function keys() {
  const k = await importDataKeys(generateDataKey(), 1);
  return { k, ring: () => k };
}

describe('enregistrements', () => {
  it('chiffrent et relisent chaque type de contenu', async () => {
    const { k, ring } = await keys();
    const cell = { date: '2026-12-07', fieldId: FIELD, value: 4 };
    expect(await openRecord(ring, meta('cell'), await sealRecord(k, meta('cell'), cell))).toEqual(
      cell,
    );
    expect(
      await openRecord(
        ring,
        meta('settings'),
        await sealRecord(k, meta('settings'), DEFAULT_SETTINGS),
      ),
    ).toEqual(DEFAULT_SETTINGS);
    const name = { deviceId: DEVICE, name: 'Samsung S26' };
    expect(
      await openRecord(ring, meta('device_name'), await sealRecord(k, meta('device_name'), name)),
    ).toEqual(name);
    const resolution = { recordId: 'opaque', hlc: HLC };
    expect(
      await openRecord(
        ring,
        meta('conflict_resolution'),
        await sealRecord(k, meta('conflict_resolution'), resolution),
      ),
    ).toEqual(resolution);
  });

  it('chiffrent une suppression vide et la relisent comme null', async () => {
    const { k, ring } = await keys();
    const env = await sealRecord(k, meta('cell', true), null);
    expect(await openRecord(ring, meta('cell', true), env)).toBeNull();
  });

  it("refusent une suppression avec contenu, ou un contenu vide qui n'est pas une suppression", async () => {
    const { k } = await keys();
    await expect(sealRecord(k, meta('cell'), null)).rejects.toThrow(RecordError);
    await expect(
      sealRecord(k, meta('cell', true), { date: '2026-12-07', fieldId: FIELD, value: 1 }),
    ).rejects.toThrow(RecordError);
  });

  it('refusent de chiffrer un contenu invalide (cellule vide : tombstone attendue)', async () => {
    const { k } = await keys();
    await expect(
      // Contenu volontairement invalide : contourne le typage pour atteindre la validation.
      sealRecord(k, meta('cell'), { date: '2026-12-07', fieldId: FIELD, value: null } as never),
    ).rejects.toThrow(RecordError);
    await expect(
      sealRecord(k, meta('settings'), { ...DEFAULT_SETTINGS, rollover: '25:00' }),
    ).rejects.toThrow(RecordError);
  });

  it('refusent à la lecture un contenu illisible, invalide, ou une suppression non vide', async () => {
    const { k, ring } = await keys();
    const garbage = await seal(k, meta('cell'), utf8('pas du JSON'));
    await expect(openRecord(ring, meta('cell'), garbage)).rejects.toThrow(/illisible/);
    const wrongShape = await seal(k, meta('cell'), utf8('{"date":"2026-02-30"}'));
    await expect(openRecord(ring, meta('cell'), wrongShape)).rejects.toThrow(/invalide/);
    const fakeTombstone = await seal(k, meta('cell', true), utf8('{}'));
    await expect(openRecord(ring, meta('cell', true), fakeTombstone)).rejects.toThrow(
      /suppression avec contenu/,
    );
  });

  it('valident une horloge sérialisée', () => {
    expect(hlcSchema.safeParse(HLC).success).toBe(true);
    expect(hlcSchema.safeParse('hier').success).toBe(false);
  });
});
