import { defineCsvType } from '../csv-type.ts';

// Texte court et journal : écrits tels quels (le journal garde ses retours à la ligne).
export const textCsv = defineCsvType<unknown, string>({
  userText: true,
  format: (value) => value,
});
