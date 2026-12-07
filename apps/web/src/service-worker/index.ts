import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { self as sw } from '$app/service-worker';

// Service worker : l'application entière (code, polices, grain) est mise en cache à
// l'installation et servie depuis le cache, en ligne comme hors ligne. L'API n'est jamais mise
// en cache. Une nouvelle version s'installe à côté et attend l'accord de l'utilisateur
// (message « skip-waiting ») : le code exécuté ne change jamais sans qu'il l'ait décidé.

const CACHE = `journal-${version}`;
/** Coquille de la SPA : la même page pour toutes les routes. */
const SHELL = '/';
// Chemins relatifs à la racine, où le service worker est servi.
const ASSETS = [SHELL, ...[...immutable, ...assets].map(({ path }) => path)];

sw.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
  );
});

sw.addEventListener('message', (event) => {
  const data: unknown = event.data;
  if (typeof data === 'object' && data !== null && 'type' in data && data.type === 'skip-waiting') {
    void sw.skipWaiting();
  }
});

sw.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== sw.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(request.mode === 'navigate' ? SHELL : request))
      .then((hit) => hit ?? fetch(request)),
  );
});
