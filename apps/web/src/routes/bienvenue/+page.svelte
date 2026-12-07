<script lang="ts">
  import { resolve } from '$app/paths';
  import Monogram from '#lib/components/Monogram.svelte';
</script>

<svelte:head>
  <title>journal_</title>
</svelte:head>

<main class="container welcome">
  <Monogram />
  <h1 class="t-section">Un jour,<br />une page.</h1>
  <p class="t-lead">
    Journal personnel chiffré sur cet appareil avant tout envoi. Le serveur ne garde que des données
    illisibles ; tout fonctionne hors connexion.
  </p>
  <nav class="actions" aria-label="Commencer">
    <a class="cta" href={resolve('/connexion')}>Se connecter</a>
    <a class="link-mono" href={resolve('/creer')}>Créer le compte avec une invitation</a>
  </nav>
</main>

<style>
  .welcome {
    display: grid;
    align-content: center;
    gap: 32px;
    min-height: 100dvh;
    padding-block: 48px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 16px 24px;
  }
</style>
