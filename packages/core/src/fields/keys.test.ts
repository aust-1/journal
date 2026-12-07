import { describe, expect, it } from 'vitest';
import { FIELD_KEY_MAX, fieldKeySchema, slugify, uniqueKey } from './keys.ts';

describe('fieldKeySchema', () => {
  it.each(['sport', 'qualite_du_sommeil', 'pas_10k', 'a'])('accepte %s', (k) => {
    expect(fieldKeySchema.safeParse(k).success).toBe(true);
  });

  it.each(['', 'Sport', '10k', '_sport', 'qualité', 'a-b', 'date', 'journal', 'a'.repeat(41)])(
    'refuse « %s »',
    (k) => {
      expect(fieldKeySchema.safeParse(k).success).toBe(false);
    },
  );
});

describe('slugify', () => {
  it.each([
    ['Qualité du sommeil', 'qualite_du_sommeil'],
    ['Sport', 'sport'],
    ['  Style vestimentaire (été) ', 'style_vestimentaire_ete'],
    ['Œuf ?', 'oeuf'],
    ['Straße', 'strasse'],
    ['Ex æquo', 'ex_aequo'],
    ['10 000 pas', 'champ_10_000_pas'],
    ['!!!', 'champ'],
    ['', 'champ'],
  ])('« %s » → %s', (label, slug) => {
    expect(slugify(label)).toBe(slug);
  });

  it('produit toujours une clé valide, même tronquée', () => {
    const long = slugify(`${'mot '.repeat(30)}fin`);
    expect(long.length).toBeLessThanOrEqual(FIELD_KEY_MAX);
    expect(fieldKeySchema.safeParse(long).success).toBe(true);
    expect(long.endsWith('_')).toBe(false);
  });
});

describe('uniqueKey', () => {
  it('garde la clé si elle est libre', () => {
    expect(uniqueKey('sport', new Set())).toBe('sport');
  });

  it('suffixe _2, _3… si elle est prise', () => {
    expect(uniqueKey('sport', new Set(['sport']))).toBe('sport_2');
    expect(uniqueKey('sport', new Set(['sport', 'sport_2']))).toBe('sport_3');
  });

  it('contourne une clé réservée', () => {
    expect(uniqueKey('date', new Set())).toBe('date_2');
  });

  it('respecte la longueur maximale', () => {
    const base = 'a'.repeat(FIELD_KEY_MAX);
    const key = uniqueKey(base, new Set([base]));
    expect(key).toHaveLength(FIELD_KEY_MAX);
    expect(key.endsWith('_2')).toBe(true);
  });
});
