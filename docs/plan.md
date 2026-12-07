# Plan de réalisation

Chaque lot se termine par une CI verte, des commits conventionnels en français et un court
résumé. Toute décision irréversible ou ambiguë (schéma, format de synchro) est soumise avant
d'être codée. Décisions de fond : [ADR 0001](adr/0001-architecture.md),
[ADR 0002](adr/0002-chiffrement.md).

## Lots

| Lot | Contenu                                                                                                                                                                                                                                                                                                                                                                                    | Livrable vérifiable                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| 0   | Lectures, ADR 0001 et 0002, ce plan, questions                                                                                                                                                                                                                                                                                                                                             | ce dossier `docs/`, validé                                                                       |
| 1   | Squelette : workspace pnpm, `apps/web` (SPA vide, CSP), `apps/server` (Hono, `/api/health`) ; `packages/core` et `apps/mobile` naissent aux lots 2 et 6 avec leur premier code (aucun paquet vide), TypeScript, ESLint, Prettier, Vitest, Playwright, `ci.yml` (format, lint, check, test, build), `add-to-project.yml`                                                                    | CI verte à vide                                                                                  |
| 2   | `core` en TDD, partie 1 : HLC, fusion, tombstones, registre des types de champs (`boolean`, `rating`, `short_text`, `number`, `select`, `long_text`), conversions sûres, bascule du jour (heure d'été et d'hiver)                                                                                                                                                                          | tests Vitest exhaustifs                                                                          |
| 3   | `core` en TDD, partie 2 : crypto (dérivations, enveloppes, données associées, bourrage, identifiants opaques), calibrage Argon2id ; filtres, tri (vides en dernier), CSV RFC 4180 avec protection contre l'injection, export / import JSON                                                                                                                                                 | vecteurs connus, refus d'enveloppes altérées ou déplacées                                        |
| 4   | `apps/server` : schéma Drizzle + migrations, `/api/health`, invitation (CLI), setup, prélogin, login + TOTP, débit et temporisation, appareils, `/api/sync` (idempotence, LWW, conflits, pagination), récupération, `reset-totp`, en-têtes de sécurité testés, journaux sans donnée personnelle                                                                                            | tests serveur (Vitest + requêtes Hono en mémoire)                                                |
| 5a  | `apps/web` socle : charte (`tokens.css` copié, polices `@fontsource`, grain, thème), Dexie, déverrouillage, moteur de synchro + indicateur, création du compte (clé de récupération, QR, TOTP), service worker                                                                                                                                                                             | création de compte et synchro de bout en bout en local                                           |
| 5b  | Écrans : saisie du jour → gestion des champs → calendrier (mois, année), filtres, coloration, vue liste → export CSV / JSON → réglages (appareils, persistance, verrouillage, déconnexion)                                                                                                                                                                                                 | e2e Playwright : parcours hors connexion, deux appareils en conflit, « le serveur ne voit rien » |
| 6   | `apps/mobile` : Capacitor Android, stockage sécurisé, icônes et écran de démarrage `ER_`, partage natif de l'export ; iOS généré non construit                                                                                                                                                                                                                                             | APK debug en artefact de CI (release si secrets de signature)                                    |
| 7   | `infra/Dockerfile`, `docker-compose.yml`, `Caddyfile`, `.env.example`, `deploy.yml` (copie exacte), README, `docs/runbook.md` (exploitation : invitation, `reset-totp`, sauvegarde et restauration, mise à jour, journaux, révocation d'appareils, perte du mot de passe ou du TOTP) ; vérification `scripts/check.sh` dans un clone temporaire d'opt ; PR sur `aust-1/vps-strasbourg-opt` | `check.sh` sans échec, runbook relu, PR ouverte                                                  |
| 8   | Vérification finale : toute la chaîne, conteneur derrière un Caddy de test, revue visuelle clair / sombre desktop / mobile contre le PDF, compte rendu et commandes VPS                                                                                                                                                                                                                    | compte rendu                                                                                     |

Le lot 5 de la consigne est découpé en 5a / 5b pour garder des lots livrables de taille
raisonnable ; l'ordre des écrans est celui demandé.

## Risques

| Risque                                                       | Effet                                            | Parade                                                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Argon2id WASM trop lent sur Android milieu de gamme          | déverrouillage > 1 s ou paramètres trop faibles  | calibrage mesuré au lot 3 ; paramètres versionnés, durcissables sans rechiffrement                                           |
| Éviction d'IndexedDB (navigateur, mode économie)             | perte des modifications non synchronisées        | `storage.persist()`, état affiché, synchro fréquente, avertissement si `outbox` ancienne                                     |
| CSP stricte vs SvelteKit en SPA + service worker             | scripts bloqués, ou dérogation `unsafe-inline`   | mode `hash` de SvelteKit (comme le portfolio), vérifié dès le lot 1 sur le build réel                                        |
| WebView Android : origine `https://localhost`, cookies, CORS | appels refusés                                   | Bearer sous Capacitor, CORS exact, test e2e sur le build Capacitor au lot 6                                                  |
| Build APK en CI (SDK Android, Java)                          | CI longue ou instable                            | job séparé, cache Gradle, déclenché sur `main` et sur les PR qui touchent `apps/mobile` ou `apps/web`                        |
| Minutes GitHub Actions si le dépôt reste privé               | quota de 2 000 min/mois vite atteint (e2e + APK) | dépôt public comme les autres apps (voir questions)                                                                          |
| Heure d'été / d'hiver et bascule du jour                     | saisie attribuée au mauvais jour                 | `core` calcule le jour local via `Intl` avec le fuseau de l'appareil passé explicitement, tests aux deux changements d'heure |
| Format d'enveloppe ou protocole figé trop tôt                | migration coûteuse                               | `v`, `kid` dès la v1 ; format soumis avant le lot 3                                                                          |
| Code web servi par le VPS (ADR 0002)                         | un VPS compromis lit tout dans le navigateur     | APK recommandé sur téléphone, service worker à mise à jour approuvée                                                         |
| Dépendances (supply chain)                                   | code malveillant dans l'origine                  | lockfile figé, `pnpm` `allowBuilds` explicite, aucune dépendance à l'exécution non justifiée                                 |

## Décisions de validation (2026-12-07)

1. Dépôt public, comme les autres apps.
2. Web : jeton d'appareil en cookie `__Host-` `HttpOnly` `SameSite=Strict` ; Capacitor : Bearer.
3. Limite « code web servi par le VPS » acceptée et documentée ; service worker mis à jour
   uniquement avec mon accord.
4. Verrouillage local par mot de passe, pas de PIN en v1.
5. Argon2id : `libsodium-wrappers-sumo`, calibré sur Samsung S26 avec marge (ADR 0002).
6. Commande `reset-totp` sur le serveur ; récupération = clé de récupération + TOTP.
7. Identifiant de connexion libre (pseudo), jamais l'adresse mail.
8. Jour local calculé dans le **fuseau de l'appareil** au moment de la saisie (pas Europe/Paris
   figé) ; la bascule du jour s'applique dans ce fuseau. Une cellule reste indexée par sa date
   `YYYY-MM-DD`, sans fuseau.
9. Mot de passe : 12 caractères minimum et score zxcvbn ≥ 3.
10. Charte : filets de séparation de lignes de 1,5 px autorisés dans les listes, jamais de cadre.
11. Coloration du calendrier par paliers d'aplats (5 niveaux), jamais de dégradé continu.
