import { defineCsvType } from '../csv-type.ts';

// Notes et nombres. Avec le séparateur « ; » (Excel en français), la virgule décimale.
export const numericCsv = defineCsvType<unknown, number>({
  userText: false,
  format: (value, _, decimal) => String(value).replace('.', decimal),
});
