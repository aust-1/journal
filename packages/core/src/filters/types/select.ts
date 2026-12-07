import { z } from 'zod';
import type { SelectChoice } from '../../fields/types/select.ts';
import { defineConditionType } from '../condition-type.ts';
import { matchText, textConditionSchema } from './short-text.ts';

// Liste : « égal » désigne un choix par son identifiant (aucun texte saisi : partageable dans
// l'URL) ; « contient » et « ne contient pas » portent sur le libellé du choix.
export const selectConditionSchema = z.union([
  z.strictObject({ op: z.literal('is'), choiceId: z.uuid({ version: 'v4' }) }),
  textConditionSchema,
]);

export type SelectCondition = z.infer<typeof selectConditionSchema>;

export const selectConditions = defineConditionType<
  SelectCondition,
  { choices: readonly SelectChoice[] },
  string
>({
  conditionSchema: selectConditionSchema,
  matches: (c, value, options) => {
    if (c.op === 'is') return value === c.choiceId;
    const label =
      value === null ? null : (options.choices.find((ch) => ch.id === value)?.label ?? '');
    return matchText(c, label);
  },
  carriesText: (c) => c.op !== 'empty' && c.op !== 'is',
});
