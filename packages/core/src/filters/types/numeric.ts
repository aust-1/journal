import { z } from 'zod';
import { defineConditionType } from '../condition-type.ts';

// Notes et nombres : =, ≠, ≥, ≤, entre (bornes incluses), non renseigné.
const finite = z.number();

export const numericConditionSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.enum(['eq', 'neq', 'gte', 'lte']), value: finite }),
  z
    .strictObject({ op: z.literal('between'), min: finite, max: finite })
    .refine((c) => c.min <= c.max, 'borne basse supérieure à la borne haute'),
  z.strictObject({ op: z.literal('empty') }),
]);

export type NumericCondition = z.infer<typeof numericConditionSchema>;

export const numericConditions = defineConditionType<NumericCondition, unknown, number>({
  conditionSchema: numericConditionSchema,
  matches: (c, value) => {
    if (c.op === 'empty') return value === null;
    if (value === null) return false;
    switch (c.op) {
      case 'eq':
        return value === c.value;
      case 'neq':
        return value !== c.value;
      case 'gte':
        return value >= c.value;
      case 'lte':
        return value <= c.value;
      case 'between':
        return value >= c.min && value <= c.max;
    }
  },
  carriesText: () => false,
});
