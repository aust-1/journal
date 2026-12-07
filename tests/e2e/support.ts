import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeBase32 } from '../../packages/core/src/totp.ts';
import { hotp, totpStep } from '../../apps/server/src/security/totp.ts';

// Environnement de l'e2e : le vrai serveur (API + build web) sur une base SQLite jetable.

export const PORT = 4173;
export const DATABASE_PATH = join(tmpdir(), 'journal-e2e.db');
/** Secret de test, jamais utilisé ailleurs. */
export const PRELOGIN_SECRET = 'e2e-seulement-pas-un-vrai-secret-0123456789';

const CLI = join(import.meta.dirname, '../../apps/server/src/cli.ts');

/** Jeton d'invitation, comme le ferait l'administrateur avec `cli create-invite`. */
export function createInvite(): string {
  const out = execFileSync(process.execPath, [CLI, 'create-invite'], {
    env: { ...process.env, DATABASE_PATH },
    encoding: 'utf8',
  });
  const token = out.trim().split('\n').at(-1);
  if (token === undefined || token === '') throw new Error(`jeton introuvable : ${out}`);
  return token.trim();
}

/** Code TOTP du pas courant (décalé de `offset` pas : un code ne sert qu'une fois). */
export function totp(secret: string, offset = 0): string {
  const key = decodeBase32(secret);
  if (key === null) throw new Error('secret TOTP illisible');
  return hotp(key, totpStep(Date.now()) + offset);
}
