<script lang="ts">
  import { resolve } from '$app/paths';
  import { formatRecoveryKey, groupTotpSecret, newTotpSecret, otpauthUri } from '@journal/core';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { describeError } from '#lib/app/errors.ts';
  import { judgePassword, type PasswordVerdict } from '#lib/app/password.ts';
  import { keyGroups, normaliseGroup, pickGroups } from '#lib/app/recovery.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import Monogram from '#lib/components/Monogram.svelte';
  import Qr from '#lib/components/Qr.svelte';
  import {
    defaultDeviceName,
    loadArgon2id,
    normaliseIdentifier,
    type PreparedAccount,
    prepareAccount,
    setupAccount,
  } from '#lib/data/account.ts';

  // Création du compte en quatre étapes : invitation et identifiant → mot de passe → clé de
  // récupération (notée puis vérifiée) → application d'authentification (TOTP).

  type Step = 'identity' | 'password' | 'recovery' | 'verify' | 'totp';
  const STEP_NUMBER: Record<Step, number> = {
    identity: 1,
    password: 2,
    recovery: 3,
    verify: 3,
    totp: 4,
  };

  let step = $state<Step>('identity');
  let busy = $state(false);
  let error = $state('');

  let invite = $state(page.url.searchParams.get('invitation') ?? '');
  let identifier = $state('');
  let password = $state('');
  let confirmation = $state('');
  let verdict = $state<PasswordVerdict | null>(null);
  let prepared = $state.raw<PreparedAccount | null>(null);
  let recoveryKey = $state('');
  let checked = $state<number[]>([]);
  let answers = $state<string[]>([]);
  const totpSecret = newTotpSecret();
  let code = $state('');

  $effect(() => {
    const pw = password;
    const context = [normaliseIdentifier(identifier)];
    let stale = false;
    void judgePassword(pw, context).then((v) => {
      if (!stale) verdict = v;
    });
    return () => {
      stale = true;
    };
  });

  async function run(task: () => Promise<void>): Promise<void> {
    busy = true;
    error = '';
    try {
      await task();
    } catch (err) {
      error = describeError(err);
    } finally {
      busy = false;
    }
  }

  function submitIdentity(event: SubmitEvent): void {
    event.preventDefault();
    step = 'password';
  }

  function submitPassword(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    return run(async () => {
      if (!verdict?.ok) return;
      if (password !== confirmation) {
        error = 'Les deux saisies diffèrent.';
        return;
      }
      const result = await prepareAccount(await loadArgon2id(), password);
      prepared = result;
      recoveryKey = formatRecoveryKey(result.recovery.recoveryKey);
      password = '';
      confirmation = '';
      step = 'recovery';
    });
  }

  function startVerify(): void {
    checked = pickGroups(keyGroups(recoveryKey).length);
    answers = checked.map(() => '');
    error = '';
    step = 'verify';
  }

  function submitVerify(event: SubmitEvent): void {
    event.preventDefault();
    const groups = keyGroups(recoveryKey);
    const ok = checked.every((n, i) => normaliseGroup(answers[i] ?? '') === groups[n]);
    if (!ok) {
      error = 'Un des groupes ne correspond pas. Relis la clé notée.';
      return;
    }
    error = '';
    step = 'totp';
  }

  function submitTotp(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    return run(async () => {
      if (prepared === null) return;
      const opened = await setupAccount(session.api, session.db, {
        invite: invite.trim(),
        identifier,
        prepared,
        totpSecret,
        totp: code.replace(/\s/g, ''),
        deviceName: defaultDeviceName(navigator.userAgent),
        retainKey: session.retainKey,
      });
      recoveryKey = '';
      await session.open(opened);
      await goto(resolve('/'), { replace: true });
    });
  }
</script>

<svelte:head>
  <title>Créer le compte · journal_</title>
</svelte:head>

<main class="container flow">
  <header class="top">
    <a href={resolve('/bienvenue')} aria-label="Retour à l'accueil"><Monogram /></a>
    <p class="t-label">Étape {STEP_NUMBER[step]} sur 4</p>
  </header>

  {#if step === 'identity'}
    <h1 class="t-title">Créer le compte</h1>
    <form class="form" onsubmit={submitIdentity}>
      <div class="field">
        <label class="t-label" for="invite">Invitation</label>
        <input
          id="invite"
          class="t-mono"
          bind:value={invite}
          required
          autocomplete="off"
          spellcheck="false"
          aria-describedby="invite-hint"
        />
        <span class="hint" id="invite-hint">
          Jeton donné par la commande create-invite du serveur.
        </span>
      </div>
      <div class="field">
        <label class="t-label" for="identifier">Identifiant</label>
        <input
          id="identifier"
          aria-describedby="identifier-hint"
          bind:value={identifier}
          required
          minlength="3"
          maxlength="64"
          autocomplete="username"
          autocapitalize="none"
          spellcheck="false"
        />
        <span class="hint" id="identifier-hint">Un pseudo, pas une adresse mail.</span>
      </div>
      <button class="cta" type="submit">Continuer</button>
    </form>
  {:else if step === 'password'}
    <h1 class="t-title">Mot de passe</h1>
    <p class="t-body">
      Il chiffre le journal sur mes appareils et n'est jamais envoyé. Personne ne peut le retrouver
      : sans lui, seule la clé de récupération rouvre le compte.
    </p>
    <form class="form" onsubmit={submitPassword}>
      <input
        type="text"
        class="visually-hidden"
        value={identifier}
        autocomplete="username"
        readonly
        tabindex="-1"
        aria-hidden="true"
      />
      <div class="field">
        <label class="t-label" for="password">Mot de passe</label>
        <input
          id="password"
          type="password"
          bind:value={password}
          required
          autocomplete="new-password"
          aria-describedby="password-hint"
        />
        <span class="hint" id="password-hint" aria-live="polite" data-ok={verdict?.ok ?? false}>
          {verdict?.message ?? '12 caractères minimum'}
        </span>
      </div>
      <label class="field">
        <span class="t-label">Confirmation</span>
        <input type="password" bind:value={confirmation} required autocomplete="new-password" />
      </label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button class="cta" type="submit" disabled={busy || !verdict?.ok}>
        {busy ? 'Chiffrement…' : 'Continuer'}
      </button>
    </form>
  {:else if step === 'recovery'}
    <h1 class="t-title">Clé de récupération</h1>
    <p class="t-body">
      Elle rouvre le compte si je perds le mot de passe. La noter sur papier ou dans un gestionnaire
      de mots de passe : elle ne s'affiche plus jamais.
    </p>
    <p class="key t-mono" data-testid="recovery-key">{recoveryKey}</p>
    <Qr text={recoveryKey} label="Clé de récupération en QR code" />
    <button class="cta" type="button" onclick={startVerify}>Je l'ai notée</button>
  {:else if step === 'verify'}
    <h1 class="t-title">Vérification</h1>
    <p class="t-body">Recopier ces trois groupes de la clé notée.</p>
    <form class="form" onsubmit={submitVerify}>
      {#each checked as n, i (n)}
        <label class="field">
          <span class="t-label">Groupe {n + 1}</span>
          <input
            class="t-mono"
            bind:value={answers[i]}
            required
            maxlength="4"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
          />
        </label>
      {/each}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="row">
        <button class="cta" type="submit">Vérifier</button>
        <button class="link-mono" type="button" onclick={() => (step = 'recovery')}>
          Revoir la clé
        </button>
      </div>
    </form>
  {:else}
    <h1 class="t-title">Double authentification</h1>
    <p class="t-body">
      Scanner ce code avec une application d'authentification, puis saisir le code à 6 chiffres
      qu'elle affiche.
    </p>
    <Qr
      text={otpauthUri(totpSecret, normaliseIdentifier(identifier))}
      label="Secret TOTP en QR code"
    />
    <p class="t-mono secret">
      <span class="t-label">Ou saisis le secret</span>
      <span data-testid="totp-secret">{groupTotpSecret(totpSecret)}</span>
    </p>
    <form class="form" onsubmit={submitTotp}>
      <label class="field">
        <span class="t-label">Code</span>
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
        {busy ? 'Création…' : 'Créer le compte'}
      </button>
    </form>
  {/if}
</main>

<style>
  .flow {
    display: grid;
    gap: 24px;
    padding-block: 24px 64px;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 16px;
  }
  .top a {
    text-decoration: none;
  }
  .form {
    display: grid;
    gap: 20px;
  }
  .form > .cta {
    justify-self: start;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 16px 24px;
  }
  .hint[data-ok='true'] {
    color: var(--er-blue);
  }
  .key {
    padding: 16px;
    background: var(--er-surface);
    color: var(--er-ink);
    font-size: 17px;
    line-height: 1.6;
    word-spacing: 0.3em;
    overflow-wrap: anywhere;
  }
  .secret {
    display: grid;
    gap: 6px;
    color: var(--er-ink);
  }
</style>
