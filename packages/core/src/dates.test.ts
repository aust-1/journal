import { describe, expect, it } from 'vitest';
import {
  addDays,
  DateError,
  DEFAULT_ROLLOVER,
  entryDate,
  isIsoDate,
  isValidTimeZone,
  parseRollover,
  rolloverSchema,
} from './dates.ts';

const PARIS = 'Europe/Paris';
const at = (iso: string): number => Date.parse(iso);
const FOUR_AM = 4 * 60;

describe('isIsoDate', () => {
  it.each(['2026-01-01', '2024-02-29', '1999-12-31'])('accepte %s', (d) => {
    expect(isIsoDate(d)).toBe(true);
  });

  it.each(['2026-02-29', '2026-13-01', '2026-00-10', '2026-1-01', '26-01-01', '', '2026-01-01T00'])(
    'refuse %s',
    (d) => {
      expect(isIsoDate(d)).toBe(false);
    },
  );
});

describe('addDays', () => {
  it('traverse les mois, les années et le 29 février', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-06-15', 0)).toBe('2026-06-15');
    expect(addDays('2026-06-15', -365)).toBe('2025-06-15');
  });

  it("n'est pas affecté par les changements d'heure", () => {
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
  });

  it('refuse une date invalide ou un décalage non entier', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(DateError);
    expect(() => addDays('2026-02-01', 0.5)).toThrow(DateError);
  });
});

describe('rollover', () => {
  it('vaut 04:00 par défaut', () => {
    expect(parseRollover(DEFAULT_ROLLOVER)).toBe(FOUR_AM);
  });

  it('convertit en minutes depuis minuit', () => {
    expect(parseRollover('00:00')).toBe(0);
    expect(parseRollover('23:59')).toBe(23 * 60 + 59);
  });

  it.each(['24:00', '4:00', '04:60', '04h00', ''])('refuse %s', (s) => {
    expect(rolloverSchema.safeParse(s).success).toBe(false);
    expect(() => parseRollover(s)).toThrow(DateError);
  });
});

describe('isValidTimeZone', () => {
  it('reconnaît les fuseaux IANA', () => {
    expect(isValidTimeZone(PARIS)).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('entryDate', () => {
  it('rattache une saisie après la bascule au jour même', () => {
    expect(entryDate(at('2026-06-15T02:00:00Z'), PARIS, FOUR_AM)).toBe('2026-06-15'); // 04:00
    expect(entryDate(at('2026-06-15T21:59:00Z'), PARIS, FOUR_AM)).toBe('2026-06-15'); // 23:59
  });

  it('rattache une saisie avant la bascule à la veille', () => {
    expect(entryDate(at('2026-06-14T23:00:00Z'), PARIS, FOUR_AM)).toBe('2026-06-14'); // 01:00
    expect(entryDate(at('2026-06-15T01:59:00Z'), PARIS, FOUR_AM)).toBe('2026-06-14'); // 03:59
  });

  it('suit le calendrier local, pas UTC', () => {
    // 23:30 UTC le 31 décembre = 00:30 le 1er janvier à Paris : avant la bascule → 31 décembre.
    expect(entryDate(at('2026-12-31T23:30:00Z'), PARIS, FOUR_AM)).toBe('2026-12-31');
    // Même instant, bascule à minuit : 1er janvier.
    expect(entryDate(at('2026-12-31T23:30:00Z'), PARIS, 0)).toBe('2027-01-01');
    // Même instant à New York : 18:30 le 31 décembre.
    expect(entryDate(at('2026-12-31T23:30:00Z'), 'America/New_York', FOUR_AM)).toBe('2026-12-31');
    // Auckland (UTC+13 en été austral) : 12:30 le 1er janvier.
    expect(entryDate(at('2026-12-31T23:30:00Z'), 'Pacific/Auckland', FOUR_AM)).toBe('2027-01-01');
  });

  describe("passage à l'heure d'été (Paris, 29 mars 2026, 02:00 → 03:00)", () => {
    it('applique la bascule à 04:00 sur la nuit raccourcie', () => {
      expect(entryDate(at('2026-03-29T00:59:00Z'), PARIS, FOUR_AM)).toBe('2026-03-28'); // 01:59
      expect(entryDate(at('2026-03-29T01:00:00Z'), PARIS, FOUR_AM)).toBe('2026-03-28'); // 03:00
      expect(entryDate(at('2026-03-29T01:59:00Z'), PARIS, FOUR_AM)).toBe('2026-03-28'); // 03:59
      expect(entryDate(at('2026-03-29T02:00:00Z'), PARIS, FOUR_AM)).toBe('2026-03-29'); // 04:00
    });

    it("gère une bascule réglée dans l'heure qui n'existe pas (02:30)", () => {
      const halfPastTwo = 2 * 60 + 30;
      expect(entryDate(at('2026-03-29T00:59:00Z'), PARIS, halfPastTwo)).toBe('2026-03-28');
      expect(entryDate(at('2026-03-29T01:00:00Z'), PARIS, halfPastTwo)).toBe('2026-03-29');
    });
  });

  describe("passage à l'heure d'hiver (Paris, 25 octobre 2026, 03:00 → 02:00)", () => {
    it('rattache les deux occurrences de 02:30 à la veille', () => {
      expect(entryDate(at('2026-10-25T00:30:00Z'), PARIS, FOUR_AM)).toBe('2026-10-24'); // 02:30 CEST
      expect(entryDate(at('2026-10-25T01:30:00Z'), PARIS, FOUR_AM)).toBe('2026-10-24'); // 02:30 CET
    });

    it('bascule à 04:00 heure locale, soit 03:00 UTC', () => {
      expect(entryDate(at('2026-10-25T02:59:00Z'), PARIS, FOUR_AM)).toBe('2026-10-24'); // 03:59
      expect(entryDate(at('2026-10-25T03:00:00Z'), PARIS, FOUR_AM)).toBe('2026-10-25'); // 04:00
    });
  });

  it('refuse un fuseau inconnu et une bascule hors bornes', () => {
    expect(() => entryDate(at('2026-06-15T12:00:00Z'), 'Mars/Olympus', FOUR_AM)).toThrow(DateError);
    expect(() => entryDate(at('2026-06-15T12:00:00Z'), PARIS, 24 * 60)).toThrow(DateError);
    expect(() => entryDate(at('2026-06-15T12:00:00Z'), PARIS, -1)).toThrow(DateError);
    expect(() => entryDate(Number.NaN, PARIS, FOUR_AM)).toThrow(DateError);
  });
});
