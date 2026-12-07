import { z } from 'zod';
import { decodeBase64Url } from './bytes.ts';

/** Chaîne base64url canonique dont le contenu décodé fait entre `min` et `max` octets. */
export function base64UrlSchema(min: number, max = min): z.ZodType<string> {
  return z.string().refine(
    (s) => {
      const bytes = decodeBase64Url(s);
      return bytes !== null && bytes.length >= min && bytes.length <= max;
    },
    `base64url de ${min === max ? min : `${min} à ${max}`} octets attendu`,
  );
}

export const NONCE_LENGTH = 12;
export const TAG_LENGTH = 16;
