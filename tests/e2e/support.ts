import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeBase32 } from '../../packages/core/src/totp.ts';
import { hotp, totpStep } from '../../apps/server/src/security/totp.ts';

// Environnement de l'e2e : le vrai serveur (API + build web) sur une base SQLite jetable.

export const PORT = 4173;
export const DATABASE_PATH = join(tmpdir(), 'journal-e2e.db');
/** Copie de la sortie du serveur, pour vérifier ce qu'il journalise. */
export const LOG_PATH = join(tmpdir(), 'journal-e2e.log');
/** Compte créé par compte.test.ts, repris par les parcours (le serveur n'en a qu'un). */
export const ACCOUNT_PATH = join(tmpdir(), 'journal-e2e-account.json');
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

export interface E2eAccount {
  readonly identifier: string;
  readonly password: string;
  readonly totpSecret: string;
  /** Dernier pas TOTP accepté : le serveur refuse tout pas qui n'est pas plus récent. */
  readonly lastStep: number;
}

export function saveAccount(account: E2eAccount): void {
  writeFileSync(ACCOUNT_PATH, JSON.stringify(account));
}

export const loadAccount = (): E2eAccount =>
  JSON.parse(readFileSync(ACCOUNT_PATH, 'utf8')) as E2eAccount;

/**
 * Code d'un pas jamais utilisé, dans la fenêtre acceptée (±1 pas) : attend le pas suivant si
 * le dernier code a déjà pris de l'avance. Enregistre le pas consommé.
 */
export async function freshCode(): Promise<string> {
  const account = loadAccount();
  const key = decodeBase32(account.totpSecret);
  if (key === null) throw new Error('secret TOTP illisible');
  const step = Math.max(account.lastStep + 1, totpStep(Date.now()) - 1);
  while (step > totpStep(Date.now()) + 1) {
    await new Promise((r) => setTimeout(r, 1000));
  }
  saveAccount({ ...account, lastStep: step });
  return hotp(key, step);
}
