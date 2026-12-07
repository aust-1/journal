import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../config.ts';
import { openDatabase } from '../db/open.ts';
import { checkTotp } from './credentials.ts';
import {
  BASE_DELAY_MS,
  delayAfter,
  FORGET_AFTER_MS,
  FREE_FAILURES,
  MAX_DELAY_MS,
  RateLimiter,
} from './rate-limit.ts';
import { hashToken, newToken, safeEqual, TOKEN_PATTERN } from './tokens.ts';
import {
  decodeBase32,
  encodeBase32,
  hotp,
  newTotpSecret,
  otpauthUri,
  totpStep,
  verifyTotp,
} from './totp.ts';

describe('TOTP (RFC 6238, annexe B, SHA-1)', () => {
  const secret = Buffer.from('12345678901234567890', 'ascii');

  it.each([
    [59, '94287082'],
    [1_111_111_109, '07081804'],
    [1_111_111_111, '14050471'],
    [1_234_567_890, '89005924'],
    [2_000_000_000, '69279037'],
    [20_000_000_000, '65353130'],
  ])('à t = %i s, le code à 8 chiffres est %s', (seconds, expected) => {
    expect(hotp(secret, totpStep(seconds * 1000), 8)).toBe(expected);
  });

  it('accepte le pas courant et ses voisins, refuse au-delà', () => {
    const now = 1_234_567_890_000;
    const step = totpStep(now);
    for (const delta of [-1, 0, 1]) {
      expect(verifyTotp(secret, hotp(secret, step + delta), now, 0)).toBe(step + delta);
    }
    expect(verifyTotp(secret, hotp(secret, step + 2), now, 0)).toBeNull();
    expect(verifyTotp(secret, hotp(secret, step - 2), now, 0)).toBeNull();
  });

  it('refuse un code déjà utilisé (pas ≤ dernier pas accepté) et un code mal formé', () => {
    const now = 1_234_567_890_000;
    const step = totpStep(now);
    expect(verifyTotp(secret, hotp(secret, step), now, step)).toBeNull();
    expect(verifyTotp(secret, hotp(secret, step + 1), now, step)).toBe(step + 1);
    expect(verifyTotp(secret, '12345', now, 0)).toBeNull();
    expect(verifyTotp(secret, '12a456', now, 0)).toBeNull();
  });

  it('encode et décode le base32 (RFC 4648), casse et espaces ignorés', () => {
    expect(encodeBase32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(decodeBase32('mzxw 6ytb oi')?.toString()).toBe('foobar');
    expect(decodeBase32('')).toBeNull();
    expect(decodeBase32('MZXW1')).toBeNull();
    const fresh = newTotpSecret();
    expect(decodeBase32(fresh)).toHaveLength(20);
  });

  it('vérifie un code contre un secret stocké, et refuse un secret corrompu', () => {
    const stored = encodeBase32(secret);
    const now = 59_000;
    expect(checkTotp(stored, hotp(secret, totpStep(now)), now, 0)).toBe(totpStep(now));
    expect(checkTotp('!!', '000000', now, 0)).toBeNull();
  });

  it("construit une URI otpauth sans autre donnée que l'identifiant", () => {
    expect(otpauthUri('ABC', 'moi même')).toBe(
      'otpauth://totp/journal%3Amoi%20m%C3%AAme?secret=ABC&issuer=journal&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('jetons', () => {
  it('sont aléatoires, de forme fixe, et gardés sous forme hachée', () => {
    const a = newToken();
    expect(a).toMatch(TOKEN_PATTERN);
    expect(newToken()).not.toBe(a);
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(a)).not.toContain(a);
  });

  it('se comparent en temps constant', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('limitation de débit', () => {
  const make = () => {
    const { db, sqlite } = openDatabase(':memory:');
    return { sqlite, limiter: new RateLimiter(db, Buffer.from('k'.repeat(32))) };
  };
  const who = { ip: '203.0.113.7', identifier: 'eliott' };

  it("laisse 5 échecs libres, puis double l'attente jusqu'à 1 h", () => {
    expect(delayAfter(FREE_FAILURES - 1)).toBe(0);
    expect(delayAfter(FREE_FAILURES)).toBe(BASE_DELAY_MS);
    expect(delayAfter(FREE_FAILURES + 1)).toBe(2 * BASE_DELAY_MS);
    expect(delayAfter(FREE_FAILURES + 20)).toBe(MAX_DELAY_MS);
  });

  it('compte par IP et par identifiant, sous un HMAC, et repart de zéro après un succès', () => {
    const { sqlite, limiter } = make();
    const t = 1_000_000;
    for (let i = 0; i < FREE_FAILURES; i++) limiter.failure(who, t);
    expect(limiter.retryAfter(who, t)).toBe(BASE_DELAY_MS);
    // Même identifiant depuis une autre IP : bloqué aussi.
    expect(limiter.retryAfter({ ip: '198.51.100.1', identifier: 'eliott' }, t)).toBe(BASE_DELAY_MS);
    // Même IP sans identifiant (initialisation) : bloquée aussi.
    expect(limiter.retryAfter({ ip: who.ip }, t)).toBe(BASE_DELAY_MS);
    expect(limiter.retryAfter(who, t + BASE_DELAY_MS)).toBe(0);
    const stored = sqlite.prepare('SELECT key FROM auth_attempts').all() as { key: string }[];
    expect(JSON.stringify(stored)).not.toContain('eliott');
    expect(JSON.stringify(stored)).not.toContain('203.0.113.7');
    limiter.success(who);
    expect(limiter.retryAfter(who, t)).toBe(0);
  });

  it('oublie un compteur sans échec depuis 24 h', () => {
    const { sqlite, limiter } = make();
    limiter.failure(who, 0);
    limiter.failure({ ip: '198.51.100.1' }, FORGET_AFTER_MS + 1);
    const count = sqlite.prepare('SELECT count(*) AS n FROM auth_attempts').get() as {
      n: number;
    };
    expect(count.n).toBe(1);
  });
});

describe('configuration', () => {
  const secret = 'x'.repeat(32);

  it('applique les valeurs par défaut', () => {
    const config = loadConfig({ PRELOGIN_SECRET: secret });
    expect(config).toEqual({
      port: 8080,
      databasePath: '/data/journal.db',
      serverSecret: Buffer.from(secret),
      staticDir: undefined,
    });
  });

  it('lit les valeurs fournies', () => {
    const config = loadConfig({
      PRELOGIN_SECRET: secret,
      PORT: '3000',
      DATABASE_PATH: '/tmp/j.db',
      STATIC_DIR: '/app/web',
    });
    expect(config.port).toBe(3000);
    expect(config.databasePath).toBe('/tmp/j.db');
    expect(config.staticDir).toBe('/app/web');
  });

  it('refuse un secret absent ou trop court, et un port invalide', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({ PRELOGIN_SECRET: 'court' })).toThrow(/32 caractères/);
    expect(() => loadConfig({ PRELOGIN_SECRET: secret, PORT: '0' })).toThrow(ConfigError);
  });
});
