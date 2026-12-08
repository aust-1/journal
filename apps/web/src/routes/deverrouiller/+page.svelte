<script lang="ts">
  import { resolve } from '$app/paths';
  import { goto } from '$app/navigation';
  import { describeError } from '#lib/app/errors.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import Monogram from '#lib/components/Monogram.svelte';
  import { loadArgon2id, unlock } from '#lib/data/account.ts';
  import { getMeta } from '#lib/data/db.ts';

  // Déverrouillage local : le mot de passe rouvre la clé gardée chiffrée sur l'appareil, sans
  // réseau. Le serveur n'est pas sollicité.

  let password = $state('');
  let busy = $state(false);
  let error = $state('');
  let leaving = $state(false);
  let pending = $state(0);
  let identifier = $state('');

  $effect(() => {
    void getMeta(session.db, 'account').then((a) => (identifier = a?.identifier ?? ''));
  });

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = true;
    error = '';
    try {
      const opened = await unlock(session.db, await loadArgon2id(), password, session.retainKey);
      password = '';
      await session.open(opened);
      await goto(resolve('/'), { replace: true });
    } catch (err) {
      error = describeError(err);
    } finally {
      busy = false;
    }
  }

  async function askSignOut(): Promise<void> {
    pending = await session.db.outbox.count();
    leaving = true;
  }

  async function signOut(): Promise<void> {
    await session.signOut();
    await goto(resolve('/bienvenue'), { replace: true });
  }
</script>

<svelte:head>
  <title>Déverrouiller · journal_</title>
</svelte:head>

<main class="container flow">
  <Monogram />
  <h1 class="t-title">Déverrouiller</h1>
  <form class="form" onsubmit={submit}>
    <input
      type="text"
      class="visually-hidden"
      value={identifier}
      autocomplete="username"
      readonly
      tabindex="-1"
      aria-hidden="true"
    />
    <label class="field">
      <span class="t-label">Mot de passe</span>
      <input type="password" bind:value={password} required autocomplete="current-password" />
    </label>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="cta" type="submit" disabled={busy}>
      {busy ? 'Ouverture…' : 'Ouvrir le journal'}
    </button>
  </form>

  <section class="leave" aria-label="Se déconnecter">
    {#if !leaving}
      <button class="link-mono" type="button" onclick={askSignOut}>
        Se déconnecter de cet appareil
      </button>
    {:else}
      <p class="t-body">
        Tout ce que cet appareil garde sera effacé. Mot de passe perdu : se reconnecter ensuite avec
        la clé de récupération.
      </p>
      {#if pending > 0}
        <p class="error" role="alert">
          {pending === 1
            ? 'Une modification pas encore synchronisée sera perdue.'
            : `${pending} modifications pas encore synchronisées seront perdues.`}
        </p>
      {/if}
      <div class="row">
        <button class="cta" type="button" onclick={signOut}>Effacer et se déconnecter</button>
        <button class="link-mono" type="button" onclick={() => (leaving = false)}>Annuler</button>
      </div>
    {/if}
  </section>
</main>

<style>
  .flow {
    display: grid;
    gap: 24px;
    padding-block: 24px 64px;
  }
  .form {
    display: grid;
    gap: 20px;
  }
  .form > .cta {
    justify-self: start;
  }
  .leave {
    display: grid;
    gap: 16px;
    margin-top: 24px;
  }
  .leave > .link-mono {
    justify-self: start;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 16px 24px;
  }
</style>
