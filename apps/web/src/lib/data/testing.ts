import { argon2id } from '@journal/core/argon2id';
import { harness, NATIVE } from '@journal/server/test-harness';
import { Api } from './api.ts';
import { openJournalDb } from './db.ts';
import { login, prepareAccount, setupAccount } from './account.ts';
import { SyncEngine } from './sync.ts';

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

export const FIELD = '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b';

/** Compte créé sur le serveur de test depuis un premier appareil. */
export async function withAccount() {
  const server = testServer();
  const { h } = server;
  const first = server.device();
  const prepared = await prepare();
  const opened = await setupAccount(
    first.api,
    first.db,
    {
      invite: h.invite(),
      identifier: '  Eliott ',
      prepared,
      totpSecret: h.totpSecret,
      totp: h.code(),
      deviceName: 'Chrome · Windows',
    },
    h.now,
  );
  h.advance();
  first.setToken(opened.token);
  const engine = (d: ReturnType<typeof server.device>, journal = opened.journal) =>
    new SyncEngine({ db: d.db, journal, api: d.api, now: h.now });
  return { server, h, first, opened, engine, prepared };
}

export async function secondDevice(ctx: Awaited<ReturnType<typeof withAccount>>) {
  const d = ctx.server.device();
  const opened = await login(
    d.api,
    d.db,
    argon2id,
    {
      identifier: 'ELIOTT',
      password: PASSWORD,
      totp: ctx.h.code(),
      deviceName: 'Chrome · Android',
    },
    ctx.h.now,
  );
  ctx.h.advance();
  d.setToken(opened.token);
  return { ...d, opened, engine: ctx.engine(d, opened.journal) };
}
