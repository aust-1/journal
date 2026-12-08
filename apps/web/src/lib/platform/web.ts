import type { Platform } from './platform.ts';

export const webPlatform: Platform = {
  native: false,
  apiBase: '',
  secureStore: null,
  saveFile({ name, content, type }) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    return Promise.resolve();
  },
  onVisibility(handler) {
    const listener = (): void => handler(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
  ready() {
    // Rien à retirer : le navigateur affiche la page dès qu'elle est prête.
  },
};
