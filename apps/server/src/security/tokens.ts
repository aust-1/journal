import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Jetons opaques de 256 bits (appareil, invitation, récupération). Le serveur n'en garde que
// l'empreinte SHA-256 : une copie de la base ne permet pas de se faire passer pour un appareil.

export const newToken = (): string => randomBytes(32).toString('base64url');

export const hashToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

/** Forme d'un jeton émis par `newToken`, vérifiée avant toute requête en base. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** HMAC-SHA-256 avec séparation de domaine : `purpose` empêche deux usages de se confondre. */
export function keyedHash(secret: Buffer, purpose: string, value: string): Buffer {
  return createHmac('sha256', secret).update(`${purpose}\0${value}`, 'utf8').digest();
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}
