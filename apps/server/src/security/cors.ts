import type { MiddlewareHandler } from 'hono';
import { CSRF_HEADER, isNativeOrigin } from './session.ts';

// CORS (ADR 0001, « Origines ») : le web est servi par la même origine que l'API, aucun
// en-tête n'est nécessaire. Seules les deux origines de la WebView Capacitor sont admises, à
// l'identique, sans `Allow-Credentials` : elles n'utilisent que le Bearer.
//
// Toute requête qui modifie exige l'en-tête `X-Journal: 1` : un autre site ne peut l'ajouter
// qu'après un pré-vol, qui lui est refusé. C'est la défense CSRF, en plus de SameSite=Strict.

const METHODS = 'GET, POST, DELETE';
const HEADERS = `authorization, content-type, ${CSRF_HEADER}`;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const cors: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header('origin');
  const native = isNativeOrigin(origin);
  if (c.req.method === 'OPTIONS') {
    if (!native) return c.body(null, 403);
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Methods', METHODS);
    c.header('Access-Control-Allow-Headers', HEADERS);
    c.header('Access-Control-Max-Age', '600');
    c.header('Vary', 'Origin');
    return c.body(null, 204);
  }
  if (!SAFE_METHODS.has(c.req.method) && c.req.header(CSRF_HEADER) !== '1') {
    return c.json({ error: 'forbidden' }, 403);
  }
  await next();
  if (native) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
  }
  return undefined;
};
