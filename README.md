# journal

Suivi de vie personnel, hors connexion, chiffré de bout en bout : web (PWA) et Android
(Capacitor), synchronisé avec mon VPS, qui ne voit que des enveloppes chiffrées. Servi sur
[journal.eliott-roussille.fr](https://journal.eliott-roussille.fr).

Monorepo pnpm :

| Dossier         | Rôle                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------- |
| `packages/core` | logique pure partagée : crypto, HLC et fusion, types de champs, filtres, tri, CSV, JSON   |
| `apps/server`   | API Hono + SQLite (Drizzle), sert aussi le build de `apps/web` : un seul conteneur        |
| `apps/web`      | SvelteKit (Svelte 5) en SPA, service worker, Dexie ; le même build est embarqué en mobile |
| `apps/mobile`   | projet Capacitor : Android construit en CI, iOS généré mais jamais construit              |

Décisions : [`docs/adr/0001-architecture.md`](docs/adr/0001-architecture.md),
[`docs/adr/0002-chiffrement.md`](docs/adr/0002-chiffrement.md). Exploitation :
[`docs/runbook.md`](docs/runbook.md).

## Commandes

Node ≥ 22.18 (Node exécute le TypeScript du serveur directement), pnpm via corepack.

```bash
pnpm install
pnpm format:check
pnpm lint
pnpm check        # tsc, svelte-check --fail-on-warnings
pnpm test         # Vitest, couverture 100 % exigée (core, serveur, logique du client)
pnpm build        # SPA dans apps/web/build
pnpm e2e          # Playwright : construire d'abord (pnpm build), Chromium installé
```

Développement, dans deux terminaux (Vite renvoie `/api` vers le serveur) :

```bash
PRELOGIN_SECRET=dev-seulement-0123456789abcdefghijklmnopqrstuv DATABASE_PATH=./dev.db \
  pnpm --filter @journal/server dev
pnpm --filter @journal/web dev
DATABASE_PATH=./dev.db pnpm --filter @journal/server cli create-invite   # invitation locale
```

## Application Android

Le CLI Capacitor 9 exige **Node 24**. Construire l'APK demande le JDK 21 et le SDK Android ;
la CI le fait à chaque push (artefact `journal-apk` du workflow CI).

```bash
pnpm build
pnpm --filter @journal/mobile exec cap sync android      # Node 24
cd apps/mobile/android && ./gradlew assembleDebug        # app/build/outputs/apk/debug/
pnpm --filter @journal/mobile assets                     # régénère icônes et écrans de démarrage
```

L'APK release est signée seulement si les secrets `ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` et `ANDROID_KEY_PASSWORD` existent (création
du keystore : runbook). L'app appelle `https://journal.eliott-roussille.fr` depuis l'origine
`https://localhost` de la WebView (CORS limité à cette origine, jeton Bearer gardé dans le
Keystore Android).

## Déploiement

Comme toutes les apps du VPS : après une CI verte sur `main`, le workflow **Déploiement** se
connecte au compte `gh-deploy` avec une clé bridée à `sudo opt-deploy journal`. Le serveur
avance le sous-module sur `origin/main`, reconstruit l'image (`infra/Dockerfile`) et attend le
healthcheck (`/api/health`, qui vérifie aussi SQLite). Mécanisme et mise en place :
`docs/ci-deploy.md` du dépôt opt. À la main, sur le serveur : `sudo opt-deploy journal`.

- `.env` (non versionné) : `PRELOGIN_SECRET`, voir `.env.example`.
- Secrets GitHub : `VPS_HOST`, `VPS_SSH_KEY` (clé dédiée, autorisée par
  `deploy-install.sh --key journal`), `VPS_KNOWN_HOSTS` ; `ADD_TO_PROJECT_PAT` pour
  `add-to-project.yml` ; secrets de signature Android, facultatifs.
- Conteneur en lecture seule, sans capacités, utilisateur `node`, volume `journal_data`
  (`/data/journal.db`) ; le Caddy partagé route `journal.eliott-roussille.fr` vers
  `journal:8080` et tient un journal d'accès sans chaîne de requête, sans IP ni en-têtes.

## Création du compte

Un seul compte, créé depuis le navigateur avec un jeton d'invitation à usage unique (30 min) :

```bash
cd /opt/apps/journal && docker compose exec journal node apps/server/src/cli.ts create-invite
```

Puis ouvrir le site, **Créer le compte**, coller le jeton. Recopier la clé de récupération :
avec le mot de passe, c'est la seule façon de rouvrir les données.

Sauvegarde, restauration, réinitialisation du TOTP, perte du mot de passe : voir le
[runbook](docs/runbook.md).
