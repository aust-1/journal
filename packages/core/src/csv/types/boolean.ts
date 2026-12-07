import { defineCsvType } from '../csv-type.ts';

export const booleanCsv = defineCsvType<unknown, boolean>({
  userText: false,
  format: (value) => (value ? 'true' : 'false'),
});
