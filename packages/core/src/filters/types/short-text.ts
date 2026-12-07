import { z } from 'zod';
import { defineConditionType } from '../condition-type.ts';
import { fold } from '../fold.ts';

// Texte court : contient, ne contient pas, égal (casse et accents ignorés), non renseigné.
export const textConditionSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.enum(['contains', 'not_contains', 'equals']),
    value: z.string().trim().min(1).max(200),
  }),
  z.strictObject({ op: z.literal('empty') }),
]);

export type TextCondition = z.infer<typeof textConditionSchema>;

/** Évalue une condition de texte sur un texte déjà extrait de la cellule. */
export function matchText(c: TextCondition, text: string | null): boolean {
  if (c.op === 'empty') return text === null;
  if (text === null) return false;
  const haystack = fold(text);
  const needle = fold(c.value);
  switch (c.op) {
    case 'contains':
      return haystack.includes(needle);
    case 'not_contains':
      return !haystack.includes(needle);
    case 'equals':
      return haystack === needle;
  }
}

export const shortTextConditions = defineConditionType<TextCondition, unknown, string>({
  conditionSchema: textConditionSchema,
  matches: (c, value) => matchText(c, value),
  carriesText: (c) => c.op !== 'empty',
});
