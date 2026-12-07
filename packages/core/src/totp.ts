import { randomBytes } from './crypto/bytes.ts';

// Profil TOTP (RFC 6238) partagé : le client crée le secret et l'affiche en QR, le serveur
// vérifie les codes (HMAC-SHA-1, dans apps/server). Ce module ne contient que le pur :
// encodage base32 (RFC 4648, sans bourrage) et URI `otpauth://`.

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_SECRET_BYTES = 20;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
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
export function decodeBase32(input: string): Uint8Array<ArrayBuffer> | null {
  const s = input.toUpperCase().replace(/\s/g, '');
  if (s === '' || !/^[A-Z2-7]+$/.test(s)) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = ((value << 5) | BASE32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export const newTotpSecret = (): string => encodeBase32(randomBytes(TOTP_SECRET_BYTES));

/** Secret présenté par groupes de 4 pour une saisie à la main. */
export const groupTotpSecret = (secret: string): string => secret.replace(/(.{4})(?=.)/g, '$1 ');

/** URI `otpauth://` à scanner ; le libellé n'est que l'identifiant, jamais une adresse mail. */
export function otpauthUri(secret: string, identifier: string): string {
  const label = encodeURIComponent(`journal:${identifier}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=journal&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
}
