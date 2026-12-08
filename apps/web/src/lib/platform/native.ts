import { App } from '@capacitor/app';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { SplashScreen } from '@capacitor/splash-screen';
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin';
import type { SecureStore } from '#lib/data/vault.ts';
import { API_ORIGIN } from './origin.ts';
import type { Platform } from './platform.ts';

// Application Capacitor : la WebView sert l'app depuis https://localhost, l'API est sur le
// domaine du VPS (CORS limité à cette origine, jeton Bearer). Les exports passent par le
// partage natif ; clés et jeton par le Keystore Android.

/** Dossier des exports, dans le cache privé de l'app (seul dossier partageable, file_paths.xml). */
const EXPORTS = 'exports';

const secureStore: SecureStore = {
  async get(key) {
    try {
      return (await SecureStoragePlugin.get({ key })).value;
    } catch {
      // Le plugin rejette une clé absente.
      return null;
    }
  },
  async set(key, value) {
    await SecureStoragePlugin.set({ key, value });
  },
  async remove(key) {
    try {
      await SecureStoragePlugin.remove({ key });
    } catch {
      // Déjà absente.
    }
  },
};

export const nativePlatform: Platform = {
  native: true,
  apiBase: API_ORIGIN,
  secureStore,
  async saveFile({ name, content }) {
    // Un seul export à la fois dans le cache : le précédent, déjà partagé, est effacé.
    await Filesystem.rmdir({ path: EXPORTS, directory: Directory.Cache, recursive: true }).catch(
      () => undefined,
    );
    const { uri } = await Filesystem.writeFile({
      path: `${EXPORTS}/${name}`,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });
    try {
      await Share.share({ title: name, files: [uri] });
    } catch (err) {
      // Partage annulé : rien à signaler.
      if (!(err instanceof Error && /cancel/i.test(err.message))) throw err;
    }
  },
  onVisibility(handler) {
    const listeners = [
      App.addListener('pause', () => handler(false)),
      App.addListener('resume', () => handler(true)),
    ];
    return () => {
      for (const listener of listeners) void listener.then((l) => l.remove());
    };
  },
  ready() {
    void SplashScreen.hide();
  },
};
