// Horloge logique hybride (Kulkarni et al., 2014) : ordonne les modifications de tous les
// appareils même quand leurs horloges murales divergent. Sérialisée en chaîne de largeur fixe
// dont l'ordre lexicographique est l'ordre causal : le serveur compare sans rien analyser.
//
//   <millis, 13 chiffres>-<compteur, 4 hex minuscules>-<device_id, UUID v4>
//
// Le device_id départage deux horloges identiques : l'ordre est total.

export interface Hlc {
  readonly millis: number;
  readonly counter: number;
  readonly deviceId: string;
}

/** Compteur maximal (4 chiffres hexadécimaux) : 65 536 événements par milliseconde. */
export const MAX_COUNTER = 0xffff;

/** Avance maximale tolérée d'une horloge distante sur l'horloge murale locale. */
export const MAX_DRIFT_MS = 5 * 60 * 1000;

const MAX_MILLIS = 10 ** 13 - 1;
const UUID_V4 = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const DEVICE_ID = new RegExp(`^${UUID_V4}$`);
const SERIALIZED = new RegExp(`^(\\d{13})-([0-9a-f]{4})-(${UUID_V4})$`);

export class HlcError extends Error {
  override readonly name = 'HlcError';
}

export class ClockDriftError extends Error {
  override readonly name = 'ClockDriftError';
}

function assertValid(h: Hlc): void {
  if (!Number.isSafeInteger(h.millis) || h.millis < 0 || h.millis > MAX_MILLIS) {
    throw new HlcError(`millis hors bornes : ${h.millis}`);
  }
  if (!Number.isInteger(h.counter) || h.counter < 0 || h.counter > MAX_COUNTER) {
    throw new HlcError(`compteur hors bornes : ${h.counter}`);
  }
  if (!DEVICE_ID.test(h.deviceId)) {
    throw new HlcError("identifiant d'appareil invalide");
  }
}

export function formatHlc(h: Hlc): string {
  assertValid(h);
  return `${String(h.millis).padStart(13, '0')}-${h.counter.toString(16).padStart(4, '0')}-${h.deviceId}`;
}

export function parseHlc(s: string): Hlc {
  const m = SERIALIZED.exec(s);
  if (!m) throw new HlcError('horloge sérialisée invalide');
  // Les trois groupes sont obligatoires dans l'expression : une correspondance les contient tous.
  const [millis, counter, deviceId] = m.slice(1) as [string, string, string];
  return { millis: Number(millis), counter: Number.parseInt(counter, 16), deviceId };
}

/** Ordre total de deux horloges sérialisées (largeur fixe : l'ordre des chaînes suffit). */
export function compareHlc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function next(millis: number, counter: number, deviceId: string): Hlc {
  if (counter > MAX_COUNTER) throw new HlcError('compteur saturé dans la même milliseconde');
  return { millis, counter, deviceId };
}

/** Horloge d'un événement local (modification saisie sur cet appareil). */
export function tick(local: Hlc, now: number): Hlc {
  return now > local.millis
    ? next(now, 0, local.deviceId)
    : next(local.millis, local.counter + 1, local.deviceId);
}

/** Recale l'horloge locale après réception d'une horloge distante. */
export function receive(local: Hlc, remote: Hlc, now: number): Hlc {
  if (remote.millis - now > MAX_DRIFT_MS) {
    throw new ClockDriftError(`horloge distante en avance de ${remote.millis - now} ms`);
  }
  const millis = Math.max(local.millis, remote.millis, now);
  let counter: number;
  if (millis === local.millis && millis === remote.millis) {
    counter = Math.max(local.counter, remote.counter) + 1;
  } else if (millis === local.millis) {
    counter = local.counter + 1;
  } else if (millis === remote.millis) {
    counter = remote.counter + 1;
  } else {
    counter = 0;
  }
  return next(millis, counter, local.deviceId);
}

/** Contrôle serveur : une horloge trop en avance gagnerait toutes les fusions pendant longtemps. */
export function isTooFarAhead(serialized: string, now: number): boolean {
  return parseHlc(serialized).millis - now > MAX_DRIFT_MS;
}
