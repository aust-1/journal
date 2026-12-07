import { randomBytes } from 'node:crypto';
import { decodeBase32, DEFAULT_KDF, formatHlc, newTotpSecret } from '@journal/core';
import { createInvite } from '../cli/commands.ts';
import { createApp } from '../app.ts';
import type { Deps } from '../context.ts';
import { openDatabase } from '../db/open.ts';
import { RateLimiter } from '../security/rate-limit.ts';
import { hotp, totpStep } from '../security/totp.ts';

// Banc d'essai : l'application complète sur une base SQLite en mémoire, une horloge réglable
// et un journal capturé. Les requêtes passent par `app.request`, sans réseau.

export const b64 = (n: number): string => randomBytes(n).toString('base64url');
export const wrapped = () => ({ v: 1, nonce: b64(12), ct: b64(48) });
export const envelope = (size = 272) => ({ v: 1, kid: 1, nonce: b64(12), ct: b64(size) });

export const NATIVE = 'https://localhost';
export const START = Date.UTC(2026, 11, 7, 9, 0, 0);

export interface Call {
  readonly body?: unknown;
  readonly cookie?: string;
  readonly bearer?: string;
  readonly origin?: string;
  readonly headers?: Record<string, string>;
  /** Sans l'en-tête anti-CSRF `X-Journal: 1` (posé par défaut hors GET). */
  readonly noCsrf?: boolean;
  /** IP transmise par le proxy ; null : aucun en-tête `X-Forwarded-For`. */
  readonly ip?: string | null;
}

export function harness(overrides: Partial<Deps> = {}) {
  const { db, sqlite } = openDatabase(':memory:');
  let now = START;
  const logs: Record<string, string | number>[] = [];
  const secret = Buffer.from('s'.repeat(32));
  const deps: Deps = {
    db,
    ping: () => sqlite.prepare('SELECT 1').get(),
    secret,
    now: () => now,
    // Argon2id au plus bas : les tests vérifient le protocole, pas le coût.
    argon2: { memoryCost: 256, timeCost: 1 },
    rateLimiter: new RateLimiter(db, secret),
    staticDir: undefined,
    log: (entry) => logs.push(entry),
    ...overrides,
  };
  const app = createApp(deps);

  async function call(method: string, path: string, opts: Call = {}) {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET' && !opts.noCsrf) headers['x-journal'] = '1';
    if (opts.cookie !== undefined) headers['cookie'] = opts.cookie;
    if (opts.bearer !== undefined) headers['authorization'] = `Bearer ${opts.bearer}`;
    if (opts.origin !== undefined) headers['origin'] = opts.origin;
    if (opts.ip !== null) headers['x-forwarded-for'] = opts.ip ?? '203.0.113.7';
    const init: RequestInit = { method, headers };
    if (opts.body !== undefined) {
      init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    }
    const res = await app.request(path, init);
    const text = await res.text();
    const json = text.startsWith('{') ? (JSON.parse(text) as Record<string, unknown>) : null;
    return { res, status: res.status, json, text };
  }

  const totpSecret = newTotpSecret();
  const code = (offsetSteps = 0): string =>
    hotp(decodeBase32(totpSecret) ?? new Uint8Array(0), totpStep(now) + offsetSteps);

  /** Avance l'horloge (un pas TOTP par défaut : le code précédent est alors consommé). */
  const advance = (ms = 30_000): void => {
    now += ms;
  };

  const material = {
    identifier: 'Eliott',
    authKey: b64(32),
    recoveryAuthKey: b64(32),
    salt: b64(16),
    kdf: DEFAULT_KDF,
    wrappedPassword: wrapped(),
    wrappedRecovery: wrapped(),
  };

  /** Crée le compte (invitation + setup) et renvoie le cookie du premier appareil. */
  async function setup(opts: Call = {}) {
    const { token } = createInvite(db, now);
    const r = await call('POST', '/api/auth/setup', {
      ...opts,
      body: { ...material, invite: token, totpSecret, totp: code() },
    });
    advance();
    return { ...r, cookie: cookieFrom(r.res) };
  }

  async function login(opts: Call = {}, authKey = material.authKey) {
    const r = await call('POST', '/api/auth/login', {
      ...opts,
      body: { identifier: material.identifier, authKey, totp: code() },
    });
    advance();
    return { ...r, cookie: cookieFrom(r.res) };
  }

  const hlc = (deviceId: string, millis = now, counter = 0): string =>
    formatHlc({ millis, counter, deviceId });

  /** Jeton d'initialisation, comme `create-invite`. */
  const invite = (): string => createInvite(db, now).token;

  return {
    app,
    db,
    invite,
    sqlite,
    deps,
    logs,
    call,
    code,
    advance,
    material,
    totpSecret,
    setup,
    login,
    hlc,
    now: () => now,
  };
}

/** Valeur à renvoyer dans l'en-tête `Cookie`, extraite de `Set-Cookie`. */
export function cookieFrom(res: Response): string {
  const set = res.headers.get('set-cookie') ?? '';
  return set.split(';')[0] ?? '';
}
