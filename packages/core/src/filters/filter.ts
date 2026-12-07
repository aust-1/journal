import { z } from 'zod';
import type { FieldType } from '../fields/registry.ts';
import type { ConditionTypeModule } from './condition-type.ts';
import { booleanConditions } from './types/boolean.ts';
import { longTextConditions } from './types/long-text.ts';
import { numericConditions } from './types/numeric.ts';
import { selectConditions } from './types/select.ts';
import { shortTextConditions } from './types/short-text.ts';

// Filtres : des conditions sur les champs, combinées par « toutes » ou « au moins une ».
// Une ligne par type ici et dans `conditionSchema`.

export const CONDITION_TYPES = {
  boolean: booleanConditions,
  rating: numericConditions,
  number: numericConditions,
  short_text: shortTextConditions,
  select: selectConditions,
  long_text: longTextConditions,
} as const satisfies Record<FieldType, unknown>;

const fieldId = z.uuid({ version: 'v4' });

/** Une condition retient le type du champ à sa création : un champ converti depuis l'écarte. */
export const conditionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    fieldId,
    type: z.literal('boolean'),
    condition: booleanConditions.conditionSchema,
  }),
  z.strictObject({
    fieldId,
    type: z.literal('rating'),
    condition: numericConditions.conditionSchema,
  }),
  z.strictObject({
    fieldId,
    type: z.literal('number'),
    condition: numericConditions.conditionSchema,
  }),
  z.strictObject({
    fieldId,
    type: z.literal('short_text'),
    condition: shortTextConditions.conditionSchema,
  }),
  z.strictObject({
    fieldId,
    type: z.literal('select'),
    condition: selectConditions.conditionSchema,
  }),
  z.strictObject({
    fieldId,
    type: z.literal('long_text'),
    condition: longTextConditions.conditionSchema,
  }),
]);

export type Condition = z.infer<typeof conditionSchema>;

export const MAX_CONDITIONS = 20;

export const filterSchema = z.strictObject({
  match: z.enum(['all', 'any']),
  conditions: z.array(conditionSchema).max(MAX_CONDITIONS),
});

export type Filter = z.infer<typeof filterSchema>;

export const EMPTY_FILTER: Filter = { match: 'all', conditions: [] };

/** Filtre enregistré et nommé (contenu chiffré d'un enregistrement `filter`). */
export const savedFilterSchema = z.strictObject({
  id: z.uuid({ version: 'v4' }),
  name: z.string().trim().min(1).max(60),
  filter: filterSchema,
});

export type SavedFilter = z.infer<typeof savedFilterSchema>;

/** Un jour déchiffré : valeur de chaque champ renseigné, indexée par identifiant de champ. */
export interface Day {
  readonly date: string;
  readonly values: ReadonlyMap<string, unknown>;
}

export interface FilterField {
  readonly id: string;
  readonly type: FieldType;
  readonly options: unknown;
}

export interface CompiledFilter {
  test(day: Day): boolean;
  /** Conditions écartées : champ supprimé définitivement ou dont le type a changé. */
  readonly ignored: readonly Condition[];
}

function moduleOf(type: FieldType): ConditionTypeModule<{ op: string }, unknown, unknown> {
  // `type` et `condition` ne sont pas reliés par TypeScript à travers l'union : le module est
  // vu sous son contrat générique. La condition a été validée par `conditionSchema`.
  return CONDITION_TYPES[type] as ConditionTypeModule<{ op: string }, unknown, unknown>;
}

export function compileFilter(filter: Filter, fields: readonly FilterField[]): CompiledFilter {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const active: { condition: Condition; field: FilterField }[] = [];
  const ignored: Condition[] = [];
  for (const condition of filter.conditions) {
    const field = byId.get(condition.fieldId);
    if (field && field.type === condition.type) active.push({ condition, field });
    else ignored.push(condition);
  }
  const one = (day: Day, { condition, field }: (typeof active)[number]): boolean =>
    moduleOf(field.type).matches(
      condition.condition,
      day.values.get(field.id) ?? null,
      field.options,
    );
  return {
    ignored,
    // Aucune condition active : le filtre ne restreint rien, quel que soit le mode.
    test: (day) =>
      active.length === 0 ||
      (filter.match === 'all' ? active.every((a) => one(day, a)) : active.some((a) => one(day, a))),
  };
}

/** Vrai si la condition porte du texte saisi (jamais dans l'URL). */
export const conditionCarriesText = (c: Condition): boolean =>
  moduleOf(c.type).carriesText(c.condition);
