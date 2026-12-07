import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DATABASE_PATH, PORT, PRELOGIN_SECRET } from './support.ts';

// Serveur de l'e2e : base neuve à chaque lancement, build de apps/web servi par le serveur
// lui-même, comme en production (même origine, cookie `__Host-`).

for (const suffix of ['', '-wal', '-shm']) rmSync(`${DATABASE_PATH}${suffix}`, { force: true });

const root = join(import.meta.dirname, '../..');
const server = spawn(process.execPath, [join(root, 'apps/server/src/index.ts')], {
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: String(PORT),
    DATABASE_PATH,
    PRELOGIN_SECRET,
    STATIC_DIR: join(root, 'apps/web/build'),
  },
});

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => server.kill(signal));
server.on('exit', (code) => process.exit(code ?? 0));
