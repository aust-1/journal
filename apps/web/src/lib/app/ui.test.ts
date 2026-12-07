import { readFileSync } from 'node:fs';
import type { FieldDefinition } from '@journal/core';
import { describe, expect, it } from 'vitest';
import {
  daysInMonth,
  longDate,
  monthGrid,
  monthTitle,
  parseYearMonth,
  shiftMonth,
  yearMonthOf,
} from './calendar.ts';
import { colorLevel, isColorable, observedRange } from './coloring.ts';
import { buildCondition, draftOf, emptyDraft, isFilterActive, OPERATORS } from './conditions.ts';
import { excerpt, formatValue, parseNumber } from './format.ts';
import { contrast, LEVELS, levelStyle, mix, parseHex } from './palette.ts';

const base = { key: 'k', label: 'L', position: 1, archivedAt: null };
const yes = '6b1c1d7e-0c1a-4b7e-9e7a-1a2b3c4d5e6f';
const no = '7c2d2e8f-1d2b-4c8f-8f8b-2b3c4d5e6f70';
const FIELDS = {
  boolean: { ...base, id: crypto.randomUUID(), type: 'boolean', options: {} },
  rating: { ...base, id: crypto.randomUUID(), type: 'rating', options: { min: 1, max: 5 } },
  number: { ...base, id: crypto.randomUUID(), type: 'number', options: { unit: 'kg' } },
  bare: { ...base, id: crypto.randomUUID(), type: 'number', options: { unit: null } },
  select: {
    ...base,
    id: crypto.randomUUID(),
    type: 'select',
    options: {
      choices: [
        { id: yes, label: 'oui' },
        { id: no, label: 'non' },
      ],
    },
  },
  text: { ...base, id: crypto.randomUUID(), type: 'short_text', options: {} },
} as const satisfies Record<string, FieldDefinition>;

describe('calendrier', () => {
  it('construit des semaines du lundi au dimanche', () => {
    const grid = monthGrid(2026, 12);
    expect(grid[0]).toEqual([
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(grid.at(-1)?.slice(0, 4)).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);
    expect(grid.every((w) => w.length === 7)).toBe(true);
    // Février 2021 commence un lundi et tient en quatre semaines pile.
    expect(monthGrid(2021, 2)).toHaveLength(4);
  });

  it('compte les jours, change de mois et lit un mois', () => {
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 6, -18)).toEqual({ year: 2024, month: 12 });
    expect(parseYearMonth('2026-12')).toEqual({ year: 2026, month: 12 });
    expect(parseYearMonth('2026-13')).toBeNull();
    expect(parseYearMonth('déc')).toBeNull();
    expect(parseYearMonth(null)).toBeNull();
    expect(yearMonthOf('2026-12-07')).toBe('2026-12');
  });

  it('écrit les dates en français', () => {
    expect(longDate('2026-12-07')).toBe('lundi 7 décembre 2026');
    expect(monthTitle(2026, 8)).toBe('août 2026');
  });
});

describe('coloration', () => {
  it('répartit les valeurs sur 5 paliers selon le type', () => {
    expect(colorLevel(FIELDS.boolean, true, null)).toBe(5);
    expect(colorLevel(FIELDS.boolean, false, null)).toBe(1);
    expect([1, 2, 3, 4, 5].map((v) => colorLevel(FIELDS.rating, v, null))).toEqual([1, 2, 3, 4, 5]);
    expect(colorLevel(FIELDS.number, 70, { min: 60, max: 80 })).toBe(3);
    expect(colorLevel(FIELDS.number, 70, { min: 70, max: 70 })).toBe(5);
    expect(colorLevel(FIELDS.number, 70, null)).toBeNull();
    expect(colorLevel(FIELDS.select, no, null)).toBe(5);
    expect(colorLevel(FIELDS.select, yes, null)).toBe(1);
    expect(colorLevel(FIELDS.select, crypto.randomUUID(), null)).toBeNull();
    expect(colorLevel(FIELDS.text, 'x', null)).toBeNull();
    expect(colorLevel(FIELDS.rating, null, null)).toBeNull();
    expect(colorLevel(FIELDS.rating, undefined, null)).toBeNull();
  });

  it('ne colore que les types ordonnés, et mesure les bornes observées', () => {
    expect(isColorable(FIELDS.rating)).toBe(true);
    expect(isColorable(FIELDS.text)).toBe(false);
    expect(observedRange([3, 'x', -1, 8])).toEqual({ min: -1, max: 8 });
    expect(observedRange(['x'])).toBeNull();
  });
});

/** Valeurs des tokens, lues dans le fichier copié de la charte (clair puis sombre). */
function tokens(): { light: Record<string, string>; dark: Record<string, string> } {
  const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
  const blocks = [...css.matchAll(/\{([^}]*)\}/g)].map((m) => m[1] ?? '');
  const read = (block: string): Record<string, string> =>
    Object.fromEntries(
      [...block.matchAll(/--er-([a-z-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [
        m[1] ?? '',
        m[2] ?? '',
      ]),
    );
  const withSignal = blocks.map(read).filter((t) => t['signal'] !== undefined);
  const [light, dark] = withSignal;
  if (light === undefined || dark === undefined) throw new Error('tokens clair et sombre attendus');
  return { light, dark };
}

describe('palette (WCAG AA en clair et en sombre)', () => {
  const themes = tokens();

  it.each(Object.entries(themes))('%s : chiffres lisibles sur chaque palier (≥ 4,5:1)', (_, t) => {
    const hex = (name: string): ReturnType<typeof parseHex> => parseHex(t[name] ?? '');
    for (const { mix: percent, text } of Object.values(LEVELS)) {
      const fill = mix(hex('signal'), hex('bg'), percent);
      expect(contrast(hex(text), fill)).toBeGreaterThanOrEqual(4.5);
    }
    // Jours estompés : texte atténué sur le fond.
    expect(contrast(hex('muted'), hex('bg'))).toBeGreaterThanOrEqual(4.5);
    // Paliers voisins distincts : la luminance change à chaque pas.
    const fills = Object.values(LEVELS).map((l) => mix(hex('signal'), hex('bg'), l.mix));
    for (let i = 1; i < fills.length; i++) {
      expect(contrast(fills[i] ?? [0, 0, 0], fills[i - 1] ?? [0, 0, 0])).toBeGreaterThan(1.1);
    }
  });

  it('produit un style CSS sans couleur en dur', () => {
    expect(levelStyle(4)).toBe(
      'background: color-mix(in srgb, var(--er-signal) 85%, var(--er-bg)); color: var(--er-on-signal);',
    );
    expect(() => parseHex('orange')).toThrow(/hexadécimale/);
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21);
  });
});

describe('valeurs affichées', () => {
  it('formate chaque type en une ligne', () => {
    expect(formatValue(FIELDS.boolean, true)).toBe('oui');
    expect(formatValue(FIELDS.boolean, false)).toBe('non');
    expect(formatValue(FIELDS.rating, 4)).toBe('4/5');
    expect(formatValue(FIELDS.number, 72.5)).toBe('72,5 kg');
    expect(formatValue(FIELDS.bare, 1200)).toBe('1 200');
    expect(formatValue(FIELDS.select, no)).toBe('non');
    expect(formatValue(FIELDS.select, crypto.randomUUID())).toBe('—');
    expect(formatValue(FIELDS.text, 'chemise')).toBe('chemise');
    expect(formatValue({ type: 'long_text' }, 'texte')).toBe('texte');
    expect(formatValue(FIELDS.text, null)).toBe('—');
  });

  it('lit les nombres à la française et abrège les textes longs', () => {
    expect(parseNumber(' 72,5 ')).toBe(72.5);
    expect(parseNumber('-3')).toBe(-3);
    expect(parseNumber('1e3')).toBeNull();
    expect(parseNumber('')).toBeNull();
    expect(excerpt('  court  ')).toBe('court');
    expect(excerpt('a'.repeat(10), 5)).toBe('aaaa…');
  });
});

describe('constructeur de filtres', () => {
  it('propose des opérateurs pour chaque type', () => {
    for (const ops of Object.values(OPERATORS)) expect(ops.at(-1)?.op).toBe('empty');
  });

  it('construit des conditions valides, et rien tant que la saisie est incomplète', () => {
    const d = (fieldId: string, op: string, a = '', b = '') => ({ fieldId, op, a, b });
    expect(buildCondition(FIELDS.boolean, d(FIELDS.boolean.id, 'checked'))?.condition).toEqual({
      op: 'checked',
    });
    expect(buildCondition(FIELDS.rating, d(FIELDS.rating.id, 'gte', '3'))?.condition).toEqual({
      op: 'gte',
      value: 3,
    });
    expect(buildCondition(FIELDS.rating, d(FIELDS.rating.id, 'gte', ''))).toBeNull();
    expect(
      buildCondition(FIELDS.number, d(FIELDS.number.id, 'between', '60', '70,5'))?.condition,
    ).toEqual({
      op: 'between',
      min: 60,
      max: 70.5,
    });
    expect(buildCondition(FIELDS.text, d(FIELDS.text.id, 'contains', 'bleu'))?.condition).toEqual({
      op: 'contains',
      value: 'bleu',
    });
    expect(buildCondition(FIELDS.select, d(FIELDS.select.id, 'is', yes))?.condition).toEqual({
      op: 'is',
      choiceId: yes,
    });
    expect(buildCondition(FIELDS.select, d(FIELDS.select.id, 'inconnu'))).toBeNull();
  });

  it("retrouve la saisie d'une condition, et part du premier opérateur", () => {
    const range = buildCondition(FIELDS.number, {
      fieldId: FIELDS.number.id,
      op: 'between',
      a: '1',
      b: '2',
    });
    const choice = buildCondition(FIELDS.select, {
      fieldId: FIELDS.select.id,
      op: 'is',
      a: yes,
      b: '',
    });
    const none = buildCondition(FIELDS.boolean, {
      fieldId: FIELDS.boolean.id,
      op: 'empty',
      a: '',
      b: '',
    });
    if (range === null || choice === null || none === null) throw new Error('conditions attendues');
    expect(draftOf(range)).toEqual({ fieldId: FIELDS.number.id, op: 'between', a: '1', b: '2' });
    expect(draftOf(choice).a).toBe(yes);
    expect(draftOf(none)).toMatchObject({ a: '', b: '' });
    expect(emptyDraft(FIELDS.rating)).toEqual({
      fieldId: FIELDS.rating.id,
      op: 'eq',
      a: '',
      b: '',
    });
    expect(isFilterActive({ match: 'all', conditions: [] })).toBe(false);
    expect(isFilterActive({ match: 'any', conditions: [none] })).toBe(true);
  });
});
