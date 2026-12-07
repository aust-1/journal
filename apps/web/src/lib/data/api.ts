// Client de l'API. Sur le web : même origine, jeton en cookie `__Host-` posé par le serveur,
// invisible au JavaScript. Sous Capacitor (lot 6) : jeton Bearer gardé dans le stockage
// sécurisé natif, fourni par `bearer`. Toute requête porte `X-Journal: 1` (défense CSRF).

export type ApiErrorCode =
  | 'invalid_request'
  | 'invalid_credentials'
  | 'invalid_invite'
  | 'invalid_token'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'too_many_attempts'
  | 'clock_drift'
  | 'payload_too_large'
  | 'unavailable'
  | 'internal';

/** Réponse d'erreur du serveur. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    readonly body: Record<string, unknown>,
    /** Secondes à attendre (429). */
    readonly retryAfter: number | null,
  ) {
    super(`${status} ${code}`);
  }
}

/** Serveur injoignable (hors connexion, DNS, coupure) : rien n'a été reçu. */
export class NetworkError extends Error {
  override readonly name = 'NetworkError';
}

export interface ApiOptions {
  /** '' sur le web (même origine) ; l'URL de l'API sous Capacitor. */
  readonly baseUrl: string;
  readonly fetch: typeof fetch;
  /** Jeton Bearer (Capacitor) ; absent sur le web. */
  readonly bearer?: () => string | null;
}

export class Api {
  readonly #options: ApiOptions;

  constructor(options: ApiOptions) {
    this.#options = options;
  }

  get usesBearer(): boolean {
    return this.#options.bearer !== undefined;
  }

  async request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { 'x-journal': '1' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const token = this.#options.bearer?.();
    if (token) headers['authorization'] = `Bearer ${token}`;
    const init: RequestInit = { method, headers, cache: 'no-store' };
    if (body !== undefined) init.body = JSON.stringify(body);
    if (!this.usesBearer) init.credentials = 'same-origin';

    let res: Response;
    try {
      res = await this.#options.fetch(`${this.#options.baseUrl}${path}`, init);
    } catch {
      throw new NetworkError('serveur injoignable');
    }
    if (res.status === 204) return undefined as T;
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      // Une page d'erreur du proxy (502…) n'est pas du JSON : le serveur est injoignable.
      throw new NetworkError(`réponse illisible (${res.status})`);
    }
    if (!res.ok) {
      const obj = (json ?? {}) as Record<string, unknown>;
      const retry = res.headers.get('retry-after');
      throw new ApiError(
        res.status,
        (obj['error'] as ApiErrorCode | undefined) ?? 'internal',
        obj,
        retry === null ? null : Number(retry),
      );
    }
    return json as T;
  }
}
