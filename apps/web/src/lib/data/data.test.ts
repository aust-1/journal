import { argon2id } from '@journal/core/argon2id';
import { type SavedFilter, UnwrapError } from '@journal/core';
import { Dexie } from 'dexie';
import { describe, expect, it } from 'vitest';
import { Api, ApiError, NetworkError } from './api.ts';
import {
  defaultDeviceName,
  hasLocalAccount,
  loadArgon2id,
  login,
  normaliseIdentifier,
  refreshAccount,
  rememberKeys,
  resume,
  setupAccount,
  signOut,
  unlock,
} from './account.ts';
import { getMeta } from './db.ts';
import { describeSync, type Scheduler, SyncEngine, type SyncStatus } from './sync.ts';
import { PASSWORD, prepare, testServer } from './testing.ts';

const FIELD = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b';

/** Compte créé sur le serveur de test depuis un premier appareil. */
async function withAccount() {
  const server = testServer();
  const { h } = server;
  const first = server.device();
  const opened = await setupAccount(
    first.api,
    first.db,
    {
      invite: h.invite(),
      identifier: '  Eliott ',
      prepared: await prepare(),
      totpSecret: h.totpSecret,
      totp: h.code(),
      deviceName: 'Chrome · Windows',
    },
    h.now,
  );
  h.advance();
  first.setToken(opened.token);
  const engine = (d: ReturnType<typeof server.device>, journal = opened.journal) =>
    new SyncEngine({ db: d.db, journal, api: d.api, now: h.now });
  return { server, h, first, opened, engine };
}

async function secondDevice(ctx: Awaited<ReturnType<typeof withAccount>>) {
  const d = ctx.server.device();
  const opened = await login(
    d.api,
    d.db,
    argon2id,
    {
      identifier: 'ELIOTT',
      password: PASSWORD,
      totp: ctx.h.code(),
      deviceName: 'Chrome · Android',
    },
    ctx.h.now,
  );
  ctx.h.advance();
  d.setToken(opened.token);
  return { ...d, opened, engine: ctx.engine(d, opened.journal) };
}

describe('création du compte et connexion', () => {
  it("crée le compte, garde le matériel local, et écrit réglages et nom d'appareil", async () => {
    const { first, opened } = await withAccount();
    expect(opened.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await hasLocalAccount(first.db)).toBe(true);
    expect((await getMeta(first.db, 'account'))?.identifier).toBe('eliott');
    expect(opened.journal.state.settings.theme).toBe('system');
    expect([...opened.journal.state.deviceNames.values()]).toEqual(['Chrome · Windows']);
    expect(await first.db.outbox.count()).toBe(2);
  });

  it('synchronise un second appareil : il retrouve tout, déchiffré', async () => {
    const ctx = await withAccount();
    await ctx.opened.journal.setCell('2026-12-07', FIELD, 4);
    await ctx.engine(ctx.first).sync();
    const second = await secondDevice(ctx);
    await second.engine.sync();
    expect(second.opened.journal.state.days.get('2026-12-07')?.get(FIELD)).toBe(4);
    expect([...second.opened.journal.state.deviceNames.values()].sort()).toEqual([
      'Chrome · Android',
      'Chrome · Windows',
    ]);
    // Le serveur ne garde que des enveloppes : ni la valeur, ni la date, ni le nom.
    const dump = JSON.stringify(ctx.h.sqlite.prepare('SELECT * FROM records').all());
    for (const leak of ['2026-12-07', FIELD, 'Chrome', 'Windows']) expect(dump).not.toContain(leak);
  });

  it('refuse un mauvais mot de passe à la connexion', async () => {
    const ctx = await withAccount();
    const d = ctx.server.device();
    const attempt = login(d.api, d.db, argon2id, {
      identifier: 'eliott',
      password: 'pas le bon mot de passe',
      totp: ctx.h.code(),
      deviceName: 'x',
    });
    await expect(attempt).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect(await hasLocalAccount(d.db)).toBe(false);
  });

  it('déverrouille hors connexion avec le mot de passe, refuse un mauvais', async () => {
    const { first } = await withAccount();
    const reopened = await unlock(first.db, argon2id, PASSWORD);
    expect(reopened.journal.state.settings.theme).toBe('system');
    await expect(unlock(first.db, argon2id, 'faux mot de passe !')).rejects.toBeInstanceOf(
      UnwrapError,
    );
  });

  it('rouvre sans mot de passe seulement si les clés ont été gardées', async () => {
    const { first, opened } = await withAccount();
    expect(await resume(first.db)).toBeNull();
    await rememberKeys(first.db, opened.keys, true);
    const resumed = await resume(first.db);
    expect(resumed?.journal.state.deviceNames.size).toBe(1);
    await rememberKeys(first.db, opened.keys, false);
    expect(await resume(first.db)).toBeNull();
  });

  it('refuse de déverrouiller sans compte local', async () => {
    const { server } = await withAccount();
    await expect(unlock(server.device().db, argon2id, PASSWORD)).rejects.toThrow(/aucun compte/);
  });

  it('reprend une enveloppe changée sur un autre appareil', async () => {
    const ctx = await withAccount();
    const before = await getMeta(ctx.first.db, 'account');
    ctx.h.sqlite.prepare('UPDATE account SET salt = ?').run('AAAAAAAAAAAAAAAAAAAAAA');
    await refreshAccount(ctx.first.api, ctx.first.db);
    const after = await getMeta(ctx.first.db, 'account');
    expect(after?.salt).toBe('AAAAAAAAAAAAAAAAAAAAAA');
    expect(after?.identifier).toBe(before?.identifier);
    // Sans compte local, rien à reprendre.
    const empty = ctx.server.device();
    empty.setToken(undefined);
    await expect(refreshAccount(ctx.first.api, empty.db)).resolves.toBeUndefined();
  });

  it("se déconnecte : révoque l'appareil et efface la base locale, même hors connexion", async () => {
    const ctx = await withAccount();
    await signOut(ctx.first.api, ctx.first.db);
    expect(await Dexie.exists(ctx.first.db.name)).toBe(false);
    const second = await secondDevice(ctx);
    ctx.server.setOffline(true);
    await signOut(second.api, second.db);
    expect(await Dexie.exists(second.db.name)).toBe(false);
  });

  it('charge Argon2id à la demande', async () => {
    expect(await loadArgon2id()).toBe(argon2id);
  });

  it("propose un nom d'appareil lisible", () => {
    const ua = (s: string) => defaultDeviceName(s);
    expect(ua('Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537 Edg/130')).toBe(
      'Edge · Windows',
    );
    expect(ua('Mozilla/5.0 (Linux; Android 16) Chrome/130 Mobile Safari/537')).toBe(
      'Chrome · Android',
    );
    expect(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 19) Version/19 Safari/605')).toBe('Safari · iOS');
    expect(ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 15) Firefox/140')).toBe('Firefox · macOS');
    expect(ua('Mozilla/5.0 (X11; Linux x86_64) Firefox/140')).toBe('Firefox · Linux');
    expect(ua('curl/8')).toBe('Navigateur · système inconnu');
    expect(normaliseIdentifier(' ÉLIOTT ')).toBe('éliott');
  });
});

describe('synchronisation', () => {
  it("vide l'outbox, avance le curseur et reste au repos", async () => {
    const { first, opened, engine } = await withAccount();
    const e = engine(first);
    const seen: SyncStatus[] = [];
    const off = e.subscribe((s) => seen.push(s));
    await e.sync();
    off();
    e.stop();
    expect(await first.db.outbox.count()).toBe(0);
    expect(await getMeta(first.db, 'cursor')).toBe(2);
    expect(e.status).toMatchObject({ phase: 'idle', pending: 0 });
    expect(seen.map((s) => s.phase)).toEqual(['idle', 'syncing', 'idle']);
    expect(opened.journal.state.unreadable).toBe(0);
  });

  it('garde la version écartée quand deux appareils modifient le même jour hors ligne', async () => {
    const ctx = await withAccount();
    const second = await secondDevice(ctx);
    const a = ctx.engine(ctx.first);
    await a.sync();
    await second.engine.sync();
    await ctx.opened.journal.setCell('2026-12-06', FIELD, 'veille A');
    await ctx.opened.journal.setCell('2026-12-07', FIELD, 'version A');
    ctx.h.advance(1000);
    await second.opened.journal.setCell('2026-12-06', FIELD, 'veille B');
    await second.opened.journal.setCell('2026-12-07', FIELD, 'version B');
    await a.sync();
    await second.engine.sync();
    await a.sync();
    for (const j of [ctx.opened.journal, second.opened.journal]) {
      expect(j.state.days.get('2026-12-07')?.get(FIELD)).toBe('version B');
      expect(j.state.conflicts).toHaveLength(2);
      expect(j.state.conflicts[0]?.payload).toEqual({
        date: '2026-12-07',
        fieldId: FIELD,
        value: 'version A',
      });
    }
    // Conflit traité sur un appareil : il disparaît partout.
    const conflict = second.opened.journal.state.conflicts[0];
    if (conflict === undefined) throw new Error('conflit attendu');
    await second.opened.journal.resolveConflict(conflict);
    await second.engine.sync();
    await a.sync();
    expect(ctx.opened.journal.state.conflicts).toHaveLength(1);
  });

  it("une version locale plus récente n'est pas écrasée par une plus ancienne reçue", async () => {
    const ctx = await withAccount();
    const second = await secondDevice(ctx);
    await second.opened.journal.setCell('2026-12-07', FIELD, 'ancienne');
    await second.engine.sync();
    ctx.h.advance(1000);
    await ctx.opened.journal.setCell('2026-12-07', FIELD, 'récente');
    await ctx.engine(ctx.first).sync();
    expect(ctx.opened.journal.state.days.get('2026-12-07')?.get(FIELD)).toBe('récente');
  });

  it('efface une cellule par une suppression synchronisée', async () => {
    const ctx = await withAccount();
    const second = await secondDevice(ctx);
    await ctx.opened.journal.setCell('2026-12-07', FIELD, 3);
    await ctx.engine(ctx.first).sync();
    await second.engine.sync();
    ctx.h.advance(1000);
    await ctx.opened.journal.setCell('2026-12-07', FIELD, null);
    await ctx.engine(ctx.first).sync();
    await second.engine.sync();
    expect(second.opened.journal.state.days.has('2026-12-07')).toBe(false);
  });

  it('envoie et reçoit par pages au-delà de 500 changements', async () => {
    const ctx = await withAccount();
    const writes = Array.from({ length: 520 }, (_, i) =>
      ctx.opened.journal.setCell(`2026-01-01`, crypto.randomUUID(), i),
    );
    await Promise.all(writes);
    await ctx.engine(ctx.first).sync();
    expect(await ctx.first.db.outbox.count()).toBe(0);
    const second = await secondDevice(ctx);
    await second.engine.sync();
    expect(second.opened.journal.state.days.get('2026-01-01')?.size).toBe(520);
  });

  it("rechiffre l'outbox sous l'horloge du serveur quand la sienne est trop en avance", async () => {
    const ctx = await withAccount();
    const ahead = () => ctx.h.now() + 10 * 60 * 1000;
    const { Journal } = await import('./journal.ts');
    const skewed = await Journal.open(
      ctx.first.db,
      ctx.opened.keys,
      ctx.opened.journal.deviceId,
      ahead,
    );
    await skewed.setCell('2026-12-07', FIELD, 'brouillon');
    await skewed.setCell('2026-12-07', FIELD, 'en avance');
    const e = new SyncEngine({
      db: ctx.first.db,
      journal: skewed,
      api: ctx.first.api,
      now: ctx.h.now,
    });
    await e.sync();
    e.stop();
    expect(await ctx.first.db.outbox.count()).toBe(0);
    const second = await secondDevice(ctx);
    await second.engine.sync();
    expect(second.opened.journal.state.days.get('2026-12-07')?.get(FIELD)).toBe('en avance');
  });

  it('passe hors connexion puis réessaie avec une attente qui double', async () => {
    const ctx = await withAccount();
    const timers: { fn: () => void; ms: number }[] = [];
    const scheduler: Scheduler = {
      setTimeout: (fn, ms) => timers.push({ fn, ms }),
      clearTimeout: () => undefined,
    };
    const e = new SyncEngine({
      db: ctx.first.db,
      journal: ctx.opened.journal,
      api: ctx.first.api,
      now: ctx.h.now,
      scheduler,
    });
    ctx.server.setOffline(true);
    await e.sync();
    expect(e.status).toMatchObject({ phase: 'offline', pending: 2 });
    await e.sync();
    expect(timers.map((t) => t.ms)).toEqual([2000, 4000]);
    ctx.server.setOffline(false);
    timers.at(-1)?.fn();
    await new Promise((r) => setTimeout(r, 50));
    await e.sync();
    expect(e.status.phase).toBe('idle');
    e.stop();
    await e.sync();
    e.schedule();
  });

  it("s'arrête, déconnecté, quand l'appareil est révoqué", async () => {
    const ctx = await withAccount();
    ctx.h.sqlite.prepare('UPDATE devices SET revoked_at = 1').run();
    const e = ctx.engine(ctx.first);
    await e.sync();
    expect(e.status.phase).toBe('signed_out');
    e.schedule();
    e.stop();
  });

  it("signale une erreur serveur, et regroupe les synchros demandées pendant qu'une tourne", async () => {
    const ctx = await withAccount();
    let calls = 0;
    const api = new Api({
      baseUrl: '',
      fetch: async () => {
        calls += 1;
        return new Response('{"error":"internal"}', { status: 500 });
      },
    });
    // Horloge et minuteries réelles (valeurs par défaut) : stop() annule le nouvel essai.
    const e = new SyncEngine({ db: ctx.first.db, journal: ctx.opened.journal, api });
    await Promise.all([e.sync(), e.sync(), e.sync()]);
    expect(calls).toBe(2);
    expect(e.status.phase).toBe('error');
    e.stop();
  });

  it('ne planifie plus rien après stop(), même si une synchro finit ensuite', async () => {
    const { first, engine } = await withAccount();
    const e = engine(first);
    const running = e.sync();
    e.stop();
    await running;
    expect(e.status.phase).toBe('idle');
    expect(await first.db.outbox.count()).toBe(0);
  });

  it('planifie une synchro 2 s après une saisie, en annulant la précédente', async () => {
    const ctx = await withAccount();
    const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
    const scheduler: Scheduler = {
      setTimeout: (fn, ms) => {
        const t = { fn, ms, cleared: false };
        timers.push(t);
        return t;
      },
      clearTimeout: (h) => {
        (h as { cleared: boolean }).cleared = true;
      },
    };
    const e = new SyncEngine({
      db: ctx.first.db,
      journal: ctx.opened.journal,
      api: ctx.first.api,
      now: ctx.h.now,
      scheduler,
    });
    e.schedule();
    e.schedule();
    expect(timers.map((t) => [t.ms, t.cleared])).toEqual([
      [2000, true],
      [2000, false],
    ]);
    timers[1]?.fn();
    await new Promise((r) => setTimeout(r, 200));
    expect(await ctx.first.db.outbox.count()).toBe(0);
    e.stop();
  });

  it("décrit l'état en une ligne de mono", () => {
    const at = (s: Partial<SyncStatus>): string =>
      describeSync({ phase: 'idle', lastSyncedAt: null, pending: 0, ...s }, () => '16:42');
    expect(at({})).toBe('jamais synchronisé');
    expect(at({ lastSyncedAt: 1 })).toBe('synchronisé · 16:42');
    expect(at({ pending: 1 })).toBe('1 modification en attente');
    expect(at({ pending: 3 })).toBe('3 modifications en attente');
    expect(at({ phase: 'syncing' })).toBe('synchronisation…');
    expect(at({ phase: 'offline' })).toBe('hors connexion');
    expect(at({ phase: 'offline', pending: 2 })).toBe(
      'hors connexion · 2 modifications en attente',
    );
    expect(at({ phase: 'error' })).toBe('synchro en échec · nouvel essai bientôt');
    expect(at({ phase: 'signed_out' })).toBe('déconnecté · reconnexion requise');
  });
});

describe('journal local', () => {
  it('indexe champs et filtres, et poursuit après une écriture refusée', async () => {
    const { opened } = await withAccount();
    const j = opened.journal;
    const field = {
      id: FIELD,
      key: 'sport',
      label: 'Sport',
      type: 'boolean',
      position: 1,
      archivedAt: null,
      options: {},
    } as const;
    await j.put('field', FIELD, field);
    const filter: SavedFilter = {
      id: crypto.randomUUID(),
      name: 'Tout',
      filter: { match: 'all', conditions: [] },
    };
    await j.put('filter', filter.id, filter);
    await expect(j.put('field', FIELD, { ...field, label: '' })).rejects.toThrow(/invalide/);
    await j.setCell('2026-12-02', FIELD, true);
    expect(j.state.fields.get(FIELD)?.label).toBe('Sport');
    expect(j.state.filters.get(filter.id)?.name).toBe('Tout');
    expect(j.state.days.get('2026-12-02')?.get(FIELD)).toBe(true);
  });

  it('compte comme illisible une enveloppe altérée, sans planter', async () => {
    const ctx = await withAccount();
    const record = await ctx.first.db.records.toCollection().first();
    if (record === undefined) throw new Error('enregistrement attendu');
    await ctx.first.db.records.put({ ...record, deleted: !record.deleted });
    await ctx.first.db.conflicts.put({
      key: 'x|y',
      id: record.id,
      type: record.type,
      hlc: record.hlc,
      deviceId: record.deviceId,
      deleted: !record.deleted,
      env: record.env,
    });
    const { Journal } = await import('./journal.ts');
    const reopened = await Journal.open(ctx.first.db, ctx.opened.keys, ctx.opened.journal.deviceId);
    expect(reopened.state.unreadable).toBe(2);
    // Clé d'une autre génération : rien n'est lisible.
    const other = { ...ctx.opened.keys, kid: ctx.opened.keys.kid + 1 };
    const foreign = await Journal.open(ctx.first.db, other, ctx.opened.journal.deviceId);
    expect(foreign.state.unreadable).toBe((await ctx.first.db.records.count()) + 1);
  });

  it('notifie ses abonnés et sérialise les écritures', async () => {
    const { opened } = await withAccount();
    let n = 0;
    const off = opened.journal.subscribe(() => (n += 1));
    await Promise.all([1, 2, 3].map((v) => opened.journal.setCell('2026-12-01', FIELD, v)));
    off();
    expect(n).toBe(3);
    expect(opened.journal.state.days.get('2026-12-01')?.get(FIELD)).toBe(3);
  });
});

describe("client d'API", () => {
  const api = (res: () => Response | Promise<Response>) =>
    new Api({ baseUrl: '/x', fetch: async () => res() });

  it('lit une erreur JSON, avec Retry-After', async () => {
    const r = api(
      () =>
        new Response('{"error":"too_many_attempts"}', {
          status: 429,
          headers: { 'retry-after': '30' },
        }),
    ).request('POST', '/a', {});
    await expect(r).rejects.toMatchObject({
      status: 429,
      code: 'too_many_attempts',
      retryAfter: 30,
    });
  });

  it('traite une réponse illisible (proxy) comme un serveur injoignable', async () => {
    await expect(
      api(() => new Response('<html>', { status: 502 })).request('GET', '/a'),
    ).rejects.toBeInstanceOf(NetworkError);
  });

  it('renvoie undefined pour 204, et un code par défaut pour une erreur sans code', async () => {
    expect(
      await api(() => new Response(null, { status: 204 })).request('DELETE', '/a'),
    ).toBeUndefined();
    const r = api(() => new Response('null', { status: 500 })).request('GET', '/a');
    await expect(r).rejects.toBeInstanceOf(ApiError);
    await expect(r).rejects.toMatchObject({ code: 'internal', retryAfter: null });
  });
});
