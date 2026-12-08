import { encodeFilterParam, type Filter, type SortDirection } from '@journal/core';
import { parseYearMonth } from './calendar.ts';

// État du calendrier dans l'URL : vue, mois affiché, champ de coloration, tri de la liste, et
// filtre actif (sans ses conditions de texte, qui restent en mémoire). Que des identifiants,
// des opérateurs et des nombres : rien de personnel.

export const VIEWS = ['mois', 'annee', 'liste'] as const;
export type CalendarView = (typeof VIEWS)[number];

export interface CalendarSort {
  /** 'date' ou identifiant de champ. */
  readonly by: string;
  readonly direction: SortDirection;
}

export interface CalendarParams {
  readonly view: CalendarView;
  readonly year: number;
  readonly month: number;
  /** Identifiant du champ qui colore les jours, ou null. */
  readonly colorBy: string | null;
  readonly sort: CalendarSort;
  /** Paramètre `f` brut (décodé par core), ou null. */
  readonly filter: string | null;
}

export const DEFAULT_SORT: CalendarSort = { by: 'date', direction: 'desc' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function readSort(s: string | null): CalendarSort {
  const m = s === null ? null : /^(.+)-(asc|desc)$/.exec(s);
  if (m === null) return DEFAULT_SORT;
  const by = m[1] as string;
  const direction = m[2] as SortDirection;
  return by === 'date' || UUID.test(by) ? { by, direction } : DEFAULT_SORT;
}

export function readCalendarParams(
  params: Pick<URLSearchParams, 'get'>,
  today: { year: number; month: number },
): CalendarParams {
  const view = params.get('vue');
  const colorBy = params.get('couleur');
  return {
    view: (VIEWS as readonly string[]).includes(view ?? '') ? (view as CalendarView) : 'mois',
    ...(parseYearMonth(params.get('mois')) ?? today),
    colorBy: colorBy !== null && UUID.test(colorBy) ? colorBy : null,
    sort: readSort(params.get('tri')),
    filter: params.get('f'),
  };
}

/** Paramètre `f` du filtre, ou null s'il n'a aucune condition partageable. */
export function filterParam(filter: Filter): string | null {
  const { param } = encodeFilterParam(filter);
  return param.endsWith('~') ? null : param;
}

/** Chaîne de requête, sans les valeurs par défaut. */
export function writeCalendarParams(p: CalendarParams): string {
  const out = new URLSearchParams();
  if (p.view !== 'mois') out.set('vue', p.view);
  out.set('mois', `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}`);
  if (p.colorBy !== null) out.set('couleur', p.colorBy);
  if (p.sort.by !== DEFAULT_SORT.by || p.sort.direction !== DEFAULT_SORT.direction) {
    out.set('tri', `${p.sort.by}-${p.sort.direction}`);
  }
  if (p.filter !== null) out.set('f', p.filter);
  return out.toString();
}
