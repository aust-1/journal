import type { SelectChoice } from '../../fields/types/select.ts';
import { defineCsvType } from '../csv-type.ts';

// Liste : le libellé du choix ; un choix disparu s'écrit vide plutôt que par son identifiant.
export const selectCsv = defineCsvType<{ choices: readonly SelectChoice[] }, string>({
  userText: true,
  format: (value, options) => options.choices.find((c) => c.id === value)?.label ?? '',
});
