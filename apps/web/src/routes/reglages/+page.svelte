<script lang="ts">
  import { rolloverSchema, type Settings } from '@journal/core';
  import { describeError } from '#lib/app/errors.ts';
  import { judgePassword, type PasswordVerdict } from '#lib/app/password.ts';
  import { session } from '#lib/app/session.svelte.ts';
  import Qr from '#lib/components/Qr.svelte';
  import {
    changePassword,
    type Device,
    listDevices,
    loadArgon2id,
    regenerateRecovery,
    revokeDevice,
  } from '#lib/data/account.ts';
  import { getMeta } from '#lib/data/db.ts';
  import type { ConflictVersion } from '#lib/data/journal.ts';
  import { onMount } from 'svelte';

  // Réglages : apparence, journée, verrouillage, appareils, stockage, sécurité du compte.

  const data = $derived(session.data);
  const settings = $derived(data?.settings);
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

  async function save(change: Partial<Settings>): Promise<void> {
    if (session.journal === null || settings === undefined) return;
    await session.journal.saveSettings({ ...settings, ...change });
    session.touched();
  }

  const THEMES = [
    ['system', 'Système'],
    ['light', 'Clair'],
    ['dark', 'Sombre'],
  ] as const;

  const LOCKS = [
    [null, 'Jamais'],
    [1, '1 minute'],
    [5, '5 minutes'],
    [15, '15 minutes'],
    [60, '1 heure'],
    [240, '4 heures'],
    [1440, '1 jour'],
  ] as const;

  function setRollover(value: string): void {
    if (rolloverSchema.safeParse(value).success) void save({ rollover: value });
  }

  // Appareils : la liste vient du serveur, les noms (chiffrés) du journal.
  let devices = $state<Device[] | null>(null);
  let devicesError = $state('');
  let revoking = $state<string | null>(null);
  let identifier = $state('');

  const dateTime = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

  async function loadDevices(): Promise<void> {
    devicesError = '';
    try {
      devices = await listDevices(session.api);
    } catch (err) {
      devicesError = describeError(err);
    }
  }

  async function revoke(id: string): Promise<void> {
    try {
      await revokeDevice(session.api, id);
      revoking = null;
      await loadDevices();
    } catch (err) {
      devicesError = describeError(err);
    }
  }

  const deviceId = $derived(session.journal?.deviceId ?? '');
  // Modifiable, et remis au nom enregistré quand celui-ci change.
  let deviceName = $derived(data?.deviceNames.get(deviceId) ?? '');

  async function renameDevice(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const name = deviceName.trim();
    if (session.journal === null || name === '' || name.length > 60) return;
    await session.journal.put('device_name', deviceId, { deviceId, name });
    session.touched();
  }

  onMount(() => {
    void loadDevices();
    void getMeta(session.db, 'account').then((a) => (identifier = a?.identifier ?? ''));
  });

  // Conflits hors des jours (réglages, champs, filtres, noms d'appareils).
  const LABELS: Record<string, string> = {
    settings: 'Réglages',
    field: 'Champ',
    filter: 'Filtre enregistré',
    device_name: "Nom d'appareil",
  };
  const otherConflicts = $derived(
    (data?.conflicts ?? []).filter((c) => c.type !== 'cell' && c.type !== 'conflict_resolution'),
  );

  function describe(c: ConflictVersion): string {
    if (c.payload === null) return 'supprimé';
    const p = c.payload as Record<string, unknown>;
    if (typeof p['label'] === 'string') return p['label'];
    if (typeof p['name'] === 'string') return p['name'];
    return 'autre version';
  }

  async function keepConflict(c: ConflictVersion): Promise<void> {
    await session.journal?.resolveConflict(c);
    session.touched();
  }

  async function takeConflict(c: ConflictVersion): Promise<void> {
    const journal = session.journal;
    if (journal === null) return;
    await journal.putMany([
      { type: c.type, id: c.id, payload: c.payload } as Parameters<
        typeof journal.putMany
      >[0][number],
    ]);
    await keepConflict(c);
  }

  // Mot de passe.
  let current = $state('');
  let next = $state('');
  let confirmation = $state('');
  let totp = $state('');
  let revokeOthers = $state(true);
  let verdict = $state<PasswordVerdict | null>(null);
  let passwordError = $state('');
  let passwordDone = $state(false);
  let busy = $state(false);

  $effect(() => {
    const pw = next;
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

  async function submitPassword(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    passwordDone = false;
    if (!verdict?.ok) return;
    if (next !== confirmation) {
      passwordError = 'La confirmation ne correspond pas.';
      return;
    }
    busy = true;
    passwordError = '';
    try {
      await changePassword(session.api, session.db, await loadArgon2id(), {
        current,
        next,
        totp: totp.trim(),
        revokeOtherDevices: revokeOthers,
      });
      current = next = confirmation = totp = '';
      passwordDone = true;
      if (revokeOthers) await loadDevices();
    } catch (err) {
      passwordError = describeError(err);
    } finally {
      busy = false;
    }
  }

  // Clé de récupération.
  let recoveryPassword = $state('');
  let recoveryTotp = $state('');
  let recoveryKey = $state('');
  let recoveryError = $state('');

  async function submitRecovery(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = true;
    recoveryError = '';
    try {
      recoveryKey = await regenerateRecovery(session.api, session.db, await loadArgon2id(), {
        password: recoveryPassword,
        totp: recoveryTotp.trim(),
      });
      recoveryPassword = recoveryTotp = '';
    } catch (err) {
      recoveryError = describeError(err);
    } finally {
      busy = false;
    }
  }

  // Déconnexion : efface tout ce que l'appareil garde ; avertit si des saisies n'ont pas été
  // envoyées.
  let leaving = $state(false);
  let signOutError = $state('');

  async function signOut(): Promise<void> {
    signOutError = '';
    try {
      await session.signOut();
    } catch (err) {
      signOutError = describeError(err);
    }
  }
</script>

<svelte:head>
  <title>Réglages · journal_</title>
</svelte:head>

{#if settings !== undefined}
  <div class="narrow page">
    <h1 class="t-title">Réglages</h1>

    <section aria-labelledby="look-title">
      <h2 class="t-label" id="look-title">Apparence</h2>
      <div class="choices" role="radiogroup" aria-labelledby="look-title">
        {#each THEMES as [value, label] (value)}
          <button
            class="choice"
            type="button"
            role="radio"
            aria-checked={settings.theme === value}
            onclick={() => save({ theme: value })}
          >
            {label}
          </button>
        {/each}
      </div>
    </section>

    <section aria-labelledby="day-title">
      <h2 class="t-label" id="day-title">Journée</h2>
      <label class="field">
        <span class="t-body">Avant cette heure, j'écris encore la veille.</span>
        <input
          class="t-mono time"
          type="time"
          value={settings.rollover}
          onchange={(e) => setRollover(e.currentTarget.value)}
        />
      </label>
    </section>

    <section aria-labelledby="lock-title">
      <h2 class="t-label" id="lock-title">Verrouillage</h2>
      <label class="field">
        <span class="t-body">
          Après ce délai sans activité, le mot de passe rouvre le journal. « Jamais » garde la clé
          sur l'appareil.
        </span>
        <select
          value={settings.lockAfterMinutes === null ? '' : String(settings.lockAfterMinutes)}
          onchange={(e) =>
            save({
              lockAfterMinutes: e.currentTarget.value === '' ? null : Number(e.currentTarget.value),
            })}
        >
          {#each LOCKS as [value, label] (label)}
            <option value={value === null ? '' : String(value)}>{label}</option>
          {/each}
        </select>
      </label>
    </section>

    <section aria-labelledby="devices-title">
      <h2 class="t-label" id="devices-title">Appareils</h2>
      <form class="inline" onsubmit={renameDevice}>
        <label class="field">
          <span class="t-label">Nom de cet appareil</span>
          <input type="text" maxlength="60" bind:value={deviceName} required />
        </label>
        <button class="link-mono" type="submit">Renommer</button>
      </form>
      {#if devices !== null}
        <ul class="rows">
          {#each devices as d (d.id)}
            <li class="device">
              <div>
                <p class="t-ui">
                  {data?.deviceNames.get(d.id) ?? 'Appareil sans nom'}
                  {#if d.current}<span class="t-label"> · cet appareil</span>{/if}
                </p>
                <p class="t-label">
                  {d.transport === 'bearer' ? 'Application' : 'Navigateur'} · vu le {dateTime.format(
                    d.lastUsedAt,
                  )}
                </p>
              </div>
              {#if !d.current}
                {#if revoking === d.id}
                  <div class="actions">
                    <button class="cta" type="button" onclick={() => revoke(d.id)}>
                      Révoquer
                    </button>
                    <button class="link-mono" type="button" onclick={() => (revoking = null)}>
                      Annuler
                    </button>
                  </div>
                {:else}
                  <button class="link-mono" type="button" onclick={() => (revoking = d.id)}>
                    Révoquer…
                  </button>
                {/if}
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if devicesError}
        <p class="error" role="alert">{devicesError}</p>
        <button class="link-mono" type="button" onclick={loadDevices}>Réessayer</button>
      {/if}
    </section>

    <section aria-labelledby="storage-title">
      <h2 class="t-label" id="storage-title">Stockage</h2>
      <p class="t-body">
        {session.persisted === true
          ? "Stockage protégé : le navigateur ne l'efface pas pour faire de la place."
          : "Stockage non protégé : le navigateur peut l'effacer s'il manque de place. Synchroniser souvent."}
      </p>
      <p class="t-mono state">
        {session.sync.pending === 0
          ? 'Tout est envoyé.'
          : `${plural(session.sync.pending, 'modification attend', 'modifications attendent')} l'envoi.`}
      </p>
      {#if (data?.unreadable ?? 0) > 0}
        <p class="error">
          {plural(data?.unreadable ?? 0, 'enregistrement illisible', 'enregistrements illisibles')}
          : altérés, ou chiffrés avec une clé inconnue.
        </p>
      {/if}
    </section>

    {#if otherConflicts.length > 0}
      <section aria-labelledby="conflicts-title">
        <h2 class="t-label" id="conflicts-title">
          {plural(otherConflicts.length, 'version en conflit', 'versions en conflit')}
        </h2>
        <ul class="rows">
          {#each otherConflicts as c (c.key)}
            <li class="device">
              <p class="t-ui">
                {LABELS[c.type]} : {describe(c)}
                <span class="t-label">
                  · de {data?.deviceNames.get(c.deviceId) ?? 'un autre appareil'}
                </span>
              </p>
              <div class="actions">
                <button class="link-mono" type="button" onclick={() => keepConflict(c)}>
                  Garder l'actuelle
                </button>
                <button class="link-mono" type="button" onclick={() => takeConflict(c)}>
                  Prendre l'écartée
                </button>
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <section aria-labelledby="password-title">
      <h2 class="t-label" id="password-title">Mot de passe</h2>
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
        <label class="field">
          <span class="t-label">Mot de passe actuel</span>
          <input type="password" bind:value={current} required autocomplete="current-password" />
        </label>
        <div class="field">
          <label class="t-label" for="next-password">Nouveau mot de passe</label>
          <input
            id="next-password"
            type="password"
            bind:value={next}
            required
            autocomplete="new-password"
            aria-describedby="next-hint"
          />
          <span class="hint" id="next-hint" aria-live="polite">
            {verdict?.message ?? '12 caractères minimum'}
          </span>
        </div>
        <label class="field">
          <span class="t-label">Confirmation</span>
          <input type="password" bind:value={confirmation} required autocomplete="new-password" />
        </label>
        <label class="field">
          <span class="t-label">Code à 6 chiffres</span>
          <input
            class="t-mono"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
            bind:value={totp}
            required
          />
        </label>
        <label class="check">
          <input type="checkbox" bind:checked={revokeOthers} />
          <span>Déconnecter les autres appareils</span>
        </label>
        {#if passwordError}<p class="error" role="alert">{passwordError}</p>{/if}
        {#if passwordDone}<p class="notice" role="status">Mot de passe changé.</p>{/if}
        <button class="cta" type="submit" disabled={busy || !verdict?.ok}>
          {busy ? 'Chiffrement…' : 'Changer le mot de passe'}
        </button>
      </form>
    </section>

    <section aria-labelledby="recovery-title">
      <h2 class="t-label" id="recovery-title">Clé de récupération</h2>
      {#if recoveryKey === ''}
        <p class="t-body">Une nouvelle clé remplace l'ancienne, qui ne rouvre plus rien.</p>
        <form class="form" onsubmit={submitRecovery}>
          <label class="field">
            <span class="t-label">Mot de passe</span>
            <input
              type="password"
              bind:value={recoveryPassword}
              required
              autocomplete="current-password"
            />
          </label>
          <label class="field">
            <span class="t-label">Code à 6 chiffres</span>
            <input
              class="t-mono"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              bind:value={recoveryTotp}
              required
            />
          </label>
          {#if recoveryError}<p class="error" role="alert">{recoveryError}</p>{/if}
          <button class="cta" type="submit" disabled={busy}>Générer une nouvelle clé</button>
        </form>
      {:else}
        <p class="t-body">
          La noter sur papier ou dans un gestionnaire de mots de passe : elle ne s'affiche plus
          jamais.
        </p>
        <p class="key t-mono" data-testid="recovery-key">{recoveryKey}</p>
        <Qr text={recoveryKey} label="Clé de récupération en QR code" />
        <button class="cta" type="button" onclick={() => (recoveryKey = '')}>Je l'ai notée</button>
      {/if}
    </section>

    <section aria-labelledby="signout-title">
      <h2 class="t-label" id="signout-title">Déconnexion</h2>
      <p class="t-body">Efface le journal de cet appareil ; il reste sur le serveur, chiffré.</p>
      {#if leaving}
        <div class="notice confirm" role="alert">
          {#if session.sync.pending > 0}
            <p>
              {plural(
                session.sync.pending,
                "modification n'est pas encore envoyée",
                'modifications ne sont pas encore envoyées',
              )}
              : elles seront perdues.
            </p>
          {:else}
            <p>Tout est envoyé : rien ne sera perdu.</p>
          {/if}
          <div class="actions">
            <button class="cta" type="button" onclick={signOut}>Se déconnecter</button>
            <button class="link-mono" type="button" onclick={() => (leaving = false)}>
              Annuler
            </button>
          </div>
        </div>
      {:else}
        <button class="link-mono start" type="button" onclick={() => (leaving = true)}>
          Se déconnecter…
        </button>
      {/if}
      {#if signOutError}<p class="error" role="alert">{signOutError}</p>{/if}
    </section>

    <footer class="signature t-label">Eliott Roussille @aust-1</footer>
  </div>
{/if}

<style>
  .page {
    display: grid;
    gap: 44px;
  }
  section,
  .form {
    display: grid;
    gap: 14px;
  }
  .form > .cta,
  section > .cta {
    justify-self: start;
  }
  .time {
    width: auto;
    justify-self: start;
    min-height: 48px;
    padding: 10px 14px;
    border: 0;
    background: var(--er-surface);
    color: var(--er-ink);
    font-size: 17px;
  }
  .inline {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 16px;
  }
  .device {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
  }
  .device p + p {
    margin-top: 4px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 20px;
  }
  .state {
    font-size: 14px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    font: 400 15px / 1.4 var(--font-text);
  }
  .check input {
    width: 22px;
    height: 22px;
    accent-color: var(--er-signal);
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
  .confirm {
    display: grid;
    gap: 12px;
  }
  .start {
    justify-self: start;
  }
  .signature {
    padding-top: 24px;
    border-top: 1.5px solid var(--er-surface);
  }
</style>
