import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Schéma SQLite (ADR 0001, « Stockage »). En clair : uniquement des métadonnées. Le contenu
// des enregistrements, les noms d'appareils, les libellés… sont dans des enveloppes chiffrées
// que le serveur ne sait pas ouvrir. Dates : millisecondes Unix (entiers).

/** Compte unique (id = 1). */
export const account = sqliteTable(
  'account',
  {
    id: integer('id').primaryKey(),
    /** Identifiant de connexion normalisé (NFKC, minuscules). */
    identifier: text('identifier').notNull(),
    salt: text('salt').notNull(),
    /** Paramètres Argon2id du client, JSON versionné. */
    kdf: text('kdf').notNull(),
    /** `auth_key` re-hachée par Argon2id (chaîne PHC). */
    authHash: text('auth_hash').notNull(),
    recoveryAuthHash: text('recovery_auth_hash').notNull(),
    /** Enveloppes JSON de `data_key`. */
    wrappedPassword: text('wrapped_password').notNull(),
    wrappedRecovery: text('wrapped_recovery').notNull(),
    /** Secret TOTP, base32 (le serveur doit pouvoir vérifier un code). */
    totpSecret: text('totp_secret').notNull(),
    /** Dernier pas TOTP accepté : un code déjà utilisé est refusé. */
    totpLastStep: integer('totp_last_step').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [check('account_single', sql`${t.id} = 1`)],
);

export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  /** SHA-256 hexadécimal du jeton d'appareil. */
  tokenHash: text('token_hash').notNull().unique(),
  /** `cookie` (web) ou `bearer` (Capacitor) : un jeton n'est accepté que par son transport. */
  transport: text('transport', { enum: ['cookie', 'bearer'] }).notNull(),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at').notNull(),
  revokedAt: integer('revoked_at'),
});

export const invites = sqliteTable('invites', {
  tokenHash: text('token_hash').primaryKey(),
  expiresAt: integer('expires_at').notNull(),
  usedAt: integer('used_at'),
});

/** Jeton de récupération à usage unique, entre `recover/start` et `recover/finish`. */
export const recoveryTokens = sqliteTable('recovery_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  expiresAt: integer('expires_at').notNull(),
  usedAt: integer('used_at'),
});

export const records = sqliteTable('records', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  hlc: text('hlc').notNull(),
  /** Version que l'appareil avait sous les yeux en écrivant (détection de concurrence). */
  baseHlc: text('base_hlc'),
  deviceId: text('device_id').notNull(),
  deleted: integer('deleted', { mode: 'boolean' }).notNull(),
  /** Ordre d'écriture sur le serveur, partagé avec `conflicts` : curseur de synchro. */
  seq: integer('seq').notNull().unique(),
  env: text('env').notNull(),
});

export const conflicts = sqliteTable('conflicts', {
  recordId: text('record_id').notNull(),
  type: text('type').notNull(),
  hlc: text('hlc').notNull(),
  deviceId: text('device_id').notNull(),
  deleted: integer('deleted', { mode: 'boolean' }).notNull(),
  seq: integer('seq').primaryKey(),
  env: text('env').notNull(),
});

export const appliedChanges = sqliteTable('applied_changes', {
  changeId: text('change_id').primaryKey(),
  seq: integer('seq'),
  appliedAt: integer('applied_at').notNull(),
});

/** Compteur unique du `seq` (ligne `name = 'seq'`). */
export const counters = sqliteTable('counters', {
  name: text('name').primaryKey(),
  value: integer('value').notNull(),
});

export const authAttempts = sqliteTable('auth_attempts', {
  /** HMAC de l'identifiant ou de l'IP : jamais la valeur en clair. */
  key: text('key').primaryKey(),
  failures: integer('failures').notNull(),
  nextAllowedAt: integer('next_allowed_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
