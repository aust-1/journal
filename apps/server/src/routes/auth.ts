import {
  base64UrlSchema,
  DEFAULT_KDF,
  type KdfParams,
  kdfParamsSchema,
  SALT_LENGTH,
  toBase64Url,
  wrappedKeySchema,
} from '@journal/core';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { type AppEnv, clientIp, type Ctx, type Deps, fail, readBody } from '../context.ts';
import type { Db, Tx } from '../db/open.ts';
import { account, devices, invites, recoveryTokens } from '../db/schema.ts';
import {
  authKeySchema,
  checkTotp,
  decoyHash,
  hashAuthKey,
  identifierSchema,
  totpCodeSchema,
  verifyAuthKey,
} from '../security/credentials.ts';
import type { Subject } from '../security/rate-limit.ts';
import { clearSessionCookie, issueDevice, requireDevice } from '../security/session.ts';
import { hashToken, keyedHash, newToken, TOKEN_PATTERN } from '../security/tokens.ts';
import { decodeBase32, TOTP_SECRET_BYTES } from '../security/totp.ts';

// /api/auth/* (ADR 0001, « Authentification » ; ADR 0002, « Récupération »). Toute erreur
// d'identification répond la même chose (401 `invalid_credentials`), que l'identifiant, la
// clé ou le code soit faux : la réponse ne dit jamais lequel.

export const RECOVERY_TOKEN_TTL_MS = 10 * 60 * 1000;

const saltSchema = base64UrlSchema(SALT_LENGTH);
const tokenSchema = z.string().regex(TOKEN_PATTERN);
const totpSecretSchema = z
  .string()
  .refine((s) => decodeBase32(s)?.length === TOTP_SECRET_BYTES, 'secret TOTP de 20 octets');

/** Nouveau matériel « mot de passe » : sel, paramètres, clé d'authentification, enveloppe. */
export const passwordMaterialSchema = z.strictObject({
  salt: saltSchema,
  kdf: kdfParamsSchema,
  authKey: authKeySchema,
  wrappedPassword: wrappedKeySchema,
});

const setupSchema = passwordMaterialSchema.extend({
  invite: tokenSchema,
  identifier: identifierSchema,
  recoveryAuthKey: authKeySchema,
  wrappedRecovery: wrappedKeySchema,
  totpSecret: totpSecretSchema,
  totp: totpCodeSchema,
});

const loginSchema = z.strictObject({
  identifier: identifierSchema,
  authKey: authKeySchema,
  totp: totpCodeSchema,
});

const recoverStartSchema = z.strictObject({
  identifier: identifierSchema,
  recoveryAuthKey: authKeySchema,
  totp: totpCodeSchema,
});

const recoverFinishSchema = passwordMaterialSchema.extend({ recoveryToken: tokenSchema });

export type AccountRow = typeof account.$inferSelect;

export const getAccount = (db: Pick<Db, 'select'>): AccountRow | undefined =>
  db.select().from(account).where(eq(account.id, 1)).get();

export const parseKdf = (row: AccountRow): KdfParams => kdfParamsSchema.parse(JSON.parse(row.kdf));

/** Sel déterministe d'un identifiant inconnu : stable, indiscernable d'un vrai sel. */
export const decoySalt = (secret: Buffer, identifier: string): string =>
  toBase64Url(keyedHash(secret, 'prelogin', identifier).subarray(0, SALT_LENGTH));

/** Tentative soumise à la limitation de débit : renvoie la réponse 429, ou null si permise. */
export function throttled(c: Ctx, deps: Deps, subject: Subject): Response | null {
  const wait = deps.rateLimiter.retryAfter(subject, deps.now());
  if (wait === 0) return null;
  c.header('Retry-After', String(Math.ceil(wait / 1000)));
  return fail(c, 429, 'too_many_attempts');
}

export interface Attempt {
  /** Identifiant annoncé ; absent pour un appareil déjà connecté (le compte est connu). */
  readonly identifier?: string;
  readonly key: string;
  readonly totp: string;
  readonly which: 'authHash' | 'recoveryAuthHash';
}

/**
 * Vérifie une clé d'authentification et un code TOTP, puis, dans une même transaction,
 * consomme le pas TOTP et applique `write`. Null en cas d'échec, sans dire pourquoi.
 *
 * Un identifiant inconnu coûte une vérification Argon2id factice : la durée de la réponse ne
 * trahit pas son existence. Le pas TOTP n'est consommé que s'il dépasse toujours le dernier
 * accepté : entre la vérification (asynchrone) et l'écriture, une requête concurrente a pu
 * utiliser le même code.
 */
export async function authenticate<T>(
  deps: Deps,
  decoy: Promise<string>,
  attempt: Attempt,
  write: (tx: Tx, row: AccountRow) => T,
): Promise<{ readonly row: AccountRow; readonly result: T } | null> {
  const row = getAccount(deps.db);
  const known = attempt.identifier === undefined || row?.identifier === attempt.identifier;
  if (row === undefined || !known) {
    await verifyAuthKey(await decoy, attempt.key);
    return null;
  }
  if (!(await verifyAuthKey(row[attempt.which], attempt.key))) return null;
  const step = checkTotp(row.totpSecret, attempt.totp, deps.now(), row.totpLastStep);
  if (step === null) return null;
  return deps.db.transaction((tx) => {
    const consumed = tx
      .update(account)
      .set({ totpLastStep: step })
      .where(and(eq(account.id, 1), lt(account.totpLastStep, step)))
      .run();
    return consumed.changes === 1 ? { row, result: write(tx, row) } : null;
  });
}

export function authRoutes(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const decoy = decoyHash(deps.argon2);

  app.post('/setup', async (c) => {
    // Dès qu'un compte existe, cette route n'existe plus, quel que soit le jeton.
    if (getAccount(deps.db) !== undefined) return fail(c, 404, 'not_found');
    const subject = { ip: clientIp(c) };
    const limited = throttled(c, deps, subject);
    if (limited) return limited;
    const body = await readBody(c, setupSchema);
    if (body === null) return fail(c, 400, 'invalid_request');

    const now = deps.now();
    const inviteHash = hashToken(body.invite);
    const validInvite = and(
      eq(invites.tokenHash, inviteHash),
      isNull(invites.usedAt),
      gt(invites.expiresAt, now),
    );
    if (deps.db.select().from(invites).where(validInvite).get() === undefined) {
      deps.rateLimiter.failure(subject, now);
      return fail(c, 403, 'invalid_invite');
    }
    // Le premier code prouve que le secret a bien été enregistré dans l'application TOTP.
    const step = checkTotp(body.totpSecret, body.totp, now, 0);
    if (step === null) {
      deps.rateLimiter.failure(subject, now);
      return fail(c, 401, 'invalid_credentials');
    }
    const [authHash, recoveryAuthHash] = await Promise.all([
      hashAuthKey(body.authKey, deps.argon2),
      hashAuthKey(body.recoveryAuthKey, deps.argon2),
    ]);

    const session = deps.db.transaction((tx) => {
      // Revérifié dans la transaction : deux initialisations simultanées, une seule passe.
      if (getAccount(tx) !== undefined) return null;
      // Sans compte, l'invitation vérifiée plus haut n'a pu être consommée par personne.
      tx.update(invites).set({ usedAt: now }).where(validInvite).run();
      tx.insert(account)
        .values({
          id: 1,
          identifier: body.identifier,
          salt: body.salt,
          kdf: JSON.stringify(body.kdf),
          authHash,
          recoveryAuthHash,
          wrappedPassword: JSON.stringify(body.wrappedPassword),
          wrappedRecovery: JSON.stringify(body.wrappedRecovery),
          totpSecret: body.totpSecret.toUpperCase().replace(/\s/g, ''),
          totpLastStep: step,
          createdAt: now,
        })
        .run();
      return issueDevice(c, tx, now);
    });
    if (session === null) return fail(c, 403, 'invalid_invite');
    deps.rateLimiter.success(subject);
    return c.json(session, 201);
  });

  app.post('/prelogin', async (c) => {
    const body = await readBody(c, z.strictObject({ identifier: identifierSchema }));
    if (body === null) return fail(c, 400, 'invalid_request');
    const row = getAccount(deps.db);
    if (row !== undefined && row.identifier === body.identifier) {
      return c.json({ salt: row.salt, kdf: parseKdf(row) });
    }
    return c.json({ salt: decoySalt(deps.secret, body.identifier), kdf: DEFAULT_KDF });
  });

  app.post('/login', async (c) => {
    const body = await readBody(c, loginSchema);
    if (body === null) return fail(c, 400, 'invalid_request');
    const subject = { ip: clientIp(c), identifier: body.identifier };
    const limited = throttled(c, deps, subject);
    if (limited) return limited;

    const now = deps.now();
    const done = await authenticate(
      deps,
      decoy,
      { identifier: body.identifier, key: body.authKey, totp: body.totp, which: 'authHash' },
      (tx) => issueDevice(c, tx, now),
    );
    if (done === null) {
      deps.rateLimiter.failure(subject, now);
      return fail(c, 401, 'invalid_credentials');
    }
    deps.rateLimiter.success(subject);
    return c.json({
      ...done.result,
      wrappedPassword: JSON.parse(done.row.wrappedPassword) as unknown,
    });
  });

  app.post('/logout', requireDevice(deps), (c) => {
    deps.db
      .update(devices)
      .set({ revokedAt: deps.now() })
      .where(eq(devices.id, c.get('deviceId')))
      .run();
    clearSessionCookie(c);
    return c.body(null, 204);
  });

  app.post('/recover/start', async (c) => {
    const body = await readBody(c, recoverStartSchema);
    if (body === null) return fail(c, 400, 'invalid_request');
    const subject = { ip: clientIp(c), identifier: body.identifier };
    const limited = throttled(c, deps, subject);
    if (limited) return limited;

    const now = deps.now();
    const token = newToken();
    const done = await authenticate(
      deps,
      decoy,
      {
        identifier: body.identifier,
        key: body.recoveryAuthKey,
        totp: body.totp,
        which: 'recoveryAuthHash',
      },
      (tx) =>
        tx
          .insert(recoveryTokens)
          .values({ tokenHash: hashToken(token), expiresAt: now + RECOVERY_TOKEN_TTL_MS })
          .run(),
    );
    if (done === null) {
      deps.rateLimiter.failure(subject, now);
      return fail(c, 401, 'invalid_credentials');
    }
    deps.rateLimiter.success(subject);
    return c.json({
      recoveryToken: token,
      wrappedRecovery: JSON.parse(done.row.wrappedRecovery) as unknown,
    });
  });

  app.post('/recover/finish', async (c) => {
    const subject = { ip: clientIp(c) };
    const limited = throttled(c, deps, subject);
    if (limited) return limited;
    const body = await readBody(c, recoverFinishSchema);
    if (body === null) return fail(c, 400, 'invalid_request');

    const now = deps.now();
    const authHash = await hashAuthKey(body.authKey, deps.argon2);
    const session = deps.db.transaction((tx) => {
      const used = tx
        .update(recoveryTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(recoveryTokens.tokenHash, hashToken(body.recoveryToken)),
            isNull(recoveryTokens.usedAt),
            gt(recoveryTokens.expiresAt, now),
          ),
        )
        .run();
      if (used.changes !== 1) return null;
      tx.update(account)
        .set({
          salt: body.salt,
          kdf: JSON.stringify(body.kdf),
          authHash,
          wrappedPassword: JSON.stringify(body.wrappedPassword),
        })
        .where(eq(account.id, 1))
        .run();
      // Le mot de passe a pu fuiter : plus aucun appareil existant n'est accepté.
      tx.update(devices).set({ revokedAt: now }).where(isNull(devices.revokedAt)).run();
      return issueDevice(c, tx, now);
    });
    if (session === null) {
      deps.rateLimiter.failure(subject, now);
      return fail(c, 401, 'invalid_token');
    }
    deps.rateLimiter.success(subject);
    return c.json(session);
  });

  return app;
}
