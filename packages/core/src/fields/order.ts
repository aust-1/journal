interface Ordered {
  readonly id: string;
  readonly position: number;
}

/** Par position ; l'identifiant départage deux champs placés au même rang par deux appareils. */
export function compareFields(a: Ordered, b: Ordered): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Ordre d'affichage des champs (et des colonnes du CSV). */
export function orderFields<F extends Ordered>(fields: readonly F[]): F[] {
  return [...fields].sort(compareFields);
}
