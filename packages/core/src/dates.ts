import { z } from 'zod';

// Dates de saisie : un jour est une date civile `YYYY-MM-DD`, sans fuseau. L'instant d'une
// saisie est rattaché à un jour dans le fuseau de l'appareil au moment de la saisie, avec une
// heure de bascule réglable (par défaut 04:00 : une saisie à 1 h va sur la veille).

export class DateError extends Error {
  override readonly name = 'DateError';
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** Date civile `YYYY-MM-DD` réelle (le 29 février n'existe que les années bissextiles). */
export function isIsoDate(s: string): boolean {
  const m = ISO_DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === s;
}

export const isoDateSchema = z.string().refine(isIsoDate, 'date YYYY-MM-DD invalide');

/** Décale une date civile d'un nombre entier de jours (calcul en UTC : aucun changement d'heure). */
export function addDays(date: string, days: number): string {
  if (!isIsoDate(date)) throw new DateError(`date invalide : ${date}`);
  if (!Number.isInteger(days)) throw new DateError(`décalage non entier : ${days}`);
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export const DEFAULT_ROLLOVER = '04:00';

export const rolloverSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'heure HH:MM attendue');

/** Heure de bascule `HH:MM` en minutes depuis minuit. */
export function parseRollover(s: string): number {
  if (!rolloverSchema.safeParse(s).success) throw new DateError(`heure de bascule invalide : ${s}`);
  return Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      throw new DateError(`fuseau inconnu : ${timeZone}`);
    }
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Jour auquel rattacher une saisie faite à `instant` (ms epoch), dans `timeZone`. */
export function entryDate(instant: number, timeZone: string, rolloverMinutes: number): string {
  if (!Number.isFinite(instant)) throw new DateError('instant invalide');
  if (!Number.isInteger(rolloverMinutes) || rolloverMinutes < 0 || rolloverMinutes >= 24 * 60) {
    throw new DateError(`bascule hors bornes : ${rolloverMinutes}`);
  }
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  // Heure murale locale : comparer à la bascule sur l'horloge affichée reste juste les jours de
  // changement d'heure (heure sautée ou répétée), contrairement à un décalage en millisecondes.
  const date = `${parts['year']}-${parts['month']}-${parts['day']}`;
  const minutes = Number(parts['hour']) * 60 + Number(parts['minute']);
  return minutes < rolloverMinutes ? addDays(date, -1) : date;
}
