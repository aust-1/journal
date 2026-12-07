import type { FieldTypeModule } from './fields/field-type.ts';
import { FIELD_TYPES } from './fields/registry.ts';
import type { Day, FilterField } from './filters/filter.ts';

// Tri de la vue liste : par date ou par la valeur d'un champ, croissant ou décroissant. Les
// jours sans valeur restent toujours en dernier, quel que soit le sens ; à valeur égale, la
// date départage (croissante), pour un ordre stable et prévisible.

export type SortKey =
  { readonly by: 'date' } | { readonly by: 'field'; readonly field: FilterField };

export type SortDirection = 'asc' | 'desc';

const byDate = (a: Day, b: Day): number => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

export function sortDays(days: readonly Day[], key: SortKey, direction: SortDirection): Day[] {
  const sign = direction === 'asc' ? 1 : -1;
  if (key.by === 'date') return [...days].sort((a, b) => sign * byDate(a, b));

  const { field } = key;
  // Le module est vu sous son contrat générique : les valeurs ont été validées pour ce champ.
  const module = FIELD_TYPES[field.type] as FieldTypeModule<string, unknown, unknown>;
  return [...days].sort((a, b) => {
    const va = a.values.get(field.id) ?? null;
    const vb = b.values.get(field.id) ?? null;
    if (va === null && vb === null) return byDate(a, b);
    if (va === null) return 1;
    if (vb === null) return -1;
    return sign * module.compare(va, vb, field.options) || byDate(a, b);
  });
}
