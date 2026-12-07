<script lang="ts">
  import { describeSync, type SyncStatus } from '#lib/data/sync.ts';

  let { status }: { status: SyncStatus } = $props();

  const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const text = $derived(describeSync(status, (ms) => time.format(ms)));
  const alert = $derived(status.phase === 'error' || status.phase === 'signed_out');
</script>

<!-- État de la synchro en une ligne de mono ; annoncé sans interrompre. -->
<p class="sync" class:alert role="status" aria-live="polite" data-phase={status.phase}>
  <span class="dot" aria-hidden="true"></span>{text}
</p>

<style>
  .sync {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font: 400 13px / 1.3 var(--font-mono);
    color: var(--er-muted);
  }
  .dot {
    width: 8px;
    height: 8px;
    background: var(--er-muted);
  }
  [data-phase='idle'] .dot {
    background: var(--er-blue);
  }
  [data-phase='syncing'] .dot {
    background: var(--er-signal);
  }
  .alert {
    color: var(--er-signal-text);
  }
  .alert .dot {
    background: var(--er-signal);
  }
</style>
