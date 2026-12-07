import { describe, expect, it } from 'vitest';
import { orderFields } from './fields/order.ts';
import type { Day, FilterField } from './filters/filter.ts';
import { sortDays } from './sort.ts';

const SOMMEIL: FilterField = {
  id: '22222222-2222-4222-8222-222222222222',
  type: 'rating',
  options: { min: 1, max: 5 },
};

const day = (date: string, sommeil?: number): Day => ({
  date,
  values: new Map(sommeil === undefined ? [] : [[SOMMEIL.id, sommeil]]),
});

const DAYS = [day('2026-12-03', 2), day('2026-12-01'), day('2026-12-04', 5), day('2026-12-02', 2)];
const dates = (days: Day[]): string[] => days.map((d) => d.date.slice(-2));

describe('sortDays', () => {
  it('trie par date dans les deux sens', () => {
    expect(dates(sortDays(DAYS, { by: 'date' }, 'asc'))).toEqual(['01', '02', '03', '04']);
    expect(dates(sortDays(DAYS, { by: 'date' }, 'desc'))).toEqual(['04', '03', '02', '01']);
  });

  it('trie par valeur, vides en dernier dans les deux sens, la date départageant', () => {
    expect(dates(sortDays(DAYS, { by: 'field', field: SOMMEIL }, 'asc'))).toEqual([
      '02',
      '03',
      '04',
      '01',
    ]);
    expect(dates(sortDays(DAYS, { by: 'field', field: SOMMEIL }, 'desc'))).toEqual([
      '04',
      '02',
      '03',
      '01',
    ]);
  });

  it('range plusieurs jours vides par date', () => {
    const empties = [day('2026-12-09'), day('2026-12-07'), day('2026-12-08', 1)];
    expect(dates(sortDays(empties, { by: 'field', field: SOMMEIL }, 'desc'))).toEqual([
      '08',
      '07',
      '09',
    ]);
  });

  it("garde l'ordre reçu à date égale", () => {
    // Deux jours à la même date n'arrivent pas en pratique ; le tri reste stable quand même.
    const twins = [day('2026-12-05', 1), day('2026-12-05', 1)];
    expect(sortDays(twins, { by: 'date' }, 'asc')).toEqual(twins);
    expect(sortDays(twins, { by: 'field', field: SOMMEIL }, 'asc')).toEqual(twins);
  });

  it('ne modifie pas la liste reçue', () => {
    const copy = [...DAYS];
    sortDays(DAYS, { by: 'date' }, 'asc');
    expect(DAYS).toEqual(copy);
  });
});

describe('orderFields', () => {
  it('ordonne par position, puis par identifiant à position égale', () => {
    const fields = [
      { id: 'c', position: 1 },
      { id: 'b', position: 0 },
      { id: 'a', position: 1 },
      { id: 'a', position: 1 },
      { id: 'd', position: 0 },
    ];
    expect(orderFields(fields).map((f) => f.id)).toEqual(['b', 'd', 'a', 'a', 'c']);
  });
});
