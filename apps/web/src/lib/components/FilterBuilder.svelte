<script lang="ts">
  import {
    type FieldDefinition,
    type Filter,
    type JOURNAL_FIELD,
    MAX_CONDITIONS,
  } from '@journal/core';
  import {
    buildCondition,
    type Draft,
    draftOf,
    emptyDraft,
    OPERATORS,
  } from '#lib/app/conditions.ts';
  import { untrack } from 'svelte';

  // Conditions du filtre, une ligne chacune : champ, opérateur, argument. Une ligne incomplète
  // ne filtre rien tant qu'elle n'est pas finie. Le parent recrée ce composant ({#key}) quand
  // le filtre change d'ailleurs (filtre enregistré, URL).

  type Filterable = FieldDefinition | typeof JOURNAL_FIELD;

  let { fields, filter = $bindable() }: { fields: readonly Filterable[]; filter: Filter } =
    $props();

  let match = $state(untrack(() => filter.match));
  let drafts = $state<Draft[]>(untrack(() => filter.conditions.map(draftOf)));

  const fieldOf = (id: string): Filterable | undefined => fields.find((f) => f.id === id);

  function apply(): void {
    const conditions = drafts.flatMap((d) => {
      const field = fieldOf(d.fieldId);
      const c = field === undefined ? null : buildCondition(field, d);
      return c === null ? [] : [c];
    });
    filter = { match, conditions };
  }

  function update(index: number, change: Partial<Draft>): void {
    drafts = drafts.map((d, i) => (i === index ? { ...d, ...change } : d));
    apply();
  }

  function changeField(index: number, id: string): void {
    const field = fieldOf(id);
    if (field !== undefined) drafts[index] = emptyDraft(field);
    apply();
  }

  function add(): void {
    const first = fields[0];
    if (first !== undefined) drafts = [...drafts, emptyDraft(first)];
    apply();
  }

  function remove(index: number): void {
    drafts = drafts.filter((_, i) => i !== index);
    apply();
  }
</script>

<div class="builder">
  {#if drafts.length > 1}
    <label class="field match">
      <span class="t-label">Jours qui remplissent</span>
      <select bind:value={match} onchange={apply}>
        <option value="all">toutes les conditions</option>
        <option value="any">au moins une condition</option>
      </select>
    </label>
  {/if}

  <ol class="conditions">
    {#each drafts as draft, i (i)}
      {@const field = fieldOf(draft.fieldId)}
      {@const operator = field && OPERATORS[field.type].find((o) => o.op === draft.op)}
      {@const complete = field !== undefined && buildCondition(field, draft) !== null}
      <li class="condition">
        <label class="field">
          <span class="visually-hidden">Champ de la condition {i + 1}</span>
          <select value={draft.fieldId} onchange={(e) => changeField(i, e.currentTarget.value)}>
            {#if field === undefined}<option value={draft.fieldId}>champ supprimé</option>{/if}
            {#each fields as f (f.id)}
              <option value={f.id}>{f.label}</option>
            {/each}
          </select>
        </label>
        {#if field !== undefined}
          <label class="field">
            <span class="visually-hidden">Opérateur</span>
            <select
              value={draft.op}
              onchange={(e) => update(i, { op: e.currentTarget.value, a: '', b: '' })}
            >
              {#each OPERATORS[field.type] as o (o.op)}
                <option value={o.op}>{o.label}</option>
              {/each}
            </select>
          </label>
          {#if operator?.argument === 'choice' && field.type === 'select'}
            <label class="field">
              <span class="visually-hidden">Choix</span>
              <select value={draft.a} onchange={(e) => update(i, { a: e.currentTarget.value })}>
                <option value="">—</option>
                {#each field.options.choices as c (c.id)}
                  <option value={c.id}>{c.label}</option>
                {/each}
              </select>
            </label>
          {:else if operator?.argument === 'range'}
            <div class="pair">
              <label class="field">
                <span class="visually-hidden">Minimum</span>
                <input
                  type="text"
                  inputmode="decimal"
                  placeholder="min"
                  value={draft.a}
                  oninput={(e) => update(i, { a: e.currentTarget.value })}
                />
              </label>
              <label class="field">
                <span class="visually-hidden">Maximum</span>
                <input
                  type="text"
                  inputmode="decimal"
                  placeholder="max"
                  value={draft.b}
                  oninput={(e) => update(i, { b: e.currentTarget.value })}
                />
              </label>
            </div>
          {:else if operator?.argument === 'number' || operator?.argument === 'text'}
            <label class="field">
              <span class="visually-hidden">Valeur</span>
              <input
                type="text"
                inputmode={operator.argument === 'number' ? 'decimal' : 'text'}
                value={draft.a}
                oninput={(e) => update(i, { a: e.currentTarget.value })}
              />
            </label>
          {/if}
        {/if}
        <div class="end">
          {#if !complete}<span class="t-label">incomplète</span>{/if}
          <button
            class="link-mono"
            type="button"
            aria-label="Retirer la condition {i + 1}"
            onclick={() => remove(i)}
          >
            Retirer
          </button>
        </div>
      </li>
    {/each}
  </ol>

  {#if drafts.length < MAX_CONDITIONS && fields.length > 0}
    <button class="link-mono add" type="button" onclick={add}>Ajouter une condition</button>
  {/if}
</div>

<style>
  .builder {
    display: grid;
    gap: 12px;
  }
  .conditions {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .condition {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    align-items: center;
    gap: 8px;
    padding-bottom: 12px;
    border-bottom: 1.5px solid var(--er-surface);
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .end {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 16px;
  }
  .add {
    justify-self: start;
  }
</style>
