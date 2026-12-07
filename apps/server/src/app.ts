import { Hono } from 'hono';
import { type AppEnv, type Deps, fail } from './context.ts';
import { accountRoutes } from './routes/account.ts';
import { authRoutes } from './routes/auth.ts';
import { deviceRoutes } from './routes/devices.ts';
import { syncRoutes } from './routes/sync.ts';
import { cors } from './security/cors.ts';
import { securityHeaders } from './security/headers.ts';
import { serveWeb } from './static.ts';

// Application Hono sans effet de bord : ses dépendances (base, horloge, journal) sont
// injectées, ce qui permet de la tester entièrement en mémoire.
export function createApp(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // Journal d'accès : méthode, route (motif, jamais l'URL réelle ni ses paramètres), statut,
  // durée. Jamais de corps, d'identifiant d'enregistrement ni d'en-tête d'autorisation.
  app.use('*', async (c, next) => {
    const start = performance.now();
    await next();
    deps.log({
      method: c.req.method,
      route: c.req.path.startsWith('/api/') ? c.req.routePath : 'static',
      status: c.res.status,
      ms: Math.round(performance.now() - start),
    });
  });
  app.use('*', securityHeaders);
  app.use('/api/*', cors);

  // Sonde du healthcheck Docker et d'Uptime Kuma : vérifie aussi l'accès à SQLite.
  app.get('/api/health', (c) => {
    try {
      deps.ping();
      return c.json({ status: 'ok' });
    } catch {
      return fail(c, 503, 'unavailable');
    }
  });
  app.route('/api/auth', authRoutes(deps));
  app.route('/api/account', accountRoutes(deps));
  app.route('/api/devices', deviceRoutes(deps));
  app.route('/api/sync', syncRoutes(deps));
  app.all('/api/*', (c) => fail(c, 404, 'not_found'));

  if (deps.staticDir !== undefined) serveWeb(app, deps.staticDir);

  app.notFound((c) => fail(c, 404, 'not_found'));
  app.onError((err, c) => {
    // Le nom de l'erreur seulement : un message peut citer une valeur reçue.
    deps.log({ level: 'error', error: err.name, route: c.req.routePath });
    return fail(c, 500, 'internal');
  });

  return app;
}
