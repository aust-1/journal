import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Points d'entrée (lecture de l'environnement, écoute, signaux) et banc d'essai.
      exclude: ['src/index.ts', 'src/cli.ts', 'src/test/**', 'src/**/*.test.ts'],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
