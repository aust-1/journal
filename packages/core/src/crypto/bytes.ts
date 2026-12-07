// Conversions d'octets sans dépendance : UTF-8, base64url strict, aléa, encodage canonique.

export class EncodingError extends Error {
  override readonly name = 'EncodingError';
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const utf8 = (s: string): Uint8Array<ArrayBuffer> => encoder.encode(s);

export function fromUtf8(bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes);
  } catch {
    throw new EncodingError('UTF-8 invalide');
  }
}

const B64URL = /^[A-Za-z0-9_-]*$/;

/** Base64url sans bourrage (RFC 4648 §5). */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Décode un base64url canonique, ou null : caractère hors alphabet, bourrage, longueur
 * impossible, ou bits de fin inutilisés non nuls (une seule écriture valide par contenu).
 */
export function decodeBase64Url(s: string): Uint8Array<ArrayBuffer> | null {
  // Alphabet et longueur vérifiés d'abord : `atob` ne peut alors plus lever.
  if (!B64URL.test(s) || s.length % 4 === 1) return null;
  const binary = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return toBase64Url(bytes) === s ? bytes : null;
}

export function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const bytes = decodeBase64Url(s);
  if (bytes === null) throw new EncodingError('base64url invalide ou non canonique');
  return bytes;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function u32(n: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n);
  return out;
}

/**
 * Encodage canonique d'une liste de chaînes : chaque élément préfixé de sa longueur (32 bits,
 * gros-boutiste). Deux listes différentes ne donnent jamais les mêmes octets, contrairement
 * à une concaténation avec séparateur (« a|b » + « c » = « a » + « b|c »).
 */
export function encodeParts(parts: readonly string[]): Uint8Array<ArrayBuffer> {
  return concatBytes(
    ...parts.flatMap((p) => {
      const bytes = utf8(p);
      return [u32(bytes.length), bytes];
    }),
  );
}
