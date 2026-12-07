import { eq, inArray, lt } from 'drizzle-orm';
import type { Db } from '../db/open.ts';
import { authAttempts } from '../db/schema.ts';
import { keyedHash } from './tokens.ts';

// Limitation de débit sur /api/auth/* (ADR 0001) : 5 échecs libres par identifiant et par IP,
// puis une attente qui double à chaque échec, plafonnée à 1 h. Les compteurs sont en base
// (ils survivent à un redémarrage) sous un HMAC : ni l'identifiant ni l'IP n'y sont en clair.

export const FREE_FAILURES = 5;
export const BASE_DELAY_MS = 30_000;
export const MAX_DELAY_MS = 60 * 60 * 1000;
/** Un compteur sans échec depuis 24 h est oublié. */
export const FORGET_AFTER_MS = 24 * 60 * 60 * 1000;

export interface Subject {
  readonly identifier?: string;
  readonly ip: string;
}

export function delayAfter(failures: number): number {
  if (failures < FREE_FAILURES) return 0;
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (failures - FREE_FAILURES));
}

export class RateLimiter {
  readonly #db: Db;
  readonly #secret: Buffer;

  constructor(db: Db, secret: Buffer) {
    this.#db = db;
    this.#secret = secret;
  }

  #keys(subject: Subject): string[] {
    const keys = [keyedHash(this.#secret, 'rate/ip', subject.ip).toString('hex')];
    if (subject.identifier !== undefined) {
      keys.push(keyedHash(this.#secret, 'rate/id', subject.identifier).toString('hex'));
    }
    return keys;
  }

  /** Millisecondes à attendre avant une nouvelle tentative ; 0 si elle est permise. */
  retryAfter(subject: Subject, now: number): number {
    const rows = this.#db
      .select({ next: authAttempts.nextAllowedAt })
      .from(authAttempts)
      .where(inArray(authAttempts.key, this.#keys(subject)))
      .all();
    return Math.max(0, ...rows.map((r) => r.next - now));
  }

  failure(subject: Subject, now: number): void {
    this.#db.transaction((tx) => {
      tx.delete(authAttempts)
        .where(lt(authAttempts.updatedAt, now - FORGET_AFTER_MS))
        .run();
      for (const key of this.#keys(subject)) {
        const row = tx.select().from(authAttempts).where(eq(authAttempts.key, key)).get();
        const failures = (row?.failures ?? 0) + 1;
        const values = { failures, nextAllowedAt: now + delayAfter(failures), updatedAt: now };
        tx.insert(authAttempts)
          .values({ key, ...values })
          .onConflictDoUpdate({ target: authAttempts.key, set: values })
          .run();
      }
    });
  }

  /** Succès : l'identifiant et l'IP repartent de zéro. */
  success(subject: Subject): void {
    this.#db
      .delete(authAttempts)
      .where(inArray(authAttempts.key, this.#keys(subject)))
      .run();
  }
}
