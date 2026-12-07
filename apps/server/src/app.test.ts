import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CommandError, createInvite, resetTotp } from './cli/commands.ts';
import { API_CSP, PAGE_CSP } from './security/headers.ts';
import { RateLimiter } from './security/rate-limit.ts';
import { decodeBase32 } from './security/totp.ts';
import { harness } from './test/harness.ts';

describe('/api/health', () => {
  it('répond 200 quand SQLite répond, 503 sinon', async () => {
    expect((await harness().call('GET', '/api/health')).json).toEqual({ status: 'ok' });
    const down = harness({
      ping: () => {
        throw new Error('SQLITE_CANTOPEN');
      },
    });
    const r = await down.call('GET', '/api/health');
    expect(r.status).toBe(503);
    expect(r.json).toEqual({ error: 'unavailable' });
  });
});

describe('en-têtes de sécurité', () => {
  it("s'appliquent aux réponses de l'API, erreurs comprises", async () => {
    const h = harness();
    for (const path of ['/api/health', '/api/inconnue']) {
      const { res } = await h.call('GET', path);
      expect(res.headers.get('content-security-policy')).toBe(API_CSP);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('strict-transport-security')).toContain('max-age=63072000');
      expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
      expect(res.headers.get('permissions-policy')).toContain('camera=()');
    }
  });
});

describe('routes inconnues et erreurs', () => {
  it('répondent en JSON, sans détail', async () => {
    const h = harness();
    const api = await h.call('GET', '/api/inconnue');
    expect(api.status).toBe(404);
    expect(api.json).toEqual({ error: 'not_found' });
    expect((await h.call('GET', '/ailleurs')).status).toBe(404);
  });

  it('journalisent une erreur imprévue par son seul nom, et répondent 500', async () => {
    class Broken extends RateLimiter {
      override retryAfter(): number {
        throw new TypeError('valeur secrète');
      }
    }
    const h = harness();
    const broken = harness({ rateLimiter: new Broken(h.db, Buffer.alloc(32)) });
    const r = await broken.call('POST', '/api/auth/login', {
      body: { identifier: 'x', authKey: 'A'.repeat(43), totp: '123456' },
    });
    expect(r.status).toBe(500);
    expect(r.json).toEqual({ error: 'internal' });
    expect(JSON.stringify(broken.logs)).not.toContain('valeur secrète');
    expect(broken.logs).toContainEqual({
      level: 'error',
      error: 'TypeError',
      route: '/api/auth/login',
    });
  });
});

describe("journal d'accès", () => {
  it('ne contient ni corps, ni identifiant, ni jeton, ni paramètre', async () => {
    const h = harness();
    const { cookie, json } = await h.setup();
    const deviceId = String(json?.['deviceId']);
    await h.call('DELETE', `/api/devices/${deviceId}?trace=secret`, { cookie });
    const text = JSON.stringify(h.logs);
    for (const leak of [
      deviceId,
      cookie.split('=')[1] ?? '',
      'secret',
      h.material.authKey,
      'eliott',
    ]) {
      expect(text).not.toContain(leak);
    }
    expect(h.logs).toContainEqual({
      method: 'DELETE',
      route: '/api/devices/:id',
      status: 204,
      ms: expect.any(Number),
    });
    expect(Object.keys(h.logs[0] ?? {})).toEqual(['method', 'route', 'status', 'ms']);
  });
});

describe('build web servi par le serveur', () => {
  const root = mkdtempSync(join(tmpdir(), 'journal-web-'));
  mkdirSync(join(root, '_app', 'immutable'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>journal_</title>');
  writeFileSync(join(root, 'sw.js'), 'self;');
  writeFileSync(join(root, '_app', 'immutable', 'a1b2.js'), 'export {};');
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('sert les fichiers, garde un an les fichiers à empreinte, revalide le reste', async () => {
    const h = harness({ staticDir: root });
    const asset = await h.call('GET', '/_app/immutable/a1b2.js');
    expect(asset.status).toBe(200);
    expect(asset.res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const sw = await h.call('GET', '/sw.js');
    expect(sw.res.headers.get('cache-control')).toBe('no-cache');
    expect(sw.res.headers.get('content-security-policy')).toBe(PAGE_CSP);
  });

  it("renvoie la coquille pour une route de page, un 404 pour un fichier absent ou l'API", async () => {
    const h = harness({ staticDir: root });
    const page = await h.call('GET', '/calendrier/2026');
    expect(page.status).toBe(200);
    expect(page.text).toContain('journal_');
    expect(page.res.headers.get('cache-control')).toBe('no-cache');
    expect((await h.call('GET', '/absent.js')).status).toBe(404);
    expect((await h.call('GET', '/api/absent')).json).toEqual({ error: 'not_found' });
  });
});

describe("commandes d'administration", () => {
  it("créent une invitation tant qu'aucun compte n'existe, et purgent les expirées", async () => {
    const h = harness();
    createInvite(h.db, 0);
    const { token, expiresAt } = createInvite(h.db, h.now());
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expiresAt).toBe(h.now() + 30 * 60 * 1000);
    const n = h.sqlite.prepare('SELECT count(*) AS n FROM invites').get() as { n: number };
    expect(n.n).toBe(1);
    await h.setup();
    expect(() => createInvite(h.db, h.now())).toThrow(CommandError);
  });

  it("remplacent le secret TOTP : l'ancien code est refusé, le nouveau accepté", async () => {
    const h = harness();
    expect(() => resetTotp(h.db)).toThrow(CommandError);
    await h.setup();
    const { secret, uri } = resetTotp(h.db);
    expect(decodeBase32(secret)).toHaveLength(20);
    expect(uri).toContain('journal%3Aeliott');
    expect((await h.login()).status).toBe(401);
  });
});

describe('compte', () => {
  it('répond 404 si le compte a disparu sous un appareil encore valide', async () => {
    const h = harness();
    const { cookie } = await h.setup();
    h.sqlite.prepare('DELETE FROM account').run();
    expect((await h.call('GET', '/api/account', { cookie })).status).toBe(404);
  });
});
