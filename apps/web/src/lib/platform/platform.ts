import { Capacitor } from '@capacitor/core';
import type { SecureStore } from '#lib/data/vault.ts';
import { nativePlatform } from './native.ts';
import { webPlatform } from './web.ts';

// Ce qui diffère entre le navigateur et l'application Capacitor. Le même build tourne dans
// les deux : le choix se fait au lancement, selon la présence du pont natif.

/** Fichier exporté (CSV, JSON). */
export interface ExportFile {
  readonly name: string;
  readonly content: string;
  readonly type: string;
}

export interface Platform {
  readonly native: boolean;
  /** Origine de l'API : '' sur le web (même origine), le domaine sous Capacitor. */
  readonly apiBase: string;
  /** Stockage sécurisé natif ; null sur le web (IndexedDB et cookie). */
  readonly secureStore: SecureStore | null;
  /** Téléchargement sur le web, partage natif sous Capacitor. */
  saveFile(file: ExportFile): Promise<void>;
  /** Passage au premier plan (true) ou en arrière-plan (false). */
  onVisibility(handler: (visible: boolean) => void): () => void;
  /** L'app est prête à s'afficher : retire l'écran de démarrage. */
  ready(): void;
}

export const platform: Platform = Capacitor.isNativePlatform() ? nativePlatform : webPlatform;
