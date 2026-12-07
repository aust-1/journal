import { compareHlc } from './hlc.ts';

// Fusion « dernier écrivain gagne », par enregistrement (une cellule, un champ, un filtre…).
// Ne lit que des métadonnées en clair : le serveur l'applique à des enveloppes chiffrées.
//
// Une version écartée sans que la gagnante l'ait connue (sa `baseHlc` diffère) est une
// modification concurrente : elle est rendue comme `loser` pour être conservée, jamais perdue.

/** Métadonnées de version d'un enregistrement. Une suppression est une version (`deleted`). */
export interface Version {
  /** Horloge de cette version (sérialisée). */
  readonly hlc: string;
  /** Horloge de la version que l'appareil avait sous les yeux en écrivant ; null si aucune. */
  readonly baseHlc: string | null;
}

export type MergeKind = 'insert' | 'replace' | 'reject' | 'duplicate';

export interface MergeResult<V extends Version> {
  readonly kind: MergeKind;
  /** Version à conserver comme courante. */
  readonly winner: V;
  /** Version concurrente écartée, à conserver comme conflit ; null s'il n'y a pas de conflit. */
  readonly loser: V | null;
}

export function merge<V extends Version>(stored: V | undefined, incoming: V): MergeResult<V> {
  if (stored === undefined) return { kind: 'insert', winner: incoming, loser: null };
  const order = compareHlc(incoming.hlc, stored.hlc);
  if (order === 0) return { kind: 'duplicate', winner: stored, loser: null };
  if (order > 0) {
    return {
      kind: 'replace',
      winner: incoming,
      loser: incoming.baseHlc === stored.hlc ? null : stored,
    };
  }
  return {
    kind: 'reject',
    winner: stored,
    loser: stored.baseHlc === incoming.hlc ? null : incoming,
  };
}
