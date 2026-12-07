import { z } from 'zod';
import { isoDateSchema } from '../dates.ts';
import {
  fieldDefinitionSchema,
  type FieldShape,
  JOURNAL_FIELD,
  parseCellValue,
} from '../fields/registry.ts';
import { type Day, savedFilterSchema } from '../filters/filter.ts';
import { settingsSchema } from '../records.ts';

// Export JSON en clair : sauvegarde personnelle complète et restaurable. Les valeurs sont
// indexées par identifiant de champ (le journal sous l'identifiant du champ intégré). L'import
// revalide tout : un fichier modifié à la main ne peut pas introduire une valeur invalide.

export const PLAIN_EXPORT_FORMAT = 'journal';

export const plainExportSchema = z
  .strictObject({
    format: z.literal(PLAIN_EXPORT_FORMAT),
    version: z.literal(1),
    exportedAt: z.iso.datetime(),
    settings: settingsSchema,
    fields: z.array(fieldDefinitionSchema),
    filters: z.array(savedFilterSchema),
    days: z.array(
      z.strictObject({
        date: isoDateSchema,
        values: z.record(z.uuid({ version: 'v4' }), z.unknown()),
      }),
    ),
  })
  .superRefine((data, ctx) => {
    const unique = (items: readonly string[], what: string): void => {
      if (new Set(items).size !== items.length)
        ctx.addIssue({ code: 'custom', message: `${what} en double` });
    };
    unique(
      data.fields.map((f) => f.id),
      'identifiants de champ',
    );
    unique(
      data.fields.map((f) => f.key),
      'clés de champ',
    );
    unique(
      data.filters.map((f) => f.id),
      'identifiants de filtre',
    );
    unique(
      data.days.map((d) => d.date),
      'dates',
    );

    const fields = new Map<string, FieldShape>([
      ...data.fields.map((f): [string, FieldShape] => [f.id, f]),
      [JOURNAL_FIELD.id, JOURNAL_FIELD],
    ]);
    for (const day of data.days) {
      for (const [fieldId, raw] of Object.entries(day.values)) {
        const field = fields.get(fieldId);
        if (field === undefined) {
          ctx.addIssue({ code: 'custom', message: `${day.date} : champ inconnu ${fieldId}` });
          continue;
        }
        const parsed = parseCellValue(field, raw);
        if (!parsed.ok || parsed.value === null) {
          ctx.addIssue({
            code: 'custom',
            message: `${day.date} : valeur invalide pour ${fieldId}`,
          });
        }
      }
    }
  });

export type PlainExport = z.infer<typeof plainExportSchema>;

export function buildPlainExport(input: {
  readonly exportedAt: string;
  readonly settings: PlainExport['settings'];
  readonly fields: PlainExport['fields'];
  readonly filters: PlainExport['filters'];
  readonly days: readonly Day[];
}): PlainExport {
  return {
    format: PLAIN_EXPORT_FORMAT,
    version: 1,
    exportedAt: input.exportedAt,
    settings: input.settings,
    fields: input.fields,
    filters: input.filters,
    days: [...input.days]
      .filter((d) => d.values.size > 0)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ date: d.date, values: Object.fromEntries(d.values) })),
  };
}

export type ImportResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly errors: readonly string[] };

/** Lit un fichier d'export ; renvoie toutes les erreurs trouvées, jamais un import partiel. */
export function parseExport<T>(schema: z.ZodType<T>, text: string): ImportResult<T> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['fichier JSON illisible'] };
  }
  const parsed = schema.safeParse(json);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, errors: parsed.error.issues.map((i) => i.message) };
}
