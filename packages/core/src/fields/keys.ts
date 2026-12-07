import { z } from 'zod';

// Clé d'un champ : slug stable, en-tête de sa colonne dans l'export CSV. Indépendante du
// libellé (renommer un champ ne change pas sa clé) et de l'identifiant.

export const FIELD_KEY_MAX = 40;

/** Colonnes fixes du CSV : aucun champ ne peut les porter. */
export const RESERVED_KEYS: ReadonlySet<string> = new Set(['date', 'journal']);

export const fieldKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'minuscules, chiffres et _ ; commence par une lettre')
  .max(FIELD_KEY_MAX)
  .refine((k) => !RESERVED_KEYS.has(k), 'clé réservée');

/** Slug proposé à partir d'un libellé (« Qualité du sommeil » → `qualite_du_sommeil`). */
export function slugify(label: string): string {
  const slug = label
    .toLowerCase()
    // Ligatures que NFD ne décompose pas.
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const prefixed = /^[a-z]/.test(slug) ? slug : `champ_${slug}`.replace(/_+$/, '');
  return prefixed.slice(0, FIELD_KEY_MAX).replace(/_+$/, '');
}

/** Première clé libre : `base`, puis `base_2`, `base_3`… (longueur maximale respectée). */
export function uniqueKey(base: string, taken: ReadonlySet<string>): string {
  const free = (k: string): boolean => !taken.has(k) && !RESERVED_KEYS.has(k);
  if (free(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, FIELD_KEY_MAX - suffix.length)}${suffix}`;
    if (free(candidate)) return candidate;
  }
}
