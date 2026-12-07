import { expect, test } from '@playwright/test';

test("l'application démarre sans erreur de console ni violation de CSP", async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('journal_');
  expect(errors).toEqual([]);
});

test('une route inconnue est servie par la SPA, dont le routeur affiche une 404', async ({
  page,
}) => {
  await page.goto('/une/route/inconnue');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('404');
});
