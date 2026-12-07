import { z } from 'zod';
import type { FieldTypeModule } from './field-type.ts';
import { fieldKeySchema } from './keys.ts';
import { booleanField } from './types/boolean.ts';
import { longTextField } from './types/long-text.ts';
import { numberField } from './types/number.ts';
import { ratingField } from './types/rating.ts';
import { selectField } from './types/select.ts';
import { shortTextField } from './types/short-text.ts';

// Registre des types de champs : une ligne par type ici et dans `fieldDefinitionSchema`.

export const FIELD_TYPES = {
  boolean: booleanField,
  rating: ratingField,
  short_text: shortTextField,
  number: numberField,
  select: selectField,
  long_text: longTextField,
} as const;

export type FieldType = keyof typeof FIELD_TYPES;

/** Types proposés à la création ; `long_text` est réservé au journal intégré. */
export const USER_FIELD_TYPES = [
  'boolean',
  'rating',
  'short_text',
  'number',
  'select',
] as const satisfies readonly FieldType[];

export type UserFieldType = (typeof USER_FIELD_TYPES)[number];

const base = {
  /** UUID v4 aléatoire : un v7 révélerait au serveur la date de création (ADR 0002). */
  id: z.uuid({ version: 'v4' }),
  key: fieldKeySchema,
  label: z.string().trim().min(1).max(60),
  /** Ordre d'affichage ; à égalité, l'identifiant départage. */
  position: z.number(),
  /** Archivé = masqué, valeurs conservées, restaurable. */
  archivedAt: z.iso.datetime().nullable(),
};

/** Définition d'un champ créé par l'utilisateur (contenu chiffré d'un enregistrement `field`). */
export const fieldDefinitionSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('boolean'), options: booleanField.optionsSchema }),
  z.strictObject({ ...base, type: z.literal('rating'), options: ratingField.optionsSchema }),
  z.strictObject({ ...base, type: z.literal('short_text'), options: shortTextField.optionsSchema }),
  z.strictObject({ ...base, type: z.literal('number'), options: numberField.optionsSchema }),
  z.strictObject({ ...base, type: z.literal('select'), options: selectField.optionsSchema }),
]);

export type FieldDefinition = z.infer<typeof fieldDefinitionSchema>;

/** Journal : champ intégré, présent sur chaque jour, ni renommable ni supprimable. */
export const JOURNAL_FIELD = {
  // Identifiant fixe, jamais transmis en clair : il n'entre que dans le HMAC des cellules.
  id: '00000000-0000-4000-8000-00000000a001',
  key: 'journal',
  label: 'Journal',
  type: 'long_text',
  options: {},
} as const;

/** Ce dont la lecture d'une valeur a besoin : un champ utilisateur ou le journal. */
export interface FieldShape {
  readonly type: FieldType;
  readonly options: unknown;
}

function moduleOf(field: FieldShape): FieldTypeModule<FieldType, unknown, unknown> {
  // TypeScript ne relie pas `type` et `options` à travers l'union : le module est vu sous son
  // contrat générique. Les options ont été validées avec la définition du champ.
  return FIELD_TYPES[field.type] as FieldTypeModule<FieldType, unknown, unknown>;
}

export type CellValueResult =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };

/**
 * Valide une valeur saisie ou déchiffrée pour un champ. `null` signifie « non renseigné » :
 * absence, ou valeur que le type considère comme vide (texte blanc).
 */
export function parseCellValue(field: FieldShape, raw: unknown): CellValueResult {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const module = moduleOf(field);
  const parsed = module.valueSchema(field.options).safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join(' ; ') };
  }
  return { ok: true, value: module.isEmpty(parsed.data) ? null : parsed.data };
}
