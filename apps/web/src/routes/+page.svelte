<script lang="ts">
  import {
    addDays,
    entryDate,
    type FieldDefinition,
    isIsoDate,
    JOURNAL_FIELD,
    parseRollover,
  } from '@journal/core';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { longDate } from '#lib/app/calendar.ts';
  import { formatValue } from '#lib/app/format.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import FieldInput from '#lib/components/FieldInput.svelte';
  import JournalInput from '#lib/components/JournalInput.svelte';
  import { activeFields } from '#lib/data/fields.ts';
  import type { ConflictVersion } from '#lib/data/journal.ts';

  // Saisie du jour : les champs actifs dans l'ordre, puis le journal. Jour courant par défaut
  // (après l'heure de bascule), ou celui de `?date=`. Enregistrement automatique.

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Le jour courant change à l'heure de bascule, même page ouverte.
  let now = $state(Date.now());
  $effect(() => {
    const tick = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(tick);
  });

  const data = $derived(session.data);
  const today = $derived(
    data === null ? '' : entryDate(now, timeZone, parseRollover(data.settings.rollover)),
  );
  const param = $derived(page.url.searchParams.get('date'));
  const date = $derived(param !== null && isIsoDate(param) ? param : today);
  const fields = $derived(data === null ? [] : activeFields(data.fields.values()));
  const values = $derived(data?.days.get(date));

  /** Route d'un jour : sans paramètre pour aujourd'hui. */
  const route = (d: string): '/' | `/?date=${string}` => (d === today ? '/' : `/?date=${d}`);

  function go(d: string): void {
    if (isIsoDate(d)) void goto(resolve(route(d)), { reset: false });
  }

  async function saveCell(
    day: string,
    fieldId: string,
    value: NonNullable<unknown> | null,
  ): Promise<void> {
    await session.journal?.setCell(day, fieldId, value);
    session.touched();
  }

  // Conflits du jour : versions écartées de ses cellules. L'identifiant d'une cellule se
  // calcule (HMAC) ; une version écartée peut être une suppression, sans date lisible.
  let cells = $state.raw<ReadonlyMap<string, string>>(new Map());
  $effect(() => {
    const journal = session.journal;
    const ids = [...(data?.fields.keys() ?? []), JOURNAL_FIELD.id];
    const day = date;
    if (journal === null || day === '') return;
    let current = true;
    void Promise.all(ids.map(async (id) => [await journal.cellId(day, id), id] as const)).then(
      (entries) => {
        if (current) cells = new Map(entries);
      },
    );
    return () => {
      current = false;
    };
  });

  const conflicts = $derived(
    (data?.conflicts ?? []).filter(
      (c): c is ConflictVersion<'cell'> => c.type === 'cell' && cells.has(c.id),
    ),
  );

  const fieldOf = (id: string): FieldDefinition | typeof JOURNAL_FIELD | undefined =>
    id === JOURNAL_FIELD.id ? JOURNAL_FIELD : data?.fields.get(id);

  const show = (fieldId: string, value: unknown): string => {
    const field = fieldOf(fieldId);
    return field === undefined ? '—' : formatValue(field, value);
  };

  const deviceName = (id: string): string => data?.deviceNames.get(id) ?? 'un autre appareil';

  async function keep(c: ConflictVersion<'cell'>): Promise<void> {
    await session.journal?.resolveConflict(c);
    session.touched();
  }

  async function take(c: ConflictVersion<'cell'>, fieldId: string): Promise<void> {
    await session.journal?.setCell(date, fieldId, c.payload?.value ?? null);
    await keep(c);
  }

  /** Journal : les deux textes bout à bout, l'actuel d'abord. */
  async function append(c: ConflictVersion<'cell'>): Promise<void> {
    const mine = values?.get(JOURNAL_FIELD.id);
    const theirs = c.payload?.value;
    const merged = [mine, theirs].filter((t) => typeof t === 'string' && t !== '').join('\n\n');
    await session.journal?.setCell(date, JOURNAL_FIELD.id, merged === '' ? null : merged);
    await keep(c);
  }
</script>

<svelte:head>
  <title>{date === '' ? 'journal_' : `${longDate(date)} · journal_`}</title>
</svelte:head>

{#if date !== ''}
  <div class="narrow day">
    <header class="head">
      <h1 class="t-title">{longDate(date)}</h1>
      <div class="move">
        <a class="link-mono" href={resolve(route(addDays(date, -1)))} aria-label="Jour précédent">
          ← veille
        </a>
        <label class="pick">
          <span class="visually-hidden">Aller au jour</span>
          <input
            class="t-mono"
            type="date"
            value={date}
            onchange={(e) => go(e.currentTarget.value)}
          />
        </label>
        <a class="link-mono" href={resolve(route(addDays(date, 1)))} aria-label="Jour suivant">
          lendemain →
        </a>
      </div>
      {#if date !== today}
        <a class="link-mono today" href={resolve('/')}>Revenir à aujourd'hui</a>
      {/if}
    </header>

    {#if conflicts.length > 0}
      <section class="conflicts" aria-labelledby="conflicts-title">
        <h2 class="t-label" id="conflicts-title">
          {conflicts.length === 1
            ? '1 version en conflit'
            : `${conflicts.length} versions en conflit`}
        </h2>
        <ul class="rows">
          {#each conflicts as c (c.key)}
            {@const fieldId = cells.get(c.id) ?? JOURNAL_FIELD.id}
            {@const field = fieldOf(fieldId)}
            <li class="conflict">
              <p class="t-ui">{field?.label ?? 'Champ supprimé'}</p>
              <dl>
                <dt class="t-label">Actuelle</dt>
                <dd class="text">{show(fieldId, values?.get(fieldId))}</dd>
                <dt class="t-label">Écartée, de {deviceName(c.deviceId)}</dt>
                <dd class="text">
                  {c.payload === null ? 'valeur effacée' : show(fieldId, c.payload.value)}
                </dd>
              </dl>
              <div class="actions">
                <button class="link-mono" type="button" onclick={() => keep(c)}>
                  Garder l'actuelle
                </button>
                <button class="link-mono" type="button" onclick={() => take(c, fieldId)}>
                  Prendre l'écartée
                </button>
                {#if fieldId === JOURNAL_FIELD.id && c.payload !== null}
                  <button class="link-mono" type="button" onclick={() => append(c)}>
                    Ajouter à la suite
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#key date}
      {#if fields.length > 0}
        <div class="fields">
          {#each fields as field (field.id)}
            <FieldInput
              {field}
              {date}
              value={values?.get(field.id) ?? null}
              onsave={(day, value) => saveCell(day, field.id, value)}
            />
          {/each}
        </div>
      {:else}
        <p class="notice">
          Aucun champ à suivre. <a href={resolve('/champs')}>Créer un champ</a> : humeur, sommeil, sport…
        </p>
      {/if}
      <JournalInput
        {date}
        value={values?.get(JOURNAL_FIELD.id) ?? null}
        onsave={(day, value) => saveCell(day, JOURNAL_FIELD.id, value)}
      />
    {/key}

    {#if session.persisted === false}
      <p class="t-label">Stockage non protégé par le navigateur : synchroniser souvent.</p>
    {/if}
  </div>
{/if}

<style>
  .day {
    display: grid;
    gap: 32px;
  }
  .head {
    display: grid;
    gap: 12px;
  }
  .head h1::first-letter {
    text-transform: uppercase;
  }
  .move {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .pick input {
    min-height: 44px;
    padding: 8px 10px;
    border: 0;
    background: var(--er-surface);
    color: var(--er-ink);
    font-size: 15px;
  }
  .today {
    justify-self: start;
  }
  .fields {
    display: grid;
    gap: 24px;
  }
  .conflicts {
    display: grid;
    gap: 8px;
    padding: 16px;
    background: var(--er-surface);
  }
  .conflicts h2 {
    color: var(--er-signal-text);
  }
  .conflict {
    display: grid;
    gap: 8px;
    border-color: var(--er-bg);
  }
  dl {
    display: grid;
    gap: 4px;
    margin: 0;
  }
  dd {
    margin: 0 0 8px;
  }
  .text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0 20px;
  }
</style>
