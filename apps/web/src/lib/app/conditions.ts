import {
  type Condition,
  conditionSchema,
  type FieldType,
  type Filter,
  type FilterField,
} from '@journal/core';
import { parseNumber } from './format.ts';

// Constructeur de filtres : pour chaque type de champ, les opérateurs proposés, leur libellé et
// l'argument qu'ils attendent. Une ligne par type, comme dans core/filters.

export type Argument = 'none' | 'number' | 'range' | 'text' | 'choice';

export interface Operator {
  readonly op: string;
  readonly label: string;
  readonly argument: Argument;
}

const EMPTY: Operator = { op: 'empty', label: 'non renseigné', argument: 'none' };
const TEXT: readonly Operator[] = [
  { op: 'contains', label: 'contient', argument: 'text' },
  { op: 'not_contains', label: 'ne contient pas', argument: 'text' },
  { op: 'equals', label: 'égal à', argument: 'text' },
  EMPTY,
];
const NUMERIC: readonly Operator[] = [
  { op: 'eq', label: '=', argument: 'number' },
  { op: 'neq', label: '≠', argument: 'number' },
  { op: 'gte', label: '≥', argument: 'number' },
  { op: 'lte', label: '≤', argument: 'number' },
  { op: 'between', label: 'entre', argument: 'range' },
  EMPTY,
];

export const OPERATORS: Record<FieldType, readonly Operator[]> = {
  boolean: [
    { op: 'checked', label: 'coché', argument: 'none' },
    { op: 'unchecked', label: 'non coché', argument: 'none' },
    EMPTY,
  ],
  rating: NUMERIC,
  number: NUMERIC,
  short_text: TEXT,
  select: [{ op: 'is', label: 'est', argument: 'choice' }, ...TEXT],
  long_text: [{ op: 'contains', label: 'contient', argument: 'text' }, EMPTY],
};

/** Arguments saisis dans le constructeur, sous forme de texte. */
export interface Draft {
  readonly fieldId: string;
  readonly op: string;
  readonly a: string;
  readonly b: string;
}

/** Condition complète et valide à partir d'une saisie ; null tant qu'elle est incomplète. */
export function buildCondition(field: FilterField, draft: Draft): Condition | null {
  const operator = OPERATORS[field.type].find((o) => o.op === draft.op);
  if (operator === undefined) return null;
  const args: Record<Argument, () => Record<string, unknown>> = {
    none: () => ({}),
    number: () => ({ value: parseNumber(draft.a) }),
    range: () => ({ min: parseNumber(draft.a), max: parseNumber(draft.b) }),
    text: () => ({ value: draft.a }),
    choice: () => ({ choiceId: draft.a }),
  };
  const parsed = conditionSchema.safeParse({
    fieldId: field.id,
    type: field.type,
    condition: { op: draft.op, ...args[operator.argument]() },
  });
  return parsed.success ? parsed.data : null;
}

/** Saisie correspondant à une condition existante (pour la modifier). */
export function draftOf(condition: Condition): Draft {
  const c: Record<string, unknown> = condition.condition;
  const text = (v: unknown): string => (v === undefined ? '' : String(v));
  return {
    fieldId: condition.fieldId,
    op: condition.condition.op,
    a: text(c['value'] ?? c['min'] ?? c['choiceId']),
    b: text(c['max']),
  };
}

export const emptyDraft = (field: FilterField): Draft => ({
  fieldId: field.id,
  // Chaque type propose au moins un opérateur.
  op: (OPERATORS[field.type][0] as Operator).op,
  a: '',
  b: '',
});

export const isFilterActive = (filter: Filter): boolean => filter.conditions.length > 0;
