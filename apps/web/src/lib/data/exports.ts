import {
  type Argon2idFn,
  buildPlainExport,
  type DataKeys,
  derivePasswordKeys,
  ENCRYPTED_EXPORT_FORMAT,
  type EncryptedExport,
  fromBase64Url,
  importDataKeys,
  openRecord,
  type Payload,
  parseRecoveryKey,
  type PlainExport,
  type RecordType,
  type Settings,
  unlockWithRecovery,
  unwrapDataKey,
} from '@journal/core';
import { getMeta, type JournalDb } from './db.ts';
import { dayList, type Journal, type JournalState, type Write } from './journal.ts';

// Sauvegardes personnelles (consigne, « Export JSON ») : en clair (lisible, restaurable,
// avertissement à l'appui) ou chiffrée (les enveloppes telles que synchronisées, restaurable
// avec le mot de passe ou la clé de récupération). L'import passe par les écritures normales :
// tout est rechiffré sous la clé du compte courant et synchronisé.

export function plainExport(state: JournalState, now: Date): PlainExport {
  return buildPlainExport({
    exportedAt: now.toISOString(),
    settings: state.settings,
    fields: [...state.fields.values()],
    filters: [...state.filters.values()],
    days: dayList(state),
  });
}

export class ExportError extends Error {
  override readonly name = 'ExportError';
}

export async function encryptedExport(db: JournalDb, now: Date): Promise<EncryptedExport> {
  const account = await getMeta(db, 'account');
  if (account?.wrappedRecovery === undefined) {
    throw new ExportError('enveloppe de récupération inconnue : synchroniser une fois en ligne');
  }
  const records = await db.records.toArray();
  return {
    format: ENCRYPTED_EXPORT_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    account: {
      salt: account.salt,
      kdf: account.kdf,
      wrappedPassword: account.wrappedPassword,
      wrappedRecovery: account.wrappedRecovery,
    },
    records: records.map(({ id, type, hlc, deviceId, deleted, env }) => ({
      id,
      type,
      hlc,
      deviceId,
      deleted,
      env,
    })),
  };
}

export interface ImportSummary {
  /** Enregistrements écrits (jours × champs, champs, filtres, réglages). */
  readonly written: number;
  /** Enregistrements du fichier impossibles à ouvrir (altérés). */
  readonly unreadable: number;
}

/** Restaure un export en clair (déjà validé par `plainExportSchema`). */
export async function importPlain(journal: Journal, data: PlainExport): Promise<ImportSummary> {
  const writes: Write[] = [
    ...data.fields.map((f): Write => ({ type: 'field', id: f.id, payload: f })),
    ...data.filters.map((f): Write => ({ type: 'filter', id: f.id, payload: f })),
  ];
  for (const day of data.days) {
    for (const [fieldId, value] of Object.entries(day.values)) {
      writes.push({
        type: 'cell',
        id: await journal.cellId(day.date, fieldId),
        payload: { date: day.date, fieldId, value: value as NonNullable<unknown> },
      });
    }
  }
  await journal.putMany(writes);
  await journal.saveSettings(data.settings);
  return { written: writes.length + 1, unreadable: 0 };
}

type Opened = { [T in RecordType]: { type: T; payload: Payload<T> } }[RecordType];

/** Secret qui rouvre l'export chiffré. */
export type ExportSecret =
  { readonly password: string; readonly argon2id: Argon2idFn } | { readonly recoveryKey: string };

async function exportKeys(data: EncryptedExport, secret: ExportSecret): Promise<DataKeys[]> {
  const { account } = data;
  const raw =
    'recoveryKey' in secret
      ? await unlockWithRecovery(parseRecoveryKey(secret.recoveryKey), account.wrappedRecovery)
      : await unwrapDataKey(
          (
            await derivePasswordKeys(
              secret.argon2id,
              secret.password,
              fromBase64Url(account.salt),
              account.kdf,
            )
          ).wrapKey,
          account.wrappedPassword,
          'password',
        );
  const kids = [...new Set(data.records.map((r) => r.env.kid))];
  const keys = await Promise.all(kids.map((kid) => importDataKeys(raw, kid)));
  raw.fill(0);
  return keys;
}

/**
 * Restaure un export chiffré (déjà validé par `encryptedExportSchema`), peut-être d'un autre
 * compte : chaque enregistrement est ouvert avec la clé de l'export puis réécrit sous la clé
 * courante. Les identifiants de cellules sont recalculés (ils dépendent de la clé). Noms
 * d'appareils et résolutions de conflits, propres à l'ancien compte, ne sont pas repris.
 * Mauvais secret : `UnwrapError` ou `RecoveryKeyError`.
 */
export async function importEncrypted(
  journal: Journal,
  data: EncryptedExport,
  secret: ExportSecret,
): Promise<ImportSummary> {
  const keys = await exportKeys(data, secret);
  const keyring = (kid: number): DataKeys | undefined => keys.find((k) => k.kid === kid);
  const writes: Write[] = [];
  let settings: Settings | null = null;
  let unreadable = 0;
  for (const record of data.records) {
    if (record.deleted) continue;
    let payload: unknown;
    try {
      payload = await openRecord(keyring, record, record.env);
    } catch {
      unreadable += 1;
      continue;
    }
    // Enregistrement non supprimé : son contenu existe.
    const opened = { type: record.type, payload } as Opened;
    switch (opened.type) {
      case 'cell':
        writes.push({
          ...opened,
          id: await journal.cellId(opened.payload.date, opened.payload.fieldId),
        });
        break;
      case 'field':
        writes.push({ ...opened, id: opened.payload.id });
        break;
      case 'filter':
        writes.push({ ...opened, id: opened.payload.id });
        break;
      case 'settings':
        settings = opened.payload;
        break;
      case 'device_name':
      case 'conflict_resolution':
        break;
    }
  }
  await journal.putMany(writes);
  if (settings !== null) await journal.saveSettings(settings);
  return { written: writes.length + (settings === null ? 0 : 1), unreadable };
}
