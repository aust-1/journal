import { defineConfig } from 'drizzle-kit';

// `pnpm --filter @journal/server db:generate` après une modification du schéma : écrit une
// migration SQL versionnée dans `drizzle/`, appliquée au démarrage du serveur.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
