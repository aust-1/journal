// Vérification de la clé de récupération à la création du compte : elle n'est affichée qu'une
// fois, alors on demande de recopier trois de ses groupes, tirés au hasard, pour s'assurer
// qu'elle a bien été notée avant d'aller plus loin.

export const CHECKED_GROUPS = 3;

/** Groupes complets de la clé formatée (le dernier, d'un seul symbole de contrôle, exclu). */
export const keyGroups = (formatted: string): string[] =>
  formatted.split('-').filter((g) => g.length === 4);

/**
 * Indices distincts, triés, de `count` groupes parmi `total`. Simple aide-mémoire, pas un
 * secret : `Math.random` suffit.
 */
export function pickGroups(total: number, count = CHECKED_GROUPS): number[] {
  const picked = new Set<number>();
  while (picked.size < count) picked.add(Math.floor(Math.random() * total));
  return [...picked].sort((a, b) => a - b);
}

/** Un groupe recopié : casse et espaces ignorés, I et L lus 1, O lu 0 (comme la clé). */
export const normaliseGroup = (s: string): string =>
  s.toUpperCase().replace(/\s/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
