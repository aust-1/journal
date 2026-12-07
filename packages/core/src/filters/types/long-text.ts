import { z } from 'zod';
import { defineConditionType } from '../condition-type.ts';
import { fold } from '../fold.ts';

// Journal : contient (casse et accents ignorés), non renseigné.
export const longTextConditionSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('contains'), value: z.string().trim().min(1).max(200) }),
  z.strictObject({ op: z.literal('empty') }),
]);

export type LongTextCondition = z.infer<typeof longTextConditionSchema>;

export const longTextConditions = defineConditionType<LongTextCondition, unknown, string>({
  conditionSchema: longTextConditionSchema,
  matches: (c, value) =>
    c.op === 'empty' ? value === null : value !== null && fold(value).includes(fold(c.value)),
  carriesText: (c) => c.op === 'contains',
});
