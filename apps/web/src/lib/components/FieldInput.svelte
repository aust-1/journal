<script lang="ts">
  import { type FieldDefinition, parseCellValue } from '@journal/core';
  import { parseNumber } from '#lib/app/format.ts';
  import { untrack } from 'svelte';

  // Saisie d'une valeur, selon le type du champ. Les choix (oui/non, notes, options) se font
  // au pouce, d'un toucher ; toucher le choix actif l'efface. Le texte s'enregistre après une
  // pause de frappe ou en quittant la saisie. Un composant par jour (bloc {#key}) : la saisie
  // en attente part sur son jour même si l'on change de jour entre-temps.

  let {
    field,
    date,
    value,
    onsave,
  }: {
    field: FieldDefinition;
    date: string;
    value: unknown;
    /** Valeur valide pour le champ, ou null pour effacer. */
    onsave: (date: string, value: NonNullable<unknown> | null) => Promise<void>;
  } = $props();

  const day = untrack(() => date);
  const numeric = $derived(field.type === 'number' || field.type === 'rating');
  const invalid = $derived(
    field.type === 'rating'
      ? `Note entière de ${field.options.min} à ${field.options.max} attendue.`
      : 'Nombre attendu, par exemple 72,5.',
  );

  const SAVE_DELAY_MS = 500;
  /** Au-delà, les options passent dans une liste déroulante. */
  const MAX_BUTTONS = 7;

  const id = $derived(`field-${field.id}`);
  let error = $state('');

  async function save(raw: unknown): Promise<void> {
    const parsed = parseCellValue(field, raw);
    if (!parsed.ok) {
      error = numeric ? invalid : 'Valeur refusée.';
      return;
    }
    error = '';
    await onsave(day, parsed.value as NonNullable<unknown> | null);
  }

  /** Choix exclusif : toucher l'actif l'efface. */
  const pick = (choice: NonNullable<unknown>): Promise<void> =>
    save(value === choice ? null : choice);

  // Saisie libre (texte, nombre) : brouillon local, remplacé par la valeur reçue hors frappe.
  let draft = $state('');
  let editing = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Frappes depuis l'ouverture : une frappe pendant l'enregistrement garde la saisie. */
  let keystrokes = 0;

  const shown = $derived(
    value === null || value === undefined
      ? ''
      : numeric
        ? String(value).replace('.', ',')
        : String(value),
  );
  $effect(() => {
    if (!editing) draft = shown;
  });
  // Changement de jour ou de page pendant la frappe : la saisie part quand même.
  $effect(() => () => void commit());

  function typing(): void {
    editing = true;
    keystrokes += 1;
    clearTimeout(timer);
    timer = setTimeout(() => void commit(), SAVE_DELAY_MS);
  }

  async function commit(): Promise<void> {
    clearTimeout(timer);
    if (!editing) return;
    const seen = keystrokes;
    if (numeric) {
      const text = draft.trim();
      const n = parseNumber(text);
      if (text !== '' && n === null) {
        error = invalid;
        return;
      }
      await save(n);
    } else {
      await save(draft);
    }
    if (keystrokes === seen && error === '') editing = false;
  }

  const ratingSteps = $derived(
    field.type === 'rating'
      ? Array.from(
          { length: field.options.max - field.options.min + 1 },
          (_, i) => field.options.min + i,
        )
      : [],
  );
</script>

<div class="input" role="group" aria-labelledby="{id}-label">
  <span class="t-label" id="{id}-label">{field.label}</span>

  {#if field.type === 'boolean'}
    <div class="choices">
      <button class="choice" type="button" aria-pressed={value === true} onclick={() => pick(true)}>
        oui
      </button>
      <button
        class="choice"
        type="button"
        aria-pressed={value === false}
        onclick={() => pick(false)}
      >
        non
      </button>
    </div>
  {:else if field.type === 'rating' && ratingSteps.length <= 11}
    <div class="choices">
      {#each ratingSteps as n (n)}
        <button class="choice" type="button" aria-pressed={value === n} onclick={() => pick(n)}>
          {n}
        </button>
      {/each}
    </div>
  {:else if field.type === 'select' && field.options.choices.length <= MAX_BUTTONS}
    <div class="choices">
      {#each field.options.choices as choice (choice.id)}
        <button
          class="choice"
          type="button"
          aria-pressed={value === choice.id}
          onclick={() => pick(choice.id)}
        >
          {choice.label}
        </button>
      {/each}
    </div>
  {:else if field.type === 'select'}
    <div class="field">
      <select
        aria-labelledby="{id}-label"
        value={typeof value === 'string' ? value : ''}
        onchange={(e) => save(e.currentTarget.value === '' ? null : e.currentTarget.value)}
      >
        <option value="">—</option>
        {#each field.options.choices as choice (choice.id)}
          <option value={choice.id}>{choice.label}</option>
        {/each}
      </select>
    </div>
  {:else}
    <!-- Texte court, nombre, ou note trop large pour des boutons. -->
    <div class="field free">
      <input
        aria-labelledby="{id}-label"
        aria-describedby={error ? `${id}-error` : undefined}
        aria-invalid={error !== ''}
        type="text"
        inputmode={field.type === 'short_text' ? 'text' : 'decimal'}
        maxlength={field.type === 'short_text' ? 200 : 32}
        autocomplete="off"
        bind:value={draft}
        oninput={typing}
        onblur={() => void commit()}
      />
      {#if field.type === 'number' && field.options.unit !== null}
        <span class="unit t-mono">{field.options.unit}</span>
      {:else if field.type === 'rating'}
        <span class="unit t-mono">{field.options.min}–{field.options.max}</span>
      {/if}
    </div>
  {/if}

  {#if error}<p class="error" id="{id}-error" role="alert">{error}</p>{/if}
</div>

<style>
  .input {
    display: grid;
    gap: 8px;
  }
  .free {
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 12px;
  }
  .unit {
    color: var(--er-muted);
    font-size: 14px;
  }
</style>
