import { z } from 'zod';
import { encodeParts, fromBase64Url, randomBytes, toBase64Url } from './bytes.ts';
import { KEY_LENGTH } from './kdf.ts';
import { base64UrlSchema, NONCE_LENGTH, TAG_LENGTH } from './schemas.ts';

// Enveloppement de `data_key` par une clé dérivée du mot de passe ou de la clé de
// récupération. Le serveur stocke les deux enveloppes sans pouvoir en ouvrir aucune.

export const wrappedKeySchema = z.strictObject({
  v: z.literal(1),
  nonce: base64UrlSchema(NONCE_LENGTH),
  ct: base64UrlSchema(KEY_LENGTH + TAG_LENGTH),
});

export type WrappedKey = z.infer<typeof wrappedKeySchema>;

export type WrapPurpose = 'password' | 'recovery';

export class UnwrapError extends Error {
  override readonly name = 'UnwrapError';
}

// L'usage entre dans les données associées : une enveloppe « recovery » ne s'ouvre jamais
// comme une enveloppe « password », même si les deux clés étaient égales.
const additionalData = (purpose: WrapPurpose): Uint8Array<ArrayBuffer> =>
  encodeParts(['journal/wrap', '1', purpose]);

export async function wrapDataKey(
  wrapKey: CryptoKey,
  dataKey: Uint8Array<ArrayBuffer>,
  purpose: WrapPurpose,
): Promise<WrappedKey> {
  if (dataKey.length !== KEY_LENGTH) throw new UnwrapError('clé de données de taille invalide');
  const nonce = randomBytes(NONCE_LENGTH);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: additionalData(purpose) },
    wrapKey,
    dataKey,
  );
  return { v: 1, nonce: toBase64Url(nonce), ct: toBase64Url(new Uint8Array(ct)) };
}

/** Ouvre l'enveloppe ; mauvaise clé ou enveloppe altérée : `UnwrapError`. */
export async function unwrapDataKey(
  wrapKey: CryptoKey,
  wrapped: WrappedKey,
  purpose: WrapPurpose,
): Promise<Uint8Array<ArrayBuffer>> {
  const parsed = wrappedKeySchema.safeParse(wrapped);
  if (!parsed.success) throw new UnwrapError('enveloppe de clé mal formée');
  try {
    const raw = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromBase64Url(parsed.data.nonce),
        additionalData: additionalData(purpose),
      },
      wrapKey,
      fromBase64Url(parsed.data.ct),
    );
    return new Uint8Array(raw);
  } catch {
    throw new UnwrapError('clé incorrecte ou enveloppe altérée');
  }
}
