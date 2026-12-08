import { expect, type Page } from '@playwright/test';
import { freshCode, loadAccount } from './support.ts';

// Outils des parcours : connexion au compte créé par compte.test.ts, état de la synchro.

/** Connecte un nouvel appareil (contexte de navigateur neuf) au compte de l'e2e. */
export async function signIn(page: Page): Promise<void> {
  const account = loadAccount();
  await page.goto('/connexion');
  await page.getByLabel('Identifiant').fill(account.identifier);
  await page.getByLabel('Mot de passe').fill(account.password);
  await page.getByLabel("Code de l'application d'authentification").fill(await freshCode());
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page).toHaveURL('/', { timeout: 30_000 });
}

/** Indicateur de synchro (le seul `data-phase` de la page). */
export const syncState = (page: Page) => page.locator('[data-phase]');

export async function synced(page: Page): Promise<void> {
  await expect(syncState(page)).toContainText('synchronisé ·', { timeout: 20_000 });
  await expect(syncState(page)).not.toContainText('en attente');
}

/** Retour en ligne : le navigateur de test n'émet pas toujours l'événement. */
export async function goOnline(page: Page): Promise<void> {
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
}
