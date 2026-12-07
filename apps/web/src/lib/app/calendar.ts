// Calendrier : grilles de mois (semaines du lundi au dimanche) sur des dates `YYYY-MM-DD`,
// sans fuseau (une cellule est indexée par sa date locale). Calculs en UTC pour échapper aux
// changements d'heure.

/** Mois `YYYY-MM`. */
export type YearMonth = `${number}-${number}`;

export const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
] as const;

export const WEEKDAYS = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'] as const;

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

export const isoDate = (year: number, month: number, day: number): string =>
  `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

export function parseYearMonth(s: string | null): { year: number; month: number } | null {
  const m = s === null ? null : /^(\d{4})-(\d{2})$/.exec(s);
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? { year, month } : null;
}

export const yearMonthOf = (date: string): string => date.slice(0, 7);

export function shiftMonth(
  year: number,
  month: number,
  by: number,
): { year: number; month: number } {
  const index = year * 12 + (month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Semaines du mois, lundi en tête ; null pour les cases hors du mois. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  // getUTCDay : 0 = dimanche ; décalage pour que lundi = 0.
  const offset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: offset }, () => null);
  for (let d = 1; d <= daysInMonth(year, month); d++) cells.push(isoDate(year, month, d));
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** « lundi 7 décembre 2026 ». */
export function longDate(date: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}

export const monthTitle = (year: number, month: number): string =>
  `${MONTHS[month - 1] as string} ${year}`;
