import { z } from 'zod';
import { encodeParts, fromBase64Url, randomBytes, toBase64Url } from './bytes.ts';
import type { DataKeys } from './keys.ts';
import { pad, unpad } from './padding.ts';
import { base64UrlSchema, NONCE_LENGTH, TAG_LENGTH } from './schemas.ts';

// Enveloppe d'un enregistrement synchronisé : `{ v, kid, nonce, ct }`, AES-256-GCM.
// Les données associées lient le chiffré à toutes ses métadonnées en clair : le serveur ne
// peut ni déplacer une enveloppe sur un autre identifiant, ni la recoller sur une horloge plus
// récente, ni basculer son drapeau de suppression (ADR 0002).

const MIN_CIPHERTEXT = 256 + TAG_LENGTH;
const MAX_CIPHERTEXT = 512 * 1024;

export const envelopeSchema = z.strictObject({
  v: z.literal(1),
  kid: z.int().min(1),
  nonce: base64UrlSchema(NONCE_LENGTH),
  ct: base64UrlSchema(MIN_CIPHERTEXT, MAX_CIPHERTEXT),
});

export type Envelope = z.infer<typeof envelopeSchema>;

/** Métadonnées en clair d'un enregistrement, toutes authentifiées. */
export interface RecordMeta {
  readonly type: string;
  readonly id: string;
  readonly hlc: string;
  readonly deleted: boolean;
  readonly deviceId: string;
}

/** Trousseau : clés d'une génération donnée, ou undefined si elle est inconnue. */
export type Keyring = (kid: number) => DataKeys | undefined;

export class EnvelopeError extends Error {
  override readonly name = 'EnvelopeError';
}

const additionalData = (meta: RecordMeta, v: number, kid: number): Uint8Array<ArrayBuffer> =>
  encodeParts([
    'journal/rec',
    String(v),
    String(kid),
    meta.type,
    meta.id,
    meta.hlc,
    meta.deleted ? '1' : '0',
    meta.deviceId,
  ]);

export async function seal(
  keys: DataKeys,
  meta: RecordMeta,
  plaintext: Uint8Array,
): Promise<Envelope> {
  const nonce = randomBytes(NONCE_LENGTH);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: additionalData(meta, 1, keys.kid) },
    keys.enc,
    pad(plaintext),
  );
  return { v: 1, kid: keys.kid, nonce: toBase64Url(nonce), ct: toBase64Url(new Uint8Array(ct)) };
}

export async function open(
  keyring: Keyring,
  meta: RecordMeta,
  envelope: Envelope,
): Promise<Uint8Array<ArrayBuffer>> {
  const parsed = envelopeSchema.safeParse(envelope);
  if (!parsed.success) throw new EnvelopeError('enveloppe mal formée');
  const { v, kid, nonce, ct } = parsed.data;
  const keys = keyring(kid);
  if (!keys) throw new EnvelopeError(`génération de clé inconnue : ${kid}`);
  let padded: Uint8Array;
  try {
    padded = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64Url(nonce), additionalData: additionalData(meta, v, kid) },
        keys.enc,
        fromBase64Url(ct),
      ),
    );
  } catch {
    throw new EnvelopeError('enveloppe altérée ou métadonnées modifiées');
  }
  return unpad(padded);
}
