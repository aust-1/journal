import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { SERVER_ARGON2 } from './context.ts';
import { openDatabase } from './db/open.ts';
import { RateLimiter } from './security/rate-limit.ts';

const config = loadConfig(process.env);
const { db, sqlite } = openDatabase(config.databasePath);

const app = createApp({
  db,
  ping: () => sqlite.prepare('SELECT 1').get(),
  secret: config.serverSecret,
  now: Date.now,
  argon2: SERVER_ARGON2,
  rateLimiter: new RateLimiter(db, config.serverSecret),
  staticDir: config.staticDir,
  log: (entry) => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry })),
});

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(JSON.stringify({ t: new Date().toISOString(), event: 'listen', port: info.port }));
});

// `docker compose stop` (et `backup.sh --stop`) envoie SIGTERM : la base est fermée proprement,
// le WAL reporté dans le fichier principal.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => {
      sqlite.close();
      process.exit(0);
    });
  });
}
