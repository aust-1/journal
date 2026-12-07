import { describe, expect, it } from 'vitest';
import { type FieldDefinition, JOURNAL_FIELD } from '../fields/registry.ts';
import type { Day } from '../filters/filter.ts';
import { protectFormula, quoteCell, toCsv } from './csv.ts';

const CALME = '66666666-6666-4666-8666-666666666666';
const base = { label: 'x', archivedAt: null } as const;
const FIELDS: FieldDefinition[] = [
  {
    ...base,
    id: '22222222-2222-4222-8222-222222222222',
    key: 'sommeil',
    type: 'rating',
    options: { min: 1, max: 5 },
    position: 1,
  },
  {
    ...base,
    id: '11111111-1111-4111-8111-111111111111',
    key: 'sport',
    type: 'boolean',
    options: {},
    position: 0,
  },
  {
    ...base,
    id: '33333333-3333-4333-8333-333333333333',
    key: 'poids',
    type: 'number',
    options: { unit: 'kg' },
    position: 2,
  },
  {
    ...base,
    id: '44444444-4444-4444-8444-444444444444',
    key: 'style',
    type: 'short_text',
    options: {},
    position: 3,
  },
  {
    ...base,
    id: '55555555-5555-4555-8555-555555555555',
    key: 'humeur',
    type: 'select',
    options: { choices: [{ id: CALME, label: 'Calme' }] },
    position: 4,
  },
  {
    ...base,
    id: '99999999-9999-4999-8999-999999999999',
    key: 'ancien',
    type: 'boolean',
    options: {},
    position: 5,
    archivedAt: '2026-11-01T00:00:00.000Z',
  },
];
const [sommeil, sport, poids, style, humeur, ancien] = FIELDS.map((f) => f.id) as [
  string,
  string,
  string,
  string,
  string,
  string,
];

const day = (date: string, values: Record<string, unknown>): Day => ({
  date,
  values: new Map(Object.entries(values)),
});

const DAYS = [
  day('2026-12-01', {
    [sport]: true,
    [sommeil]: 4,
    [poids]: 70.5,
    [style]: 'Sobre',
    [humeur]: CALME,
    [ancien]: false,
    [JOURNAL_FIELD.id]: 'Ligne 1\nLigne 2, avec "guillemets"',
  }),
  day('2026-12-02', { [sport]: false }),
];

describe('toCsv', () => {
  it('écrit date, les champs par clé dans leur ordre, puis journal, en CRLF', () => {
    expect(toCsv(DAYS, FIELDS)).toBe(
      'date,sport,sommeil,poids,style,humeur,journal\r\n' +
        '2026-12-01,true,4,70.5,Sobre,Calme,"Ligne 1\nLigne 2, avec ""guillemets"""\r\n' +
        '2026-12-02,false,,,,,\r\n',
    );
  });

  it('inclut les champs archivés sur demande', () => {
    const csv = toCsv(DAYS, FIELDS, { separator: ',', bom: false, includeArchived: true });
    expect(csv.split('\r\n')[0]).toBe('date,sport,sommeil,poids,style,humeur,ancien,journal');
    expect(csv.split('\r\n')[1]).toContain(',false,"Ligne 1');
  });

  it('avec « ; » : virgule décimale, et un « ; » dans le texte est protégé par des guillemets', () => {
    const days = [day('2026-12-01', { [poids]: 70.5, [style]: 'a;b' })];
    const csv = toCsv(days, FIELDS, { separator: ';', bom: true, includeArchived: false });
    expect(csv.startsWith('﻿date;sport;')).toBe(true);
    expect(csv).toContain('2026-12-01;;;70,5;"a;b";;\r\n');
  });

  it("protège les textes saisis contre l'injection de formules, jamais les nombres", () => {
    const days = [
      day('2026-12-01', {
        [style]: '=HYPERLINK("http://x")',
        [poids]: -3,
        [JOURNAL_FIELD.id]: '+33 6 00',
      }),
      day('2026-12-02', { [style]: '@SUM(A1)', [JOURNAL_FIELD.id]: '-- liste' }),
    ];
    const lines = toCsv(days, FIELDS).split('\r\n');
    expect(lines[1]).toBe(`2026-12-01,,,-3,"'=HYPERLINK(""http://x"")",,'+33 6 00`);
    expect(lines[2]).toBe(`2026-12-02,,,,'@SUM(A1),,'-- liste`);
  });

  it('écrit vide un choix disparu plutôt que son identifiant', () => {
    const csv = toCsv(
      [day('2026-12-01', { [humeur]: '77777777-7777-4777-8777-777777777777' })],
      FIELDS,
    );
    expect(csv.split('\r\n')[1]).toBe('2026-12-01,,,,,,');
  });

  it("n'écrit que l'en-tête sans jour", () => {
    expect(toCsv([], [])).toBe('date,journal\r\n');
  });
});

describe('protectFormula', () => {
  it.each(['=1+1', '+1', '-1', '@x', '\tx', '\rx'])('préfixe « %s »', (s) => {
    expect(protectFormula(s)).toBe(`'${s}`);
  });

  it.each(['Sobre', ' =1', "'déjà", ''])('laisse « %s »', (s) => {
    expect(protectFormula(s)).toBe(s);
  });
});

describe('quoteCell (RFC 4180)', () => {
  it('ne met entre guillemets que ce qui l exige', () => {
    expect(quoteCell('simple', ',')).toBe('simple');
    expect(quoteCell('a,b', ',')).toBe('"a,b"');
    expect(quoteCell('a,b', ';')).toBe('a,b');
    expect(quoteCell('dit "oui"', ',')).toBe('"dit ""oui"""');
    expect(quoteCell('a\r\nb', ',')).toBe('"a\r\nb"');
  });
});
