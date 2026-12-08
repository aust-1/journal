<script lang="ts">
  import {
    compileFilter,
    decodeFilterParam,
    encodeFilterParam,
    entryDate,
    EMPTY_FILTER,
    type FieldDefinition,
    type Filter,
    JOURNAL_FIELD,
    parseRollover,
    sortDays,
  } from '@journal/core';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    daysInMonth,
    isoDate,
    longDate,
    MONTHS,
    monthGrid,
    monthTitle,
    shiftMonth,
    WEEKDAYS,
  } from '#lib/app/calendar.ts';
  import {
    type CalendarParams,
    type CalendarView,
    filterParam,
    readCalendarParams,
    writeCalendarParams,
  } from '#lib/app/calendar-view.ts';
  import { colorLevel, isColorable, type Level, observedRange } from '#lib/app/coloring.ts';
  import { isFilterActive } from '#lib/app/conditions.ts';
  import { excerpt, formatValue } from '#lib/app/format.ts';
  import { levelStyle } from '#lib/app/palette.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import { view } from '#lib/app/view.svelte.ts';
  import FilterBuilder from '#lib/components/FilterBuilder.svelte';
  import { activeFields, archivedFields } from '#lib/data/fields.ts';
  import { dayList } from '#lib/data/journal.ts';
  import { untrack } from 'svelte';

  // Calendrier : mois, année ou liste ; filtre (jours qui ne correspondent pas estompés),
  // coloration par un champ, filtres enregistrés. L'état vit dans l'URL, sauf les conditions
  // de texte, gardées en mémoire.

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const data = $derived(session.data);
  const today = $derived(
    data === null ? '' : entryDate(Date.now(), timeZone, parseRollover(data.settings.rollover)),
  );
  const params = $derived(
    readCalendarParams(page.url.searchParams, {
      year: Number(today.slice(0, 4)),
      month: Number(today.slice(5, 7)),
    }),
  );

  const fields = $derived(data === null ? [] : activeFields(data.fields.values()));
  const filterable = $derived([
    ...fields,
    ...(data === null ? [] : archivedFields(data.fields.values())),
    JOURNAL_FIELD,
  ]);

  function navigate(next: CalendarParams): void {
    void goto(resolve(`/calendrier?${writeCalendarParams(next)}`), {
      replace: true,
      reset: false,
    });
  }

  // Filtre : `view.filter` fait foi ; l'URL en garde la partie partageable. Une URL qui porte
  // un autre filtre (lien, historique) le remplace ; sans filtre, l'URL reprend celui en mémoire.
  let revision = $state(0);
  $effect(() => {
    const raw = params.filter;
    untrack(() => {
      const mine = filterParam(view.filter);
      if (raw === mine) return;
      const decoded = raw === null ? null : decodeFilterParam(raw);
      if (decoded !== null) {
        view.filter = decoded;
        revision += 1;
      } else if (mine !== null) {
        navigate({ ...params, filter: mine });
      }
    });
  });

  function setFilter(filter: Filter): void {
    view.filter = filter;
    navigate({ ...params, filter: filterParam(filter) });
  }

  function replaceFilter(filter: Filter): void {
    setFilter(filter);
    revision += 1;
  }

  const compiled = $derived(compileFilter(view.filter, filterable));
  const filtering = $derived(isFilterActive(view.filter));
  const omitted = $derived(encodeFilterParam(view.filter).omitted);

  const valuesOn = (date: string): ReadonlyMap<string, unknown> =>
    data?.days.get(date) ?? new Map<string, unknown>();
  const matches = (date: string): boolean => compiled.test({ date, values: valuesOn(date) });

  // Coloration.
  const colorField = $derived(
    params.colorBy === null
      ? undefined
      : fields.find((f) => f.id === params.colorBy && isColorable(f)),
  );

  /** Dates de la période affichée (mois, ou année). */
  const period = $derived.by(() => {
    const months =
      params.view === 'annee' ? Array.from({ length: 12 }, (_, i) => i + 1) : [params.month];
    return months.flatMap((m) =>
      Array.from({ length: daysInMonth(params.year, m) }, (_, d) => isoDate(params.year, m, d + 1)),
    );
  });

  const range = $derived(
    colorField?.type === 'number'
      ? observedRange(period.map((d) => valuesOn(d).get(colorField.id)))
      : null,
  );

  function levelOf(date: string): Level | null {
    if (colorField === undefined || !matches(date)) return null;
    return colorLevel(colorField, valuesOn(date).get(colorField.id), range);
  }

  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

  const counter = $derived.by(() => {
    if (params.view === 'liste') return '';
    const total = period.length;
    if (filtering) {
      const n = period.filter(matches).length;
      return `${plural(n, 'jour', 'jours')} sur ${total}`;
    }
    const filled = period.filter((d) => data?.days.has(d)).length;
    return `${plural(filled, 'jour renseigné', 'jours renseignés')} sur ${total}`;
  });

  function shift(by: number): void {
    const next =
      params.view === 'annee'
        ? { year: params.year + by, month: params.month }
        : shiftMonth(params.year, params.month, by);
    navigate({ ...params, ...next });
  }

  const setView = (v: CalendarView): void => navigate({ ...params, view: v });

  // Liste triée.
  const sortField = $derived(
    params.sort.by === 'date' ? undefined : filterable.find((f) => f.id === params.sort.by),
  );
  const listed = $derived.by(() => {
    if (data === null || params.view !== 'liste') return [];
    const days = dayList(data).filter((d) => compiled.test(d));
    return sortDays(
      days,
      sortField === undefined ? { by: 'date' } : { by: 'field', field: sortField },
      params.sort.direction,
    );
  });

  function sortBy(by: string): void {
    const same = params.sort.by === by;
    const direction = same
      ? params.sort.direction === 'asc'
        ? 'desc'
        : 'asc'
      : by === 'date'
        ? 'desc'
        : 'asc';
    navigate({ ...params, sort: { by, direction } });
  }

  const ariaSort = (by: string): 'ascending' | 'descending' | undefined =>
    params.sort.by === by
      ? params.sort.direction === 'asc'
        ? 'ascending'
        : 'descending'
      : undefined;

  const cell = (field: FieldDefinition | typeof JOURNAL_FIELD, value: unknown): string =>
    field.type === 'long_text' && typeof value === 'string'
      ? excerpt(value)
      : formatValue(field, value);

  // Filtres enregistrés.
  const saved = $derived(
    [...(data?.filters.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'fr')),
  );
  let savingName = $state('');
  let showFilters = $state(untrack(() => isFilterActive(view.filter)));

  async function saveFilter(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const name = savingName.trim();
    const journal = session.journal;
    if (journal === null || name === '' || !filtering) return;
    const id = crypto.randomUUID();
    await journal.put('filter', id, { id, name: name.slice(0, 60), filter: view.filter });
    savingName = '';
    session.touched();
  }

  async function deleteFilter(id: string): Promise<void> {
    await session.journal?.put('filter', id, null);
    session.touched();
  }
</script>

<svelte:head>
  <title>Calendrier · journal_</title>
</svelte:head>

<div class="page">
  <header class="head">
    <h1 class="t-title">
      {params.view === 'annee'
        ? String(params.year)
        : params.view === 'mois'
          ? monthTitle(params.year, params.month)
          : 'Liste'}
    </h1>
    <div class="tools">
      <div class="choices" role="group" aria-label="Vue">
        {#each [['mois', 'Mois'], ['annee', 'Année'], ['liste', 'Liste']] as const as [v, label] (v)}
          <button
            class="choice"
            type="button"
            aria-pressed={params.view === v}
            onclick={() => setView(v)}
          >
            {label}
          </button>
        {/each}
      </div>
      {#if params.view !== 'liste'}
        <div class="shift">
          <button class="link-mono" type="button" onclick={() => shift(-1)}>
            ← {params.view === 'annee' ? 'année précédente' : 'mois précédent'}
          </button>
          <button class="link-mono" type="button" onclick={() => shift(1)}>
            {params.view === 'annee' ? 'année suivante' : 'mois suivant'} →
          </button>
        </div>
      {/if}
    </div>
  </header>

  <section class="filters" aria-labelledby="filters-title">
    <div class="filters-head">
      <h2 class="t-label" id="filters-title">Filtre</h2>
      <button
        class="link-mono"
        type="button"
        aria-expanded={showFilters}
        aria-controls="filter-panel"
        onclick={() => (showFilters = !showFilters)}
      >
        {showFilters ? 'Masquer' : filtering ? 'Modifier' : 'Filtrer'}
      </button>
      {#if filtering}
        <button class="link-mono" type="button" onclick={() => replaceFilter(EMPTY_FILTER)}>
          Effacer
        </button>
      {/if}
    </div>
    {#if saved.length > 0}
      <ul class="saved" aria-label="Filtres enregistrés">
        {#each saved as s (s.id)}
          <li>
            <button class="choice" type="button" onclick={() => replaceFilter(s.filter)}>
              {s.name}
            </button>
            <button
              class="link-mono"
              type="button"
              aria-label="Supprimer le filtre {s.name}"
              onclick={() => deleteFilter(s.id)}
            >
              ×
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    <div id="filter-panel" hidden={!showFilters}>
      {#key revision}
        <FilterBuilder fields={filterable} bind:filter={() => view.filter, (f) => setFilter(f)} />
      {/key}
      {#if filtering}
        <form class="save" onsubmit={saveFilter}>
          <label class="field">
            <span class="t-label">Enregistrer ce filtre sous</span>
            <input type="text" maxlength="60" bind:value={savingName} placeholder="Bonnes nuits" />
          </label>
          <button class="cta" type="submit" disabled={savingName.trim() === ''}>Enregistrer</button>
        </form>
      {/if}
    </div>
    {#if compiled.ignored.length > 0}
      <p class="t-label">
        {plural(compiled.ignored.length, 'condition ignorée', 'conditions ignorées')} : champ supprimé
        ou converti.
      </p>
    {/if}
    {#if omitted > 0}
      <p class="t-label">
        {plural(omitted, 'condition de texte reste', 'conditions de texte restent')} hors de l'adresse.
      </p>
    {/if}
  </section>

  {#if params.view !== 'liste'}
    <div class="summary">
      <p class="counter t-mono" role="status">{counter}</p>
      <label class="field color">
        <span class="t-label">Colorer par</span>
        <select
          value={colorField?.id ?? ''}
          onchange={(e) =>
            navigate({
              ...params,
              colorBy: e.currentTarget.value === '' ? null : e.currentTarget.value,
            })}
        >
          <option value="">aucun champ</option>
          {#each fields.filter(isColorable) as f (f.id)}
            <option value={f.id}>{f.label}</option>
          {/each}
        </select>
      </label>
    </div>
  {/if}

  {#snippet day(date: string, compact: boolean)}
    {@const level = levelOf(date)}
    {@const dim = filtering && !matches(date)}
    <a
      class="day"
      class:compact
      class:dim
      class:filled={data?.days.has(date)}
      href={resolve(`/?date=${date}`)}
      style={level === null ? undefined : levelStyle(level)}
      aria-label={longDate(date) + (dim ? ', hors filtre' : '')}
      aria-current={date === today ? 'date' : undefined}
    >
      {#if !compact}<span aria-hidden="true">{Number(date.slice(8))}</span>{/if}
      {#if date === today}<span class="now" aria-hidden="true">_</span>{/if}
    </a>
  {/snippet}

  {#snippet month(year: number, m: number, compact: boolean)}
    <table class="grid" class:compact>
      <thead>
        <tr>
          {#each WEEKDAYS as w (w)}
            <th scope="col" class="t-label"><abbr title={w}>{compact ? w[0] : w}</abbr></th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each monthGrid(year, m) as week, i (i)}
          <tr>
            {#each week as date, j (j)}
              <td>
                {#if date !== null}{@render day(date, compact)}{/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  {/snippet}

  {#if params.view === 'mois'}
    {@render month(params.year, params.month, false)}
  {:else if params.view === 'annee'}
    <div class="year">
      {#each MONTHS as name, i (name)}
        <section class="mini" aria-label={monthTitle(params.year, i + 1)}>
          <button
            class="link-mono"
            type="button"
            onclick={() => navigate({ ...params, view: 'mois', month: i + 1 })}
          >
            {name}
          </button>
          {@render month(params.year, i + 1, true)}
        </section>
      {/each}
    </div>
  {:else}
    <p class="counter t-mono" role="status">
      {plural(listed.length, 'jour', 'jours')}{filtering ? ' dans le filtre' : ' renseignés'}
    </p>
    <div class="table-wrap">
      <table class="list">
        <thead>
          <tr>
            <th scope="col" aria-sort={ariaSort('date')}>
              <button class="sort" type="button" onclick={() => sortBy('date')}>Date</button>
            </th>
            {#each [...fields, JOURNAL_FIELD] as f (f.id)}
              <th scope="col" aria-sort={ariaSort(f.id)}>
                <button class="sort" type="button" onclick={() => sortBy(f.id)}>{f.label}</button>
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each listed as d (d.date)}
            <tr>
              <th scope="row"><a href={resolve(`/?date=${d.date}`)} class="t-mono">{d.date}</a></th>
              {#each [...fields, JOURNAL_FIELD] as f (f.id)}
                <td class:text={f.type === 'long_text'}>{cell(f, d.values.get(f.id))}</td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .page {
    display: grid;
    gap: 28px;
  }
  .head,
  .tools,
  .filters {
    display: grid;
    gap: 12px;
  }
  .head h1::first-letter {
    text-transform: uppercase;
  }
  .shift,
  .filters-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 24px;
  }
  .saved {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .saved li {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  #filter-panel {
    display: grid;
    gap: 20px;
  }
  #filter-panel[hidden] {
    display: none;
  }
  .save {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 12px;
  }
  .summary {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: 12px 24px;
  }
  .counter {
    font-size: 15px;
    color: var(--er-ink);
  }
  .color {
    min-width: 200px;
  }

  .grid {
    width: 100%;
    border-collapse: separate;
    border-spacing: 4px;
    table-layout: fixed;
  }
  .grid th {
    padding-bottom: 4px;
    font-weight: 500;
  }
  .grid abbr {
    text-decoration: none;
  }
  .grid td {
    padding: 0;
  }
  .day {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    aspect-ratio: 1;
    min-height: 44px;
    padding: 6px;
    background: var(--er-surface);
    color: var(--er-ink);
    font: 500 14px / 1 var(--font-mono);
    text-decoration: none;
  }
  .day.filled {
    font-weight: 800;
  }
  /* Hors filtre : texte atténué, sans aplat (contraste AA vérifié par palette.test). */
  .day.dim {
    background: none;
    color: var(--er-muted);
    font-weight: 400;
  }
  .now {
    color: var(--er-signal-text);
    font-weight: 800;
  }
  .day[style] .now {
    color: inherit;
  }
  .day.compact {
    min-height: 0;
    padding: 0;
    align-items: center;
    justify-content: center;
    font-size: 10px;
  }
  /* Vue année sans coloration : sans numéro, un jour renseigné se signale par un carré. */
  .day.compact.filled:not([style])::after {
    content: '';
    width: 4px;
    height: 4px;
    background: var(--er-muted);
  }
  .grid.compact {
    border-spacing: 2px;
  }
  .grid.compact th {
    font-size: 9px;
  }
  .year {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 24px;
  }
  .mini {
    display: grid;
    align-content: start;
    gap: 4px;
  }
  .mini > button {
    justify-self: start;
    padding-block: 8px;
  }

  .table-wrap {
    overflow-x: auto;
  }
  .list {
    width: 100%;
    border-collapse: collapse;
    font: 400 14px / 1.4 var(--font-text);
  }
  .list th,
  .list td {
    padding: 10px 12px 10px 0;
    border-bottom: 1.5px solid var(--er-surface);
    text-align: left;
    vertical-align: top;
    white-space: nowrap;
  }
  .list td.text {
    min-width: 240px;
    white-space: normal;
  }
  .sort {
    padding: 8px 0;
    border: 0;
    background: none;
    color: var(--er-muted);
    font: 500 12px / 1.3 var(--font-mono);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    cursor: pointer;
  }
  [aria-sort] .sort {
    color: var(--er-ink);
  }
  [aria-sort='ascending'] .sort::after {
    content: ' ↑';
  }
  [aria-sort='descending'] .sort::after {
    content: ' ↓';
  }
</style>
