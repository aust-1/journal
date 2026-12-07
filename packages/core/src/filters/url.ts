import {
  conditionCarriesText,
  type Condition,
  conditionSchema,
  type Filter,
  filterSchema,
  MAX_CONDITIONS,
} from './filter.ts';

// Filtre actif reflété dans l'URL, pour le partager entre onglets. Aucune donnée personnelle :
// seulement des identifiants de champs ou de choix, des opérateurs et des nombres. Une condition
// sur du texte saisi reste hors URL (elle serait journalisée, gardée dans l'historique…).
//
//   <all|any>~<champ>:<type>:<op>[:<arg>[:<arg>]],<champ>:<type>:<op>…

export interface EncodedFilter {
  readonly param: string;
  /** Conditions de texte laissées hors de l'URL. */
  readonly omitted: number;
}

function args(c: Condition): string[] {
  const cond = c.condition;
  if ('value' in cond && typeof cond.value === 'number') return [String(cond.value)];
  if ('min' in cond) return [String(cond.min), String(cond.max)];
  if ('choiceId' in cond) return [cond.choiceId];
  return [];
}

export function encodeFilterParam(filter: Filter): EncodedFilter {
  const shareable = filter.conditions.filter((c) => !conditionCarriesText(c));
  const parts = shareable.map((c) => [c.fieldId, c.type, c.condition.op, ...args(c)].join(':'));
  return {
    param: `${filter.match}~${parts.join(',')}`,
    omitted: filter.conditions.length - shareable.length,
  };
}

// Nombres décimaux simples uniquement : ni « Infinity », ni exposant, ni espace.
const NUMBER = /^-?\d{1,15}(\.\d{1,15})?$/;

function decodeCondition(part: string): Condition | null {
  const [fieldId, type, op, a, b, ...rest] = part.split(':');
  if (rest.length > 0) return null;
  const num = (s: string | undefined): number | null =>
    s !== undefined && NUMBER.test(s) ? Number(s) : null;
  let condition: Record<string, unknown> = { op };
  if (op === 'between') condition = { op, min: num(a), max: num(b) };
  else if (op === 'is') condition = { op, choiceId: a };
  else if (a !== undefined) condition = { op, value: num(a) };
  if (b !== undefined && op !== 'between') return null;
  const parsed = conditionSchema.safeParse({ fieldId, type, condition });
  // Une condition de texte n'a rien à faire dans une URL, même forgée à la main.
  return parsed.success && !conditionCarriesText(parsed.data) ? parsed.data : null;
}

/** Lit le paramètre ; null s'il est invalide de quelque façon que ce soit (rien à moitié). */
export function decodeFilterParam(param: string): Filter | null {
  const sep = param.indexOf('~');
  if (sep === -1) return null;
  const body = param.slice(sep + 1);
  const parts = body === '' ? [] : body.split(',');
  if (parts.length > MAX_CONDITIONS) return null;
  const conditions: Condition[] = [];
  for (const part of parts) {
    const c = decodeCondition(part);
    if (!c) return null;
    conditions.push(c);
  }
  const parsed = filterSchema.safeParse({ match: param.slice(0, sep), conditions });
  return parsed.success ? parsed.data : null;
}
