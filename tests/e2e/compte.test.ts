import { expect, type Page, test } from '@playwright/test';
import { totpStep } from '../../apps/server/src/security/totp.ts';
import { createInvite, freshCode, saveAccount, totp } from './support.ts';

// Parcours de bout en bout sur le vrai serveur : création du compte sur un premier appareil,
// saisie synchronisée, connexion d'un second appareil qui retrouve tout, hors connexion compris.

// Argon2id aux paramètres de production : quelques secondes par dérivation.
test.describe.configure({ mode: 'serial', timeout: 90_000 });

const IDENTIFIER = 'e2e';
const PASSWORD = 'cheval agrafe batterie correcte';
const TEXT = 'Première page, écrite sur le premier appareil.';
let totpSecret = '';

async function synced(page: Page): Promise<void> {
  await expect(page.getByRole('status')).toContainText('synchronisé ·', { timeout: 15_000 });
}

test('crée le compte avec une invitation, et écrit la page du jour', async ({ page }) => {
  // Aucune erreur sur tout le parcours (CSP comprise), hors le 401 voulu du mauvais code TOTP.
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('status of 401')) errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/bienvenue');
  await page.getByRole('link', { name: 'Créer le compte avec une invitation' }).click();

  await page.getByLabel('Invitation').fill(createInvite());
  await page.getByLabel('Identifiant').fill(IDENTIFIER);
  await page.getByRole('button', { name: 'Continuer' }).click();

  await page.getByLabel('Mot de passe').fill('trop court');
  await expect(page.getByText('12 caractères minimum')).toBeVisible();
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByLabel('Confirmation').fill(PASSWORD);
  await expect(page.getByText('solide')).toBeVisible();
  await page.getByRole('button', { name: 'Continuer' }).click();

  const key = (await page.getByTestId('recovery-key').textContent({ timeout: 30_000 })) ?? '';
  const groups = key.trim().split('-');
  expect(groups).toHaveLength(14);
  await page.getByRole('button', { name: "Je l'ai notée" }).click();
  const asked = page.getByRole('textbox', { name: /Groupe \d+/ });
  await expect(asked).toHaveCount(3);
  for (const input of await asked.all()) {
    const label = await input.evaluate((el) => el.closest('label')?.textContent ?? '');
    const n = Number(/Groupe (\d+)/.exec(label)?.[1]);
    await input.fill(groups[n - 1] ?? '');
  }
  await page.getByRole('button', { name: 'Vérifier' }).click();

  totpSecret = ((await page.getByTestId('totp-secret').textContent()) ?? '').replace(/\s/g, '');
  await page.getByRole('textbox', { name: 'Code' }).fill('000000');
  await page.getByRole('button', { name: 'Créer le compte' }).click();
  await expect(page.getByRole('alert')).toHaveText('Identifiant, mot de passe ou code incorrect.');
  const step = totpStep(Date.now());
  await page.getByRole('textbox', { name: 'Code' }).fill(totp(totpSecret));
  await page.getByRole('button', { name: 'Créer le compte' }).click();

  await expect(page).toHaveURL('/');
  saveAccount({ identifier: IDENTIFIER, password: PASSWORD, totpSecret, lastStep: step });
  await page.getByRole('textbox', { name: 'Journal' }).fill(TEXT);
  await page.getByRole('textbox', { name: 'Journal' }).blur();
  await synced(page);
  await expect(page.getByRole('status')).not.toContainText('en attente');
  expect(errors).toEqual([]);
});

test('un second appareil se connecte et retrouve la page, déchiffrée', async ({ page }) => {
  await page.goto('/connexion');
  await page.getByLabel('Identifiant').fill(IDENTIFIER.toUpperCase());
  await page.getByLabel('Mot de passe').fill('pas le bon mot de passe');
  await page.getByLabel("Code de l'application d'authentification").fill(totp(totpSecret, 1));
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('alert')).toHaveText('Identifiant, mot de passe ou code incorrect.');

  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByLabel("Code de l'application d'authentification").fill(await freshCode());
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('textbox', { name: 'Journal' })).toHaveValue(TEXT, {
    timeout: 15_000,
  });
  await synced(page);

  // Rechargement : les clés gardées (verrouillage désactivé) rouvrent sans mot de passe, et la
  // page reste lisible hors connexion, servie par le service worker.
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Journal' })).toHaveValue(TEXT);
  await page.context().setOffline(true);
  await page.getByRole('textbox', { name: 'Journal' }).fill(`${TEXT} Suite hors connexion.`);
  await page.getByRole('textbox', { name: 'Journal' }).blur();
  await expect(page.getByRole('status')).toContainText('hors connexion', { timeout: 15_000 });
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await synced(page);
});
