import { createHmac, randomBytes } from 'node:crypto';

// TOTP (RFC 6238) : HMAC-SHA-1, 6 chiffres, pas de 30 s, le seul profil que toutes les
// applications d'authentification acceptent. Une vingtaine de lignes testées contre les
// vecteurs de la RFC valent mieux qu'une dépendance de plus.

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Pas tolérés de part et d'autre (dérive d'horloge du téléphone). */
export const TOTP_WINDOW = 1;
export const TOTP_SECRET_BYTES = 20;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32.charAt((value << (5 - bits)) & 31);
  return out;
}

/** Décode un secret base32 (casse et espaces ignorés, sans bourrage) ; null s'il est invalide. */
export function decodeBase32(input: string): Buffer | null {
  const s = input.toUpperCase().replace(/\s/g, '');
  if (s === '' || !/^[A-Z2-7]+$/.test(s)) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = (): string => encodeBase32(randomBytes(TOTP_SECRET_BYTES));

export const totpStep = (nowMs: number): number => Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);

/** Code du pas donné (RFC 4226, troncature dynamique). */
export function hotp(secret: Buffer, step: number, digits = TOTP_DIGITS): string {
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
  secret: Buffer,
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

/** URI `otpauth://` à scanner ; le libellé n'est que l'identifiant, jamais une adresse mail. */
export function otpauthUri(secret: string, identifier: string): string {
  const label = encodeURIComponent(`journal:${identifier}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=journal&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
}
