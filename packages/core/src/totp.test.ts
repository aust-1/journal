import { describe, expect, it } from 'vitest';
import {
  decodeBase32,
  encodeBase32,
  groupTotpSecret,
  newTotpSecret,
  otpauthUri,
  TOTP_SECRET_BYTES,
} from './totp.ts';

describe('base32 (RFC 4648, vecteurs § 10, sans bourrage)', () => {
  it.each([
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ])('« %s » ↔ %s', (text, encoded) => {
    expect(encodeBase32(new TextEncoder().encode(text))).toBe(encoded);
    if (encoded !== '')
      expect(new TextDecoder().decode(decodeBase32(encoded) ?? undefined)).toBe(text);
  });

  it('ignore casse et espaces, refuse le vide et les symboles hors alphabet', () => {
    expect(decodeBase32('mzxw 6ytb oi')).toEqual(new TextEncoder().encode('foobar'));
    expect(decodeBase32('')).toBeNull();
    expect(decodeBase32('MZXW1')).toBeNull();
    expect(decodeBase32('MZ=')).toBeNull();
  });

  it('fait un aller-retour sur des octets quelconques', () => {
    const bytes = crypto.getRandomValues(new Uint8Array(37));
    expect(decodeBase32(encodeBase32(bytes))).toEqual(bytes);
  });
});

describe('secret TOTP', () => {
  it('fait 20 octets aléatoires, présentés par groupes de 4', () => {
    const secret = newTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(decodeBase32(secret)).toHaveLength(TOTP_SECRET_BYTES);
    expect(newTotpSecret()).not.toBe(secret);
    expect(groupTotpSecret('ABCDEFGHIJ')).toBe('ABCD EFGH IJ');
  });

  it("construit une URI otpauth sans autre donnée que l'identifiant", () => {
    expect(otpauthUri('ABC', 'moi même')).toBe(
      'otpauth://totp/journal%3Amoi%20m%C3%AAme?secret=ABC&issuer=journal&algorithm=SHA1&digits=6&period=30',
    );
  });
});
