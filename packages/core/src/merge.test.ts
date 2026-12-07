import { describe, expect, it } from 'vitest';
import { formatHlc } from './hlc.ts';
import { merge, type Version } from './merge.ts';

const A = '0b0e9f3c-1d2a-4c5e-8f60-7a1b2c3d4e5f';
const B = '1c1f0a4d-2e3b-4d6f-9a71-8b2c3d4e5f60';
const T = 1_796_000_000_000;

interface V extends Version {
  readonly name: string;
  readonly deleted: boolean;
}

function v(name: string, ms: number, base: V | null, device = A, deleted = false): V {
  return {
    name,
    hlc: formatHlc({ millis: T + ms, counter: 0, deviceId: device }),
    baseHlc: base?.hlc ?? null,
    deleted,
  };
}

/** Rejoue une suite de changements comme le serveur : renvoie la courante et les conflits. */
function replay(changes: readonly V[]): { current: V | undefined; conflicts: V[] } {
  let current: V | undefined;
  const conflicts: V[] = [];
  for (const c of changes) {
    const r = merge(current, c);
    current = r.winner;
    if (r.loser) conflicts.push(r.loser);
  }
  return { current, conflicts };
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

describe('merge', () => {
  const v0 = v('v0', 0, null);

  it('insère un enregistrement inconnu', () => {
    expect(merge(undefined, v0)).toEqual({ kind: 'insert', winner: v0, loser: null });
  });

  it('remplace sans conflit une version connue de la nouvelle', () => {
    const v1 = v('v1', 10, v0);
    expect(merge(v0, v1)).toEqual({ kind: 'replace', winner: v1, loser: null });
  });

  it('remplace et conserve la version écrasée par une modification concurrente', () => {
    const stored = v('stored', 10, v0, A);
    const incoming = v('incoming', 20, v0, B);
    expect(merge(stored, incoming)).toEqual({ kind: 'replace', winner: incoming, loser: stored });
  });

  it("conserve en conflit une écriture qui n'avait pas vu la version stockée", () => {
    const stored = v('stored', 10, null, A);
    const incoming = v('incoming', 20, null, B);
    expect(merge(stored, incoming).loser).toBe(stored);
  });

  it('rejette une version plus ancienne et la conserve en conflit', () => {
    const stored = v('stored', 20, v0, A);
    const late = v('late', 10, v0, B);
    expect(merge(stored, late)).toEqual({ kind: 'reject', winner: stored, loser: late });
  });

  it('rejette sans conflit une version ancienne que la version stockée a déjà vue', () => {
    const v1 = v('v1', 10, v0);
    const v2 = v('v2', 20, v1);
    expect(merge(v2, v1)).toEqual({ kind: 'reject', winner: v2, loser: null });
  });

  it('ignore un doublon (même horloge)', () => {
    const v1 = v('v1', 10, v0);
    expect(merge(v1, { ...v1 })).toEqual({ kind: 'duplicate', winner: v1, loser: null });
  });

  it("départage deux écritures à la même milliseconde par l'appareil", () => {
    const fromA = v('a', 10, v0, A);
    const fromB = v('b', 10, v0, B);
    expect(merge(fromA, fromB).winner).toBe(fromB);
    expect(merge(fromB, fromA).winner).toBe(fromB);
  });

  describe('tombstones', () => {
    it('une suppression plus récente gagne', () => {
      const del = v('del', 10, v0, A, true);
      expect(merge(v0, del).winner.deleted).toBe(true);
    });

    it('une suppression plus ancienne perd et reste en conflit', () => {
      const edit = v('edit', 20, v0, A);
      const del = v('del', 10, v0, B, true);
      const r = merge(edit, del);
      expect(r.winner).toBe(edit);
      expect(r.loser).toBe(del);
    });

    it('une saisie postérieure ressuscite une cellule supprimée', () => {
      const del = v('del', 10, v0, A, true);
      const again = v('again', 20, del, A);
      expect(merge(del, again)).toEqual({ kind: 'replace', winner: again, loser: null });
    });
  });

  describe('deux appareils hors ligne modifient la même cellule', () => {
    // A et B partent de v0. A écrit deux fois hors ligne, B une fois, puis tous synchronisent.
    const a1 = v('a1', 10, v0, A);
    const a2 = v('a2', 30, a1, A);
    const b1 = v('b1', 20, v0, B);

    it("converge vers la version d'horloge maximale quel que soit l'ordre d'arrivée", () => {
      for (const order of permutations([v0, a1, a2, b1])) {
        expect(replay(order).current).toBe(a2);
      }
    });

    it('ne perd jamais la branche concurrente, quel que soit l ordre', () => {
      for (const order of permutations([v0, a1, a2, b1])) {
        expect(replay(order).conflicts).toContain(b1);
      }
    });

    it('toute version écartée est soit en conflit, soit connue d une version reçue', () => {
      const all = [v0, a1, a2, b1];
      for (const order of permutations(all)) {
        const { current, conflicts } = replay(order);
        for (const x of all) {
          const kept = x === current || conflicts.includes(x);
          const superseded = all.some((y) => y.baseHlc === x.hlc);
          expect(kept || superseded).toBe(true);
        }
      }
    });

    it('les doublons ne changent rien (rejeu après coupure réseau)', () => {
      const once = replay([v0, a1, b1, a2]);
      const twice = replay([v0, a1, a1, b1, b1, a2, a2]);
      expect(twice).toEqual(once);
    });
  });
});
