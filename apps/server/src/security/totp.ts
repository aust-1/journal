import { createHmac } from 'node:crypto';
import { TOTP_DIGITS, TOTP_STEP_SECONDS } from '@journal/core';

// Vérification TOTP (RFC 6238) : HMAC-SHA-1, 6 chiffres, pas de 30 s, le seul profil que toutes
// les applications d'authentification acceptent. Une vingtaine de lignes testées contre les
// vecteurs de la RFC valent mieux qu'une dépendance de plus. Base32 et URI : @journal/core.

/** Pas tolérés de part et d'autre (dérive d'horloge du téléphone). */
export const TOTP_WINDOW = 1;

export const totpStep = (nowMs: number): number => Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);

/** Code du pas donné (RFC 4226, troncature dynamique). */
export function hotp(secret: Uint8Array, step: number, digits = TOTP_DIGITS): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 0x0f;
  const code = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(code % 10 ** digits).padStart(digits, '0');
}

/**
 * Vérifie un code dans la fenêtre ±1 pas. Renvoie le pas reconnu, ou null. Un pas inférieur ou
 * égal à `lastStep` (déjà utilisé) est refusé : un code intercepté ne sert qu'une fois.
 */
export function verifyTotp(
  secret: Uint8Array,
  code: string,
  nowMs: number,
  lastStep: number,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = totpStep(nowMs);
  for (let delta = -TOTP_WINDOW; delta <= TOTP_WINDOW; delta++) {
    const step = current + delta;
    if (step > lastStep && hotp(secret, step) === code) return step;
  }
  return null;
}
