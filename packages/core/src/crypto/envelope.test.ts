import { describe, expect, it } from 'vitest';
import { formatHlc } from '../hlc.ts';
import { fromBase64Url, randomBytes, toBase64Url, utf8 } from './bytes.ts';
import {
  type Envelope,
  EnvelopeError,
  envelopeSchema,
  open,
  type RecordMeta,
  seal,
} from './envelope.ts';
import { cellId, type DataKeys, generateDataKey, importDataKeys, settingsId } from './keys.ts';

const DEVICE = '0b0e9f3c-1d2a-4c5e-8f60-7a1b2c3d4e5f';
const OTHER_DEVICE = '1c1f0a4d-2e3b-4d6f-9a71-8b2c3d4e5f60';
const FIELD = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b';
const OTHER_FIELD = '4a3c9d2f-6b5e-4f70-9b8c-0d1e2f3a4b5c';
const hlc = (ms: number, device = DEVICE): string =>
  formatHlc({ millis: 1_796_000_000_000 + ms, counter: 0, deviceId: device });

async function setup(): Promise<{ keys: DataKeys; meta: RecordMeta; env: Envelope }> {
  const keys = await importDataKeys(generateDataKey(), 1);
  const meta: RecordMeta = {
    type: 'cell',
    id: await cellId(keys, '2026-12-07', FIELD),
    hlc: hlc(0),
    deleted: false,
    deviceId: DEVICE,
  };
  return { keys, meta, env: await seal(keys, meta, utf8('{"value":4}')) };
}

const ring =
  (...keys: DataKeys[]) =>
  (kid: number): DataKeys | undefined =>
    keys.find((k) => k.kid === kid);

describe('enveloppes', () => {
  it('font un aller-retour et respectent le format { v, kid, nonce, ct }', async () => {
    const { keys, meta, env } = await setup();
    expect(envelopeSchema.safeParse(env).success).toBe(true);
    expect(env).toMatchObject({ v: 1, kid: 1 });
    expect(fromBase64Url(env.nonce)).toHaveLength(12);
    expect(new TextDecoder().decode(await open(ring(keys), meta, env))).toBe('{"value":4}');
  });

  it('utilisent un nonce neuf à chaque chiffrement', async () => {
    const { keys, meta } = await setup();
    const a = await seal(keys, meta, utf8('x'));
    const b = await seal(keys, meta, utf8('x'));
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.ct).not.toBe(b.ct);
  });

  it('chiffrent une tombstone (suppression authentifiée)', async () => {
    const { keys, meta } = await setup();
    const del = { ...meta, deleted: true, hlc: hlc(10) };
    const env = await seal(keys, del, new Uint8Array(0));
    expect(await open(ring(keys), del, env)).toEqual(new Uint8Array(0));
  });

  describe('refusent toute altération', () => {
    const flip = (b64: string, index: number): string => {
      const bytes = fromBase64Url(b64);
      bytes[index] = (bytes[index] ?? 0) ^ 1;
      return toBase64Url(bytes);
    };

    it('du chiffré, du tag ou du nonce', async () => {
      const { keys, meta, env } = await setup();
      const ctLength = fromBase64Url(env.ct).length;
      for (const altered of [
        { ...env, ct: flip(env.ct, 0) },
        { ...env, ct: flip(env.ct, ctLength - 1) },
        { ...env, nonce: flip(env.nonce, 0) },
      ]) {
        await expect(open(ring(keys), meta, altered)).rejects.toThrow(EnvelopeError);
      }
    });

    it.each<[string, (m: RecordMeta) => RecordMeta]>([
      ['déplacée sur un autre identifiant', (m) => ({ ...m, id: 'AAAAAAAAAAAAAAAAAAAAAA' })],
      ['recollée sur une horloge plus récente', (m) => ({ ...m, hlc: hlc(99_999) })],
      ['changée de type', (m) => ({ ...m, type: 'field' })],
      ['drapeau de suppression basculé', (m) => ({ ...m, deleted: true })],
      ['attribuée à un autre appareil', (m) => ({ ...m, deviceId: OTHER_DEVICE })],
    ])('%s', async (_, change) => {
      const { keys, meta, env } = await setup();
      await expect(open(ring(keys), change(meta), env)).rejects.toThrow(EnvelopeError);
    });

    it('version ou génération de clé modifiée', async () => {
      const { keys, meta, env } = await setup();
      const k2 = await importDataKeys(generateDataKey(), 2);
      await expect(open(ring(keys, k2), meta, { ...env, kid: 2 })).rejects.toThrow(EnvelopeError);
      await expect(open(ring(keys), meta, { ...env, v: 2 } as unknown as Envelope)).rejects.toThrow(
        EnvelopeError,
      );
    });
  });

  it('refusent une génération de clé inconnue', async () => {
    const { meta, env } = await setup();
    await expect(open(ring(), meta, env)).rejects.toThrow(/génération de clé inconnue/);
  });

  it('refusent une autre clé de données', async () => {
    const { meta, env } = await setup();
    const other = await importDataKeys(generateDataKey(), 1);
    await expect(open(ring(other), meta, env)).rejects.toThrow(EnvelopeError);
  });

  it('valident leur format avant tout déchiffrement', () => {
    const ok = (e: unknown): boolean => envelopeSchema.safeParse(e).success;
    const good = {
      v: 1,
      kid: 1,
      nonce: toBase64Url(randomBytes(12)),
      ct: toBase64Url(randomBytes(272)),
    };
    expect(ok(good)).toBe(true);
    expect(ok({ ...good, nonce: toBase64Url(randomBytes(16)) })).toBe(false);
    expect(ok({ ...good, ct: toBase64Url(randomBytes(100)) })).toBe(false);
    expect(ok({ ...good, kid: 0 })).toBe(false);
    expect(ok({ ...good, extra: 1 })).toBe(false);
  });
});

describe('identifiants opaques', () => {
  it('sont déterministes, de 128 bits, et propres à chaque couple (date, champ)', async () => {
    const keys = await importDataKeys(generateDataKey(), 1);
    const a = await cellId(keys, '2026-12-07', FIELD);
    expect(await cellId(keys, '2026-12-07', FIELD)).toBe(a);
    expect(fromBase64Url(a)).toHaveLength(16);
    expect(await cellId(keys, '2026-12-08', FIELD)).not.toBe(a);
    expect(await cellId(keys, '2026-12-07', OTHER_FIELD)).not.toBe(a);
    expect(await settingsId(keys)).not.toBe(a);
  });

  it('diffèrent d un compte à l autre : le serveur ne peut rien deviner', async () => {
    const k1 = await importDataKeys(generateDataKey(), 1);
    const k2 = await importDataKeys(generateDataKey(), 1);
    expect(await cellId(k1, '2026-12-07', FIELD)).not.toBe(await cellId(k2, '2026-12-07', FIELD));
  });

  it('ne laissent fuir ni la date ni le champ', async () => {
    const keys = await importDataKeys(generateDataKey(), 1);
    const id = await cellId(keys, '2026-12-07', FIELD);
    expect(id).not.toContain('2026');
    expect(id).not.toContain(FIELD.slice(0, 8));
  });
});
