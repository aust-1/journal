import { describe, expect, it } from 'vitest';
import { JOURNAL_FIELD } from '../fields/registry.ts';
import {
  compileFilter,
  type Condition,
  conditionCarriesText,
  conditionSchema,
  type Day,
  EMPTY_FILTER,
  type Filter,
  type FilterField,
  savedFilterSchema,
} from './filter.ts';
import { fold } from './fold.ts';
import { decodeFilterParam, encodeFilterParam } from './url.ts';

const SPORT = '11111111-1111-4111-8111-111111111111';
const SOMMEIL = '22222222-2222-4222-8222-222222222222';
const POIDS = '33333333-3333-4333-8333-333333333333';
const STYLE = '44444444-4444-4444-8444-444444444444';
const HUMEUR = '55555555-5555-4555-8555-555555555555';
const CALME = '66666666-6666-4666-8666-666666666666';
const AGITE = '77777777-7777-4777-8777-777777777777';
const ORPHAN = '88888888-8888-4888-8888-888888888888';

const FIELDS: FilterField[] = [
  { id: SPORT, type: 'boolean', options: {} },
  { id: SOMMEIL, type: 'rating', options: { min: 1, max: 5 } },
  { id: POIDS, type: 'number', options: { unit: 'kg' } },
  { id: STYLE, type: 'short_text', options: {} },
  {
    id: HUMEUR,
    type: 'select',
    options: {
      choices: [
        { id: CALME, label: 'Calme' },
        { id: AGITE, label: 'Agité' },
      ],
    },
  },
  JOURNAL_FIELD,
];

const day = (date: string, values: Record<string, unknown>): Day => ({
  date,
  values: new Map(Object.entries(values)),
});

const D1 = day('2026-12-01', {
  [SPORT]: true,
  [SOMMEIL]: 4,
  [POIDS]: 70.5,
  [STYLE]: 'Sobre',
  [HUMEUR]: CALME,
  [JOURNAL_FIELD.id]: 'Couru au bord du lac. Été indien.',
});
const D2 = day('2026-12-02', { [SPORT]: false, [SOMMEIL]: 2, [HUMEUR]: AGITE });
const D3 = day('2026-12-03', {});
const D4 = day('2026-12-04', { [HUMEUR]: ORPHAN, [STYLE]: 'Coloré' });
const DAYS = [D1, D2, D3, D4];

const run = (conditions: Condition[], match: Filter['match'] = 'all'): string[] => {
  const f = compileFilter({ match, conditions }, FIELDS);
  return DAYS.filter((d) => f.test(d)).map((d) => d.date.slice(-2));
};

const c = (fieldId: string, type: Condition['type'], condition: unknown): Condition =>
  conditionSchema.parse({ fieldId, type, condition });

describe('conditions par type', () => {
  it('booléen : coché, non coché, non renseigné', () => {
    expect(run([c(SPORT, 'boolean', { op: 'checked' })])).toEqual(['01']);
    expect(run([c(SPORT, 'boolean', { op: 'unchecked' })])).toEqual(['02']);
    expect(run([c(SPORT, 'boolean', { op: 'empty' })])).toEqual(['03', '04']);
  });

  it('note et nombre : =, ≠, ≥, ≤, entre, non renseigné ; un vide ne répond à aucune comparaison', () => {
    expect(run([c(SOMMEIL, 'rating', { op: 'eq', value: 4 })])).toEqual(['01']);
    expect(run([c(SOMMEIL, 'rating', { op: 'neq', value: 4 })])).toEqual(['02']);
    expect(run([c(SOMMEIL, 'rating', { op: 'gte', value: 2 })])).toEqual(['01', '02']);
    expect(run([c(SOMMEIL, 'rating', { op: 'lte', value: 3 })])).toEqual(['02']);
    expect(run([c(SOMMEIL, 'rating', { op: 'between', min: 2, max: 4 })])).toEqual(['01', '02']);
    expect(run([c(SOMMEIL, 'rating', { op: 'between', min: 3, max: 3 })])).toEqual([]);
    expect(run([c(SOMMEIL, 'rating', { op: 'empty' })])).toEqual(['03', '04']);
    expect(run([c(POIDS, 'number', { op: 'gte', value: 70.5 })])).toEqual(['01']);
  });

  it('texte court : contient, ne contient pas, égal, sans casse ni accents', () => {
    expect(run([c(STYLE, 'short_text', { op: 'contains', value: 'colo' })])).toEqual(['04']);
    expect(run([c(STYLE, 'short_text', { op: 'contains', value: 'COLORE' })])).toEqual(['04']);
    expect(run([c(STYLE, 'short_text', { op: 'not_contains', value: 'sob' })])).toEqual(['04']);
    expect(run([c(STYLE, 'short_text', { op: 'equals', value: 'sobre' })])).toEqual(['01']);
    expect(run([c(STYLE, 'short_text', { op: 'equals', value: 'sob' })])).toEqual([]);
    expect(run([c(STYLE, 'short_text', { op: 'empty' })])).toEqual(['02', '03']);
  });

  it('liste : est (identifiant), contient / ne contient pas / égal (libellé), non renseigné', () => {
    expect(run([c(HUMEUR, 'select', { op: 'is', choiceId: AGITE })])).toEqual(['02']);
    expect(run([c(HUMEUR, 'select', { op: 'contains', value: 'agite' })])).toEqual(['02']);
    expect(run([c(HUMEUR, 'select', { op: 'equals', value: 'calme' })])).toEqual(['01']);
    // Un choix disparu n'a pas de libellé : il ne contient rien.
    expect(run([c(HUMEUR, 'select', { op: 'not_contains', value: 'calme' })])).toEqual([
      '02',
      '04',
    ]);
    expect(run([c(HUMEUR, 'select', { op: 'empty' })])).toEqual(['03']);
  });

  it('journal : contient (sans casse ni accents), non renseigné', () => {
    expect(
      run([c(JOURNAL_FIELD.id, 'long_text', { op: 'contains', value: 'ete INDIEN' })]),
    ).toEqual(['01']);
    expect(run([c(JOURNAL_FIELD.id, 'long_text', { op: 'contains', value: 'montagne' })])).toEqual(
      [],
    );
    expect(run([c(JOURNAL_FIELD.id, 'long_text', { op: 'empty' })])).toEqual(['02', '03', '04']);
  });
});

describe('combinaison', () => {
  const sport = c(SPORT, 'boolean', { op: 'checked' });
  const agite = c(HUMEUR, 'select', { op: 'is', choiceId: AGITE });

  it('« toutes » exige chaque condition, « au moins une » une seule', () => {
    expect(run([sport, agite], 'all')).toEqual([]);
    expect(run([sport, agite], 'any')).toEqual(['01', '02']);
  });

  it('sans condition, ne restreint rien', () => {
    expect(run([], 'all')).toEqual(['01', '02', '03', '04']);
    expect(run([], 'any')).toEqual(['01', '02', '03', '04']);
    expect(EMPTY_FILTER).toEqual({ match: 'all', conditions: [] });
  });

  it('écarte, en les signalant, les conditions sur un champ disparu ou de type changé', () => {
    const gone = c('99999999-9999-4999-8999-999999999999', 'boolean', { op: 'checked' });
    const retyped = c(SOMMEIL, 'number', { op: 'gte', value: 1 });
    const f = compileFilter({ match: 'all', conditions: [sport, gone, retyped] }, FIELDS);
    expect(f.ignored).toEqual([gone, retyped]);
    expect(DAYS.filter((d) => f.test(d))).toEqual([D1]);
  });
});

describe('schémas', () => {
  it('refuse une condition incohérente avec son type', () => {
    const bad = [
      { fieldId: SPORT, type: 'boolean', condition: { op: 'gte', value: 1 } },
      { fieldId: SOMMEIL, type: 'rating', condition: { op: 'between', min: 4, max: 2 } },
      { fieldId: SOMMEIL, type: 'rating', condition: { op: 'eq', value: Infinity } },
      { fieldId: STYLE, type: 'short_text', condition: { op: 'contains', value: '  ' } },
      { fieldId: JOURNAL_FIELD.id, type: 'long_text', condition: { op: 'equals', value: 'x' } },
      { fieldId: 'pas-un-uuid', type: 'boolean', condition: { op: 'checked' } },
    ];
    for (const b of bad) expect(conditionSchema.safeParse(b).success).toBe(false);
  });

  it('valide un filtre enregistré nommé', () => {
    const saved = {
      id: '0b0e9f3c-1d2a-4c5e-8f60-7a1b2c3d4e5f',
      name: 'Bonnes nuits',
      filter: { match: 'all', conditions: [c(SOMMEIL, 'rating', { op: 'gte', value: 4 })] },
    };
    expect(savedFilterSchema.safeParse(saved).success).toBe(true);
    expect(savedFilterSchema.safeParse({ ...saved, name: '' }).success).toBe(false);
  });

  it('repère les conditions qui portent du texte saisi', () => {
    expect(conditionCarriesText(c(STYLE, 'short_text', { op: 'contains', value: 'x' }))).toBe(true);
    expect(conditionCarriesText(c(STYLE, 'short_text', { op: 'empty' }))).toBe(false);
    expect(conditionCarriesText(c(HUMEUR, 'select', { op: 'is', choiceId: CALME }))).toBe(false);
    expect(conditionCarriesText(c(HUMEUR, 'select', { op: 'equals', value: 'x' }))).toBe(true);
    expect(conditionCarriesText(c(HUMEUR, 'select', { op: 'empty' }))).toBe(false);
    expect(
      conditionCarriesText(c(JOURNAL_FIELD.id, 'long_text', { op: 'contains', value: 'x' })),
    ).toBe(true);
    expect(conditionCarriesText(c(JOURNAL_FIELD.id, 'long_text', { op: 'empty' }))).toBe(false);
    expect(conditionCarriesText(c(SPORT, 'boolean', { op: 'checked' }))).toBe(false);
  });

  it('replie casse, accents et ligatures', () => {
    expect(fold('Œuvre ÉTÉ Æther')).toBe('oeuvre ete aether');
  });
});

describe("filtre dans l'URL", () => {
  const shareable: Filter = {
    match: 'any',
    conditions: [
      c(SPORT, 'boolean', { op: 'checked' }),
      c(SOMMEIL, 'rating', { op: 'between', min: 2, max: 4 }),
      c(POIDS, 'number', { op: 'lte', value: -1.25 }),
      c(HUMEUR, 'select', { op: 'is', choiceId: CALME }),
      c(STYLE, 'short_text', { op: 'empty' }),
    ],
  };

  it('fait un aller-retour exact pour les conditions sans texte', () => {
    const { param, omitted } = encodeFilterParam(shareable);
    expect(omitted).toBe(0);
    expect(decodeFilterParam(param)).toEqual(shareable);
  });

  it("ne met jamais de texte saisi dans l'URL", () => {
    const secret = 'rendez-vous chez le médecin';
    const filter: Filter = {
      match: 'all',
      conditions: [
        c(JOURNAL_FIELD.id, 'long_text', { op: 'contains', value: secret }),
        c(STYLE, 'short_text', { op: 'contains', value: secret }),
        c(SPORT, 'boolean', { op: 'checked' }),
      ],
    };
    const { param, omitted } = encodeFilterParam(filter);
    expect(omitted).toBe(2);
    expect(param).not.toContain('rendez');
    expect(param).toBe(`all~${SPORT}:boolean:checked`);
  });

  it('lit un filtre vide', () => {
    expect(decodeFilterParam(encodeFilterParam(EMPTY_FILTER).param)).toEqual(EMPTY_FILTER);
  });

  it.each([
    ['sans mode', `${SPORT}:boolean:checked`],
    ['mode inconnu', `some~${SPORT}:boolean:checked`],
    ['texte forgé à la main', `all~${STYLE}:short_text:contains:secret`],
    ['nombre en exposant', `all~${SOMMEIL}:rating:eq:1e3`],
    ['infini', `all~${SOMMEIL}:rating:eq:Infinity`],
    ['argument en trop', `all~${SPORT}:boolean:checked:1`],
    ['deux arguments hors « entre »', `all~${SOMMEIL}:rating:eq:1:2`],
    ['trop de parties', `all~${SOMMEIL}:rating:between:1:2:3`],
    ['type inconnu', `all~${SPORT}:couleur:checked`],
    ['entre sans borne haute', `all~${SOMMEIL}:rating:between:1`],
    ['trop de conditions', `all~${Array(21).fill(`${SPORT}:boolean:checked`).join(',')}`],
  ])('refuse en bloc un paramètre invalide (%s)', (_, param) => {
    expect(decodeFilterParam(param)).toBeNull();
  });
});
