import type { FieldDefinition } from '@journal/core';

// Affichage d'une valeur dans la vue liste et les conflits : une ligne courte, en français.

const NUMBER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });

export const EMPTY_VALUE = '—';

export function formatValue(
  field: FieldDefinition | { readonly type: 'long_text' },
  value: unknown,
): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  switch (field.type) {
    case 'boolean':
      return value === true ? 'oui' : 'non';
    case 'rating':
      return `${String(value)}/${field.options.max}`;
    case 'number': {
      const text = NUMBER.format(value as number);
      return field.options.unit === null ? text : `${text} ${field.options.unit}`;
    }
    case 'select':
      return field.options.choices.find((c) => c.id === value)?.label ?? EMPTY_VALUE;
    case 'short_text':
    case 'long_text':
      return String(value);
  }
}

/** Saisie d'un nombre à la française (virgule ou point) ; null si ce n'en est pas un. */
export function parseNumber(text: string): number | null {
  const s = text.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/** Début d'un texte long, pour la vue liste. */
export function excerpt(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}
