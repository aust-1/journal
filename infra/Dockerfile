# Un seul conteneur : l'API Hono (Node, SQLite) qui sert aussi le build statique de apps/web.
# Node exécute directement le TypeScript du serveur et de packages/core (suppression des types,
# Node >= 22.18) : aucune étape de compilation côté serveur.

# Étape 1 : build du SPA (SvelteKit, adapter-static).
FROM node:22-alpine AS web
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY apps/mobile/package.json apps/mobile/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile --ignore-scripts
# Les tsconfig des paquets étendent celui de la racine (lu par Vite pour transformer le TS).
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY apps/web apps/web
RUN pnpm --filter @journal/web exec svelte-kit sync && pnpm --filter @journal/web build

# Étape 2 : dépendances de production du serveur seul (better-sqlite3 compilé pour musl si
# aucun binaire précompilé ne convient : outils de compilation ici, jamais dans l'image finale).
FROM node:22-alpine AS server
WORKDIR /app
RUN corepack enable && apk add --no-cache python3 make g++
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY apps/mobile/package.json apps/mobile/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile --prod --filter '@journal/server...'
COPY packages/core/src packages/core/src
COPY apps/server/src apps/server/src
COPY apps/server/drizzle apps/server/drizzle
# Les tests n'ont rien à faire en production.
RUN rm -rf apps/server/src/test && find apps packages -name '*.test.ts' -delete

# Étape 3 : exécution, sans privilèges ni outils de build. /data : volume SQLite.
FROM node:22-alpine
WORKDIR /app
COPY --from=server /app /app
COPY --from=web /app/apps/web/build /app/apps/web/build
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production \
  PORT=8080 \
  DATABASE_PATH=/data/journal.db \
  STATIC_DIR=/app/apps/web/build
USER node
EXPOSE 8080
VOLUME /data
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8080/api/health > /dev/null || exit 1
CMD ["node", "apps/server/src/index.ts"]
