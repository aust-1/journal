<script lang="ts">
  import {
    compileFilter,
    ENCRYPTED_EXPORT_FORMAT,
    encryptedExportSchema,
    type EncryptedExport,
    JOURNAL_FIELD,
    parseExport,
    plainExportSchema,
    RecoveryKeyError,
    toCsv,
    UnwrapError,
  } from '@journal/core';
  import { isFilterActive } from '#lib/app/conditions.ts';
  import { describeError } from '#lib/app/errors.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import { view } from '#lib/app/view.svelte.ts';
  import { loadArgon2id } from '#lib/data/account.ts';
  import {
    encryptedExport,
    ExportError,
    type ImportSummary,
    importEncrypted,
    importPlain,
    plainExport,
  } from '#lib/data/exports.ts';
  import { dayList } from '#lib/data/journal.ts';

  // Exports, entièrement sur l'appareil : CSV pour un tableur, JSON en clair (lisible) ou
  // chiffré (sauvegarde), et restauration d'un JSON.

  const data = $derived(session.data);
  const stamp = (): string => new Date().toISOString().slice(0, 10);
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

  function download(name: string, content: string, type: string): void {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  // CSV.
  let separator = $state<',' | ';'>(';');
  let bom = $state(true);
  let includeArchived = $state(false);
  let scope = $state<'all' | 'filter'>('all');

  const filtering = $derived(isFilterActive(view.filter));
  const days = $derived.by(() => {
    if (data === null) return [];
    const all = dayList(data);
    if (scope === 'all' || !filtering) return all;
    const test = compileFilter(view.filter, [...data.fields.values(), JOURNAL_FIELD]).test;
    return all.filter(test);
  });

  function exportCsv(): void {
    if (data === null) return;
    const csv = toCsv(days, [...data.fields.values()], { separator, bom, includeArchived });
    download(`journal-${stamp()}.csv`, csv, 'text/csv;charset=utf-8');
  }

  // JSON.
  let exportError = $state('');

  function exportPlain(): void {
    if (data === null) return;
    const file = JSON.stringify(plainExport(data, new Date()), null, 2);
    download(`journal-${stamp()}.json`, file, 'application/json');
  }

  async function exportEncrypted(): Promise<void> {
    exportError = '';
    try {
      const file = JSON.stringify(await encryptedExport(session.db, new Date()));
      download(`journal-chiffre-${stamp()}.json`, file, 'application/json');
    } catch (err) {
      exportError =
        err instanceof ExportError
          ? 'Synchroniser une fois en ligne avant le premier export chiffré.'
          : describeError(err);
    }
  }

  // Import.
  let encrypted = $state<EncryptedExport | null>(null);
  let secretKind = $state<'password' | 'recovery'>('password');
  let secret = $state('');
  let importError = $state('');
  let summary = $state<ImportSummary | null>(null);
  let busy = $state(false);

  async function readFile(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    importError = '';
    summary = null;
    encrypted = null;
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    const journal = session.journal;
    if (file === undefined || journal === null) return;
    const text = await file.text();
    let format: unknown;
    try {
      format = (JSON.parse(text) as { format?: unknown }).format;
    } catch {
      importError = 'Fichier illisible : un export JSON du journal est attendu.';
      return;
    }
    if (format === ENCRYPTED_EXPORT_FORMAT) {
      const parsed = parseExport(encryptedExportSchema, text);
      if (parsed.ok) encrypted = parsed.data;
      else importError = 'Export chiffré invalide ou altéré.';
      return;
    }
    const parsed = parseExport(plainExportSchema, text);
    if (!parsed.ok) {
      importError = `Export invalide : ${parsed.errors.slice(0, 3).join(' ; ')}.`;
      return;
    }
    busy = true;
    try {
      summary = await importPlain(journal, parsed.data);
      session.touched();
    } finally {
      busy = false;
    }
  }

  async function openEncrypted(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const journal = session.journal;
    if (journal === null || encrypted === null) return;
    busy = true;
    importError = '';
    try {
      summary = await importEncrypted(
        journal,
        encrypted,
        secretKind === 'recovery'
          ? { recoveryKey: secret }
          : { password: secret, argon2id: await loadArgon2id() },
      );
      encrypted = null;
      secret = '';
      session.touched();
    } catch (err) {
      importError =
        err instanceof UnwrapError || err instanceof RecoveryKeyError
          ? secretKind === 'recovery'
            ? 'Clé de récupération incorrecte pour cet export.'
            : 'Mot de passe incorrect pour cet export.'
          : describeError(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>Export · journal_</title>
</svelte:head>

<div class="narrow page">
  <h1 class="t-title">Export</h1>

  <section aria-labelledby="csv-title">
    <h2 class="t-label" id="csv-title">Tableur (CSV)</h2>
    <fieldset>
      <legend class="t-label">Séparateur</legend>
      <div class="choices" role="radiogroup">
        <button
          class="choice"
          type="button"
          role="radio"
          aria-checked={separator === ';'}
          onclick={() => (separator = ';')}
        >
          ; (Excel en français)
        </button>
        <button
          class="choice"
          type="button"
          role="radio"
          aria-checked={separator === ','}
          onclick={() => (separator = ',')}
        >
          , (international)
        </button>
      </div>
    </fieldset>
    {#if filtering}
      <fieldset>
        <legend class="t-label">Jours</legend>
        <div class="choices" role="radiogroup">
          <button
            class="choice"
            type="button"
            role="radio"
            aria-checked={scope === 'all'}
            onclick={() => (scope = 'all')}
          >
            Tous
          </button>
          <button
            class="choice"
            type="button"
            role="radio"
            aria-checked={scope === 'filter'}
            onclick={() => (scope = 'filter')}
          >
            Filtre du calendrier
          </button>
        </div>
      </fieldset>
    {/if}
    <label class="check">
      <input type="checkbox" bind:checked={bom} />
      <span>Marque d'encodage (BOM) : Excel lit alors les accents</span>
    </label>
    <label class="check">
      <input type="checkbox" bind:checked={includeArchived} />
      <span>Inclure les champs archivés</span>
    </label>
    <button class="cta" type="button" onclick={exportCsv} disabled={data === null}>
      Télécharger le CSV · {plural(days.length, 'jour', 'jours')}
    </button>
  </section>

  <section aria-labelledby="json-title">
    <h2 class="t-label" id="json-title">Sauvegarde (JSON)</h2>
    <p class="t-body">
      L'export chiffré se restaure avec le mot de passe ou la clé de récupération. L'export en clair
      se lit partout, et par n'importe qui.
    </p>
    <div class="actions">
      <button class="cta" type="button" onclick={exportEncrypted}>Export chiffré</button>
      <button class="link-mono" type="button" onclick={exportPlain}>Export en clair</button>
    </div>
    <p class="notice">
      En clair, le fichier contient tout le journal lisible : le garder hors des dossiers
      synchronisés et partagés.
    </p>
    {#if exportError}<p class="error" role="alert">{exportError}</p>{/if}
  </section>

  <section aria-labelledby="import-title">
    <h2 class="t-label" id="import-title">Restaurer</h2>
    <p class="t-body">
      Chaque valeur du fichier remplace celle du même jour et du même champ ; champs, filtres et
      réglages aussi. Le reste du journal ne change pas.
    </p>
    <label class="field">
      <span class="t-label">Fichier JSON</span>
      <input type="file" accept="application/json,.json" onchange={readFile} disabled={busy} />
    </label>

    {#if encrypted !== null}
      <form class="form" onsubmit={openEncrypted}>
        <p class="t-body">Export chiffré : l'ouvrir avec</p>
        <div class="choices" role="radiogroup">
          <button
            class="choice"
            type="button"
            role="radio"
            aria-checked={secretKind === 'password'}
            onclick={() => (secretKind = 'password')}
          >
            le mot de passe
          </button>
          <button
            class="choice"
            type="button"
            role="radio"
            aria-checked={secretKind === 'recovery'}
            onclick={() => (secretKind = 'recovery')}
          >
            la clé de récupération
          </button>
        </div>
        <label class="field">
          <span class="t-label">
            {secretKind === 'password' ? "Mot de passe de l'export" : 'Clé de récupération'}
          </span>
          <input
            type={secretKind === 'password' ? 'password' : 'text'}
            class:t-mono={secretKind === 'recovery'}
            autocomplete="off"
            bind:value={secret}
            required
          />
        </label>
        <button class="cta" type="submit" disabled={busy}>
          {busy ? 'Déchiffrement…' : 'Restaurer'}
        </button>
      </form>
    {/if}

    {#if importError}<p class="error" role="alert">{importError}</p>{/if}
    {#if summary !== null}
      <p class="notice" role="status">
        Restauré : {plural(summary.written, 'élément', 'éléments')}.
        {#if summary.unreadable > 0}
          {plural(summary.unreadable, 'élément altéré ignoré', 'éléments altérés ignorés')}.
        {/if}
      </p>
    {/if}
  </section>
</div>

<style>
  .page {
    display: grid;
    gap: 48px;
  }
  section,
  .form {
    display: grid;
    gap: 16px;
  }
  section > .cta {
    justify-self: start;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 8px;
    padding: 0;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    font: 400 15px / 1.4 var(--font-text);
  }
  .check input {
    width: 22px;
    height: 22px;
    accent-color: var(--er-signal);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 24px;
  }
  input[type='file'] {
    font: 400 15px / 1.4 var(--font-mono);
  }
</style>
