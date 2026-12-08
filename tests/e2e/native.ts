import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import type { BrowserContext } from '@playwright/test';
import { API_ORIGIN } from '../../apps/web/src/lib/platform/origin.ts';
import { PORT } from './support.ts';

// L'application Capacitor sans téléphone : le build de apps/web servi depuis
// https://localhost (l'origine de la WebView Android), l'API appelée sur son domaine et
// redirigée vers le serveur de test, et un pont natif simulé à la place des plugins.

export const WEBVIEW_ORIGIN = 'https://localhost';
const BUILD = join(import.meta.dirname, '../../apps/web/build');

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** Ce que les plugins simulés ont reçu, lu dans la page par `window.__native`. */
export interface NativeLog {
  readonly keystore: Record<string, string>;
  readonly files: Record<string, string>;
  readonly shares: readonly { title: string; files: string[] }[];
  readonly splashHidden: boolean;
}

declare global {
  interface Window {
    __native: NativeLog & { emit(event: string): void };
  }
}

/**
 * Pont natif simulé, injecté avant le code de l'app : `androidBridge` fait croire à
 * `@capacitor/core` qu'il tourne dans la WebView, et `nativePromise` / `nativeCallback`
 * répondent à la place des plugins Java. Le Keystore simulé survit aux rechargements
 * (sessionStorage), comme le vrai survit aux relancements.
 */
function bridge(): void {
  const KEY = '__keystore';
  const keystore = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, string>;
  const persist = (): void => sessionStorage.setItem(KEY, JSON.stringify(keystore));
  const listeners = new Map<string, Map<string, (data: unknown) => void>>();
  let ids = 0;
  const log = {
    keystore,
    files: {} as Record<string, string>,
    shares: [] as { title: string; files: string[] }[],
    splashHidden: false,
    emit(event: string) {
      for (const callback of listeners.get(event)?.values() ?? []) callback({});
    },
  };
  type Options = Record<string, unknown>;
  const methods: Record<string, Record<string, (o: Options) => unknown>> = {
    SecureStoragePlugin: {
      get: (o) => {
        const value = keystore[String(o['key'])];
        if (value === undefined) throw new Error('Item with given key does not exist');
        return { value };
      },
      set: (o) => {
        keystore[String(o['key'])] = String(o['value']);
        persist();
        return { value: true };
      },
      remove: (o) => {
        const key = String(o['key']);
        if (!(key in keystore)) throw new Error('Item with given key does not exist');
        delete keystore[key];
        persist();
        return { value: true };
      },
    },
    Filesystem: {
      rmdir: () => {
        log.files = {};
        return undefined;
      },
      writeFile: (o) => {
        const uri = `file:///data/cache/${String(o['path'])}`;
        log.files[uri] = String(o['data']);
        return { uri };
      },
    },
    Share: {
      share: (o) => {
        log.shares.push({ title: String(o['title']), files: o['files'] as string[] });
        return {};
      },
    },
    SplashScreen: {
      hide: () => {
        log.splashHidden = true;
        return undefined;
      },
    },
    App: {
      removeListener: (o) => {
        for (const map of listeners.values()) map.delete(String(o['callbackId']));
        return undefined;
      },
    },
  };
  const win = window as unknown as Record<string, unknown>;
  win['__native'] = log;
  win['androidBridge'] = { postMessage: () => undefined };
  win['Capacitor'] = {
    PluginHeaders: Object.entries(methods).map(([name, impl]) => ({
      name,
      methods: [
        ...Object.keys(impl).map((m) => ({ name: m, rtype: 'promise' })),
        // Les écouteurs passent par un rappel, pas par une promesse.
        ...(name === 'App' ? [{ name: 'addListener', rtype: 'callback' }] : []),
      ],
    })),
    nativePromise: (plugin: string, method: string, options: Options = {}) => {
      const impl = methods[plugin]?.[method];
      if (impl === undefined) return Promise.reject(new Error(`${plugin}.${method} absent`));
      try {
        return Promise.resolve(impl(options));
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    },
    nativeCallback: (
      _plugin: string,
      _method: string,
      options: Options,
      callback: (data: unknown) => void,
    ) => {
      const id = String(++ids);
      const event = String(options['eventName']);
      const map = listeners.get(event) ?? new Map<string, (data: unknown) => void>();
      map.set(id, callback);
      listeners.set(event, map);
      return id;
    },
  };
}

/** Prépare un contexte de navigateur comme la WebView de l'application. */
export async function asWebView(context: BrowserContext): Promise<void> {
  await context.addInitScript(bridge);
  await context.route(`${WEBVIEW_ORIGIN}/**`, async (route) => {
    const path = normalize(decodeURIComponent(new URL(route.request().url()).pathname));
    let body: Buffer;
    let file = join(BUILD, path);
    try {
      body = await readFile(file);
    } catch {
      // SPA : toute route inconnue rend index.html, comme Capacitor.
      file = join(BUILD, 'index.html');
      body = await readFile(file);
    }
    await route.fulfill({
      body,
      contentType: TYPES[extname(file)] ?? 'application/octet-stream',
    });
  });
  await context.route(`${API_ORIGIN}/**`, async (route) => {
    const url = route.request().url().replace(API_ORIGIN, `http://localhost:${PORT}`);
    await route.fulfill({ response: await route.fetch({ url }) });
  });
}
