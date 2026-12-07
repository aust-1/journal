import { DEFAULT_KDF } from '@journal/core';
import { describe, expect, it } from 'vitest';
import { createInvite, INVITE_TTL_MS } from '../cli/commands.ts';
import { FREE_FAILURES } from '../security/rate-limit.ts';
import { b64, cookieFrom, harness, NATIVE, wrapped } from '../test/harness.ts';
import { RECOVERY_TOKEN_TTL_MS } from './auth.ts';

describe('initialisation (setup)', () => {
  it('crée le compte avec une invitation valide et pose un cookie __Host- strict', async () => {
    const h = harness();
    const r = await h.setup();
    expect(r.status).toBe(201);
    expect(r.json).toEqual({ deviceId: expect.any(String) });
    const setCookie = r.res.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/^__Host-journal=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).not.toContain('Domain');
  });

  it("disparaît (404) dès qu'un compte existe, quel que soit le jeton", async () => {
    const h = harness();
    await h.setup();
    const r = await h.call('POST', '/api/auth/setup', { body: {} });
    expect(r.status).toBe(404);
  });

  it('refuse une invitation inconnue, expirée ou déjà utilisée', async () => {
    const h = harness();
    const body = { ...h.material, totpSecret: h.totpSecret, totp: h.code() };
    const unknown = await h.call('POST', '/api/auth/setup', { body: { ...body, invite: b64(32) } });
    expect(unknown.status).toBe(403);
    expect(unknown.json).toEqual({ error: 'invalid_invite' });

    const { token } = createInvite(h.db, h.now());
    h.advance(INVITE_TTL_MS + 1);
    const expired = await h.call('POST', '/api/auth/setup', {
      body: { ...body, invite: token, totp: h.code() },
    });
    expect(expired.status).toBe(403);
  });

  it('exige un premier code TOTP valide pour le secret envoyé', async () => {
    const h = harness();
    const { token } = createInvite(h.db, h.now());
    const r = await h.call('POST', '/api/auth/setup', {
      body: { ...h.material, invite: token, totpSecret: h.totpSecret, totp: '000000' },
    });
    expect(r.status).toBe(401);
    // L'invitation n'a pas été consommée : un nouvel essai réussit.
    const again = await h.call('POST', '/api/auth/setup', {
      body: { ...h.material, invite: token, totpSecret: h.totpSecret, totp: h.code() },
    });
    expect(again.status).toBe(201);
  });

  it('refuse un corps invalide (clé de mauvaise taille, enveloppe, secret TOTP)', async () => {
    const h = harness();
    const { token } = createInvite(h.db, h.now());
    const base = { ...h.material, invite: token, totpSecret: h.totpSecret, totp: h.code() };
    for (const bad of [
      { ...base, authKey: b64(31) },
      { ...base, wrappedPassword: { ...wrapped(), ct: b64(47) } },
      { ...base, totpSecret: 'ABC' },
      { ...base, identifier: '   ' },
      { ...base, kdf: { ...DEFAULT_KDF, mKib: 1024 } },
      { ...base, extra: true },
    ]) {
      expect((await h.call('POST', '/api/auth/setup', { body: bad })).status).toBe(400);
    }
    expect((await h.call('POST', '/api/auth/setup', { body: 'pas du json' })).status).toBe(400);
  });

  it("n'accepte qu'une seule initialisation pour deux invitations simultanées", async () => {
    const h = harness();
    const a = createInvite(h.db, h.now()).token;
    const b = createInvite(h.db, h.now()).token;
    const body = { ...h.material, totpSecret: h.totpSecret, totp: h.code() };
    const results = await Promise.all([
      h.call('POST', '/api/auth/setup', { body: { ...body, invite: a } }),
      h.call('POST', '/api/auth/setup', { body: { ...body, invite: b } }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
  });

  it('temporise les invitations invalides par IP', async () => {
    const h = harness();
    const body = { ...h.material, invite: b64(32), totpSecret: h.totpSecret, totp: h.code() };
    for (let i = 0; i < FREE_FAILURES; i++) await h.call('POST', '/api/auth/setup', { body });
    expect((await h.call('POST', '/api/auth/setup', { body })).status).toBe(429);
  });

  it('émet un jeton Bearer, sans cookie, depuis la WebView Capacitor', async () => {
    const h = harness();
    const r = await h.setup({ origin: NATIVE });
    expect(r.status).toBe(201);
    expect(r.json?.['token']).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.res.headers.get('set-cookie')).toBeNull();
    expect(r.res.headers.get('access-control-allow-origin')).toBe(NATIVE);
  });
});

describe('prélogin', () => {
  it('renvoie sel et paramètres réels pour le compte, à casse et espaces près', async () => {
    const h = harness();
    await h.setup();
    const r = await h.call('POST', '/api/auth/prelogin', { body: { identifier: '  ELIOTT ' } });
    expect(r.json).toEqual({ salt: h.material.salt, kdf: DEFAULT_KDF });
  });

  it('renvoie pour un inconnu une réponse stable et de même forme', async () => {
    const h = harness();
    await h.setup();
    const a = await h.call('POST', '/api/auth/prelogin', { body: { identifier: 'inconnu' } });
    const b = await h.call('POST', '/api/auth/prelogin', { body: { identifier: 'inconnu' } });
    const c = await h.call('POST', '/api/auth/prelogin', { body: { identifier: 'autre' } });
    expect(a.json).toEqual(b.json);
    expect(a.json?.['salt']).not.toEqual(c.json?.['salt']);
    expect(Object.keys(a.json ?? {})).toEqual(['salt', 'kdf']);
    expect(String(a.json?.['salt'])).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect((await h.call('POST', '/api/auth/prelogin', { body: {} })).status).toBe(400);
  });
});

describe('connexion', () => {
  it("ouvre une session et renvoie l'enveloppe « password »", async () => {
    const h = harness();
    await h.setup();
    const r = await h.login();
    expect(r.status).toBe(200);
    expect(r.json?.['wrappedPassword']).toEqual(h.material.wrappedPassword);
    expect(r.cookie).toMatch(/^__Host-journal=/);
    const me = await h.call('GET', '/api/account', { cookie: r.cookie });
    expect(me.status).toBe(200);
    expect(me.json?.['wrappedRecovery']).toEqual(h.material.wrappedRecovery);
  });

  it("répond la même chose que l'identifiant, la clé ou le code soit faux", async () => {
    const h = harness();
    await h.setup();
    const attempts = [
      { identifier: 'inconnu', authKey: h.material.authKey, totp: h.code() },
      { identifier: h.material.identifier, authKey: b64(32), totp: h.code() },
      { identifier: h.material.identifier, authKey: h.material.authKey, totp: '000000' },
    ];
    for (const body of attempts) {
      const r = await h.call('POST', '/api/auth/login', { body });
      expect(r.status).toBe(401);
      expect(r.json).toEqual({ error: 'invalid_credentials' });
    }
  });

  it("n'accepte qu'une des deux connexions simultanées avec le même code", async () => {
    const h = harness();
    await h.setup();
    const body = { identifier: h.material.identifier, authKey: h.material.authKey, totp: h.code() };
    const results = await Promise.all([
      h.call('POST', '/api/auth/login', { body }),
      h.call('POST', '/api/auth/login', { body }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it('compte les IP absentes ou vides sous une même clé, sans planter', async () => {
    const h = harness();
    await h.setup();
    const body = { identifier: 'x', authKey: b64(32), totp: '123456' };
    for (let i = 0; i < FREE_FAILURES; i++) {
      await h.call('POST', '/api/auth/login', { body, ip: i % 2 === 0 ? null : ' ' });
    }
    expect((await h.call('POST', '/api/auth/login', { body, ip: null })).status).toBe(429);
    expect((await h.call('POST', '/api/auth/login', { body, ip: '198.51.100.9' })).status).toBe(
      429,
    );
  });

  it('refuse un code TOTP déjà utilisé', async () => {
    const h = harness();
    await h.setup();
    const body = { identifier: h.material.identifier, authKey: h.material.authKey, totp: h.code() };
    expect((await h.call('POST', '/api/auth/login', { body })).status).toBe(200);
    expect((await h.call('POST', '/api/auth/login', { body })).status).toBe(401);
  });

  it('refuse tout identifiant avant la création du compte', async () => {
    const h = harness();
    const r = await h.call('POST', '/api/auth/login', {
      body: { identifier: 'eliott', authKey: b64(32), totp: '123456' },
    });
    expect(r.status).toBe(401);
  });

  it('temporise après 5 échecs (429 + Retry-After), même avec le bon secret, puis repart', async () => {
    const h = harness();
    await h.setup();
    const wrong = { identifier: h.material.identifier, authKey: b64(32), totp: h.code() };
    for (let i = 0; i < FREE_FAILURES; i++) {
      await h.call('POST', '/api/auth/login', { body: wrong });
    }
    const blocked = await h.call('POST', '/api/auth/login', {
      body: { ...wrong, authKey: h.material.authKey },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.res.headers.get('retry-after')).toMatch(/^\d+$/);
    // Le compteur est aussi par IP : un autre identifiant depuis la même IP est bloqué.
    const other = await h.call('POST', '/api/auth/login', {
      body: { identifier: 'autre', authKey: b64(32), totp: '123456' },
    });
    expect(other.status).toBe(429);
    h.advance(60_000);
    expect((await h.login()).status).toBe(200);
    // Le succès a remis les compteurs à zéro.
    expect((await h.login({}, b64(32))).status).toBe(401);
  });

  it('refuse un corps invalide', async () => {
    const h = harness();
    expect((await h.call('POST', '/api/auth/login', { body: { identifier: 'x' } })).status).toBe(
      400,
    );
  });
});

describe('déconnexion et appareils', () => {
  it('révoque le jeton immédiatement et efface le cookie', async () => {
    const h = harness();
    const { cookie } = await h.setup();
    const r = await h.call('POST', '/api/auth/logout', { cookie });
    expect(r.status).toBe(204);
    expect(r.res.headers.get('set-cookie')).toMatch(/^__Host-journal=;.*Max-Age=0/);
    expect((await h.call('GET', '/api/account', { cookie })).status).toBe(401);
  });

  it("liste les appareils actifs et en révoque un autre, sans toucher à l'appareil courant", async () => {
    const h = harness();
    const first = await h.setup();
    const second = await h.login({ origin: NATIVE });
    const list = await h.call('GET', '/api/devices', { cookie: first.cookie });
    const devices = list.json?.['devices'] as { id: string; current: boolean; transport: string }[];
    expect(devices.map((d) => [d.transport, d.current])).toEqual([
      ['cookie', true],
      ['bearer', false],
    ]);
    const otherId = String(second.json?.['deviceId']);
    const del = await h.call('DELETE', `/api/devices/${otherId}`, { cookie: first.cookie });
    expect(del.status).toBe(204);
    expect(del.res.headers.get('set-cookie')).toBeNull();
    const token = String(second.json?.['token']);
    expect((await h.call('GET', '/api/account', { bearer: token, origin: NATIVE })).status).toBe(
      401,
    );
    expect(
      (await h.call('DELETE', `/api/devices/${otherId}`, { cookie: first.cookie })).status,
    ).toBe(404);
  });

  it("révoquer l'appareil courant équivaut à une déconnexion", async () => {
    const h = harness();
    const { cookie, json } = await h.setup();
    const r = await h.call('DELETE', `/api/devices/${String(json?.['deviceId'])}`, { cookie });
    expect(r.status).toBe(204);
    expect(r.res.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    expect((await h.call('GET', '/api/devices', { cookie })).status).toBe(401);
  });

  it('met à jour la dernière utilisation au plus une fois par minute', async () => {
    const h = harness();
    const { cookie } = await h.setup();
    const lastUsed = async () =>
      (
        (await h.call('GET', '/api/devices', { cookie })).json?.['devices'] as {
          lastUsedAt: number;
        }[]
      )[0]?.lastUsedAt;
    const created = await lastUsed();
    h.advance(10_000);
    expect(await lastUsed()).toBe(created);
    h.advance(60_000);
    expect(await lastUsed()).toBe(h.now());
  });
});

describe('transport du jeton', () => {
  it('refuse un jeton Bearer présenté en cookie, et un cookie présenté en Bearer', async () => {
    const h = harness();
    const web = await h.setup();
    const native = await h.login({ origin: NATIVE });
    const bearer = String(native.json?.['token']);
    const cookieToken = web.cookie.split('=')[1] ?? '';
    expect(
      (await h.call('GET', '/api/account', { cookie: `__Host-journal=${bearer}` })).status,
    ).toBe(401);
    expect((await h.call('GET', '/api/account', { bearer: cookieToken })).status).toBe(401);
    expect((await h.call('GET', '/api/account', { bearer, origin: NATIVE })).status).toBe(200);
  });

  it("n'accepte jamais le cookie depuis la WebView, ni un en-tête mal formé", async () => {
    const h = harness();
    const { cookie } = await h.setup();
    expect((await h.call('GET', '/api/account', { cookie, origin: NATIVE })).status).toBe(401);
    expect(
      (await h.call('GET', '/api/account', { headers: { authorization: 'Basic x' } })).status,
    ).toBe(401);
    expect((await h.call('GET', '/api/account', { bearer: 'court' })).status).toBe(401);
    expect((await h.call('GET', '/api/account', { cookie: 'journal=x' })).status).toBe(401);
    expect((await h.call('GET', '/api/account')).status).toBe(401);
  });
});

describe('CSRF et CORS', () => {
  it("exige l'en-tête X-Journal sur toute requête qui modifie", async () => {
    const h = harness();
    const { cookie } = await h.setup();
    const r = await h.call('POST', '/api/auth/logout', { cookie, noCsrf: true });
    expect(r.status).toBe(403);
    expect((await h.call('GET', '/api/account', { cookie })).status).toBe(200);
  });

  it("n'admet en pré-vol que les origines de la WebView, à l'identique", async () => {
    const h = harness();
    const ok = await h.call('OPTIONS', '/api/sync', { origin: NATIVE, noCsrf: true });
    expect(ok.status).toBe(204);
    expect(ok.res.headers.get('access-control-allow-origin')).toBe(NATIVE);
    expect(ok.res.headers.get('access-control-allow-headers')).toContain('x-journal');
    expect(ok.res.headers.get('access-control-allow-credentials')).toBeNull();
    for (const origin of ['https://evil.example', 'http://localhost', 'null']) {
      const r = await h.call('OPTIONS', '/api/sync', { origin, noCsrf: true });
      expect(r.status).toBe(403);
      expect(r.res.headers.get('access-control-allow-origin')).toBeNull();
    }
    const plain = await h.call('GET', '/api/health', { origin: 'https://evil.example' });
    expect(plain.res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('récupération', () => {
  async function start(
    h: ReturnType<typeof harness>,
    recoveryAuthKey = h.material.recoveryAuthKey,
  ) {
    const r = await h.call('POST', '/api/auth/recover/start', {
      body: { identifier: h.material.identifier, recoveryAuthKey, totp: h.code() },
    });
    h.advance();
    return r;
  }
  const finishBody = (token: string) => ({
    recoveryToken: token,
    salt: b64(16),
    kdf: DEFAULT_KDF,
    authKey: b64(32),
    wrappedPassword: wrapped(),
  });

  it('remplace le mot de passe et révoque tous les appareils existants', async () => {
    const h = harness();
    const { cookie } = await h.setup();
    const s = await start(h);
    expect(s.status).toBe(200);
    expect(s.json?.['wrappedRecovery']).toEqual(h.material.wrappedRecovery);
    const body = finishBody(String(s.json?.['recoveryToken']));
    const f = await h.call('POST', '/api/auth/recover/finish', { body });
    expect(f.status).toBe(200);
    expect((await h.call('GET', '/api/account', { cookie })).status).toBe(401);
    const fresh = cookieFrom(f.res);
    const account = await h.call('GET', '/api/account', { cookie: fresh });
    expect(account.json?.['salt']).toBe(body.salt);
    // Nouvelle clé acceptée, ancienne refusée.
    expect((await h.login({}, h.material.authKey)).status).toBe(401);
    expect((await h.login({}, body.authKey)).status).toBe(200);
    // Jeton à usage unique.
    expect((await h.call('POST', '/api/auth/recover/finish', { body })).status).toBe(401);
  });

  it('refuse une mauvaise clé de récupération, la clé de mot de passe, un jeton expiré', async () => {
    const h = harness();
    await h.setup();
    expect((await start(h, b64(32))).status).toBe(401);
    expect((await start(h, h.material.authKey)).status).toBe(401);
    const s = await start(h);
    h.advance(RECOVERY_TOKEN_TTL_MS);
    const late = await h.call('POST', '/api/auth/recover/finish', {
      body: finishBody(String(s.json?.['recoveryToken'])),
    });
    expect(late.status).toBe(401);
    expect(late.json).toEqual({ error: 'invalid_token' });
  });

  it('valide les corps et temporise les jetons invalides', async () => {
    const h = harness();
    await h.setup();
    expect((await h.call('POST', '/api/auth/recover/start', { body: {} })).status).toBe(400);
    expect((await h.call('POST', '/api/auth/recover/finish', { body: {} })).status).toBe(400);
    for (let i = 0; i < FREE_FAILURES; i++) {
      await h.call('POST', '/api/auth/recover/finish', { body: finishBody(b64(32)) });
    }
    const r = await h.call('POST', '/api/auth/recover/finish', { body: finishBody(b64(32)) });
    expect(r.status).toBe(429);
    expect((await start(h)).status).toBe(429);
  });
});

describe('compte', () => {
  it('change le mot de passe, en gardant ou non les autres appareils', async () => {
    const h = harness();
    const { cookie } = await h.setup();
    const other = await h.login({ origin: NATIVE });
    const next = { salt: b64(16), kdf: DEFAULT_KDF, authKey: b64(32), wrappedPassword: wrapped() };
    const keep = await h.call('POST', '/api/account/password', {
      cookie,
      body: {
        current: { authKey: h.material.authKey, totp: h.code() },
        next,
        revokeOtherDevices: false,
      },
    });
    expect(keep.status).toBe(204);
    h.advance();
    const bearer = String(other.json?.['token']);
    const account = await h.call('GET', '/api/account', { bearer, origin: NATIVE });
    expect(account.json?.['wrappedPassword']).toEqual(next.wrappedPassword);
    expect(account.json?.['kdf']).toEqual(DEFAULT_KDF);

    const again = { ...next, salt: b64(16), authKey: b64(32) };
    const revoke = await h.call('POST', '/api/account/password', {
      cookie,
      body: {
        current: { authKey: next.authKey, totp: h.code() },
        next: again,
        revokeOtherDevices: true,
      },
    });
    expect(revoke.status).toBe(204);
    expect((await h.call('GET', '/api/account', { bearer, origin: NATIVE })).status).toBe(401);
    expect((await h.call('GET', '/api/account', { cookie })).status).toBe(200);
  });

  it('exige la clé actuelle et un code neuf', async () => {
    const h = harness();
    const { cookie } = await h.setup();
    const next = { salt: b64(16), kdf: DEFAULT_KDF, authKey: b64(32), wrappedPassword: wrapped() };
    const wrong = await h.call('POST', '/api/account/password', {
      cookie,
      body: { current: { authKey: b64(32), totp: h.code() }, next, revokeOtherDevices: false },
    });
    expect(wrong.status).toBe(401);
    const bad = await h.call('POST', '/api/account/password', { cookie, body: { next } });
    expect(bad.status).toBe(400);
  });

  it('remplace la clé de récupération', async () => {
    const h = harness();
    const { cookie } = await h.setup();
    const next = { recoveryAuthKey: b64(32), wrappedRecovery: wrapped() };
    const r = await h.call('POST', '/api/account/recovery', {
      cookie,
      body: { current: { authKey: h.material.authKey, totp: h.code() }, next },
    });
    expect(r.status).toBe(204);
    h.advance();
    const old = await h.call('POST', '/api/auth/recover/start', {
      body: { identifier: 'eliott', recoveryAuthKey: h.material.recoveryAuthKey, totp: h.code() },
    });
    expect(old.status).toBe(401);
    h.advance();
    const fresh = await h.call('POST', '/api/auth/recover/start', {
      body: { identifier: 'eliott', recoveryAuthKey: next.recoveryAuthKey, totp: h.code() },
    });
    expect(fresh.json?.['wrappedRecovery']).toEqual(next.wrappedRecovery);
    expect((await h.call('POST', '/api/account/recovery', { cookie, body: {} })).status).toBe(400);
  });

  it('temporise aussi la ré-authentification', async () => {
    const h = harness();
    const { cookie } = await h.setup();
    const body = {
      current: { authKey: b64(32), totp: '000000' },
      next: { recoveryAuthKey: b64(32), wrappedRecovery: wrapped() },
    };
    for (let i = 0; i < FREE_FAILURES; i++) {
      await h.call('POST', '/api/account/recovery', { cookie, body });
    }
    expect((await h.call('POST', '/api/account/recovery', { cookie, body })).status).toBe(429);
  });
});
