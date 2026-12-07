import { and, eq, isNull } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { type AppEnv, type Deps, fail } from '../context.ts';
import type { Db } from '../db/open.ts';
import { devices } from '../db/schema.ts';
import { hashToken, newToken, TOKEN_PATTERN } from './tokens.ts';

// Jetons d'appareil (ADR 0001, « Jeton d'appareil côté web ») : cookie `__Host-` HttpOnly
// SameSite=Strict pour le web, Bearer pour Capacitor. Le transport est fixé à l'émission et
// vérifié à chaque requête : un jeton Bearer n'est jamais accepté en cookie, et inversement.

export type Transport = 'cookie' | 'bearer';

/** Nom du cookie sans préfixe : hono ajoute et vérifie `__Host-` (Secure, Path=/, sans Domain). */
export const COOKIE_NAME = 'journal';
/** Origines de la WebView Capacitor (Android, iOS) : les seules admises en CORS. */
export const NATIVE_ORIGINS: readonly string[] = ['https://localhost', 'capacitor://localhost'];
/** En-tête exigé sur toute requête qui modifie : impose un pré-vol CORS à tout autre site. */
export const CSRF_HEADER = 'x-journal';
/** Durée maximale qu'un navigateur accepte pour un cookie (400 jours). */
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;
/** La dernière utilisation n'est réécrite qu'au plus une fois par minute. */
const TOUCH_INTERVAL_MS = 60_000;

export const isNativeOrigin = (origin: string | undefined): boolean =>
  origin !== undefined && NATIVE_ORIGINS.includes(origin);

/** Le transport découle de l'origine, que le JavaScript d'une page ne peut pas falsifier. */
export const transportFor = (c: Context): Transport =>
  isNativeOrigin(c.req.header('origin')) ? 'bearer' : 'cookie';

/** Crée un appareil et renvoie le corps de réponse ; pose le cookie côté web. */
export function issueDevice(
  c: Context,
  db: Pick<Db, 'insert'>,
  now: number,
): { deviceId: string; token?: string } {
  const transport = transportFor(c);
  const token = newToken();
  const deviceId = crypto.randomUUID();
  db.insert(devices)
    .values({
      id: deviceId,
      tokenHash: hashToken(token),
      transport,
      createdAt: now,
      lastUsedAt: now,
    })
    .run();
  if (transport === 'bearer') return { deviceId, token };
  setCookie(c, COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Strict',
    maxAge: COOKIE_MAX_AGE,
    prefix: 'host',
  });
  return { deviceId };
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, COOKIE_NAME, { httpOnly: true, sameSite: 'Strict', prefix: 'host' });
}

function presentedToken(c: Context): { token: string; transport: Transport } | null {
  const authorization = c.req.header('authorization');
  if (authorization !== undefined) {
    const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(authorization);
    return match?.[1] === undefined ? null : { token: match[1], transport: 'bearer' };
  }
  // Le cookie n'est jamais accepté depuis la WebView : seul le Bearer y a cours.
  if (isNativeOrigin(c.req.header('origin'))) return null;
  const token = getCookie(c, COOKIE_NAME, 'host');
  return token === undefined ? null : { token, transport: 'cookie' };
}

/** Exige un appareil valide, non révoqué, présenté par son transport d'origine. */
export function requireDevice(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const presented = presentedToken(c);
    if (presented === null || !TOKEN_PATTERN.test(presented.token)) {
      return fail(c, 401, 'unauthorized');
    }
    const device = deps.db
      .select()
      .from(devices)
      .where(and(eq(devices.tokenHash, hashToken(presented.token)), isNull(devices.revokedAt)))
      .get();
    if (device === undefined || device.transport !== presented.transport) {
      return fail(c, 401, 'unauthorized');
    }
    const now = deps.now();
    if (now - device.lastUsedAt >= TOUCH_INTERVAL_MS) {
      deps.db.update(devices).set({ lastUsedAt: now }).where(eq(devices.id, device.id)).run();
    }
    c.set('deviceId', device.id);
    c.set('transport', device.transport);
    return next();
  };
}
