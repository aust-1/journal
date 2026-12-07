import { wrappedKeySchema } from '@journal/core';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { type AppEnv, clientIp, type Ctx, type Deps, fail, readBody } from '../context.ts';
import type { Tx } from '../db/open.ts';
import { account, devices } from '../db/schema.ts';
import { authKeySchema, decoyHash, hashAuthKey, totpCodeSchema } from '../security/credentials.ts';
import { requireDevice } from '../security/session.ts';
import { authenticate, getAccount, parseKdf, passwordMaterialSchema, throttled } from './auth.ts';

// /api/account : matériel du compte (pour qu'un appareil reprenne un changement de mot de
// passe fait ailleurs, et pour l'export chiffré), changement de mot de passe, nouvelle clé de récupération. Chaque
// modification exige à nouveau la clé d'authentification actuelle et un code TOTP.

const currentSchema = z.strictObject({ authKey: authKeySchema, totp: totpCodeSchema });

const passwordChangeSchema = z.strictObject({
  current: currentSchema,
  next: passwordMaterialSchema,
  revokeOtherDevices: z.boolean(),
});

const recoveryChangeSchema = z.strictObject({
  current: currentSchema,
  next: z.strictObject({ recoveryAuthKey: authKeySchema, wrappedRecovery: wrappedKeySchema }),
});

export function accountRoutes(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const decoy = decoyHash(deps.argon2);
  app.use('*', requireDevice(deps));

  app.get('/', (c) => {
    const row = getAccount(deps.db);
    if (row === undefined) return fail(c, 404, 'not_found');
    return c.json({
      identifier: row.identifier,
      salt: row.salt,
      kdf: parseKdf(row),
      wrappedPassword: JSON.parse(row.wrappedPassword) as unknown,
      // Pour l'export chiffré, restaurable avec la clé de récupération.
      wrappedRecovery: JSON.parse(row.wrappedRecovery) as unknown,
      deviceId: c.get('deviceId'),
    });
  });

  /**
   * Vérifie la clé actuelle et le code, puis applique `write` dans la même transaction que la
   * consommation du code. Renvoie la réponse d'erreur, ou null si tout a réussi.
   */
  async function reauthenticated(
    c: Ctx,
    current: z.infer<typeof currentSchema>,
    write: (tx: Tx) => void,
  ): Promise<Response | null> {
    // Compteur propre à l'appareil : un jeton volé ne permet pas d'essayer sans fin.
    const subject = { ip: clientIp(c), identifier: `appareil:${c.get('deviceId')}` };
    const limited = throttled(c, deps, subject);
    if (limited) return limited;
    const done = await authenticate(
      deps,
      decoy,
      { key: current.authKey, totp: current.totp, which: 'authHash' },
      write,
    );
    if (done === null) {
      deps.rateLimiter.failure(subject, deps.now());
      return fail(c, 401, 'invalid_credentials');
    }
    deps.rateLimiter.success(subject);
    return null;
  }

  app.post('/password', async (c) => {
    const body = await readBody(c, passwordChangeSchema);
    if (body === null) return fail(c, 400, 'invalid_request');
    const authHash = await hashAuthKey(body.next.authKey, deps.argon2);
    const error = await reauthenticated(c, body.current, (tx) => {
      tx.update(account)
        .set({
          salt: body.next.salt,
          kdf: JSON.stringify(body.next.kdf),
          authHash,
          wrappedPassword: JSON.stringify(body.next.wrappedPassword),
        })
        .where(eq(account.id, 1))
        .run();
      if (body.revokeOtherDevices) {
        tx.update(devices)
          .set({ revokedAt: deps.now() })
          .where(and(isNull(devices.revokedAt), ne(devices.id, c.get('deviceId'))))
          .run();
      }
    });
    return error ?? c.body(null, 204);
  });

  app.post('/recovery', async (c) => {
    const body = await readBody(c, recoveryChangeSchema);
    if (body === null) return fail(c, 400, 'invalid_request');
    const recoveryAuthHash = await hashAuthKey(body.next.recoveryAuthKey, deps.argon2);
    const error = await reauthenticated(c, body.current, (tx) => {
      tx.update(account)
        .set({ recoveryAuthHash, wrappedRecovery: JSON.stringify(body.next.wrappedRecovery) })
        .where(eq(account.id, 1))
        .run();
    });
    return error ?? c.body(null, 204);
  });

  return app;
}
