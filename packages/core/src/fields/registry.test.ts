import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  FIELD_TYPES,
  fieldDefinitionSchema,
  JOURNAL_FIELD,
  parseCellValue,
  USER_FIELD_TYPES,
} from './registry.ts';
import { ratingField } from './types/rating.ts';
import { selectField } from './types/select.ts';

const ID = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b';
const C1 = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const C2 = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e';
const C3 = 'c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f';

const field = (over: Partial<Record<string, unknown>>): Record<string, unknown> => ({
  id: ID,
  key: 'sport',
  label: 'Sport',
  type: 'boolean',
  options: {},
  position: 0,
  archivedAt: null,
  ...over,
});

describe('registre', () => {
  it('associe chaque clé au module du même type', () => {
    for (const [key, module] of Object.entries(FIELD_TYPES)) expect(module.type).toBe(key);
  });

  it('propose à la création tous les types sauf le texte long', () => {
    expect(new Set(USER_FIELD_TYPES)).toEqual(
      new Set(Object.keys(FIELD_TYPES).filter((t) => t !== 'long_text')),
    );
  });

  it('a des options par défaut valides, sauf pour la liste qui exige ses choix', () => {
    for (const module of Object.values(FIELD_TYPES)) {
      if (module.type === 'select') expect(module.defaultOptions).toBeNull();
      else expect(module.optionsSchema.safeParse(module.defaultOptions).success).toBe(true);
    }
  });
});

describe('fieldDefinitionSchema', () => {
  it('accepte une définition complète de chaque type', () => {
    const cases = [
      field({}),
      field({ type: 'rating', options: { min: 1, max: 5 } }),
      field({ type: 'short_text', options: {} }),
      field({ type: 'number', options: { unit: 'kg' } }),
      field({ type: 'select', options: { choices: [{ id: C1, label: 'Calme' }] } }),
      field({ archivedAt: '2026-12-07T10:00:00.000Z', position: 2.5 }),
    ];
    for (const c of cases) expect(fieldDefinitionSchema.safeParse(c).success).toBe(true);
  });

  it.each([
    ['UUID v7 (révèle la date de création)', { id: '01890a5d-ac96-774b-bcce-b302099a8057' }],
    ['clé réservée', { key: 'journal' }],
    ['libellé vide', { label: '   ' }],
    ['type texte long réservé au journal', { type: 'long_text' }],
    ['options en trop', { options: { extra: true } }],
    ['propriété inconnue', { couleur: 'rouge' }],
    ['options incohérentes avec le type', { type: 'rating', options: {} }],
  ])('refuse : %s', (_, over) => {
    expect(fieldDefinitionSchema.safeParse(field(over)).success).toBe(false);
  });
});

describe('journal intégré', () => {
  it('est un texte long, de clé fixe, avec un identifiant UUID v4 valide', () => {
    expect(JOURNAL_FIELD.type).toBe('long_text');
    expect(JOURNAL_FIELD.key).toBe('journal');
    expect(z.uuid({ version: 'v4' }).safeParse(JOURNAL_FIELD.id).success).toBe(true);
  });
});

describe('parseCellValue', () => {
  const rating = { type: 'rating', options: { min: 1, max: 5 } } as const;
  const select = { type: 'select', options: { choices: [{ id: C1, label: 'Calme' }] } } as const;

  it('traite null et undefined comme non renseigné', () => {
    expect(parseCellValue(rating, null)).toEqual({ ok: true, value: null });
    expect(parseCellValue(rating, undefined)).toEqual({ ok: true, value: null });
  });

  it('accepte une valeur valide de chaque type', () => {
    expect(parseCellValue({ type: 'boolean', options: {} }, false)).toEqual({
      ok: true,
      value: false,
    });
    expect(parseCellValue(rating, 5)).toEqual({ ok: true, value: 5 });
    expect(parseCellValue({ type: 'number', options: { unit: null } }, -2.5)).toEqual({
      ok: true,
      value: -2.5,
    });
    expect(parseCellValue(select, C1)).toEqual({ ok: true, value: C1 });
    expect(parseCellValue(JOURNAL_FIELD, '# Lundi\n\n*rien*  ')).toEqual({
      ok: true,
      value: '# Lundi\n\n*rien*  ',
    });
  });

  it('retire les espaces de bord du texte court et traite le blanc comme non renseigné', () => {
    const short = { type: 'short_text', options: {} } as const;
    expect(parseCellValue(short, '  Sobre ')).toEqual({ ok: true, value: 'Sobre' });
    expect(parseCellValue(short, '   ')).toEqual({ ok: true, value: null });
    expect(parseCellValue(JOURNAL_FIELD, ' \n\t ')).toEqual({ ok: true, value: null });
  });

  it.each([
    ['note hors bornes', rating, 6],
    ['note non entière', rating, 2.5],
    ['booléen sous forme de texte', { type: 'boolean', options: {} } as const, 'true'],
    ['nombre infini', { type: 'number', options: { unit: null } } as const, Infinity],
    ['nombre NaN', { type: 'number', options: { unit: null } } as const, Number.NaN],
    ['choix inconnu', select, C2],
    ['texte court sur deux lignes', { type: 'short_text', options: {} } as const, 'a\nb'],
    ['texte court trop long', { type: 'short_text', options: {} } as const, 'x'.repeat(201)],
    ['journal trop long', JOURNAL_FIELD, 'x'.repeat(100_001)],
  ])('refuse : %s', (_, f, raw) => {
    const r = parseCellValue(f, raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });
});

describe('options', () => {
  it('note : bornes entières, basse < haute, dans 0..100', () => {
    const ok = (o: unknown): boolean => ratingField.optionsSchema.safeParse(o).success;
    expect(ok({ min: 0, max: 10 })).toBe(true);
    expect(ok({ min: 5, max: 5 })).toBe(false);
    expect(ok({ min: 1, max: 101 })).toBe(false);
    expect(ok({ min: 1.5, max: 5 })).toBe(false);
  });

  it('liste : au moins un choix, identifiants et libellés uniques (casse ignorée)', () => {
    const ok = (o: unknown): boolean => selectField.optionsSchema.safeParse(o).success;
    expect(ok({ choices: [] })).toBe(false);
    expect(
      ok({
        choices: [
          { id: C1, label: 'Calme' },
          { id: C1, label: 'Agité' },
        ],
      }),
    ).toBe(false);
    expect(
      ok({
        choices: [
          { id: C1, label: 'Calme' },
          { id: C2, label: 'CALME' },
        ],
      }),
    ).toBe(false);
  });
});

describe('ordre de tri des valeurs', () => {
  const sortWith = <V>(values: V[], compare: (a: V, b: V) => number): V[] =>
    [...values].sort(compare);

  it('booléen : non coché avant coché', () => {
    expect(sortWith([true, false], (a, b) => FIELD_TYPES.boolean.compare(a, b, {}))).toEqual([
      false,
      true,
    ]);
  });

  it('note et nombre : ordre numérique', () => {
    const opts = { min: 1, max: 5 };
    expect(sortWith([3, 1, 5], (a, b) => FIELD_TYPES.rating.compare(a, b, opts))).toEqual([
      1, 3, 5,
    ]);
    expect(
      sortWith([10, -1.5, 2], (a, b) => FIELD_TYPES.number.compare(a, b, { unit: null })),
    ).toEqual([-1.5, 2, 10]);
  });

  it('textes : à la française, sans casse ni accents, nombres naturels', () => {
    const cmp = (a: string, b: string): number => FIELD_TYPES.short_text.compare(a, b, {});
    expect(sortWith(['séance 10', 'Séance 2', 'école', 'Été'], cmp)).toEqual([
      'école',
      'Été',
      'Séance 2',
      'séance 10',
    ]);
    expect(FIELD_TYPES.long_text.compare('Élan', 'elan', {})).toBe(0);
  });

  it("liste : dans l'ordre des choix, choix inconnus en dernier", () => {
    const options = {
      choices: [
        { id: C2, label: 'Agité' },
        { id: C1, label: 'Calme' },
      ],
    };
    const cmp = (a: string, b: string): number => FIELD_TYPES.select.compare(a, b, options);
    expect(sortWith([C3, C1, C2], cmp)).toEqual([C2, C1, C3]);
    expect(cmp(C2, C1)).toBe(-1);
    expect(cmp(C1, C2)).toBe(1);
    expect(cmp(C3, C1)).toBe(1);
    expect(cmp(C3, 'inconnu')).toBe(0);
    expect(cmp(C1, C1)).toBe(0);
  });
});
