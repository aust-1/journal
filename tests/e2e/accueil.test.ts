import { expect, test } from '@playwright/test';

test("l'application démarre sans erreur de console ni violation de CSP", async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  await expect(page).toHaveURL('/bienvenue');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Un jour,une page.');
  expect(errors).toEqual([]);
});

test("sans compte sur cet appareil, toute route ramène à l'accueil", async ({ page }) => {
  await page.goto('/une/route/inconnue');
  await expect(page).toHaveURL('/bienvenue');
  await page.goto('/deverrouiller');
  await expect(page).toHaveURL('/bienvenue');
});

test("les fichiers absents répondent 404, l'API n'est pas servie par la SPA", async ({
  request,
}) => {
  expect((await request.get('/absent.js')).status()).toBe(404);
  expect((await request.get('/api/health')).headers()['content-type']).toContain('json');
});
