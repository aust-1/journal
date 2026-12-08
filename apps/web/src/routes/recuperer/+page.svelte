<script lang="ts">
  import { RecoveryKeyError } from '@journal/core';
  import { resolve } from '$app/paths';
  import { goto } from '$app/navigation';
  import { describeError } from '#lib/app/errors.ts';
  import { judgePassword, type PasswordVerdict } from '#lib/app/password.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import Monogram from '#lib/components/Monogram.svelte';
  import { defaultDeviceName, loadArgon2id, recoverAccount } from '#lib/data/account.ts';
  import { ApiError } from '#lib/data/api.ts';

  // Mot de passe perdu : la clé de récupération et le code TOTP rouvrent le journal sous un
  // nouveau mot de passe. Tous les autres appareils sont déconnectés.

  let identifier = $state('');
  let recoveryKey = $state('');
  let code = $state('');
  let password = $state('');
  let confirmation = $state('');
  let verdict = $state<PasswordVerdict | null>(null);
  let busy = $state(false);
  let error = $state('');

  $effect(() => {
    const pw = password;
    let stale = false;
    if (pw === '') verdict = null;
    else
      void judgePassword(pw, [identifier]).then((v) => {
        if (!stale) verdict = v;
      });
    return () => {
      stale = true;
    };
  });

  function explain(err: unknown): string {
    if (err instanceof RecoveryKeyError)
      return 'Clé de récupération mal recopiée : la vérifier symbole par symbole.';
    if (err instanceof ApiError && err.code === 'invalid_credentials')
      return 'Identifiant, clé de récupération ou code incorrect.';
    return describeError(err);
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!verdict?.ok) return;
    if (password !== confirmation) {
      error = 'La confirmation ne correspond pas.';
      return;
    }
    busy = true;
    error = '';
    try {
      const opened = await recoverAccount(session.api, session.db, await loadArgon2id(), {
        identifier,
        recoveryKey,
        totp: code.replace(/\s/g, ''),
        password,
        deviceName: defaultDeviceName(navigator.userAgent),
        retainKey: session.retainKey,
      });
      recoveryKey = password = confirmation = '';
      await session.open(opened);
      await goto(resolve('/'), { replace: true });
    } catch (err) {
      error = explain(err);
      code = '';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>Récupérer le compte · journal_</title>
</svelte:head>

<main class="container flow">
  <a href={resolve('/bienvenue')} class="home" aria-label="Retour à l'accueil"><Monogram /></a>
  <h1 class="t-title">Récupérer le compte</h1>
  <p class="t-body">
    Mot de passe perdu : la clé de récupération, notée à la création du compte, rouvre le journal
    sous un nouveau mot de passe. Les autres appareils sont déconnectés et devront se reconnecter.
  </p>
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
      <span class="t-label">Clé de récupération</span>
      <textarea
        class="t-mono"
        bind:value={recoveryKey}
        required
        rows="3"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"></textarea>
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
    <div class="field">
      <label class="t-label" for="new-password">Nouveau mot de passe</label>
      <input
        id="new-password"
        type="password"
        bind:value={password}
        required
        autocomplete="new-password"
        aria-describedby="new-hint"
      />
      <span class="hint" id="new-hint" aria-live="polite">
        {verdict?.message ?? '12 caractères minimum'}
      </span>
    </div>
    <label class="field">
      <span class="t-label">Confirmation</span>
      <input type="password" bind:value={confirmation} required autocomplete="new-password" />
    </label>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="cta" type="submit" disabled={busy || !verdict?.ok}>
      {busy ? 'Récupération…' : 'Récupérer le compte'}
    </button>
  </form>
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
  .form > .cta {
    justify-self: start;
  }
</style>
