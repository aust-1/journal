<script lang="ts">
  import { resolve } from '$app/paths';
  import { goto } from '$app/navigation';
  import { describeError } from '#lib/app/errors.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import Monogram from '#lib/components/Monogram.svelte';
  import { defaultDeviceName, loadArgon2id, login } from '#lib/data/account.ts';

  // Connexion d'un nouvel appareil : identifiant, mot de passe (dérivé ici, jamais envoyé) et
  // code TOTP. Le journal est ensuite téléchargé et déchiffré sur l'appareil.

  let identifier = $state('');
  let password = $state('');
  let code = $state('');
  let busy = $state(false);
  let error = $state('');

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = true;
    error = '';
    try {
      const opened = await login(session.api, session.db, await loadArgon2id(), {
        identifier,
        password,
        totp: code.replace(/\s/g, ''),
        deviceName: defaultDeviceName(navigator.userAgent),
        retainKey: session.retainKey,
      });
      password = '';
      await session.open(opened);
      await goto(resolve('/'), { replace: true });
    } catch (err) {
      error = describeError(err);
      code = '';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>Connexion · journal_</title>
</svelte:head>

<main class="container flow">
  <a href={resolve('/bienvenue')} class="home" aria-label="Retour à l'accueil"><Monogram /></a>
  <h1 class="t-title">Connexion</h1>
  <form class="form" onsubmit={submit}>
    <label class="field">
      <span class="t-label">Identifiant</span>
      <input
        bind:value={identifier}
        required
        autocomplete="username"
        autocapitalize="none"
        spellcheck="false"
      />
    </label>
    <label class="field">
      <span class="t-label">Mot de passe</span>
      <input type="password" bind:value={password} required autocomplete="current-password" />
    </label>
    <label class="field">
      <span class="t-label">Code de l'application d'authentification</span>
      <input
        class="t-mono"
        bind:value={code}
        required
        inputmode="numeric"
        pattern="[0-9 ]{'{6,7}'}"
        autocomplete="one-time-code"
      />
    </label>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="cta" type="submit" disabled={busy}>
      {busy ? 'Connexion…' : 'Se connecter'}
    </button>
  </form>
  <a class="link-mono lost" href={resolve('/recuperer')}>Mot de passe perdu ?</a>
</main>

<style>
  .flow {
    display: grid;
    gap: 24px;
    padding-block: 24px 64px;
  }
  .home {
    justify-self: start;
    margin-bottom: 16px;
    text-decoration: none;
  }
  .form {
    display: grid;
    gap: 20px;
  }
  .form > .cta,
  .lost {
    justify-self: start;
  }
</style>
