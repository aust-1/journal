import { z } from 'zod';
import { defineFieldType } from '../field-type.ts';

// Liste d'options définies dans le champ. La valeur est l'identifiant du choix : renommer un
// choix ne touche à aucune valeur. Tri dans l'ordre des choix ; choix inconnu en dernier.
export const SELECT_MAX_CHOICES = 50;

const choiceSchema = z.strictObject({
  id: z.uuid({ version: 'v4' }),
  label: z.string().trim().min(1).max(60),
});

export type SelectChoice = z.infer<typeof choiceSchema>;

export const selectField = defineFieldType({
  type: 'select',
  optionsSchema: z
    .strictObject({ choices: z.array(choiceSchema).min(1).max(SELECT_MAX_CHOICES) })
    .refine(
      (o) => new Set(o.choices.map((c) => c.id)).size === o.choices.length,
      'identifiants de choix en double',
    )
    .refine(
      (o) =>
        new Set(o.choices.map((c) => c.label.toLocaleLowerCase('fr'))).size === o.choices.length,
      'libellés de choix en double',
    ),
  defaultOptions: null,
  valueSchema: (options) =>
    z.string().refine((id) => options.choices.some((c) => c.id === id), 'choix inconnu'),
  isEmpty: () => false,
  compare: (a, b, options) => {
    const rank = (id: string): number => {
      const i = options.choices.findIndex((c) => c.id === id);
      return i === -1 ? Number.POSITIVE_INFINITY : i;
    };
    const ra = rank(a);
    const rb = rank(b);
    return ra === rb ? 0 : ra < rb ? -1 : 1;
  },
});
