import { defineConfig } from 'vitest/config';

// Logique du client (src/lib), testée sous Node contre le vrai serveur Hono en
// mémoire et une IndexedDB simulée : aucun navigateur, aucune requête réseau.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['fake-indexeddb/auto'],
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      // Logique sans interface ; l'état Svelte (*.svelte.ts), les écrans et les liaisons au
      // navigateur et à Capacitor (platform/) relèvent de l'e2e.
      include: ['src/lib/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.svelte.ts',
        'src/lib/data/testing.ts',
        'src/lib/platform/**',
      ],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
