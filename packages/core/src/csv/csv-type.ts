// Contrat d'un type de champ dans la couche « CSV » : comment une valeur renseignée s'écrit
// dans une cellule. `userText` signale un texte saisi par l'utilisateur, à protéger contre
// l'injection de formules ; un nombre ou un booléen que nous formatons ne peut pas en être une.

export type DecimalSeparator = '.' | ',';

export interface CsvTypeModule<O, V> {
  readonly userText: boolean;
  format(value: V, options: O, decimal: DecimalSeparator): string;
}

export function defineCsvType<O, V>(module: CsvTypeModule<O, V>): CsvTypeModule<O, V> {
  return module;
}
