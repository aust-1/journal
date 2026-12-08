<script lang="ts">
  import { type FieldDefinition, USER_FIELD_TYPES, type UserFieldType } from '@journal/core';
  import {
    conversionsFor,
    type Conversion,
    draftOfOptions,
    type OptionsDraft,
    readOptions,
    TYPE_LABELS,
  } from '#lib/app/field-forms.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import OptionsEditor from '#lib/components/OptionsEditor.svelte';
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
  } from '#lib/data/fields.ts';

  // Champs suivis chaque jour : créer, renommer, réordonner (glisser, ou boutons au clavier),
  // archiver, restaurer, supprimer définitivement, convertir quand c'est sans perte.

  const data = $derived(session.data);
  const active = $derived(data === null ? [] : activeFields(data.fields.values()));
  const archived = $derived(data === null ? [] : archivedFields(data.fields.values()));

  /** Annonce aux lecteurs d'écran (déplacement, création…). */
  let announce = $state('');

  const valuesOf = (fieldId: string): unknown[] =>
    [...(data?.days.values() ?? [])].flatMap((v) => (v.has(fieldId) ? [v.get(fieldId)] : []));

  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

  function done(message: string): void {
    announce = message;
    session.touched();
  }

  // Création.
  const EMPTY_OPTIONS: OptionsDraft = { min: '1', max: '5', unit: '', choices: [] };
  let label = $state('');
  let type = $state<UserFieldType>('boolean');
  let draft = $state<OptionsDraft>(EMPTY_OPTIONS);
  let createError = $state('');

  function chooseType(next: UserFieldType): void {
    type = next;
    if (next === 'select' && draft.choices.length === 0) {
      draft = {
        ...draft,
        choices: [
          { id: crypto.randomUUID(), label: '' },
          { id: crypto.randomUUID(), label: '' },
        ],
      };
    }
  }

  async function create(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const journal = session.journal;
    if (journal === null) return;
    const name = label.trim();
    if (name === '' || name.length > 60) {
      createError = 'Nommer le champ (60 caractères au plus).';
      return;
    }
    const options = readOptions(type, draft);
    if (!options.ok) {
      createError = options.error;
      return;
    }
    createError = '';
    await createField(journal, { label: name, ...options.shape } as Parameters<
      typeof createField
    >[1]);
    label = '';
    draft = EMPTY_OPTIONS;
    type = 'boolean';
    done(`Champ ${name} créé.`);
  }

  // Modification d'un champ (libellé, options, type).
  let editing = $state<string | null>(null);
  let editLabel = $state('');
  let editDraft = $state<OptionsDraft>(EMPTY_OPTIONS);
  let editError = $state('');

  function startEdit(field: FieldDefinition): void {
    editing = field.id;
    editLabel = field.label;
    editDraft = draftOfOptions(field);
    editError = '';
  }

  async function saveEdit(event: SubmitEvent, field: FieldDefinition): Promise<void> {
    event.preventDefault();
    const journal = session.journal;
    if (journal === null) return;
    const name = editLabel.trim();
    if (name === '' || name.length > 60) {
      editError = 'Nommer le champ (60 caractères au plus).';
      return;
    }
    const options = readOptions(field.type, editDraft);
    if (!options.ok) {
      editError = options.error;
      return;
    }
    const renamed = { ...field, label: name };
    if (JSON.stringify(options.shape.options) === JSON.stringify(field.options)) {
      await updateField(journal, renamed);
    } else {
      // Options changées : toutes les valeurs doivent rester valides (bornes, choix retirés).
      const result = await convertField(journal, renamed, options.shape);
      if (!result.ok) {
        editError = `Modification refusée : ${plural(result.offending.length, 'valeur ne passe', 'valeurs ne passent')} plus.`;
        return;
      }
    }
    editing = null;
    done(`Champ ${name} modifié.`);
  }

  async function convert(field: FieldDefinition, conversion: Conversion): Promise<void> {
    const journal = session.journal;
    if (journal === null) return;
    const result = await convertField(journal, field, conversion.to);
    if (!result.ok) {
      editError =
        result.offending.length === 0
          ? `Conversion refusée : ${result.reason}.`
          : `Conversion refusée : ${plural(result.offending.length, 'valeur ne passe', 'valeurs ne passent')} pas.`;
      return;
    }
    editing = null;
    done(`${field.label} converti en ${conversion.label}.`);
  }

  async function archive(field: FieldDefinition): Promise<void> {
    const journal = session.journal;
    if (journal === null) return;
    await archiveField(journal, field, new Date());
    editing = null;
    done(`${field.label} archivé, valeurs gardées.`);
  }

  async function restore(field: FieldDefinition): Promise<void> {
    const journal = session.journal;
    if (journal === null) return;
    await restoreField(journal, field);
    done(`${field.label} restauré.`);
  }

  // Suppression définitive : deux temps, le nombre de valeurs effacées sous les yeux.
  let purging = $state<string | null>(null);

  async function purge(field: FieldDefinition): Promise<void> {
    const journal = session.journal;
    if (journal === null) return;
    await purgeField(journal, field);
    purging = null;
    done(`${field.label} supprimé définitivement.`);
  }

  // Réordonnancement : boutons (clavier, lecteur d'écran) ou glisser la poignée (souris et
  // doigt, par événements pointeur).
  async function move(field: FieldDefinition, to: number): Promise<void> {
    const journal = session.journal;
    if (journal === null || to < 0 || to >= active.length) return;
    await moveField(journal, field.id, to);
    done(`${field.label} : position ${to + 1} sur ${active.length}.`);
  }

  let list = $state<HTMLOListElement>();
  let dragging = $state<string | null>(null);
  /** Indice d'insertion pendant le glisser : avant la ligne de cet indice. */
  let dropAt = $state<number | null>(null);

  function dragStart(event: PointerEvent, field: FieldDefinition): void {
    dragging = field.id;
    dropAt = active.indexOf(field);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function dragMove(event: PointerEvent): void {
    if (dragging === null || list === undefined) return;
    const rows = [...list.querySelectorAll<HTMLElement>(':scope > li')];
    const index = rows.findIndex((row) => {
      const box = row.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2;
    });
    dropAt = index === -1 ? rows.length : index;
  }

  async function dragEnd(): Promise<void> {
    const field = active.find((f) => f.id === dragging);
    const at = dropAt;
    dragging = null;
    dropAt = null;
    if (field === undefined || at === null) return;
    const from = active.indexOf(field);
    // `moveField` compte sans le champ déplacé.
    const to = at > from ? at - 1 : at;
    if (to !== from) await move(field, to);
  }
</script>

<svelte:head>
  <title>Champs · journal_</title>
</svelte:head>

<div class="narrow page">
  <h1 class="t-title">Champs</h1>
  <p class="visually-hidden" role="status" aria-live="polite">{announce}</p>

  <section aria-labelledby="active-title">
    <h2 class="t-label" id="active-title">Suivis chaque jour</h2>
    {#if active.length === 0}
      <p class="t-body empty">Aucun champ pour l'instant : le journal seul.</p>
    {:else}
      <ol class="rows" bind:this={list}>
        {#each active as field, i (field.id)}
          <li
            class:dragging={dragging === field.id}
            class:drop-before={dragging !== null && dropAt === i}
            class:drop-after={dragging !== null &&
              dropAt === active.length &&
              i === active.length - 1}
          >
            <div class="row">
              <button
                class="handle"
                type="button"
                aria-label="Glisser {field.label}"
                tabindex="-1"
                onpointerdown={(e) => dragStart(e, field)}
                onpointermove={dragMove}
                onpointerup={() => void dragEnd()}
                onpointercancel={() => (dragging = null)}
              >
                <span aria-hidden="true">⋮⋮</span>
              </button>
              <div class="name">
                <span class="t-ui">{field.label}</span>
                <span class="t-label">{TYPE_LABELS[field.type]}</span>
              </div>
              <div class="order">
                <button
                  class="choice"
                  type="button"
                  aria-label="Monter {field.label}"
                  disabled={i === 0}
                  onclick={() => move(field, i - 1)}
                >
                  ↑
                </button>
                <button
                  class="choice"
                  type="button"
                  aria-label="Descendre {field.label}"
                  disabled={i === active.length - 1}
                  onclick={() => move(field, i + 1)}
                >
                  ↓
                </button>
              </div>
              <button
                class="link-mono"
                type="button"
                aria-expanded={editing === field.id}
                onclick={() => (editing === field.id ? (editing = null) : startEdit(field))}
              >
                Modifier
              </button>
            </div>

            {#if editing === field.id}
              {@const conversions = conversionsFor(field, valuesOf(field.id))}
              <form class="edit" onsubmit={(e) => saveEdit(e, field)}>
                <label class="field">
                  <span class="t-label">Nom</span>
                  <input type="text" maxlength="60" bind:value={editLabel} required />
                </label>
                <OptionsEditor type={field.type} bind:draft={editDraft} idPrefix={field.id} />
                {#if editError}<p class="error" role="alert">{editError}</p>{/if}
                <div class="actions">
                  <button class="cta" type="submit">Enregistrer</button>
                  <button class="link-mono" type="button" onclick={() => archive(field)}>
                    Archiver
                  </button>
                </div>
                {#if conversions.length > 0}
                  <div class="convert">
                    <p class="t-label">Changer de type, sans rien perdre</p>
                    {#each conversions as conversion (conversion.label)}
                      <button
                        class="link-mono"
                        type="button"
                        onclick={() => convert(field, conversion)}
                      >
                        Convertir en {conversion.label}
                      </button>
                    {/each}
                  </div>
                {/if}
              </form>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </section>

  <section aria-labelledby="new-title">
    <h2 class="t-label" id="new-title">Nouveau champ</h2>
    <form class="form" onsubmit={create}>
      <label class="field">
        <span class="t-label">Nom</span>
        <input
          type="text"
          maxlength="60"
          bind:value={label}
          placeholder="Sommeil, sport, humeur…"
        />
      </label>
      <fieldset class="types">
        <legend class="t-label">Type</legend>
        <div class="choices" role="radiogroup">
          {#each USER_FIELD_TYPES as t (t)}
            <button
              class="choice"
              type="button"
              role="radio"
              aria-checked={type === t}
              onclick={() => chooseType(t)}
            >
              {TYPE_LABELS[t]}
            </button>
          {/each}
        </div>
      </fieldset>
      <OptionsEditor {type} bind:draft idPrefix="new" />
      {#if createError}<p class="error" role="alert">{createError}</p>{/if}
      <button class="cta" type="submit">Créer le champ</button>
    </form>
  </section>

  {#if archived.length > 0}
    <section aria-labelledby="archived-title">
      <h2 class="t-label" id="archived-title">Archivés</h2>
      <ul class="rows">
        {#each archived as field (field.id)}
          {@const count = session.journal === null ? 0 : countValues(session.journal, field.id)}
          <li>
            <div class="row archived">
              <div class="name">
                <span class="t-ui">{field.label}</span>
                <span class="t-label">
                  {TYPE_LABELS[field.type]} · {plural(count, 'valeur', 'valeurs')}
                </span>
              </div>
              <button class="link-mono" type="button" onclick={() => restore(field)}>
                Restaurer
              </button>
              <button
                class="link-mono"
                type="button"
                aria-expanded={purging === field.id}
                onclick={() => (purging = purging === field.id ? null : field.id)}
              >
                Supprimer
              </button>
            </div>
            {#if purging === field.id}
              <div class="notice purge" role="alert">
                <p>
                  Supprimer {field.label} efface aussi {plural(count, 'valeur', 'valeurs')}, sur
                  tous les appareils. Aucun retour possible.
                </p>
                <div class="actions">
                  <button class="cta" type="button" onclick={() => purge(field)}>
                    Supprimer définitivement
                  </button>
                  <button class="link-mono" type="button" onclick={() => (purging = null)}>
                    Annuler
                  </button>
                </div>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  .page {
    display: grid;
    gap: 40px;
  }
  section {
    display: grid;
    gap: 12px;
  }
  .empty {
    color: var(--er-muted);
  }
  .row {
    display: grid;
    grid-template-columns: auto 1fr auto auto;
    align-items: center;
    gap: 12px;
  }
  .row.archived {
    grid-template-columns: 1fr auto auto;
    gap: 16px;
  }
  .name {
    display: grid;
    gap: 4px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .handle {
    width: 32px;
    min-height: 48px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--er-muted);
    font: 500 16px / 1 var(--font-mono);
    cursor: grab;
    touch-action: none;
  }
  .dragging {
    opacity: 0.5;
  }
  .drop-before {
    box-shadow: inset 0 3px 0 var(--er-signal);
  }
  .drop-after {
    box-shadow: inset 0 -3px 0 var(--er-signal);
  }
  .order {
    display: flex;
    gap: 4px;
  }
  .order .choice:disabled {
    color: var(--er-muted);
    cursor: default;
  }
  .edit,
  .form {
    display: grid;
    gap: 16px;
  }
  .edit {
    margin-top: 16px;
  }
  .types {
    margin: 0;
    padding: 0;
    border: 0;
  }
  .types legend {
    margin-bottom: 8px;
    padding: 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 24px;
  }
  .convert {
    display: grid;
    justify-items: start;
  }
  .purge {
    display: grid;
    gap: 12px;
    margin-top: 12px;
  }
</style>
