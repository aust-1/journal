// Bourrage par paliers avant chiffrement : un chiffré ne révèle sa taille qu'au palier près.
// Format : [longueur, 32 bits gros-boutiste][contenu][zéros jusqu'au palier].
// Paliers : 256 o, puis puissances de 2 jusqu'à 16 Kio, puis multiples de 16 Kio.

export class PaddingError extends Error {
  override readonly name = 'PaddingError';
}

const MIN_BUCKET = 256;
const LARGE_STEP = 16 * 1024;
const HEADER = 4;

/** Taille bourrée d'un contenu de `contentLength` octets. */
export function bucketSize(contentLength: number): number {
  const needed = contentLength + HEADER;
  if (needed > LARGE_STEP) return Math.ceil(needed / LARGE_STEP) * LARGE_STEP;
  let size = MIN_BUCKET;
  while (size < needed) size *= 2;
  return size;
}

export function pad(content: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bucketSize(content.length));
  new DataView(out.buffer).setUint32(0, content.length);
  out.set(content, HEADER);
  return out;
}

/** Retire le bourrage ; refuse toute forme qui ne sortirait pas de `pad` (taille, zéros). */
export function unpad(padded: Uint8Array): Uint8Array<ArrayBuffer> {
  if (padded.length < MIN_BUCKET) throw new PaddingError('taille hors palier');
  const length = new DataView(padded.buffer, padded.byteOffset, padded.byteLength).getUint32(0);
  if (length > padded.length - HEADER || bucketSize(length) !== padded.length) {
    throw new PaddingError('longueur incohérente avec le palier');
  }
  if (padded.subarray(HEADER + length).some((b) => b !== 0)) {
    throw new PaddingError('bourrage non nul');
  }
  return padded.slice(HEADER, HEADER + length);
}
