import { argon2id as nobleArgon2id } from '@noble/hashes/argon2.js';
import { describe, expect, it } from 'vitest';
import { argon2id } from './argon2id.ts';
import {
  concatBytes,
  EncodingError,
  encodeParts,
  fromBase64Url,
  fromUtf8,
  randomBytes,
  toBase64Url,
  utf8,
} from './bytes.ts';
import {
  DEFAULT_KDF,
  deriveMasterKey,
  hkdf,
  hkdfBytes,
  KdfError,
  kdfParamsSchema,
  type KdfParams,
} from './kdf.ts';
import { hmac } from './keys.ts';
import { bucketSize, pad, PaddingError, unpad } from './padding.ts';

const hex = (s: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array((s.match(/../g) ?? []).map((b) => Number.parseInt(b, 16)));
const toHex = (b: Uint8Array): string =>
  [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const range = (from: number, to: number): Uint8Array<ArrayBuffer> =>
  new Uint8Array(Array.from({ length: to - from + 1 }, (_, i) => from + i));

const FAST: KdfParams = { alg: 'argon2id', v: 1, mKib: 19_456, t: 2, p: 1 };

describe('bytes', () => {
  it('fait un aller-retour UTF-8 et refuse un UTF-8 invalide', () => {
    expect(fromUtf8(utf8('Journal · 16:42 ✓'))).toBe('Journal · 16:42 ✓');
    expect(() => fromUtf8(new Uint8Array([0xc3, 0x28]))).toThrow(EncodingError);
  });

  it('encode en base64url sans bourrage, et retour', () => {
    expect(toBase64Url(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
    expect(toBase64Url(utf8('f'))).toBe('Zg');
    for (const n of [0, 1, 2, 3, 31, 32]) {
      const b = randomBytes(n);
      expect(fromBase64Url(toBase64Url(b))).toEqual(b);
    }
  });

  it.each([
    ['bourrage', 'Zg=='],
    ['alphabet base64 standard', '+/8'],
    ['longueur impossible', 'Zg0Zg'],
    ['bits de fin non nuls (forme non canonique)', 'Zh'],
  ])('refuse un base64url invalide (%s)', (_, s) => {
    expect(() => fromBase64Url(s)).toThrow(EncodingError);
  });

  it('concatène', () => {
    expect(concatBytes(new Uint8Array([1]), new Uint8Array(0), new Uint8Array([2, 3]))).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it('encode des listes sans ambiguïté', () => {
    expect(encodeParts(['ab', 'c'])).not.toEqual(encodeParts(['a', 'bc']));
    expect(encodeParts(['a|b'])).not.toEqual(encodeParts(['a', 'b']));
    expect(toHex(encodeParts(['é', '']))).toBe('00000002c3a900000000');
  });
});

describe('HKDF-SHA-256 (RFC 5869, annexe A)', () => {
  it('cas 1 : basique', async () => {
    const okm = await hkdf(hex('0b'.repeat(22)), range(0x00, 0x0c), range(0xf0, 0xf9), 42);
    expect(toHex(okm)).toBe(
      '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
    );
  });

  it('cas 2 : entrées longues', async () => {
    const okm = await hkdf(range(0x00, 0x4f), range(0x60, 0xaf), range(0xb0, 0xff), 82);
    expect(toHex(okm)).toBe(
      'b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c' +
        '59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71' +
        'cc30c58179ec3e87c14c01d5c1f3434f1d87',
    );
  });

  it('cas 3 : sel et info vides (la forme utilisée pour les sous-clés)', async () => {
    const okm = await hkdf(hex('0b'.repeat(22)), new Uint8Array(0), new Uint8Array(0), 42);
    expect(toHex(okm)).toBe(
      '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8',
    );
  });

  it('hkdfBytes = HKDF à sel vide, et sépare les usages', async () => {
    const ikm = randomBytes(32);
    expect(await hkdfBytes(ikm, 'journal/v1/auth')).toEqual(
      await hkdf(ikm, new Uint8Array(0), utf8('journal/v1/auth'), 32),
    );
    expect(await hkdfBytes(ikm, 'journal/v1/auth')).not.toEqual(
      await hkdfBytes(ikm, 'journal/v1/wrap'),
    );
    await expect(hkdfBytes(randomBytes(16), 'x')).rejects.toThrow(KdfError);
  });
});

describe('HMAC-SHA-256 (RFC 4231)', () => {
  const key = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
    crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

  it('cas 1', async () => {
    const mac = await hmac(await key(hex('0b'.repeat(20))), utf8('Hi There'));
    expect(toHex(mac)).toBe('b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
  });

  it('cas 2', async () => {
    const mac = await hmac(await key(utf8('Jefe')), utf8('what do ya want for nothing?'));
    expect(toHex(mac)).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  });
});

describe('Argon2id', () => {
  it('la référence indépendante (@noble/hashes) reproduit le vecteur de la RFC 9106 (§5.3)', () => {
    const tag = nobleArgon2id(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2), {
      t: 3,
      m: 32,
      p: 4,
      dkLen: 32,
      key: new Uint8Array(8).fill(3),
      personalization: new Uint8Array(12).fill(4),
    });
    expect(toHex(tag)).toBe('0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
  });

  it('libsodium donne exactement la sortie de la référence (p = 1, sans secret)', async () => {
    const cases = [
      { pw: 'mot de passe', salt: new Uint8Array(16), params: FAST },
      { pw: 'é∂ 🐢', salt: range(1, 16), params: { ...FAST, t: 3 } },
    ];
    for (const c of cases) {
      const ours = await argon2id(utf8(c.pw), c.salt, c.params);
      const ref = nobleArgon2id(utf8(c.pw), c.salt, { t: c.params.t, m: c.params.mKib, p: 1 });
      expect(toHex(ours)).toBe(toHex(ref));
    }
  });

  it('normalise le mot de passe en NFKC avant dérivation', async () => {
    const salt = randomBytes(16);
    const composed = await deriveMasterKey(argon2id, 'café', salt, FAST);
    const decomposed = await deriveMasterKey(argon2id, 'café', salt, FAST);
    expect(composed).toEqual(decomposed);
    expect(composed).toHaveLength(32);
  });

  it('refuse un sel de mauvaise taille, des paramètres hors bornes, une sortie tronquée', async () => {
    await expect(deriveMasterKey(argon2id, 'x', randomBytes(8), FAST)).rejects.toThrow(KdfError);
    await expect(
      deriveMasterKey(argon2id, 'x', randomBytes(16), { ...FAST, mKib: 1024 }),
    ).rejects.toThrow();
    const short = (): Promise<Uint8Array<ArrayBuffer>> => Promise.resolve(new Uint8Array(16));
    await expect(deriveMasterKey(short, 'x', randomBytes(16), FAST)).rejects.toThrow(KdfError);
  });

  it('a des paramètres par défaut valides (64 Mio, 3 passes, 1 fil)', () => {
    expect(kdfParamsSchema.parse(DEFAULT_KDF)).toEqual(DEFAULT_KDF);
    expect(kdfParamsSchema.safeParse({ ...DEFAULT_KDF, p: 2 }).success).toBe(false);
    expect(kdfParamsSchema.safeParse({ ...DEFAULT_KDF, v: 2 }).success).toBe(false);
  });
});

describe('bourrage', () => {
  it('suit les paliers 256 o, puissances de 2 jusqu à 16 Kio, puis multiples de 16 Kio', () => {
    expect(bucketSize(0)).toBe(256);
    expect(bucketSize(252)).toBe(256);
    expect(bucketSize(253)).toBe(512);
    expect(bucketSize(16_380)).toBe(16_384);
    expect(bucketSize(16_381)).toBe(32_768);
    expect(bucketSize(40_000)).toBe(49_152);
  });

  it('rend indiscernables un booléen et un journal court', () => {
    expect(pad(utf8('true'))).toHaveLength(pad(utf8('Couru 5 km, bien dormi.')).length);
  });

  it('fait un aller-retour exact', () => {
    for (const n of [0, 1, 252, 253, 20_000]) {
      const content = randomBytes(n);
      expect(unpad(pad(content))).toEqual(content);
    }
  });

  it('refuse une taille hors palier, une longueur incohérente, un bourrage non nul', () => {
    expect(() => unpad(new Uint8Array(100))).toThrow(PaddingError);
    const tooLong = pad(utf8('abc'));
    new DataView(tooLong.buffer).setUint32(0, 300);
    expect(() => unpad(tooLong)).toThrow(PaddingError);
    const wrongBucket = pad(randomBytes(300));
    new DataView(wrongBucket.buffer).setUint32(0, 10);
    expect(() => unpad(wrongBucket)).toThrow(PaddingError);
    const dirty = pad(utf8('abc'));
    dirty[200] = 1;
    expect(() => unpad(dirty)).toThrow(PaddingError);
  });
});
