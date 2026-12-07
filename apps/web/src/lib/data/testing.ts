import { argon2id } from '@journal/core/argon2id';
import { harness, NATIVE } from '@journal/server/test-harness';
import { Api } from './api.ts';
import { openJournalDb } from './db.ts';
import { prepareAccount } from './account.ts';

// Banc d'essai de la couche de données : le vrai serveur (Hono + SQLite en mémoire) et des
// « appareils » clients, chacun avec sa propre IndexedDB simulée. Les requêtes passent par
// `app.request`, sous l'origine de la WebView pour utiliser le transport Bearer.

/** Argon2id au minimum accepté par le schéma : les tests vérifient le protocole, pas le coût. */
export const TEST_KDF = { alg: 'argon2id', v: 1, mKib: 19_456, t: 2, p: 1 } as const;
export const PASSWORD = 'cheval agrafe batterie correcte';

let counter = 0;

export function testServer(overrides: Parameters<typeof harness>[0] = {}) {
  const h = harness(overrides);
  let offline = false;

  /** Un appareil : sa base locale et son client d'API (jeton Bearer en mémoire). */
  function device() {
    const db = openJournalDb(`journal-test-${++counter}`);
    let token: string | null = null;
    const api = new Api({
      baseUrl: '',
      bearer: () => token,
      fetch: async (input, init) => {
        if (offline) throw new TypeError('Failed to fetch');
        const headers = { ...(init?.headers as Record<string, string>), origin: NATIVE };
        return h.app.request(String(input), { ...init, headers });
      },
    });
    return {
      db,
      api,
      setToken: (t: string | undefined) => {
        token = t ?? null;
      },
    };
  }

  return {
    h,
    device,
    setOffline: (value: boolean) => {
      offline = value;
    },
  };
}

export const prepare = (password = PASSWORD) => prepareAccount(argon2id, password, TEST_KDF);
