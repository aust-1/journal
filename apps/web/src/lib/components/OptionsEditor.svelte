<script lang="ts">
  import { SELECT_MAX_CHOICES, type UserFieldType } from '@journal/core';
  import type { OptionsDraft } from '#lib/app/field-forms.ts';

  // Options d'un type : bornes d'une note, unité d'un nombre, liste des choix. Les choix
  // gardent leur identifiant : renommer un choix ne touche à aucune valeur.

  let {
    type,
    draft = $bindable(),
    idPrefix,
  }: { type: UserFieldType; draft: OptionsDraft; idPrefix: string } = $props();

  function setChoice(index: number, label: string): void {
    draft = { ...draft, choices: draft.choices.map((c, i) => (i === index ? { ...c, label } : c)) };
  }

  function addChoice(): void {
    draft = { ...draft, choices: [...draft.choices, { id: crypto.randomUUID(), label: '' }] };
  }

  function removeChoice(index: number): void {
    draft = { ...draft, choices: draft.choices.filter((_, i) => i !== index) };
  }
</script>

{#if type === 'rating'}
  <div class="pair">
    <label class="field">
      <span class="t-label">De</span>
      <input
        type="text"
        inputmode="numeric"
        value={draft.min}
        oninput={(e) => (draft = { ...draft, min: e.currentTarget.value })}
      />
    </label>
    <label class="field">
      <span class="t-label">À</span>
      <input
        type="text"
        inputmode="numeric"
        value={draft.max}
        oninput={(e) => (draft = { ...draft, max: e.currentTarget.value })}
      />
    </label>
  </div>
{:else if type === 'number'}
  <label class="field">
    <span class="t-label">Unité (facultative)</span>
    <input
      type="text"
      maxlength="16"
      placeholder="kg, km, h…"
      value={draft.unit}
      oninput={(e) => (draft = { ...draft, unit: e.currentTarget.value })}
    />
  </label>
{:else if type === 'select'}
  <fieldset class="choice-list">
    <legend class="t-label">Choix</legend>
    {#each draft.choices as choice, i (choice.id)}
      <div class="choice-row">
        <label class="field">
          <span class="visually-hidden">Choix {i + 1}</span>
          <input
            id="{idPrefix}-choice-{i}"
            type="text"
            maxlength="60"
            value={choice.label}
            oninput={(e) => setChoice(i, e.currentTarget.value)}
          />
        </label>
        <button
          class="link-mono"
          type="button"
          aria-label="Retirer le choix {choice.label || i + 1}"
          onclick={() => removeChoice(i)}
        >
          Retirer
        </button>
      </div>
    {/each}
    {#if draft.choices.length < SELECT_MAX_CHOICES}
      <button class="link-mono add" type="button" onclick={addChoice}>Ajouter un choix</button>
    {/if}
  </fieldset>
{/if}

<style>
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .choice-list {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .choice-list legend {
    margin-bottom: 8px;
    padding: 0;
  }
  .choice-row {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 12px;
  }
  .add {
    justify-self: start;
  }
</style>
