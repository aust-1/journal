import {
  envelopeSchema,
  formatHlc,
  hlcSchema,
  isTooFarAhead,
  merge,
  parseHlc,
  RECORD_TYPES,
} from '@journal/core';
import { asc, eq, gt, lt, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { type AppEnv, type Deps, fail, readBody } from '../context.ts';
import type { Tx } from '../db/open.ts';
import { appliedChanges, conflicts, counters, records } from '../db/schema.ts';
import { requireDevice } from '../security/session.ts';

// POST /api/sync (ADR 0001, « Protocole de synchronisation »). Le serveur fusionne en
// comparant des horloges, sans rien déchiffrer : il ne sait même pas lire ce qu'il range.

export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_CHANGES = 500;
export const PAGE_SIZE = 500;
/** Un `changeId` connu depuis plus longtemps ne sera plus renvoyé par aucune file d'attente. */
export const APPLIED_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** Horloge du serveur, au format HLC : l'identifiant nul ne désigne aucun appareil. */
export const SERVER_CLOCK_ID = '00000000-0000-4000-8000-000000000000';

/** Identifiant opaque : base64url (cellules, réglages) ou UUID (champs, filtres…). */
const recordIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const changeSchema = z.strictObject({
  changeId: z.uuid({ version: 'v4' }),
  id: recordIdSchema,
  type: z.enum(RECORD_TYPES),
  hlc: hlcSchema,
  baseHlc: hlcSchema.nullable(),
  deleted: z.boolean(),
  env: envelopeSchema,
});

const syncSchema = z.strictObject({
  cursor: z.int().min(0),
  changes: z.array(changeSchema).max(MAX_CHANGES),
});

export type Change = z.infer<typeof changeSchema>;

export interface SyncItem {
  readonly kind: 'record' | 'conflict';
  readonly seq: number;
  readonly id: string;
  readonly type: string;
  readonly hlc: string;
  readonly deviceId: string;
  readonly deleted: boolean;
  readonly env: unknown;
}

function nextSeq(tx: Tx): number {
  const row = tx
    .insert(counters)
    .values({ name: 'seq', value: 1 })
    .onConflictDoUpdate({ target: counters.name, set: { value: sql`${counters.value} + 1` } })
    .returning({ value: counters.value })
    .get();
  return row.value;
}

function apply(tx: Tx, change: Change, now: number): void {
  if (tx.select().from(appliedChanges).where(eq(appliedChanges.changeId, change.changeId)).get()) {
    return; // Déjà traité : la réponse précédente s'est perdue, le client renvoie.
  }
  const stored = tx.select().from(records).where(eq(records.id, change.id)).get();
  const incoming = {
    id: change.id,
    type: change.type,
    hlc: change.hlc,
    baseHlc: change.baseHlc,
    deviceId: parseHlc(change.hlc).deviceId,
    deleted: change.deleted,
    env: JSON.stringify(change.env),
  };
  const { kind, loser } = merge<Omit<typeof incoming, 'type'> & { type: string }>(stored, incoming);
  let seq: number | null = null;

  if (kind === 'insert' || kind === 'replace') {
    seq = nextSeq(tx);
    const row = { ...incoming, seq };
    tx.insert(records).values(row).onConflictDoUpdate({ target: records.id, set: row }).run();
  }
  // Version écartée sans avoir été vue par la gagnante : conservée, jamais perdue.
  if (loser !== null) {
    tx.insert(conflicts)
      .values({
        recordId: loser.id,
        type: loser.type,
        hlc: loser.hlc,
        deviceId: loser.deviceId,
        deleted: loser.deleted,
        seq: nextSeq(tx),
        env: loser.env,
      })
      .run();
  }
  tx.insert(appliedChanges).values({ changeId: change.changeId, seq, appliedAt: now }).run();
}

/** Tout ce qui a été écrit après `cursor`, enregistrements et conflits mêlés, dans l'ordre. */
function page(tx: Tx, cursor: number): { items: SyncItem[]; hasMore: boolean } {
  const recordRows = tx
    .select()
    .from(records)
    .where(gt(records.seq, cursor))
    .orderBy(asc(records.seq))
    .limit(PAGE_SIZE + 1)
    .all()
    .map((r): SyncItem => ({
      kind: 'record',
      seq: r.seq,
      id: r.id,
      type: r.type,
      hlc: r.hlc,
      deviceId: r.deviceId,
      deleted: r.deleted,
      env: JSON.parse(r.env) as unknown,
    }));
  const conflictRows = tx
    .select()
    .from(conflicts)
    .where(gt(conflicts.seq, cursor))
    .orderBy(asc(conflicts.seq))
    .limit(PAGE_SIZE + 1)
    .all()
    .map((r): SyncItem => ({
      kind: 'conflict',
      seq: r.seq,
      id: r.recordId,
      type: r.type,
      hlc: r.hlc,
      deviceId: r.deviceId,
      deleted: r.deleted,
      env: JSON.parse(r.env) as unknown,
    }));
  const all = [...recordRows, ...conflictRows].sort((a, b) => a.seq - b.seq);
  return { items: all.slice(0, PAGE_SIZE), hasMore: all.length > PAGE_SIZE };
}

export function syncRoutes(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post(
    '/',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => fail(c, 413, 'payload_too_large'),
    }),
    requireDevice(deps),
    async (c) => {
      const body = await readBody(c, syncSchema);
      if (body === null) return fail(c, 400, 'invalid_request');
      const now = deps.now();
      const serverHlc = formatHlc({ millis: now, counter: 0, deviceId: SERVER_CLOCK_ID });
      const deviceId = c.get('deviceId');

      for (const change of body.changes) {
        // Un appareil n'écrit que sous sa propre horloge (elle est aussi dans les données
        // associées de l'enveloppe : le client le vérifie de son côté).
        if (parseHlc(change.hlc).deviceId !== deviceId) return fail(c, 403, 'forbidden');
        // Une horloge très en avance gagnerait toutes les fusions pendant des mois.
        if (isTooFarAhead(change.hlc, now)) return fail(c, 409, 'clock_drift', { serverHlc });
      }

      const result = deps.db.transaction((tx) => {
        tx.delete(appliedChanges)
          .where(lt(appliedChanges.appliedAt, now - APPLIED_RETENTION_MS))
          .run();
        for (const change of body.changes) apply(tx, change, now);
        return page(tx, body.cursor);
      });
      return c.json({
        applied: body.changes.map((ch) => ch.changeId),
        changes: result.items,
        cursor: result.items.at(-1)?.seq ?? body.cursor,
        hasMore: result.hasMore,
        serverHlc,
      });
    },
  );

  return app;
}
