import { orderFields } from '../fields/order.ts';
import { type FieldDefinition, type FieldType, JOURNAL_FIELD } from '../fields/registry.ts';
import type { Day } from '../filters/filter.ts';
import type { CsvTypeModule, DecimalSeparator } from './csv-type.ts';
import { booleanCsv } from './types/boolean.ts';
import { numericCsv } from './types/numeric.ts';
import { selectCsv } from './types/select.ts';
import { textCsv } from './types/text.ts';

// Export CSV, entièrement côté client : une ligne par jour, `date`, puis les champs par clé
// dans l'ordre d'affichage, puis `journal`. RFC 4180 strict (CRLF, guillemets doublés).

export const CSV_TYPES = {
  boolean: booleanCsv,
  rating: numericCsv,
  number: numericCsv,
  short_text: textCsv,
  select: selectCsv,
  long_text: textCsv,
} as const satisfies Record<FieldType, unknown>;

export interface CsvOptions {
  readonly separator: ',' | ';';
  /** BOM UTF-8 : Excel reconnaît alors l'encodage. */
  readonly bom: boolean;
  readonly includeArchived: boolean;
}

export const DEFAULT_CSV_OPTIONS: CsvOptions = {
  separator: ',',
  bom: false,
  includeArchived: false,
};

/**
 * Un tableur exécute une cellule qui commence par `=`, `+`, `-`, `@`, une tabulation ou un
 * retour chariot (injection de formule, OWASP) : un texte saisi qui commence ainsi est
 * préfixé d'une apostrophe, qui le force en texte.
 */
export function protectFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Cellule RFC 4180 : entre guillemets si elle contient le séparateur, un guillemet ou une fin de ligne. */
export function quoteCell(text: string, separator: string): string {
  return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

interface Column {
  readonly header: string;
  readonly id: string;
  readonly type: FieldType;
  readonly options: unknown;
}

export function toCsv(
  days: readonly Day[],
  fields: readonly FieldDefinition[],
  options: CsvOptions = DEFAULT_CSV_OPTIONS,
): string {
  const decimal: DecimalSeparator = options.separator === ';' ? ',' : '.';
  const columns: Column[] = [
    ...orderFields(fields.filter((f) => options.includeArchived || f.archivedAt === null)).map(
      (f) => ({ header: f.key, id: f.id, type: f.type, options: f.options }),
    ),
    {
      header: JOURNAL_FIELD.key,
      id: JOURNAL_FIELD.id,
      type: JOURNAL_FIELD.type,
      options: JOURNAL_FIELD.options,
    },
  ];
  const cell = (text: string): string => quoteCell(text, options.separator);

  const lines = [['date', ...columns.map((c) => c.header)].map(cell).join(options.separator)];
  for (const day of days) {
    const cells = [cell(day.date)];
    for (const column of columns) {
      const value = day.values.get(column.id);
      if (value === undefined || value === null) {
        cells.push('');
        continue;
      }
      // Module vu sous son contrat générique : la valeur a été validée pour ce champ.
      const module = CSV_TYPES[column.type] as CsvTypeModule<unknown, unknown>;
      const text = module.format(value, column.options, decimal);
      cells.push(cell(module.userText ? protectFormula(text) : text));
    }
    lines.push(cells.join(options.separator));
  }
  return `${options.bom ? '﻿' : ''}${lines.join('\r\n')}\r\n`;
}
