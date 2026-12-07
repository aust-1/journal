import {
  type ConversionResult,
  convertValues,
  type FieldDefinition,
  orderFields,
  slugify,
  uniqueKey,
} from '@journal/core';
import type { Journal, Write } from './journal.ts';

// Gestion des champs (consigne, « Champs modifiables dans toutes les entrées ») : l'identité
// d'un champ est son identifiant ; renommer ou réordonner ne touche à aucune valeur, archiver
// les garde, seule la suppression définitive les purge. Toutes les données sont chiffrées comme
// le reste : libellés, options et ordre ne quittent l'appareil que dans des enveloppes.

/** Type et options d'un champ, liés (union discriminée), comme les attend la conversion. */
export type FieldShapeOf = Parameters<typeof convertValues>[1];

/** Ce que l'utilisateur choisit à la création : le reste (id, clé, position) est déduit. */
export type NewField = Pick<FieldDefinition, 'label' | 'type' | 'options'>;

export const activeFields = (fields: Iterable<FieldDefinition>): FieldDefinition[] =>
  orderFields([...fields].filter((f) => f.archivedAt === null));

export const archivedFields = (fields: Iterable<FieldDefinition>): FieldDefinition[] =>
  orderFields([...fields].filter((f) => f.archivedAt !== null));

/** Crée un champ en dernière position ; sa clé CSV est tirée du libellé, unique. */
export async function createField(journal: Journal, input: NewField): Promise<FieldDefinition> {
  const fields = [...journal.state.fields.values()];
  const taken = new Set(fields.map((f) => f.key));
  const last = Math.max(0, ...fields.map((f) => f.position));
  const field = {
    ...input,
    id: crypto.randomUUID(),
    key: uniqueKey(slugify(input.label), taken),
    position: last + 1,
    archivedAt: null,
  } as FieldDefinition;
  await journal.put('field', field.id, field);
  return field;
}

/** Renomme ou change les options sans changer de type (les valeurs restent valides). */
export function updateField(journal: Journal, field: FieldDefinition): Promise<void> {
  return journal.put('field', field.id, field);
}

/**
 * Déplace un champ actif à l'indice `to` parmi les champs actifs. Une seule écriture : la
 * nouvelle position est prise entre ses voisins, ce qui limite les conflits entre appareils.
 */
export async function moveField(journal: Journal, id: string, to: number): Promise<void> {
  const active = activeFields(journal.state.fields.values());
  const field = active.find((f) => f.id === id);
  if (field === undefined) return;
  const others = active.filter((f) => f.id !== id);
  const index = Math.max(0, Math.min(to, others.length));
  const before = others[index - 1];
  const after = others[index];
  const position =
    before === undefined
      ? (after?.position ?? 0) - 1
      : after === undefined
        ? before.position + 1
        : (before.position + after.position) / 2;
  if (position === field.position) return;
  await journal.put('field', id, { ...field, position });
}

export function archiveField(journal: Journal, field: FieldDefinition, now: Date): Promise<void> {
  return journal.put('field', field.id, { ...field, archivedAt: now.toISOString() });
}

/** Restaure un champ archivé, en dernière position. */
export function restoreField(journal: Journal, field: FieldDefinition): Promise<void> {
  const last = Math.max(0, ...[...journal.state.fields.values()].map((f) => f.position));
  return journal.put('field', field.id, { ...field, archivedAt: null, position: last + 1 });
}

/** Dates où le champ a une valeur. */
function datesOf(journal: Journal, fieldId: string): string[] {
  return [...journal.state.days]
    .filter(([, values]) => values.has(fieldId))
    .map(([date]) => date)
    .sort();
}

/** Nombre de jours renseignés pour ce champ (affiché avant une purge ou une conversion). */
export const countValues = (journal: Journal, fieldId: string): number =>
  datesOf(journal, fieldId).length;

/** Suppression définitive : le champ et toutes ses valeurs, en une transaction. */
export async function purgeField(journal: Journal, field: FieldDefinition): Promise<void> {
  const writes: Write[] = [];
  for (const date of datesOf(journal, field.id)) {
    writes.push({ type: 'cell', id: await journal.cellId(date, field.id), payload: null });
  }
  writes.push({ type: 'field', id: field.id, payload: null });
  await journal.putMany(writes);
}

/**
 * Change le type (ou les options) d'un champ si toutes ses valeurs se convertissent sans
 * perte (core, `convertValues`) ; sinon rien n'est écrit et la raison est renvoyée.
 */
export async function convertField(
  journal: Journal,
  field: FieldDefinition,
  to: FieldShapeOf,
): Promise<ConversionResult> {
  const dates = datesOf(journal, field.id);
  const values = dates.map((d) => journal.state.days.get(d)?.get(field.id));
  const result = convertValues(field, to, values);
  if (!result.ok) return result;
  const writes: Write[] = [
    { type: 'field', id: field.id, payload: { ...field, ...to } as FieldDefinition },
  ];
  for (const [i, date] of dates.entries()) {
    writes.push({
      type: 'cell',
      id: await journal.cellId(date, field.id),
      payload: { date, fieldId: field.id, value: result.values[i] as NonNullable<unknown> },
    });
  }
  await journal.putMany(writes);
  return result;
}
