import { z } from 'zod';
import { defineFieldType } from '../field-type.ts';

// Case à cocher (« Sport »). Non coché (false) et non renseigné (absent) sont distincts.
export const booleanField = defineFieldType({
  type: 'boolean',
  optionsSchema: z.strictObject({}),
  defaultOptions: {},
  valueSchema: () => z.boolean(),
  isEmpty: () => false,
  compare: (a, b) => Number(a) - Number(b),
});
