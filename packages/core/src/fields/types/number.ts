import { z } from 'zod';
import { defineFieldType } from '../field-type.ts';

// Nombre décimal fini, avec unité facultative (« Poids », kg).
export const numberField = defineFieldType({
  type: 'number',
  optionsSchema: z.strictObject({ unit: z.string().trim().min(1).max(16).nullable() }),
  defaultOptions: { unit: null },
  valueSchema: () => z.number(),
  isEmpty: () => false,
  compare: (a, b) => a - b,
});
