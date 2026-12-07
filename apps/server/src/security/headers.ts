import type { MiddlewareHandler } from 'hono';

// En-têtes de sécurité de toutes les réponses. La CSP de la page (empreintes des scripts) est
// dans la balise <meta> générée par SvelteKit ; l'en-tête n'ajoute que ce qu'une balise <meta>
// ne peut pas porter (`frame-ancestors`). Les réponses de l'API, elles, ne chargent rien.

const COMMON: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
};

export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";
export const PAGE_CSP = "frame-ancestors 'none'; base-uri 'none'; object-src 'none'";

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  for (const [name, value] of Object.entries(COMMON)) c.header(name, value);
  if (c.req.path.startsWith('/api/')) {
    c.header('Content-Security-Policy', API_CSP);
    c.header('Cache-Control', 'no-store');
    // Lisible par la WebView Capacitor (requête CORS), jamais intégrable par un autre site.
    c.header('Cross-Origin-Resource-Policy', 'same-site');
  } else {
    c.header('Content-Security-Policy', PAGE_CSP);
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
  }
};
