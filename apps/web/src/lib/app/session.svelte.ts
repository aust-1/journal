import type { DataKeys, Settings } from '@journal/core';
import { hasLocalAccount, type Opened, resume, signOut as wipe } from '#lib/data/account.ts';
import { Api } from '#lib/data/api.ts';
import { type JournalDb, openJournalDb } from '#lib/data/db.ts';
import type { Journal, JournalState } from '#lib/data/journal.ts';
import { SyncEngine, type SyncStatus } from '#lib/data/sync.ts';
import { browserVault, nativeVault, type Vault } from '#lib/data/vault.ts';
import { platform } from '#lib/platform/platform.ts';

// État de l'application : verrouillée, ouverte, ou sans compte sur cet appareil. Tient le
// journal déverrouillé et le moteur de synchro, et les relie aux événements du navigateur
// (ou de l'application Capacitor).

export type Phase = 'loading' | 'signed_out' | 'locked' | 'open';

const THEME_KEY = 'journal-theme';
/** Fréquence de la vérification d'inactivité. */
const IDLE_CHECK_MS = 30_000;

class Session {
  phase = $state<Phase>('loading');
  journal = $state.raw<Journal | null>(null);
  data = $state.raw<JournalState | null>(null);
  sync = $state.raw<SyncStatus>({ phase: 'idle', lastSyncedAt: null, pending: 0 });
  /** Stockage protégé de l'éviction par le navigateur (`navigator.storage.persist`). */
  persisted = $state<boolean | null>(null);

  readonly api = new Api({
    baseUrl: platform.apiBase,
    fetch: (input, init) => fetch(input, init),
    ...(platform.native ? { bearer: () => this.#token } : {}),
  });
  db: JournalDb = openJournalDb();
  #engine: SyncEngine | null = null;
  #detach: (() => void)[] = [];
  #hiddenAt: number | null = null;
  #keys: DataKeys | null = null;
  /** Octets de `data_key`, gardés en mémoire seulement si le coffre en a besoin (natif). */
  #rawKey: Uint8Array | null = null;
  /** Jeton Bearer (Capacitor) ; le web utilise un cookie `HttpOnly`. */
  #token: string | null = null;
  /** Clés gardées sur l'appareil (verrouillage « jamais ») ; null tant que rien n'est décidé. */
  #remembered: boolean | null = null;
  #lastActivity = Date.now();

  /** Les écrans de connexion demandent les octets de `data_key` quand le coffre en a besoin. */
  get retainKey(): boolean {
    return this.#vault().needsRawKey;
  }

  async init(): Promise<void> {
    try {
      if (!(await hasLocalAccount(this.db))) {
        this.phase = 'signed_out';
        return;
      }
      this.#token = await this.#vault().loadToken();
      const resumed = await resume(this.db, this.#vault());
      if (resumed === null) this.phase = 'locked';
      else await this.open(resumed);
    } finally {
      platform.ready();
    }
  }

  /** Journal déverrouillé (création, connexion, déverrouillage) : démarre la synchro. */
  async open(opened: Opened): Promise<void> {
    this.close();
    const { journal } = opened;
    const engine = new SyncEngine({ db: this.db, journal, api: this.api });
    this.journal = journal;
    this.data = journal.state;
    this.#engine = engine;
    this.#keys = opened.keys;
    this.#rawKey = opened.rawKey ?? null;
    this.#remembered = null;
    if (opened.token !== undefined) {
      this.#token = opened.token;
      await this.#vault().saveToken(opened.token);
    }
    this.#lastActivity = Date.now();
    const active = (): void => {
      this.#lastActivity = Date.now();
    };
    const idle = setInterval(() => this.#checkIdle(), IDLE_CHECK_MS);
    this.#detach = [
      journal.subscribe(() => {
        this.data = journal.state;
        void this.#applySettings(journal.state.settings);
      }),
      engine.subscribe((s) => (this.sync = s)),
      listen(window, 'online', () => void engine.sync()),
      platform.onVisibility((visible) => this.#onVisibility(visible)),
      listen(window, 'pointerdown', active),
      listen(window, 'keydown', active),
      () => clearInterval(idle),
    ];
    this.phase = 'open';
    await this.#applySettings(journal.state.settings);
    void engine.sync();
    void this.#persist();
  }

  /** Après une saisie : synchro différée de 2 s. */
  touched(): void {
    this.#engine?.schedule();
  }

  /** Verrouille : oublie les clés en mémoire ; le mot de passe rouvrira le journal. */
  lock(): void {
    this.close();
    this.phase = 'locked';
  }

  /** Révoque cet appareil et efface tout ce qu'il garde. */
  async signOut(): Promise<void> {
    this.close();
    await wipe(this.api, this.db);
    await this.#vault().clear();
    this.#token = null;
    this.db = openJournalDb();
    this.phase = 'signed_out';
  }

  close(): void {
    for (const detach of this.#detach) detach();
    this.#detach = [];
    this.#engine?.stop();
    this.#engine = null;
    this.#keys = null;
    this.#rawKey?.fill(0);
    this.#rawKey = null;
    this.journal = null;
    this.data = null;
  }

  #vault(): Vault {
    return platform.secureStore === null
      ? browserVault(this.db)
      : nativeVault(platform.secureStore);
  }

  #onVisibility(visible: boolean): void {
    if (!visible) {
      this.#hiddenAt = Date.now();
      return;
    }
    const minutes = this.data?.settings.lockAfterMinutes ?? null;
    const away = this.#hiddenAt === null ? 0 : Date.now() - this.#hiddenAt;
    this.#hiddenAt = null;
    if (minutes !== null && away >= minutes * 60_000) this.lock();
    else void this.#engine?.sync();
  }

  /** Inactivité (appareil allumé, application au premier plan) : verrouille aussi. */
  #checkIdle(): void {
    const minutes = this.data?.settings.lockAfterMinutes ?? null;
    if (minutes !== null && Date.now() - this.#lastActivity >= minutes * 60_000) this.lock();
  }

  async #applySettings(settings: Settings): Promise<void> {
    // Verrouillage « jamais » : clés gardées pour rouvrir sans mot de passe ; sinon effacées.
    const remember = settings.lockAfterMinutes === null;
    if (this.#keys !== null && this.#remembered !== remember) {
      this.#remembered = remember;
      const vault = this.#vault();
      if (remember) await vault.saveKeys(this.#keys, this.#rawKey);
      else await vault.forgetKeys();
    }
    const root = document.documentElement;
    if (settings.theme === 'system') delete root.dataset['theme'];
    else root.dataset['theme'] = settings.theme;
    try {
      localStorage.setItem(THEME_KEY, settings.theme);
    } catch {
      // Stockage indisponible : le thème s'appliquera après le déverrouillage seulement.
    }
  }

  async #persist(): Promise<void> {
    const storage = navigator.storage as StorageManager | undefined;
    if (storage === undefined) return;
    this.persisted = (await storage.persisted()) || (await storage.persist());
  }
}

function listen(target: EventTarget, type: string, handler: () => void): () => void {
  target.addEventListener(type, handler);
  return () => target.removeEventListener(type, handler);
}

export const session = new Session();
