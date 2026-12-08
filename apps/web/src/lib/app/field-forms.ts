import {
  FIELD_TYPES,
  type FieldDefinition,
  type FieldType,
  RATING_LIMITS,
  SELECT_MAX_CHOICES,
  type SelectChoice,
  type UserFieldType,
} from '@journal/core';
import type { FieldShapeOf } from '#lib/data/fields.ts';
import { observedRange } from './coloring.ts';
import { parseNumber } from './format.ts';

// Formulaires de champ : libellés des types, lecture des options saisies, et conversions de
// type proposées pour un champ existant (seulement celles qui peuvent réussir).

export const TYPE_LABELS: Record<FieldType, string> = {
  boolean: 'Oui / non',
  rating: 'Note',
  short_text: 'Texte court',
  number: 'Nombre',
  select: 'Choix',
  long_text: 'Texte long',
};

/** Saisie brute du formulaire d'options, commune à tous les types. */
export interface OptionsDraft {
  readonly min: string;
  readonly max: string;
  readonly unit: string;
  readonly choices: readonly SelectChoice[];
}

export function draftOfOptions(field: FieldShapeOf): OptionsDraft {
  return {
    min: field.type === 'rating' ? String(field.options.min) : '1',
    max: field.type === 'rating' ? String(field.options.max) : '5',
    unit: field.type === 'number' ? (field.options.unit ?? '') : '',
    choices: field.type === 'select' ? field.options.choices : [],
  };
}

export type OptionsResult =
  | { readonly ok: true; readonly shape: FieldShapeOf }
  | { readonly ok: false; readonly error: string };

const OPTION_ERRORS: Record<UserFieldType, string> = {
  boolean: 'Options invalides.',
  short_text: 'Options invalides.',
  rating: `Bornes entières de ${RATING_LIMITS.min} à ${RATING_LIMITS.max}, la basse sous la haute.`,
  number: 'Unité de 16 caractères au plus.',
  select: `De 1 à ${SELECT_MAX_CHOICES} choix, chacun nommé (60 caractères au plus).`,
};

/** Options d'un type à partir de la saisie, validées par le schéma du type. */
export function readOptions(type: UserFieldType, draft: OptionsDraft): OptionsResult {
  const raw: Record<UserFieldType, unknown> = {
    boolean: {},
    short_text: {},
    rating: { min: parseNumber(draft.min), max: parseNumber(draft.max) },
    number: { unit: draft.unit.trim() === '' ? null : draft.unit.trim() },
    select: { choices: draft.choices.map((c) => ({ ...c, label: c.label.trim() })) },
  };
  const parsed = FIELD_TYPES[type].optionsSchema.safeParse(raw[type]);
  if (!parsed.success) return { ok: false, error: OPTION_ERRORS[type] };
  return { ok: true, shape: { type, options: parsed.data } as FieldShapeOf };
}

export interface Conversion {
  readonly label: string;
  readonly to: FieldShapeOf;
}

const clampRating = (n: number): number =>
  Math.max(RATING_LIMITS.min, Math.min(RATING_LIMITS.max, n));

/**
 * Conversions de type proposées, avec des options déduites des valeurs existantes. La
 * conversion elle-même (core) refuse encore si une valeur ne passe pas.
 */
export function conversionsFor(field: FieldDefinition, values: readonly unknown[]): Conversion[] {
  switch (field.type) {
    case 'rating':
      return [{ label: 'Nombre', to: { type: 'number', options: { unit: null } } }];
    case 'number': {
      const range = observedRange(values) ?? { min: 1, max: 5 };
      const min = clampRating(Math.floor(range.min));
      const max = clampRating(Math.max(Math.ceil(range.max), min + 1));
      const low = Math.min(min, max - 1);
      return [
        { label: `Note de ${low} à ${max}`, to: { type: 'rating', options: { min: low, max } } },
      ];
    }
    case 'select':
      return [{ label: 'Texte court', to: { type: 'short_text', options: {} } }];
    case 'short_text': {
      const labels = new Map<string, string>();
      for (const v of values) {
        const label = String(v).trim();
        const key = label.toLocaleLowerCase('fr');
        if (!labels.has(key)) labels.set(key, label);
      }
      if (labels.size === 0 || labels.size > SELECT_MAX_CHOICES) return [];
      const choices = [...labels.values()].map((label) => ({ id: crypto.randomUUID(), label }));
      return [{ label: `Choix (${choices.length})`, to: { type: 'select', options: { choices } } }];
    }
    case 'boolean':
      return [];
  }
}
