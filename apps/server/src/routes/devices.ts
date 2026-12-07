import { and, asc, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { type AppEnv, type Deps, fail } from '../context.ts';
import { devices } from '../db/schema.ts';
import { clearSessionCookie, requireDevice } from '../security/session.ts';

// /api/devices : appareils connectés et révocation (ADR 0001). Le nom de chaque appareil est
// un enregistrement chiffré `device_name` synchronisé : le serveur ne le connaît pas.

export function deviceRoutes(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use('*', requireDevice(deps));

  app.get('/', (c) => {
    const rows = deps.db
      .select({
        id: devices.id,
        transport: devices.transport,
        createdAt: devices.createdAt,
        lastUsedAt: devices.lastUsedAt,
      })
      .from(devices)
      .where(isNull(devices.revokedAt))
      .orderBy(asc(devices.createdAt))
      .all();
    const current = c.get('deviceId');
    return c.json({ devices: rows.map((d) => ({ ...d, current: d.id === current })) });
  });

  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const revoked = deps.db
      .update(devices)
      .set({ revokedAt: deps.now() })
      .where(and(eq(devices.id, id), isNull(devices.revokedAt)))
      .run();
    if (revoked.changes === 0) return fail(c, 404, 'not_found');
    // Révoquer l'appareil courant équivaut à une déconnexion.
    if (id === c.get('deviceId')) clearSessionCookie(c);
    return c.body(null, 204);
  });

  return app;
}
