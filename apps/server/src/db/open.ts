import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.ts';

export type Db = BetterSQLite3Database<typeof schema>;

/** Transaction synchrone de better-sqlite3 : même interface de requête que `Db`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface OpenedDatabase {
  readonly db: Db;
  readonly sqlite: Database.Database;
}

/** Migrations versionnées générées par drizzle-kit, appliquées à chaque ouverture. */
export const DEFAULT_MIGRATIONS = fileURLToPath(new URL('../../drizzle', import.meta.url));

/**
 * Ouvre la base (`:memory:` dans les tests) en WAL, l'écriture n'attendant jamais une
 * lecture, et applique les migrations manquantes. `synchronous = NORMAL` suffit en WAL : une
 * coupure peut perdre la dernière transaction, jamais corrompre la base.
 */
export function openDatabase(path: string, migrationsFolder = DEFAULT_MIGRATIONS): OpenedDatabase {
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  return { db, sqlite };
}
