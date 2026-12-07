import { randomUUID } from 'node:crypto';
import { MAX_DRIFT_MS } from '@journal/core';
import { describe, expect, it } from 'vitest';
import { envelope, harness } from '../test/harness.ts';
import { APPLIED_RETENTION_MS, MAX_BODY_BYTES, MAX_CHANGES, PAGE_SIZE } from './sync.ts';

interface Item {
  kind: string;
  seq: number;
  id: string;
  hlc: string;
  deleted: boolean;
  env: unknown;
}

async function connected() {
  const h = harness();
  const { cookie, json } = await h.setup();
  const deviceId = String(json?.['deviceId']);
  const sync = async (changes: unknown[], cursor = 0) => {
    const r = await h.call('POST', '/api/sync', { cookie, body: { cursor, changes } });
    return { ...r, items: (r.json?.['changes'] ?? []) as Item[] };
  };
  const change = (over: Record<string, unknown> = {}) => ({
    changeId: randomUUID(),
    id: 'cellule-1',
    type: 'cell',
    hlc: h.hlc(deviceId),
    baseHlc: null,
    deleted: false,
    env: envelope(),
    ...over,
  });
  return { h, cookie, deviceId, sync, change };
}

describe('/api/sync', () => {
  it('insère, renvoie la version et avance le curseur', async () => {
    const { sync, change } = await connected();
    const c = change();
    const r = await sync([c]);
    expect(r.status).toBe(200);
    expect(r.json?.['applied']).toEqual([c.changeId]);
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'record', seq: 1, id: c.id, hlc: c.hlc, env: c.env }),
    ]);
    expect(r.json?.['cursor']).toBe(1);
    expect(r.json?.['hasMore']).toBe(false);
    expect(String(r.json?.['serverHlc'])).toMatch(/^\d{13}-0000-00000000-0000-4000-8000-0{12}$/);
    const again = await sync([], 1);
    expect(again.items).toEqual([]);
    expect(again.json?.['cursor']).toBe(1);
  });

  it('est idempotent : un changement renvoyé (réponse perdue) ne crée rien', async () => {
    const { sync, change, h } = await connected();
    const c = change();
    await sync([c]);
    const replay = await sync([c, c]);
    expect(replay.json?.['applied']).toEqual([c.changeId, c.changeId]);
    expect(replay.items).toHaveLength(1);
    const n = h.sqlite.prepare('SELECT count(*) AS n FROM applied_changes').get() as { n: number };
    expect(n.n).toBe(1);
  });

  it('le dernier écrivain gagne ; une écriture qui connaissait la précédente ne crée aucun conflit', async () => {
    const { sync, change, h, deviceId } = await connected();
    const v1 = change();
    await sync([v1]);
    h.advance(1000);
    const v2 = change({ hlc: h.hlc(deviceId), baseHlc: v1.hlc, deleted: true });
    const r = await sync([v2]);
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'record', hlc: v2.hlc, deleted: true }),
    ]);
  });

  it("conserve en conflit une version écartée, qu'elle arrive en retard ou soit remplacée à l'aveugle", async () => {
    const { sync, change, h, deviceId } = await connected();
    const old = change();
    h.advance(1000);
    const recent = change({ hlc: h.hlc(deviceId) });
    await sync([recent]);
    // Plus ancienne que la version stockée : rejetée, gardée en conflit.
    const late = await sync([old], 1);
    expect(late.items).toEqual([
      expect.objectContaining({ kind: 'conflict', id: 'cellule-1', hlc: old.hlc, env: old.env }),
    ]);
    // Plus récente mais écrite sans connaître la version stockée : l'ancienne part en conflit.
    h.advance(1000);
    const blind = change({ hlc: h.hlc(deviceId), baseHlc: old.hlc });
    const r = await sync([blind], 2);
    expect(r.items.map((i) => [i.kind, i.hlc])).toEqual([
      ['record', blind.hlc],
      ['conflict', recent.hlc],
    ]);
  });

  it('ignore un doublon exact (même horloge) arrivé sous un autre identifiant de changement', async () => {
    const { sync, change } = await connected();
    const c = change();
    await sync([c]);
    const dup = await sync([{ ...c, changeId: randomUUID() }], 1);
    expect(dup.items).toEqual([]);
  });

  it('pagine par 500, enregistrements et conflits mêlés dans l’ordre', async () => {
    const { sync, change, h, deviceId } = await connected();
    const all = Array.from({ length: MAX_CHANGES }, (_, i) =>
      change({ id: `c-${i}`, hlc: h.hlc(deviceId, h.now(), i) }),
    );
    await sync(all);
    const more = Array.from({ length: 10 }, (_, i) =>
      change({ id: `d-${i}`, hlc: h.hlc(deviceId, h.now(), 600 + i) }),
    );
    // Une version ancienne de c-0 : un conflit, numéroté après tout le reste.
    await sync([...more, change({ id: 'c-0', hlc: h.hlc(deviceId, h.now() - 1) })]);
    const first = await sync([]);
    expect(first.items).toHaveLength(PAGE_SIZE);
    expect(first.json?.['hasMore']).toBe(true);
    const second = await sync([], Number(first.json?.['cursor']));
    expect(second.json?.['hasMore']).toBe(false);
    expect(second.items.map((i) => i.kind)).toEqual([...Array(10).fill('record'), 'conflict']);
    expect(second.items.map((i) => i.seq)).toEqual(Array.from({ length: 11 }, (_, i) => 501 + i));
  });

  it('refuse une horloge trop en avance (409, horloge du serveur jointe)', async () => {
    const { sync, change, h, deviceId } = await connected();
    const r = await sync([change({ hlc: h.hlc(deviceId, h.now() + MAX_DRIFT_MS + 1000) })]);
    expect(r.status).toBe(409);
    expect(r.json?.['error']).toBe('clock_drift');
    expect(r.json?.['serverHlc']).toEqual(expect.any(String));
  });

  it("refuse d'écrire sous l'horloge d'un autre appareil", async () => {
    const { sync, change, h } = await connected();
    const r = await sync([change({ hlc: h.hlc(randomUUID()) })]);
    expect(r.status).toBe(403);
  });

  it('valide chaque changement (enveloppe, type, identifiant, nombre)', async () => {
    const { sync, change } = await connected();
    for (const bad of [
      change({ env: envelope(16) }),
      change({ env: { ...envelope(), v: 2 } }),
      change({ type: 'secret' }),
      change({ id: 'pas/ok' }),
      change({ hlc: 'hier' }),
      change({ extra: 1 }),
    ]) {
      expect((await sync([bad])).status).toBe(400);
    }
    expect((await sync(Array.from({ length: MAX_CHANGES + 1 }, () => change()))).status).toBe(400);
  });

  it('refuse un corps de plus de 2 Mio (413) et une requête sans appareil (401)', async () => {
    const { h, cookie } = await connected();
    const huge = await h.call('POST', '/api/sync', {
      cookie,
      body: `{"cursor":0,"changes":[],"x":"${'a'.repeat(MAX_BODY_BYTES)}"}`,
    });
    expect(huge.status).toBe(413);
    expect(huge.json).toEqual({ error: 'payload_too_large' });
    expect((await h.call('POST', '/api/sync', { body: { cursor: 0, changes: [] } })).status).toBe(
      401,
    );
  });

  it('oublie les identifiants de changement au-delà de 90 jours', async () => {
    const { sync, change, h } = await connected();
    await sync([change()]);
    h.advance(APPLIED_RETENTION_MS + 1);
    await sync([]);
    const n = h.sqlite.prepare('SELECT count(*) AS n FROM applied_changes').get() as { n: number };
    expect(n.n).toBe(0);
  });
});
