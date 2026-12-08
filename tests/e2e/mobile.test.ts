import { expect, type Page, test } from '@playwright/test';
import { signIn, synced } from './account.ts';
import { asWebView } from './native.ts';

// Le build embarqué dans l'application Capacitor : servi depuis https://localhost, il appelle
// l'API sur son domaine (CORS), en Bearer, sans cookie ; clés et jeton vont dans le Keystore,
// l'export passe par le partage natif.

test.describe.configure({ timeout: 120_000 });

const native = (page: Page) => page.evaluate(() => window.__native);

test("se connecte en Bearer, garde ses clés dans le Keystore et partage l'export", async ({
  context,
  page,
}) => {
  await asWebView(context);
  // Aucune erreur, ni violation de CSP (l'API est sur une autre origine que la page).
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  await synced(page);

  // Ni cookie de session, ni jeton visible ailleurs que dans le Keystore.
  expect(await context.cookies()).toEqual([]);
  let log = await native(page);
  expect(log.splashHidden).toBe(true);
  expect(Object.keys(log.keystore).sort()).toEqual(['journal.data-key', 'journal.device-token']);

  const journal = page.getByRole('textbox', { name: 'Journal' });
  await journal.fill('Écrit depuis le téléphone.');
  await journal.blur();
  await synced(page);

  // Relancement : le Keystore rouvre le journal sans mot de passe, le jeton resynchronise.
  await page.reload();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('textbox', { name: 'Journal' })).toHaveValue(
    'Écrit depuis le téléphone.',
  );
  await synced(page);

  // Retour au premier plan (événement natif « resume ») : la synchro repart.
  await page.evaluate(() => {
    window.__native.emit('pause');
    window.__native.emit('resume');
  });
  await synced(page);

  await page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('link', { name: 'Réglages' })
    .click();
  await expect(page.getByText('Application · Android').first()).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('link', { name: 'Export' })
    .click();
  await page.getByRole('button', { name: /^Partager le CSV/ }).click();
  await expect.poll(async () => (await native(page)).shares.length).toBe(1);
  log = await native(page);
  const shared = log.shares[0]!;
  expect(shared.title).toMatch(/^journal-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(log.files[shared.files[0]!]).toContain('Écrit depuis le téléphone.');

  // Déconnexion : révoque l'appareil et vide le Keystore.
  await page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('link', { name: 'Réglages' })
    .click();
  await page.getByRole('button', { name: 'Se déconnecter…' }).click();
  await page.getByRole('button', { name: 'Se déconnecter', exact: true }).click();
  await expect(page).toHaveURL(/\/bienvenue$/);
  expect((await native(page)).keystore).toEqual({});
  expect(errors).toEqual([]);
});
