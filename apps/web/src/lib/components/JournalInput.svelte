<script lang="ts">
  import { JOURNAL_FIELD, LONG_TEXT_MAX } from '@journal/core';
  import { untrack } from 'svelte';

  // Texte libre du jour : Inter 18/1,7, enregistré après une pause de frappe ou en quittant la
  // saisie. Un composant par jour (bloc {#key}), comme FieldInput.

  let {
    date,
    value,
    onsave,
  }: {
    date: string;
    value: unknown;
    onsave: (date: string, value: string | null) => Promise<void>;
  } = $props();

  const SAVE_DELAY_MS = 500;
  const day = untrack(() => date);
  const stored = $derived(typeof value === 'string' ? value : '');

  let text = $state('');
  let editing = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Frappes depuis l'ouverture : une frappe pendant l'enregistrement garde la saisie. */
  let keystrokes = 0;

  // Le texte reçu d'un autre appareil remplace l'affichage, sauf pendant la frappe.
  $effect(() => {
    if (!editing) text = stored;
  });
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
    await onsave(day, text.trim() === '' ? null : text);
    if (keystrokes === seen) editing = false;
  }
</script>

<label class="entry">
  <span class="t-label">{JOURNAL_FIELD.label}</span>
  <textarea
    bind:value={text}
    oninput={typing}
    onblur={() => void commit()}
    maxlength={LONG_TEXT_MAX}
    rows="12"></textarea>
</label>

<style>
  .entry {
    display: grid;
    gap: 8px;
  }
  textarea {
    width: 100%;
    min-height: 40dvh;
    padding: 16px;
    border: 0;
    border-radius: 0;
    resize: vertical;
    background: var(--er-surface);
    color: var(--er-ink);
    font: 400 18px / 1.7 var(--font-text);
  }
</style>
