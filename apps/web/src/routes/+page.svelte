<script lang="ts">
  import { entryDate, JOURNAL_FIELD, parseRollover } from '@journal/core';
  import { session } from '#lib/app/session.svelte.ts';
  import Monogram from '#lib/components/Monogram.svelte';
  import SyncIndicator from '#lib/components/SyncIndicator.svelte';

  // Accueil minimal (lot 5a) : le jour courant et son texte libre. La saisie complète, les
  // champs et le calendrier arrivent au lot 5b.

  const SAVE_DELAY_MS = 500;

  const settings = $derived(session.data?.settings);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const date = $derived(
    settings === undefined ? '' : entryDate(Date.now(), timeZone, parseRollover(settings.rollover)),
  );
  const heading = $derived(
    date === ''
      ? ''
      : new Intl.DateTimeFormat('fr-FR', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          timeZone: 'UTC',
        }).format(new Date(`${date}T12:00:00Z`)),
  );
  const stored = $derived(session.data?.days.get(date)?.get(JOURNAL_FIELD.id));

  let text = $state('');
  let editing = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Le texte reçu d'un autre appareil remplace l'affichage, sauf pendant la frappe.
  $effect(() => {
    const remote = typeof stored === 'string' ? stored : '';
    if (!editing) text = remote;
  });

  function input(): void {
    editing = true;
    clearTimeout(timer);
    timer = setTimeout(save, SAVE_DELAY_MS);
  }

  async function save(): Promise<void> {
    const journal = session.journal;
    if (journal === null) return;
    const value = text.trim() === '' ? null : text;
    await journal.setCell(date, JOURNAL_FIELD.id, value);
    editing = false;
    session.touched();
  }
</script>

<svelte:head>
  <title>journal_</title>
</svelte:head>

<div class="container page">
  <header class="top">
    <Monogram />
    {#if settings !== undefined && settings.lockAfterMinutes !== null}
      <button class="link-mono" type="button" onclick={() => session.lock()}>Verrouiller</button>
    {/if}
  </header>

  <main class="day">
    <h1 class="t-title">{heading}</h1>
    <label class="field entry">
      <span class="t-label">{JOURNAL_FIELD.label}</span>
      <textarea bind:value={text} oninput={input} onblur={() => void save()} rows="12"></textarea>
    </label>
  </main>

  <footer class="bottom">
    <SyncIndicator status={session.sync} />
    {#if session.persisted === false}
      <p class="t-label">Stockage non protégé : synchronise souvent.</p>
    {/if}
  </footer>
</div>

<style>
  .page {
    display: grid;
    grid-template-rows: auto 1fr auto;
    gap: 32px;
    min-height: 100dvh;
    padding-block: 20px calc(20px + env(safe-area-inset-bottom));
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .day {
    display: grid;
    align-content: start;
    gap: 24px;
  }
  .day h1::first-letter {
    text-transform: uppercase;
  }
  .entry textarea {
    width: 100%;
    min-height: 40dvh;
    padding: 14px;
    border: 0;
    border-radius: 0;
    resize: vertical;
    background: var(--er-surface);
    color: var(--er-ink);
    font: 400 17px / 1.6 var(--font-text);
  }
  .bottom {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
  }
</style>
