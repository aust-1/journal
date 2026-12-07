// Tri des textes à la française : insensible à la casse et aux accents, nombres dans l'ordre
// naturel (« séance 2 » avant « séance 10 »).
export const textCollator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
