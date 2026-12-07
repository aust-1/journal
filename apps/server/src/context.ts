import type { Context } from 'hono';
import type { z } from 'zod';
import type { Db } from './db/open.ts';
import type { Transport } from './security/session.ts';
import type { RateLimiter } from './security/rate-limit.ts';

/** Coût Argon2id du re-hachage serveur des clés d'authentification. */
export interface ServerArgon2 {
  readonly memoryCost: number;
  readonly timeCost: number;
}

/**
 * OWASP 2024 (m = 19 Mio, t = 2) : `auth_key` a 256 bits d'entropie, le re-hachage protège
 * surtout contre la réutilisation d'une base volée pour se connecter, pas contre un essai
 * exhaustif, déjà impossible.
 */
export const SERVER_ARGON2: ServerArgon2 = { memoryCost: 19_456, timeCost: 2 };

export interface Deps {
  readonly db: Db;
  /** Vérifie l'accès à la base (healthcheck). */
  readonly ping: () => void;
  readonly secret: Buffer;
  readonly now: () => number;
  readonly argon2: ServerArgon2;
  readonly rateLimiter: RateLimiter;
  readonly staticDir: string | undefined;
  /** Une ligne JSON par requête ; jamais de corps, de paramètre ni d'en-tête d'autorisation. */
  readonly log: (entry: Record<string, string | number>) => void;
}

export interface AppEnv {
  Variables: {
    deviceId: string;
    transport: Transport;
  };
}

export type Ctx = Context<AppEnv>;

export type ApiError =
  | 'invalid_request'
  | 'invalid_credentials'
  | 'invalid_invite'
  | 'invalid_token'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'too_many_attempts'
  | 'clock_drift'
  | 'payload_too_large'
  | 'unavailable'
  | 'internal';

export const fail = <S extends 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 503>(
  c: Context,
  status: S,
  error: ApiError,
  extra: Record<string, unknown> = {},
) => c.json({ error, ...extra }, status);

/** Corps JSON validé ; null si illisible ou invalide (la réponse 400 est à la charge de l'appelant). */
export async function readBody<T>(c: Context, schema: z.ZodType<T>): Promise<T | null> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    return null;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/**
 * IP du client : `X-Forwarded-For` posé par le Caddy partagé, seul à joindre le conteneur sur
 * le réseau `proxy`. Sans `trusted_proxies`, Caddy remplace la valeur reçue du client par
 * l'adresse réelle ; on prend tout de même la dernière, celle du dernier saut.
 */
export function clientIp(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for');
  const last = forwarded?.split(',').at(-1)?.trim();
  return last !== undefined && last !== '' ? last : 'inconnue';
}
