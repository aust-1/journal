<script lang="ts">
  import { updates } from '#lib/app/updates.svelte.ts';
</script>

{#if updates.waiting}
  <aside class="update" aria-label="Mise à jour">
    <p>Nouvelle version disponible.</p>
    <button class="cta" type="button" onclick={() => updates.apply()}>Mettre à jour</button>
  </aside>
{/if}

<style>
  .update {
    position: fixed;
    inset: auto 0 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 12px var(--margin) calc(12px + env(safe-area-inset-bottom));
    background: var(--er-ink);
    color: var(--er-bg);
    font: 500 14px / 1.3 var(--font-mono);
  }
</style>
