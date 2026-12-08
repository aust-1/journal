<script lang="ts">
  import '#lib/styles/base.css';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { RouteId } from '$app/types';
  import { type Phase, session } from '#lib/app/session.svelte.ts';
  import { updates } from '#lib/app/updates.svelte.ts';
  import AppNav from '#lib/components/AppNav.svelte';
  import UpdateBanner from '#lib/components/UpdateBanner.svelte';
  import { onMount, type Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();

  /** Page d'arrivée de chaque état, puis les autres pages qui y sont accessibles. */
  const ALLOWED: Record<Exclude<Phase, 'loading'>, readonly [RouteId, ...RouteId[]]> = {
    signed_out: ['/bienvenue', '/creer', '/connexion', '/recuperer'],
    locked: ['/deverrouiller'],
    open: ['/', '/calendrier', '/champs', '/export', '/reglages'],
  };

  const allowed = $derived(
    session.phase === 'loading' ||
      ALLOWED[session.phase].some((route) => resolve(route) === page.url.pathname),
  );

  $effect(() => {
    if (session.phase === 'loading' || allowed) return;
    void goto(resolve(ALLOWED[session.phase][0]), { replace: true });
  });

  onMount(() => {
    void session.init();
    void updates.register();
  });
</script>

{#if allowed && session.phase === 'open'}
  <AppNav />
  <main class="container app">
    {@render children()}
  </main>
{:else if allowed && session.phase !== 'loading'}
  {@render children()}
{/if}
<UpdateBanner />

<style>
  /* Place pour la navigation fixée en bas sur téléphone. */
  .app {
    max-width: 960px;
    padding-block: 16px calc(96px + env(safe-area-inset-bottom));
  }
  @media (min-width: 720px) {
    .app {
      padding-bottom: 48px;
    }
  }
</style>
