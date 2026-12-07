import { z } from 'zod';
import { envelopeSchema } from '../crypto/envelope.ts';
import { kdfParamsSchema, SALT_LENGTH } from '../crypto/kdf.ts';
import { base64UrlSchema } from '../crypto/schemas.ts';
import { wrappedKeySchema } from '../crypto/wrap.ts';
import { hlcSchema, RECORD_TYPES } from '../records.ts';

// Export JSON chiffré : les enveloppes telles que synchronisées, plus de quoi rouvrir
// `data_key` (sel, paramètres, deux enveloppes). Restaurable avec le mot de passe ou la clé de
// récupération ; illisible sans eux, comme la base du serveur.

export const ENCRYPTED_EXPORT_FORMAT = 'journal-chiffre';

export const encryptedExportSchema = z
  .strictObject({
    format: z.literal(ENCRYPTED_EXPORT_FORMAT),
    version: z.literal(1),
    exportedAt: z.iso.datetime(),
    account: z.strictObject({
      salt: base64UrlSchema(SALT_LENGTH),
      kdf: kdfParamsSchema,
      wrappedPassword: wrappedKeySchema,
      wrappedRecovery: wrappedKeySchema,
    }),
    records: z.array(
      z.strictObject({
        id: z.string().min(1).max(64),
        type: z.enum(RECORD_TYPES),
        hlc: hlcSchema,
        deviceId: z.uuid({ version: 'v4' }),
        deleted: z.boolean(),
        env: envelopeSchema,
      }),
    ),
  })
  .refine(
    (data) => new Set(data.records.map((r) => r.id)).size === data.records.length,
    'enregistrements en double',
  );

export type EncryptedExport = z.infer<typeof encryptedExportSchema>;
