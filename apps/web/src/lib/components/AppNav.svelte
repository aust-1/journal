<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { session } from '#lib/app/session.svelte.ts';
  import Monogram from '#lib/components/Monogram.svelte';
  import SyncIndicator from '#lib/components/SyncIndicator.svelte';

  // Coquille du journal ouvert : monogramme, état de la synchro (le seul bleu de l'écran) et
  // navigation, en bas de l'écran sur téléphone (à portée du pouce), en haut sur grand écran.

  const LINKS = [
    { route: '/', label: 'Jour' },
    { route: '/calendrier', label: 'Calendrier' },
    { route: '/champs', label: 'Champs' },
    { route: '/export', label: 'Export' },
    { route: '/reglages', label: 'Réglages' },
  ] as const;

  const canLock = $derived((session.data?.settings.lockAfterMinutes ?? null) !== null);
</script>

<header class="bar container">
  <Monogram />
  <div class="status">
    <SyncIndicator status={session.sync} />
    {#if canLock}
      <button class="link-mono" type="button" onclick={() => session.lock()}>Verrouiller</button>
    {/if}
  </div>
</header>

<nav class="nav" aria-label="Sections">
  <ul class="container">
    {#each LINKS as link (link.route)}
      <li>
        <a
          href={resolve(link.route)}
          aria-current={page.url.pathname === resolve(link.route) ? 'page' : undefined}
        >
          {link.label}
        </a>
      </li>
    {/each}
  </ul>
</nav>

<style>
  .bar,
  .nav ul {
    max-width: 960px;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    padding-block: 16px 8px;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .nav {
    position: fixed;
    inset: auto 0 0;
    z-index: 40;
    background: var(--er-surface);
    padding-bottom: env(safe-area-inset-bottom);
  }
  .nav ul {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    margin: 0 auto;
    padding: 0;
    list-style: none;
  }
  .nav a {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 56px;
    font: 500 11px / 1 var(--font-mono);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    text-decoration: none;
    color: var(--er-muted);
  }
  .nav a[aria-current='page'] {
    color: var(--er-ink);
    box-shadow: inset 0 3px 0 var(--er-signal);
  }
  @media (min-width: 720px) {
    .nav {
      position: static;
      background: none;
    }
    .nav ul {
      display: flex;
      gap: 24px;
      padding-inline: var(--margin);
    }
    .nav a {
      justify-content: flex-start;
      min-height: 44px;
      font-size: 13px;
    }
    .nav a[aria-current='page'] {
      box-shadow: inset 0 -3px 0 var(--er-signal);
    }
  }
</style>
