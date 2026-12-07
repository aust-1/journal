import type { z } from 'zod';

// Contrat d'un type de champ dans la couche « filtres » : quelles conditions il accepte et
// comment une valeur y répond. Une valeur null est une cellule non renseignée : seule la
// condition « non renseigné » la retient ; toute comparaison (y compris « ≠ » et « ne contient
// pas ») l'écarte.

export interface ConditionTypeModule<C extends { op: string }, O, V> {
  readonly conditionSchema: z.ZodType<C>;
  matches(condition: C, value: V | null, options: O): boolean;
  /** Vrai si la condition porte du texte saisi : elle ne doit jamais apparaître dans l'URL. */
  carriesText(condition: C): boolean;
}

export function defineConditionType<C extends { op: string }, O, V>(
  module: ConditionTypeModule<C, O, V>,
): ConditionTypeModule<C, O, V> {
  return module;
}
