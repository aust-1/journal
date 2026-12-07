import { defineConfig } from 'vitest/config';

// Couche de données du client (src/lib/data), testée sous Node contre le vrai serveur Hono en
// mémoire et une IndexedDB simulée : aucun navigateur, aucune requête réseau.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['fake-indexeddb/auto'],
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/lib/data/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/lib/data/testing.ts'],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
