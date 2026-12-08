// Mises à jour de l'application (décision 3) : le service worker installe une nouvelle version
// en arrière-plan mais ne l'active jamais seul ; elle ne prend effet qu'avec mon accord.
// L'application Capacitor embarque son code : elle se met à jour par une nouvelle APK.

import { platform } from '#lib/platform/platform.ts';

class Updates {
  /** Une nouvelle version attend mon accord. */
  waiting = $state.raw<ServiceWorker | null>(null);

  async register(): Promise<void> {
    if (platform.native || !('serviceWorker' in navigator)) return;
    const registration = await navigator.serviceWorker.register('/service-worker.js', {
      type: import.meta.env.DEV ? 'module' : 'classic',
      updateViaCache: 'none',
    });
    const track = (worker: ServiceWorker | null): void => {
      if (worker === null) return;
      const check = (): void => {
        // Une première installation n'a rien à remplacer : rien à approuver.
        if (worker.state === 'installed' && navigator.serviceWorker.controller !== null) {
          this.waiting = worker;
        }
      };
      check();
      worker.addEventListener('statechange', check);
    };
    track(registration.waiting);
    registration.addEventListener('updatefound', () => track(registration.installing));
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  }

  /** Accord donné : la nouvelle version prend la main, la page se recharge. */
  apply(): void {
    this.waiting?.postMessage({ type: 'skip-waiting' });
  }
}

export const updates = new Updates();
