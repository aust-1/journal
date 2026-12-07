import { FIELD_TYPES, type FieldDefinition, parseCellValue } from './registry.ts';

// Changement de type ou d'options d'un champ existant. Seules les conversions qui ne perdent
// ni n'inventent aucune valeur sont permises ; sinon l'interface propose de créer un nouveau
// champ. Le résultat dit, pour chaque valeur existante, ce qu'elle devient.

// Pick distribué sur l'union : `type` continue de déterminer le type de `options`.
type Shape = FieldDefinition extends infer D
  ? D extends FieldDefinition
    ? Pick<D, 'type' | 'options'>
    : never
  : never;

export type ConversionResult =
  | { readonly ok: true; readonly values: readonly unknown[] }
  | { readonly ok: false; readonly reason: string; readonly offending: readonly unknown[] };

type Converter = (value: unknown) => { ok: true; value: unknown } | { ok: false };

const normalizeLabel = (s: string): string => s.trim().toLocaleLowerCase('fr');

/** Fonction de conversion d'une valeur, ou null si la conversion n'est jamais sûre. */
function converter(from: Shape, to: Shape): Converter | null {
  const check =
    (map: (value: unknown) => unknown): Converter =>
    (value) => {
      const mapped = map(value);
      const parsed = parseCellValue(to, mapped);
      return parsed.ok && parsed.value !== null ? { ok: true, value: parsed.value } : { ok: false };
    };

  if (from.type === to.type) return check((v) => v);
  if (from.type === 'rating' && to.type === 'number') return check((v) => v);
  if (from.type === 'number' && to.type === 'rating') return check((v) => v);
  if (from.type === 'select' && to.type === 'short_text') {
    const labels = new Map(from.options.choices.map((c) => [c.id, c.label]));
    return check((v) => (typeof v === 'string' ? labels.get(v) : undefined));
  }
  if (from.type === 'short_text' && to.type === 'select') {
    const ids = new Map(to.options.choices.map((c) => [normalizeLabel(c.label), c.id]));
    return check((v) => (typeof v === 'string' ? ids.get(normalizeLabel(v)) : undefined));
  }
  return null;
}

/**
 * Convertit les valeurs renseignées d'un champ (`values`, déjà valides pour `from`) vers
 * `to`. Refuse en bloc si une seule valeur ne passe pas : rien n'est converti à moitié.
 */
export function convertValues(
  from: Shape,
  to: Shape,
  values: readonly unknown[],
): ConversionResult {
  const optionsOk = FIELD_TYPES[to.type].optionsSchema.safeParse(to.options).success;
  if (!optionsOk) return { ok: false, reason: 'options du champ invalides', offending: [] };

  const convert = converter(from, to);
  if (!convert) {
    return {
      ok: false,
      reason: `conversion de ${from.type} vers ${to.type} non sûre : créer un nouveau champ`,
      offending: [],
    };
  }
  const converted: unknown[] = [];
  const offending: unknown[] = [];
  for (const value of values) {
    const r = convert(value);
    if (r.ok) converted.push(r.value);
    else offending.push(value);
  }
  if (offending.length > 0) {
    return {
      ok: false,
      reason: `${offending.length} valeur(s) incompatible(s) avec le champ ${from.type === to.type ? 'modifié' : 'converti'}`,
      offending,
    };
  }
  return { ok: true, values: converted };
}
