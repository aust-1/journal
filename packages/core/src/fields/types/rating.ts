import { z } from 'zod';
import { defineFieldType } from '../field-type.ts';

// Note entière entre deux bornes (« Qualité du sommeil », 1 à 5 par défaut).
export const RATING_LIMITS = { min: 0, max: 100 } as const;

export const ratingField = defineFieldType({
  type: 'rating',
  optionsSchema: z
    .strictObject({
      min: z.int().min(RATING_LIMITS.min).max(RATING_LIMITS.max),
      max: z.int().min(RATING_LIMITS.min).max(RATING_LIMITS.max),
    })
    .refine((o) => o.min < o.max, 'la borne basse doit être inférieure à la borne haute'),
  defaultOptions: { min: 1, max: 5 },
  valueSchema: (options) => z.int().min(options.min).max(options.max),
  isEmpty: () => false,
  compare: (a, b) => a - b,
});
