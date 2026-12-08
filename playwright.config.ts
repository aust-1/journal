import { defineConfig, devices } from '@playwright/test';

// Teste le build de apps/web servi par le vrai serveur (tests/e2e/server.ts), sur une base
// jetable. Lancer `pnpm build` avant `pnpm e2e`.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? 'github' : 'list',
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure' },
  // Les tests partagent un seul compte, sur un seul serveur.
  workers: 1,
  projects: [
    // compte.test.ts crée le seul compte du serveur ; les parcours s'y connectent ensuite.
    {
      name: 'compte',
      testMatch: /(accueil|compte).test.ts$/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'parcours',
      testMatch: /parcours.test.ts$/,
      dependencies: ['compte'],
      use: { ...devices['Desktop Chrome'] },
    },
    // Le build tel que l'embarque l'application Capacitor (tests/e2e/native.ts).
    {
      name: 'mobile',
      testMatch: /mobile.test.ts$/,
      dependencies: ['compte'],
      use: {
        ...devices['Galaxy S24'],
        baseURL: 'https://localhost',
        // WebView Android : « ; wv) » dans l'agent utilisateur.
        userAgent:
          'Mozilla/5.0 (Linux; Android 16; SM-S947B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36',
      },
    },
  ],
  webServer: {
    command: 'node tests/e2e/server.ts',
    url: 'http://localhost:4173/api/health',
    // Toujours un serveur neuf : base vide, build à jour.
    reuseExistingServer: false,
  },
});
