<script lang="ts">
  import '#lib/styles/base.css';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { RouteId } from '$app/types';
  import { type Phase, session } from '#lib/app/session.svelte.ts';
  import { updates } from '#lib/app/updates.svelte.ts';
  import UpdateBanner from '#lib/components/UpdateBanner.svelte';
  import { onMount, type Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();

  /** Page d'arrivée de chaque état, puis les autres pages qui y sont accessibles. */
  const ALLOWED: Record<Exclude<Phase, 'loading'>, readonly [RouteId, ...RouteId[]]> = {
    signed_out: ['/bienvenue', '/creer', '/connexion'],
    locked: ['/deverrouiller'],
    open: ['/'],
  };

  const allowed = $derived(
    session.phase === 'loading' ||
      ALLOWED[session.phase].some((route) => resolve(route) === page.url.pathname),
  );

  $effect(() => {
    if (session.phase === 'loading' || allowed) return;
    void goto(resolve(ALLOWED[session.phase][0]), { replaceState: true });
  });

  onMount(() => {
    void session.init();
    void updates.register();
  });
</script>

{#if allowed && session.phase !== 'loading'}
  {@render children()}
{/if}
<UpdateBanner />
