import type { z } from 'zod';

// Contrat d'un type de champ dans `core`. Ajouter un type = un module dans `types/` qui
// implémente ce contrat, puis une ligne dans `registry.ts`. Les autres couches (interface,
// CSV, filtres) ont chacune leur propre module par type.

export interface FieldTypeModule<T extends string, O, V> {
  readonly type: T;
  /** Options propres au type (bornes, choix, unité…), validées à chaque lecture. */
  readonly optionsSchema: z.ZodType<O>;
  /** Options d'un champ neuf ; null si elles doivent être fournies (choix d'une liste). */
  readonly defaultOptions: O | null;
  /** Schéma d'une valeur, compte tenu des options du champ. */
  valueSchema(options: O): z.ZodType<V>;
  /** Une valeur qui compte comme « non renseignée » (texte blanc…) : stockée comme absente. */
  isEmpty(value: V): boolean;
  /** Ordre de tri croissant de deux valeurs renseignées. */
  compare(a: V, b: V, options: O): number;
}

export function defineFieldType<T extends string, O, V>(
  module: FieldTypeModule<T, O, V>,
): FieldTypeModule<T, O, V> {
  return module;
}
