import { eq, lt } from 'drizzle-orm';
import type { Db } from '../db/open.ts';
import { account, invites } from '../db/schema.ts';
import { hashToken, newToken } from '../security/tokens.ts';
import { newTotpSecret, otpauthUri } from '../security/totp.ts';

// Commandes d'administration, lancées sur le serveur (`docker compose exec journal …`) :
// l'accès root au VPS est la preuve d'identité, pour un compte unique.

export const INVITE_TTL_MS = 30 * 60 * 1000;

export class CommandError extends Error {
  override readonly name = 'CommandError';
}

/** Jeton d'initialisation à usage unique ; seul son haché est gardé. */
export function createInvite(db: Db, now: number): { token: string; expiresAt: number } {
  if (db.select({ id: account.id }).from(account).get() !== undefined) {
    throw new CommandError('un compte existe déjà : aucune initialisation possible');
  }
  const token = newToken();
  const expiresAt = now + INVITE_TTL_MS;
  db.transaction((tx) => {
    tx.delete(invites).where(lt(invites.expiresAt, now)).run();
    tx.insert(invites)
      .values({ tokenHash: hashToken(token), expiresAt })
      .run();
  });
  return { token, expiresAt };
}

/** Nouveau secret TOTP (téléphone perdu) : l'ancien cesse aussitôt d'être accepté. */
export function resetTotp(db: Db): { secret: string; uri: string } {
  const row = db.select({ identifier: account.identifier }).from(account).get();
  if (row === undefined) throw new CommandError('aucun compte');
  const secret = newTotpSecret();
  db.update(account).set({ totpSecret: secret, totpLastStep: 0 }).where(eq(account.id, 1)).run();
  return { secret, uri: otpauthUri(secret, row.identifier) };
}
