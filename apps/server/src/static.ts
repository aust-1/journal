import { serveStatic } from '@hono/node-server/serve-static';
import type { Hono } from 'hono';
import type { AppEnv } from './context.ts';

// Le build statique de `apps/web`, servi par le même processus que l'API (même origine : ni
// CORS ni cookie tiers). Les fichiers de `_app/immutable/` portent une empreinte dans leur nom
// et se gardent un an ; tout le reste (index.html, service worker, manifeste) est revalidé à
// chaque chargement, pour qu'une nouvelle version soit vue (et proposée, jamais imposée).

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';
const HAS_EXTENSION = /\.[A-Za-z0-9]+$/;

export function serveWeb(app: Hono<AppEnv>, root: string): void {
  app.use('*', async (c, next) => {
    await next();
    if (c.res.ok) {
      const immutable = c.req.path.startsWith('/_app/immutable/');
      c.header('Cache-Control', immutable ? IMMUTABLE : REVALIDATE);
    }
  });
  app.use('*', serveStatic<AppEnv>({ root }));
  // SPA : une route de page inconnue reçoit la coquille, le routeur client décide ; un fichier
  // absent (« /x.js ») reste un 404.
  const shell = serveStatic<AppEnv>({ root, rewriteRequestPath: () => '/index.html' });
  app.get('*', (c, next) => (HAS_EXTENSION.test(c.req.path) ? next() : shell(c, next)));
}
