import { Hono } from 'hono';

// Application Hono sans effet de bord : construite ici, servie par index.ts, testée en mémoire.
export function createApp(): Hono {
  const app = new Hono();

  // Sonde du healthcheck Docker et d'Uptime Kuma. Vérifiera aussi l'accès à SQLite (lot 4).
  app.get('/api/health', (c) => c.json({ status: 'ok' }));

  return app;
}
