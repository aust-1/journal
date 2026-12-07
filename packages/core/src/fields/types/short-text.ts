import { z } from 'zod';
import { defineFieldType } from '../field-type.ts';
import { textCollator } from './text-collator.ts';

// Une ligne de texte (« Style vestimentaire »), espaces de bord retirés.
export const SHORT_TEXT_MAX = 200;

export const shortTextField = defineFieldType({
  type: 'short_text',
  optionsSchema: z.strictObject({}),
  defaultOptions: {},
  valueSchema: () =>
    z
      .string()
      .trim()
      .max(SHORT_TEXT_MAX)
      .refine((s) => !/[\r\n]/.test(s), 'une seule ligne'),
  isEmpty: (value) => value === '',
  compare: (a, b) => textCollator.compare(a, b),
});
