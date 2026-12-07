import { describe, expect, it } from 'vitest';
import {
  ClockDriftError,
  compareHlc,
  formatHlc,
  HlcError,
  isTooFarAhead,
  MAX_COUNTER,
  MAX_DRIFT_MS,
  parseHlc,
  receive,
  tick,
  type Hlc,
} from './hlc.ts';

const A = '0b0e9f3c-1d2a-4c5e-8f60-7a1b2c3d4e5f';
const B = '1c1f0a4d-2e3b-4d6f-9a71-8b2c3d4e5f60';
const T = 1_796_000_000_000;

const hlc = (millis: number, counter: number, deviceId = A): Hlc => ({
  millis,
  counter,
  deviceId,
});

describe('formatHlc / parseHlc', () => {
  it('sérialise en chaîne de largeur fixe', () => {
    expect(formatHlc(hlc(T, 10))).toBe(`1796000000000-000a-${A}`);
    expect(formatHlc(hlc(5, 0))).toBe(`0000000000005-0000-${A}`);
  });

  it('fait un aller-retour exact', () => {
    const h = hlc(T, 0xbeef, B);
    expect(parseHlc(formatHlc(h))).toEqual(h);
  });

  it.each([
    ['vide', ''],
    ['millis trop courts', `179600000000-0000-${A}`],
    ['compteur non hexadécimal', `1796000000000-00g0-${A}`],
    ['compteur en majuscules', `1796000000000-00AF-${A}`],
    ['appareil absent', '1796000000000-0000-'],
    ['appareil qui n est pas un UUID', '1796000000000-0000-appareil'],
    ['séparateur manquant', `17960000000000000${A}`],
  ])('refuse une chaîne invalide (%s)', (_, s) => {
    expect(() => parseHlc(s)).toThrow(HlcError);
  });

  it('refuse de sérialiser une horloge hors bornes', () => {
    expect(() => formatHlc(hlc(-1, 0))).toThrow(HlcError);
    expect(() => formatHlc(hlc(1.5, 0))).toThrow(HlcError);
    expect(() => formatHlc(hlc(10 ** 13, 0))).toThrow(HlcError);
    expect(() => formatHlc(hlc(T, MAX_COUNTER + 1))).toThrow(HlcError);
    expect(() => formatHlc(hlc(T, -1))).toThrow(HlcError);
    expect(() => formatHlc(hlc(T, 0, 'pas-un-uuid'))).toThrow(HlcError);
  });
});

describe('compareHlc', () => {
  it("ordonne d'abord par temps, puis par compteur, puis par appareil", () => {
    const sorted = [
      hlc(T + 1, 0, A),
      hlc(T, 2, A),
      hlc(T, 1, B),
      hlc(T, 1, A),
      hlc(T - 1, 9, B),
    ].map(formatHlc);
    const expected = [
      hlc(T - 1, 9, B),
      hlc(T, 1, A),
      hlc(T, 1, B),
      hlc(T, 2, A),
      hlc(T + 1, 0, A),
    ].map(formatHlc);
    expect([...sorted].sort(compareHlc)).toEqual(expected);
  });

  it("coïncide avec l'ordre lexicographique des chaînes", () => {
    const values = [hlc(T, 15), hlc(T, 16), hlc(T + 1000, 0), hlc(9, 0xffff)].map(formatHlc);
    const lexical = [...values].sort();
    expect([...values].sort(compareHlc)).toEqual(lexical);
  });

  it('renvoie 0 pour deux horloges identiques', () => {
    expect(compareHlc(formatHlc(hlc(T, 3)), formatHlc(hlc(T, 3)))).toBe(0);
  });
});

describe('tick (événement local)', () => {
  it("prend l'heure murale si elle avance", () => {
    expect(tick(hlc(T, 7), T + 5)).toEqual(hlc(T + 5, 0));
  });

  it("incrémente le compteur si l'heure murale n'avance pas", () => {
    expect(tick(hlc(T, 7), T)).toEqual(hlc(T, 8));
  });

  it("reste monotone si l'horloge murale recule", () => {
    const first = tick(hlc(T, 0), T);
    const second = tick(first, T - 60_000);
    expect(compareHlc(formatHlc(second), formatHlc(first))).toBeGreaterThan(0);
    expect(second).toEqual(hlc(T, 2));
  });

  it('refuse un dépassement du compteur', () => {
    expect(() => tick(hlc(T, MAX_COUNTER), T)).toThrow(HlcError);
  });
});

describe('receive (horloge distante)', () => {
  it("prend l'heure murale si elle domine les deux horloges", () => {
    expect(receive(hlc(T, 4), hlc(T - 10, 9, B), T + 1)).toEqual(hlc(T + 1, 0));
  });

  it('dépasse une horloge distante en avance', () => {
    expect(receive(hlc(T, 4), hlc(T + 100, 9, B), T)).toEqual(hlc(T + 100, 10));
  });

  it('prend le plus grand compteur à millis égaux', () => {
    expect(receive(hlc(T, 4), hlc(T, 9, B), T)).toEqual(hlc(T, 10));
    expect(receive(hlc(T, 12), hlc(T, 9, B), T)).toEqual(hlc(T, 13));
  });

  it("incrémente son propre compteur si l'horloge locale est en avance", () => {
    expect(receive(hlc(T + 50, 4), hlc(T, 9, B), T)).toEqual(hlc(T + 50, 5));
  });

  it('produit toujours une horloge strictement supérieure aux deux entrées', () => {
    const local = hlc(T, 3);
    const remote = hlc(T + 2, 1, B);
    const next = formatHlc(receive(local, remote, T + 1));
    expect(compareHlc(next, formatHlc(local))).toBeGreaterThan(0);
    expect(compareHlc(next, formatHlc(remote))).toBeGreaterThan(0);
  });

  it('garde son propre identifiant d appareil', () => {
    expect(receive(hlc(T, 0, A), hlc(T, 0, B), T).deviceId).toBe(A);
  });

  it('refuse une horloge distante trop en avance', () => {
    expect(() => receive(hlc(T, 0), hlc(T + MAX_DRIFT_MS + 1, 0, B), T)).toThrow(ClockDriftError);
    expect(receive(hlc(T, 0), hlc(T + MAX_DRIFT_MS, 0, B), T).millis).toBe(T + MAX_DRIFT_MS);
  });

  it('refuse un dépassement du compteur', () => {
    expect(() => receive(hlc(T, 0), hlc(T, MAX_COUNTER, B), T)).toThrow(HlcError);
  });
});

describe('isTooFarAhead (contrôle serveur)', () => {
  it('accepte jusqu à la dérive maximale incluse', () => {
    expect(isTooFarAhead(formatHlc(hlc(T + MAX_DRIFT_MS, 0)), T)).toBe(false);
    expect(isTooFarAhead(formatHlc(hlc(T - 3_600_000, 0)), T)).toBe(false);
  });

  it('refuse au-delà', () => {
    expect(isTooFarAhead(formatHlc(hlc(T + MAX_DRIFT_MS + 1, 0)), T)).toBe(true);
  });
});
