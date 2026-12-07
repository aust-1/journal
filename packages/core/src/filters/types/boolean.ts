import { z } from 'zod';
import { defineConditionType } from '../condition-type.ts';

export const booleanConditions = defineConditionType<
  { op: 'checked' | 'unchecked' | 'empty' },
  unknown,
  boolean
>({
  conditionSchema: z.strictObject({ op: z.enum(['checked', 'unchecked', 'empty']) }),
  matches: (c, value) => (c.op === 'empty' ? value === null : value === (c.op === 'checked')),
  carriesText: () => false,
});
