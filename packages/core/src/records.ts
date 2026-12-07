import { z } from 'zod';
import { fromUtf8, utf8 } from './crypto/bytes.ts';
import { type Envelope, type Keyring, open, type RecordMeta, seal } from './crypto/envelope.ts';
import type { DataKeys } from './crypto/keys.ts';
import { DEFAULT_ROLLOVER, isoDateSchema, rolloverSchema } from './dates.ts';
import { fieldDefinitionSchema } from './fields/registry.ts';
import { savedFilterSchema } from './filters/filter.ts';
import { parseHlc } from './hlc.ts';

// Enregistrements synchronisés : un type en clair (nécessaire aux données associées), un
// contenu chiffré validé par le schéma de son type à chaque ouverture. Une suppression
// (tombstone) chiffre un contenu vide.

export const RECORD_TYPES = [
  'cell',
  'field',
  'filter',
  'settings',
  'conflict_resolution',
  'device_name',
] as const;

export type RecordType = (typeof RECORD_TYPES)[number];

export const hlcSchema = z.string().refine((s) => {
  try {
    parseHlc(s);
    return true;
  } catch {
    return false;
  }
}, 'horloge invalide');

/** Valeur d'une cellule : la validation selon le champ se fait à la lecture, champ connu. */
const cellSchema = z.strictObject({
  date: isoDateSchema,
  fieldId: z.uuid({ version: 'v4' }),
  value: z
    .unknown()
    .refine((v) => v !== null && v !== undefined, 'cellule vide : tombstone attendue'),
});

export const settingsSchema = z.strictObject({
  theme: z.enum(['light', 'dark', 'system']),
  rollover: rolloverSchema,
  /** Verrouillage local après N minutes d'inactivité ; null : désactivé. */
  lockAfterMinutes: z.int().min(1).max(1440).nullable(),
});

export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  rollover: DEFAULT_ROLLOVER,
  lockAfterMinutes: null,
};

/** Un conflit traité (fusion manuelle faite ou version écartée) : il n'est plus signalé. */
const conflictResolutionSchema = z.strictObject({
  recordId: z.string().min(1).max(64),
  hlc: hlcSchema,
});

const deviceNameSchema = z.strictObject({
  deviceId: z.uuid({ version: 'v4' }),
  name: z.string().trim().min(1).max(60),
});

export const PAYLOAD_SCHEMAS = {
  cell: cellSchema,
  field: fieldDefinitionSchema,
  filter: savedFilterSchema,
  settings: settingsSchema,
  conflict_resolution: conflictResolutionSchema,
  device_name: deviceNameSchema,
} as const satisfies Record<RecordType, z.ZodType>;

export type Payload<T extends RecordType> = z.infer<(typeof PAYLOAD_SCHEMAS)[T]>;

export class RecordError extends Error {
  override readonly name = 'RecordError';
}

type TypedMeta<T extends RecordType> = RecordMeta & { readonly type: T };

/** Chiffre un enregistrement ; `payload` null pour une suppression, et seulement dans ce cas. */
export async function sealRecord<T extends RecordType>(
  keys: DataKeys,
  meta: TypedMeta<T>,
  payload: Payload<T> | null,
): Promise<Envelope> {
  if (meta.deleted !== (payload === null)) {
    throw new RecordError('une suppression, et elle seule, a un contenu vide');
  }
  if (payload === null) return seal(keys, meta, new Uint8Array(0));
  const valid = PAYLOAD_SCHEMAS[meta.type].safeParse(payload);
  if (!valid.success) throw new RecordError(`contenu ${meta.type} invalide`);
  return seal(keys, meta, utf8(JSON.stringify(valid.data)));
}

/** Déchiffre et valide ; null pour une suppression. */
export async function openRecord<T extends RecordType>(
  keyring: Keyring,
  meta: TypedMeta<T>,
  envelope: Envelope,
): Promise<Payload<T> | null> {
  const plaintext = await open(keyring, meta, envelope);
  if (meta.deleted) {
    if (plaintext.length !== 0) throw new RecordError('suppression avec contenu');
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(fromUtf8(plaintext));
  } catch {
    throw new RecordError('contenu illisible');
  }
  const parsed = PAYLOAD_SCHEMAS[meta.type].safeParse(json);
  if (!parsed.success) throw new RecordError(`contenu ${meta.type} invalide`);
  return parsed.data as Payload<T>;
}
