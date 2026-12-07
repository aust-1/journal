import type { FieldDefinition } from '@journal/core';
import { describe, expect, it } from 'vitest';
import {
  activeFields,
  archiveField,
  archivedFields,
  convertField,
  countValues,
  createField,
  moveField,
  purgeField,
  restoreField,
  updateField,
} from './fields.ts';
import { secondDevice, withAccount } from './testing.ts';

const labels = (fields: readonly FieldDefinition[]): string[] => fields.map((f) => f.label);

describe('gestion des champs', () => {
  it('crée des champs en dernière position, avec une clé CSV unique tirée du libellé', async () => {
    const { opened } = await withAccount();
    const j = opened.journal;
    const sport = await createField(j, { label: 'Sport', type: 'boolean', options: {} });
    const other = await createField(j, { label: 'sport !', type: 'boolean', options: {} });
    expect(sport.key).toBe('sport');
    expect(other.key).toBe('sport_2');
    expect(other.position).toBeGreaterThan(sport.position);
    expect(labels(activeFields(j.state.fields.values()))).toEqual(['Sport', 'sport !']);
  });

  it('renomme sans toucher aux valeurs, réordonne en une seule écriture', async () => {
    const { opened, first } = await withAccount();
    const j = opened.journal;
    const a = await createField(j, { label: 'A', type: 'boolean', options: {} });
    const b = await createField(j, { label: 'B', type: 'rating', options: { min: 1, max: 5 } });
    const c = await createField(j, { label: 'C', type: 'number', options: { unit: 'kg' } });
    await j.setCell('2026-12-01', a.id, true);
    await updateField(j, { ...a, label: 'Sport' });
    expect(j.state.days.get('2026-12-01')?.get(a.id)).toBe(true);

    const before = await first.db.outbox.count();
    await moveField(j, c.id, 0);
    expect(await first.db.outbox.count()).toBe(before + 1);
    expect(labels(activeFields(j.state.fields.values()))).toEqual(['C', 'Sport', 'B']);
    await moveField(j, c.id, 1);
    expect(labels(activeFields(j.state.fields.values()))).toEqual(['Sport', 'C', 'B']);
    await moveField(j, c.id, 99);
    expect(labels(activeFields(j.state.fields.values()))).toEqual(['Sport', 'B', 'C']);
    // Déjà à sa place, ou champ inconnu : rien n'est écrit.
    const count = await first.db.outbox.count();
    await moveField(j, c.id, 2);
    await moveField(j, crypto.randomUUID(), 0);
    expect(await first.db.outbox.count()).toBe(count);
    expect(b.key).toBe('b');
  });

  it('déplace un champ seul sans erreur', async () => {
    const { opened } = await withAccount();
    const only = await createField(opened.journal, { label: 'Seul', type: 'boolean', options: {} });
    await moveField(opened.journal, only.id, 0);
    expect(activeFields(opened.journal.state.fields.values())).toHaveLength(1);
  });

  it('archive en gardant les valeurs, restaure en dernière position', async () => {
    const { opened } = await withAccount();
    const j = opened.journal;
    const a = await createField(j, { label: 'A', type: 'boolean', options: {} });
    await createField(j, { label: 'B', type: 'boolean', options: {} });
    await j.setCell('2026-12-01', a.id, false);
    await archiveField(j, a, new Date('2026-12-08T10:00:00Z'));
    expect(labels(activeFields(j.state.fields.values()))).toEqual(['B']);
    expect(labels(archivedFields(j.state.fields.values()))).toEqual(['A']);
    expect(j.state.days.get('2026-12-01')?.get(a.id)).toBe(false);
    const archived = j.state.fields.get(a.id);
    if (archived === undefined) throw new Error('champ attendu');
    await restoreField(j, archived);
    expect(labels(activeFields(j.state.fields.values()))).toEqual(['B', 'A']);
  });

  it('purge définitivement un champ et ses valeurs, partout après synchro', async () => {
    const ctx = await withAccount();
    const j = ctx.opened.journal;
    const a = await createField(j, { label: 'A', type: 'short_text', options: {} });
    await j.setCell('2026-12-01', a.id, 'un');
    await j.setCell('2026-12-02', a.id, 'deux');
    await ctx.engine(ctx.first).sync();
    const second = await secondDevice(ctx);
    await second.engine.sync();
    expect(countValues(second.opened.journal, a.id)).toBe(2);

    await purgeField(j, a);
    await ctx.engine(ctx.first).sync();
    await second.engine.sync();
    for (const journal of [j, second.opened.journal]) {
      expect(journal.state.fields.has(a.id)).toBe(false);
      expect(journal.state.days.size).toBe(0);
    }
  });

  it('convertit un type quand toutes les valeurs passent, refuse sinon sans rien écrire', async () => {
    const { opened, first } = await withAccount();
    const j = opened.journal;
    const mood = await createField(j, { label: 'Humeur', type: 'short_text', options: {} });
    await j.setCell('2026-12-01', mood.id, 'Bien');
    await j.setCell('2026-12-02', mood.id, 'mal');
    const good = { id: crypto.randomUUID(), label: 'bien' };
    const bad = { id: crypto.randomUUID(), label: 'mal' };

    const before = await first.db.outbox.count();
    const refused = await convertField(j, mood, {
      type: 'select',
      options: { choices: [good] },
    });
    expect(refused.ok).toBe(false);
    expect(await first.db.outbox.count()).toBe(before);

    const done = await convertField(j, mood, {
      type: 'select',
      options: { choices: [good, bad] },
    });
    expect(done.ok).toBe(true);
    expect(j.state.fields.get(mood.id)?.type).toBe('select');
    expect(j.state.days.get('2026-12-01')?.get(mood.id)).toBe(good.id);
    expect(j.state.days.get('2026-12-02')?.get(mood.id)).toBe(bad.id);
  });
});
