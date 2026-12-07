// Comparaison de textes pour les filtres : insensible à la casse et aux accents
// (« Été » contient « ete »), ligatures comprises.
export const fold = (s: string): string =>
  s
    .toLocaleLowerCase('fr')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
