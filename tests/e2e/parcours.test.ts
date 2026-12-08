import { readFileSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { goOnline, signIn, synced, syncState } from './account.ts';
import { DATABASE_PATH, LOG_PATH } from './support.ts';

// Parcours du lot 5b sur le compte de compte.test.ts (projet dont celui-ci dépend) : saisie et
// export hors connexion, conflit entre deux appareils, et ce que le serveur voit (rien). Un
// même appareil sert à tous les parcours : chaque connexion consomme un pas TOTP.

test.describe.configure({ mode: 'serial', timeout: 150_000 });

let page: Page;

async function device(browser: Browser): Promise<Page> {
  const p = await (await browser.newContext()).newPage();
  await signIn(p);
  await synced(p);
  return p;
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await device(browser);
});

test.afterAll(async () => {
  await page.context().close();
});

const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name }).click();

async function createField(page: Page, label: string, type: string): Promise<void> {
  await nav(page, 'Champs');
  await page.getByRole('textbox', { name: 'Nom' }).fill(label);
  await page.getByRole('radio', { name: type }).click();
  await page.getByRole('button', { name: 'Créer le champ' }).click();
  await expect(page.getByRole('list').getByText(label, { exact: true })).toBeVisible();
}

async function writeJournal(page: Page, text: string): Promise<void> {
  const journal = page.getByRole('textbox', { name: 'Journal' });
  await journal.fill(text);
  await journal.blur();
}

test('hors connexion : saisie, filtre, export CSV, puis synchro au retour', async () => {
  await createField(page, 'Sommeil', 'Note');
  await createField(page, 'Sport', 'Oui / non');
  await synced(page);

  await page.context().setOffline(true);
  await nav(page, 'Jour');
  await page.getByRole('group', { name: 'Sommeil' }).getByRole('button', { name: '4' }).click();
  await page.getByRole('group', { name: 'Sport' }).getByRole('button', { name: 'oui' }).click();
  await writeJournal(page, 'Bonne journée, écrite hors connexion.');
  await expect(syncState(page)).toContainText('hors connexion ·', { timeout: 15_000 });

  await page.getByRole('link', { name: 'Jour précédent' }).click();
  const sleep = page.getByRole('group', { name: 'Sommeil' });
  await expect(sleep.getByRole('button', { name: '4' })).toHaveAttribute('aria-pressed', 'false');
  await sleep.getByRole('button', { name: '2' }).click();
  await page.getByRole('group', { name: 'Sport' }).getByRole('button', { name: 'non' }).click();

  // Filtre « Sommeil ≥ 3 » dans la vue liste : un seul des deux jours.
  await nav(page, 'Calendrier');
  await page.getByRole('button', { name: 'Liste' }).click();
  await page.getByRole('button', { name: 'Filtrer' }).click();
  await page.getByRole('button', { name: 'Ajouter une condition' }).click();
  await page.getByRole('combobox', { name: 'Opérateur' }).selectOption('gte');
  await page.getByRole('textbox', { name: 'Valeur' }).fill('3');
  await expect(page.getByText('1 jour dans le filtre')).toBeVisible();
  await expect(page).toHaveURL(/[?&]f=all%7E[0-9a-f-]+%3Arating%3Agte%3A3$/);

  await nav(page, 'Export');
  await page.getByRole('radio', { name: 'Filtre du calendrier' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Télécharger le CSV/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^journal-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync(await download.path(), 'utf8');
  expect(csv.startsWith('﻿')).toBe(true);
  const lines = csv
    .slice(1)
    .split('\r\n')
    .filter((l) => l !== '');
  expect(lines[0]).toBe('date;sommeil;sport;journal');
  expect(lines).toHaveLength(2);
  expect(lines[1]).toMatch(/^\d{4}-\d{2}-\d{2};4;/);
  expect(lines[1]).toContain('Bonne journée, écrite hors connexion.');

  await goOnline(page);
  await synced(page);
});

test('deux appareils hors connexion sur le même jour : la version écartée est gardée', async ({
  browser,
}) => {
  await nav(page, 'Jour');
  const other = await device(browser);

  for (const p of [page, other]) await p.context().setOffline(true);
  await writeJournal(page, 'Version du premier appareil.');
  await writeJournal(other, 'Version du second appareil.');
  for (const p of [page, other]) {
    await expect(syncState(p)).toContainText('hors connexion ·', { timeout: 15_000 });
  }
  for (const p of [page, other, page]) {
    await goOnline(p);
    await synced(p);
  }

  // Chaque appareil voit la version écartée ; le premier les met bout à bout.
  for (const p of [page, other]) {
    await expect(p.getByText('1 version en conflit')).toBeVisible({ timeout: 15_000 });
  }
  await page.getByRole('button', { name: 'Ajouter à la suite' }).click();
  await expect(page.getByText('1 version en conflit')).toBeHidden();
  const merged = page.getByRole('textbox', { name: 'Journal' });
  await expect(merged).toHaveValue(/Version du premier appareil\./);
  await expect(merged).toHaveValue(/Version du second appareil\./);

  await synced(page);
  await goOnline(other);
  await synced(other);
  await expect(other.getByText('1 version en conflit')).toBeHidden();
  await expect(other.getByRole('textbox', { name: 'Journal' })).toHaveValue(
    await merged.inputValue(),
  );
  await other.context().close();
});

test('le serveur ne voit rien : ni libellé, ni valeur, ni texte, ni date', async () => {
  const LABEL = 'Etiquette-K7Q2';
  const VALUE = 'Valeur-P4M8';
  const TEXT = 'Journal-Z9X3';
  const DATE = '2031-05-17';

  await createField(page, LABEL, 'Texte court');
  await nav(page, 'Jour');
  await page.getByLabel('Aller au jour').fill(DATE);
  await expect(page).toHaveURL(`/?date=${DATE}`);
  const field = page.getByRole('group', { name: LABEL }).getByRole('textbox');
  await field.fill(VALUE);
  await field.blur();
  await writeJournal(page, TEXT);
  await synced(page);

  const server = ['', '-wal'].map((suffix) => {
    try {
      return readFileSync(`${DATABASE_PATH}${suffix}`).toString('latin1');
    } catch {
      return '';
    }
  });
  const logs = readFileSync(LOG_PATH, 'utf8');
  // La copie des journaux fonctionne : la synchro y figure, par son motif de route.
  expect(logs).toContain('"route":"/api/sync"');
  for (const seen of [...server, logs]) {
    for (const marker of [LABEL, VALUE, TEXT, DATE, DATE.replaceAll('-', '')]) {
      expect(seen).not.toContain(marker);
    }
  }
});
