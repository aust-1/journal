import { z } from 'zod';
import { defineFieldType } from '../field-type.ts';
import { textCollator } from './text-collator.ts';

// Texte libre long (le journal). Markdown léger accepté, stocké brut : jamais retouché.
export const LONG_TEXT_MAX = 100_000;

export const longTextField = defineFieldType({
  type: 'long_text',
  optionsSchema: z.strictObject({}),
  defaultOptions: {},
  valueSchema: () => z.string().max(LONG_TEXT_MAX),
  isEmpty: (value) => value.trim() === '',
  compare: (a, b) => textCollator.compare(a, b),
});
