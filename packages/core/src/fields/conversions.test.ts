import { describe, expect, it } from 'vitest';
import { convertValues } from './conversions.ts';

const C1 = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const C2 = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e';

const boolean = { type: 'boolean', options: {} } as const;
const rating15 = { type: 'rating', options: { min: 1, max: 5 } } as const;
const rating110 = { type: 'rating', options: { min: 1, max: 10 } } as const;
const number = { type: 'number', options: { unit: null } } as const;
const shortText = { type: 'short_text', options: {} } as const;
const select = {
  type: 'select' as const,
  options: {
    choices: [
      { id: C1, label: 'Sobre' },
      { id: C2, label: 'Coloré' },
    ],
  },
};

describe('convertValues', () => {
  describe('même type, options modifiées', () => {
    it("élargit les bornes d'une note sans toucher aux valeurs", () => {
      expect(convertValues(rating15, rating110, [1, 5])).toEqual({ ok: true, values: [1, 5] });
    });

    it('refuse de resserrer des bornes qui excluraient des valeurs existantes', () => {
      const r = convertValues(rating110, rating15, [2, 8, 10]);
      expect(r).toMatchObject({ ok: false, offending: [8, 10] });
      if (!r.ok) expect(r.reason).toContain('modifié');
    });

    it("refuse de retirer un choix encore utilisé d'une liste", () => {
      const without = {
        type: 'select' as const,
        options: { choices: [{ id: C1, label: 'Sobre' }] },
      };
      expect(convertValues(select, without, [C1, C2])).toMatchObject({
        ok: false,
        offending: [C2],
      });
      expect(convertValues(select, without, [C1])).toEqual({ ok: true, values: [C1] });
    });

    it('refuse des options invalides pour le type cible', () => {
      const r = convertValues(rating15, { type: 'rating', options: { min: 5, max: 1 } }, []);
      expect(r).toEqual({ ok: false, reason: 'options du champ invalides', offending: [] });
    });
  });

  describe('conversions sûres', () => {
    it('note → nombre, toujours', () => {
      expect(convertValues(rating15, number, [1, 4])).toEqual({ ok: true, values: [1, 4] });
    });

    it('nombre → note, si toutes les valeurs sont des entiers dans les bornes', () => {
      expect(convertValues(number, rating15, [1, 3])).toEqual({ ok: true, values: [1, 3] });
      const r = convertValues(number, rating15, [1, 2.5, 7]);
      expect(r).toMatchObject({ ok: false, offending: [2.5, 7] });
      if (!r.ok) expect(r.reason).toContain('converti');
    });

    it('liste → texte court : le libellé du choix', () => {
      expect(convertValues(select, shortText, [C2, C1])).toEqual({
        ok: true,
        values: ['Coloré', 'Sobre'],
      });
    });

    it("liste → texte court : refuse un choix orphelin plutôt que d'inventer un texte", () => {
      expect(convertValues(select, shortText, ['inconnu', 42])).toMatchObject({
        ok: false,
        offending: ['inconnu', 42],
      });
    });

    it('texte court → liste, si chaque texte est un libellé (casse et espaces ignorés)', () => {
      expect(convertValues(shortText, select, ['sobre', ' COLORÉ '])).toEqual({
        ok: true,
        values: [C1, C2],
      });
    });

    it("texte court → liste : refuse si un texte n'a pas de choix", () => {
      expect(convertValues(shortText, select, ['Sobre', 'Rayé', 3])).toMatchObject({
        ok: false,
        offending: ['Rayé', 3],
      });
    });

    it("convertit un champ sans valeur, quel que soit l'historique", () => {
      expect(convertValues(shortText, select, [])).toEqual({ ok: true, values: [] });
    });
  });

  describe('conversions non sûres', () => {
    it.each([
      ['booléen → note', boolean, rating15],
      ['note → booléen', rating15, boolean],
      ['nombre → texte court', number, shortText],
      ['texte court → nombre', shortText, number],
      ['liste → note', select, rating15],
    ])('refuse %s et propose un nouveau champ', (_, from, to) => {
      const r = convertValues(from, to, []);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toContain('créer un nouveau champ');
    });
  });
});
