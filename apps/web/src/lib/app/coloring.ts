import type { FieldDefinition } from '@journal/core';

// Coloration du calendrier par un champ (décision 11) : 5 paliers d'aplats, jamais de dégradé
// continu. Le palier dit l'intensité de la valeur ; les couleurs sont dans palette.ts.

export type Level = 1 | 2 | 3 | 4 | 5;

/** Types qu'on peut colorer : ceux dont les valeurs s'ordonnent. */
export const COLORABLE_TYPES = ['boolean', 'rating', 'number', 'select'] as const;

export const isColorable = (field: FieldDefinition): boolean =>
  (COLORABLE_TYPES as readonly string[]).includes(field.type);

/** Bornes observées d'un champ numérique : un nombre n'a pas de bornes déclarées. */
export interface Range {
  readonly min: number;
  readonly max: number;
}

export function observedRange(values: Iterable<unknown>): Range | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (typeof v !== 'number') continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return min === Number.POSITIVE_INFINITY ? null : { min, max };
}

/** Rang 0 à 1 sur 5 paliers. */
const step = (ratio: number): Level =>
  (1 + Math.round(Math.max(0, Math.min(1, ratio)) * 4)) as Level;

const ratio = (v: number, { min, max }: Range): number =>
  max === min ? 1 : (v - min) / (max - min);

/** Palier d'une valeur ; null si elle n'est pas renseignée ou que le champ ne se colore pas. */
export function colorLevel(
  field: FieldDefinition,
  value: unknown,
  range: Range | null,
): Level | null {
  if (value === null || value === undefined) return null;
  switch (field.type) {
    case 'boolean':
      return value === true ? 5 : 1;
    case 'rating':
      return step(ratio(value as number, field.options));
    case 'number':
      return range === null ? null : step(ratio(value as number, range));
    case 'select': {
      const index = field.options.choices.findIndex((c) => c.id === value);
      return index === -1
        ? null
        : step(ratio(index, { min: 0, max: field.options.choices.length - 1 }));
    }
    case 'short_text':
      return null;
  }
}
