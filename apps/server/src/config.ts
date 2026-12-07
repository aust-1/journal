import { z } from 'zod';

// Configuration lue une fois au démarrage depuis l'environnement (`.env` du dépôt opt, jamais
// versionné). Une valeur absente ou invalide arrête le serveur avec un message clair.

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATABASE_PATH: z.string().min(1).default('/data/journal.db'),
  /**
   * Secret serveur (au moins 32 caractères, `openssl rand -base64 48`) : sels déterministes
   * des identifiants inconnus, clés des compteurs de débit. Le changer rend un identifiant
   * inconnu distinguable de sa réponse précédente, rien de plus.
   */
  PRELOGIN_SECRET: z.string().min(32, 'PRELOGIN_SECRET : au moins 32 caractères'),
  /** Build statique de `apps/web` ; absent : l'API seule (développement, tests). */
  STATIC_DIR: z.string().min(1).optional(),
});

export interface Config {
  readonly port: number;
  readonly databasePath: string;
  readonly serverSecret: Buffer;
  readonly staticDir: string | undefined;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => i.message).join(' ; '));
  }
  const e = parsed.data;
  return {
    port: e.PORT,
    databasePath: e.DATABASE_PATH,
    serverSecret: Buffer.from(e.PRELOGIN_SECRET, 'utf8'),
    staticDir: e.STATIC_DIR,
  };
}
