# ADR 0001 : architecture

- Statut : accepté (2026-12-07)
- Date : 2026-12-07
- Portée : stack, stockage, protocole de synchronisation, authentification, jeton côté web
- Liée à : [ADR 0002, chiffrement](0002-chiffrement.md)

## Contexte

Application personnelle de suivi de vie, mono-utilisateur, utilisable sur le web (PWA) et en
application Android (Capacitor), **entièrement hors connexion**, avec le VPS comme source de
vérité et une copie complète sur chaque appareil. Le serveur ne doit rien pouvoir lire (ADR
0002). L'app est une unité du dépôt `aust-1/vps-strasbourg-opt` et en respecte le contrat
(`docs/add-a-service.md`, vérifié par `scripts/check.sh`).

## Décision

### Monorepo pnpm

```plaintext
apps/web        SvelteKit (Svelte 5, runes), adapter-static en mode SPA (fallback index.html),
                service worker SvelteKit natif ($service-worker) + manifeste PWA.
                Ce même build est embarqué tel quel dans Capacitor.
apps/mobile     projet Capacitor (android/ construit ; ios/ généré mais jamais construit).
apps/server     Hono sur @hono/node-server, SQLite (better-sqlite3, WAL), Drizzle + migrations
                versionnées (drizzle-kit generate, fichiers SQL commités, appliquées au démarrage).
                Sert aussi le build statique de apps/web : un conteneur, une route.
packages/core   logique pure sans I/O, partagée client/serveur : schémas zod, types, HLC,
                fusion, registre des types de champs, moteur de filtres et de tri, CSV,
                bascule du jour, enveloppes et dérivations (WebCrypto standard).
```

Alignements sur les dépôts existants : `packageManager: pnpm@11.24.0`, `engines.node >=22`,
`.npmrc` `engine-strict=true`, Prettier (`singleQuote`, `printWidth: 100`, `trailingComma: all`,
`prettier-plugin-svelte`), ESLint plat (`typescript-eslint` + `eslint-plugin-svelte` +
`eslint-config-prettier`, `consistent-type-imports` repris de bourse-tracker),
`tsconfig.base.json` strict + `noUncheckedIndexedAccess` + `noImplicitOverride` +
`noFallthroughCasesInSwitch`, `.editorconfig` et `.gitattributes` (`eol=lf`) repris tels quels.

**Pourquoi un seul conteneur Node plutôt que Caddy interne + API (modèle du portfolio)** : les
en-têtes de sécurité sont posés par un middleware Hono et testés comme dans
`security-headers.test.ts` du portfolio ; un second processus n'apporterait qu'une surface en
plus. Le Caddy partagé du VPS fait TLS et compression.

**Pourquoi le service worker natif de SvelteKit plutôt que `vite-plugin-pwa`** : une dépendance
de moins, contrôle total du cache (précache du build versionné, aucune réponse d'API mise en
cache : les données vivent dans IndexedDB, jamais dans le Cache Storage).

**`core` et la crypto** : `core` ne fait aucune I/O. Il utilise la globale `crypto` standard
(WebCrypto, identique dans le navigateur, la WebView et Node ≥ 22) : l'injecter n'apportait
rien, les tests Vitest tournant déjà sous Node sans simuler le navigateur, sur des vecteurs
connus. Une règle ESLint (`no-restricted-globals`) y interdit les globales d'entrée/sortie
(`document`, `fetch`, `indexedDB`, `localStorage`, `process`…). Argon2id (WASM, environ
800 Kio) reste injecté (type `Argon2idFn`) et exposé à part sous `@journal/core/argon2id`,
pour n'être chargé qu'au déverrouillage.

### Stockage

**Client** : IndexedDB via Dexie, identique en web et dans la WebView. Tables :

| Table       | Contenu                                                                               |
| ----------- | ------------------------------------------------------------------------------------- |
| `records`   | enveloppes chiffrées telles que synchronisées (`id`, `type`, `hlc`, `deleted`, `env`) |
| `outbox`    | changements locaux non confirmés (`change_id`, `id`, `base_hlc`, enveloppe)           |
| `conflicts` | versions perdantes reçues du serveur, chiffrées                                       |
| `meta`      | curseur, `device_id`, état HLC, compte (sel, paramètres, `data_key` enveloppée)       |
| `keys`      | `data_key` en `CryptoKey` non extractible (si le verrouillage local est désactivé)    |

Les données au repos restent chiffrées ; elles sont déchiffrées en mémoire au déverrouillage
dans un index (Svelte `$state`) sur lequel tournent filtres, tri, coloration, recherche et
export. Une écriture locale met à jour `records` **et** `outbox` dans la même transaction
Dexie. `navigator.storage.persist()` est demandé au premier déverrouillage, son état est
affiché dans les réglages.

**Serveur** : SQLite en WAL dans le volume nommé `data` monté sur `/data`, seul chemin
inscriptible hors `tmpfs`. `scripts/backup.sh --stop` du dépôt opt le sauvegarde de façon
cohérente sans rien ajouter côté app.

| Table             | Contenu (en clair : uniquement des métadonnées)                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `account`         | identifiant, sel, paramètres Argon2id versionnés, `auth_key` re-hachée, `data_key` enveloppée ×2, secret TOTP |
| `devices`         | `id`, SHA-256 du jeton, transport (cookie ou Bearer), création, dernière utilisation, révocation              |
| `invites`         | SHA-256 du jeton d'initialisation, expiration, date d'utilisation                                             |
| `records`         | `id` opaque (PK), `type`, `hlc`, `base_hlc`, `device_id`, `deleted`, `seq` (unique, croissant), enveloppe     |
| `conflicts`       | enveloppes perdantes : `record_id`, `type`, `hlc`, `device_id`, `deleted`, `seq`, enveloppe                   |
| `applied_changes` | `change_id` (PK), `seq` attribué, date : idempotence de `/api/sync`                                           |
| `auth_attempts`   | clé (HMAC de l'identifiant ou de l'IP), compteur, prochaine tentative autorisée                               |
| `recovery_tokens` | SHA-256 du jeton de récupération, expiration (10 min), date d'utilisation                                     |
| `counters`        | compteur du `seq`, partagé par `records` et `conflicts`                                                       |

### Horloge et fusion

- **HLC** sérialisée en chaîne triable lexicographiquement :
  `<millis, 13 chiffres>-<compteur, 4 hex>-<device_id>` (le `device_id` départage deux
  horloges identiques, l'ordre est donc total).
- **Dernier écrivain gagne à la cellule** : une cellule = un couple `(date, field_id)` = un
  enregistrement. Définitions de champs, filtres et réglages sont aussi un enregistrement
  chacun.
- Le serveur refuse une HLC plus de 5 min en avance sur son horloge (une horloge d'appareil
  très en avance gagnerait sinon toutes les fusions pendant des mois) ; le client recale son
  HLC sur celle du serveur reçue à chaque synchro.
- Toute la logique (HLC, comparaison, application d'un lot, tombstones, détection de conflit)
  est dans `core`, utilisée à l'identique par le serveur et le client.

### Protocole de synchronisation

`POST /api/sync`, corps validé par zod, limité à 2 Mio et à 500 changements. Le JSON de
l'API est en camelCase, comme les types de `core` (les colonnes SQL restent en snake_case) :

```jsonc
// requête
{ "cursor": 1234, "changes": [
  { "changeId": "uuid", "id": "opaque", "type": "cell", "hlc": "...", "baseHlc": "..." | null,
    "deleted": false, "env": { "v": 1, "kid": 1, "nonce": "b64url", "ct": "b64url" } }
] }
// réponse ; chaque élément porte "kind": "record" | "conflict" et son "seq"
{ "applied": ["changeId", ...], "changes": [ /* records + conflicts de seq > cursor */ ],
  "cursor": 1300, "hasMore": false, "serverHlc": "..." }
```

Un appareil n'écrit que sous sa propre horloge : la `device_id` contenue dans `hlc` doit être
celle de l'appareil authentifié (403 sinon). Une HLC trop en avance fait refuser toute la
requête (409 `clock_drift`, avec `serverHlc` pour se recaler).

Côté serveur, en une transaction SQLite par requête :

1. `change_id` déjà dans `applied_changes` : ignoré, considéré appliqué (idempotence).
2. Sinon, comparaison avec la ligne existante :
   - pas de ligne, ou `hlc` entrant > `hlc` stocké : remplacement, nouveau `seq` ;
   - `hlc` entrant ≤ `hlc` stocké : rejeté, l'entrant part dans `conflicts` ;
   - remplacement alors que `base_hlc` ≠ `hlc` stocké (modification concurrente) : l'ancienne
     version part dans `conflicts`.
3. Réponse : tout ce dont `seq` > `cursor`, par pages de 500, avec `has_more`.

Le serveur détecte donc les conflits **sans rien lire** : il compare des HLC. C'est le client
qui, après déchiffrement, décide : pour le journal, il signale « 1 version en conflit » et
propose la fusion manuelle ; pour les autres types, la version perdante est simplement
écartée (la fusion se résout en écrivant une nouvelle version et en marquant le conflit traité,
lui-même un changement synchronisé). Une version perdante n'est donc jamais perdue.

Déclencheurs côté client : retour du réseau (`online`), retour au premier plan
(`visibilitychange`, `App.resume` sous Capacitor), 2 s après la dernière saisie, toutes les
5 min ; une seule synchro à la fois, reprise avec attente exponentielle en cas d'échec.

### Authentification

Détail cryptographique dans l'ADR 0002. Côté protocole :

1. **Initialisation** : `docker compose exec journal node dist/cli.js create-invite` affiche un
   jeton de 256 bits valable 30 min, stocké haché. La première ouverture de l'app le consomme
   via `POST /api/auth/setup` (sel, paramètres Argon2id, `auth_key`, `data_key` enveloppée par
   le mot de passe et par la clé de récupération, secret TOTP confirmé par un premier code).
   Dès qu'un compte existe, `setup` répond 404 quel que soit le jeton.
2. **Prélogin** : `POST /api/auth/prelogin { identifiant }` renvoie sel et paramètres. Pour un
   identifiant inconnu, sel = `HMAC(PRELOGIN_SECRET, identifiant)` et paramètres courants :
   réponse déterministe, impossible à distinguer d'un compte réel.
3. **Connexion** : `POST /api/auth/login { identifiant, auth_key, totp }`. `auth_key` vérifiée
   par `@node-rs/argon2`, TOTP (fenêtre ±1, code déjà utilisé refusé), puis émission d'un jeton
   d'appareil de 256 bits, stocké en SHA-256. Le nom de l'appareil est un enregistrement
   chiffré `device_name` synchronisé : le serveur ne le connaît pas.
4. **Débit** sur `/api/auth/*` : 5 échecs par identifiant ou par IP, puis délai doublé à chaque
   échec (plafond 1 h), compteurs dans SQLite (survivent à un redémarrage). L'IP réelle vient
   de `X-Forwarded-For` posé par le Caddy partagé, seule source de confiance sur le réseau
   `proxy`.
5. **Appareils** : liste, dernière utilisation, révocation (le jeton cesse immédiatement d'être
   accepté). Révoquer l'appareil courant équivaut à une déconnexion.
6. **Ré-authentification** : changer le mot de passe ou la clé de récupération exige à nouveau
   `auth_key` et un code TOTP, sous la même limitation de débit (compteur par appareil et par
   IP).
7. **CSRF** : toute requête qui modifie exige l'en-tête `X-Journal: 1`, qu'un autre site ne peut
   poser qu'après un pré-vol CORS, qui lui est refusé.
8. **TOTP** : RFC 6238 (SHA-1, 6 chiffres, 30 s), une vingtaine de lignes testées contre les
   vecteurs de la RFC plutôt qu'une dépendance. `auth_key` est re-hachée sous sa forme base64url
   canonique (validée), seule entrée que `verify` de `@node-rs/argon2` accepte (UTF-8).
9. **Pilote SQLite** : `better-sqlite3` 12.11, dernière version publiée avec des binaires
   précompilés pour Node 22 (Windows et Alpine/musl) : aucune chaîne de compilation C++ en CI ni
   dans l'image.

### Jeton d'appareil côté web : le compromis

| Option                                               | XSS : vol du jeton | XSS : usage dans la page | CSRF                                                        |
| ---------------------------------------------------- | ------------------ | ------------------------ | ----------------------------------------------------------- |
| `Authorization: Bearer`, jeton dans IndexedDB        | oui                | oui                      | non                                                         |
| Cookie `__Host-` `HttpOnly; Secure; SameSite=Strict` | **non**            | oui                      | bloqué par `SameSite=Strict` + en-tête `X-Journal: 1` exigé |

**Choix retenu** : cookie `__Host-journal` sur le web, `Authorization: Bearer` sous
Capacitor (jeton dans le stockage sécurisé natif). Un XSS ne peut alors pas exfiltrer le
jeton pour s'en servir ailleurs et plus tard ; dans la page, il pourrait de toute façon
utiliser la `data_key` (non extractible mais utilisable). La vraie barrière contre le XSS
reste la CSP : `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'` + empreintes
SvelteKit (WebAssembly d'Argon2id, sans `eval` JavaScript), aucun script inline, aucune
ressource externe, `connect-src 'self'`, `frame-ancestors 'none'`, `base-uri 'none'`,
`object-src 'none'`. `require-trusted-types-for 'script'`, essayé au lot 5a, n'est pas posé :
Svelte a sa politique, mais SvelteKit et l'enregistrement du service worker affectent des
chaînes brutes, ce qui exigerait des politiques permissives sans gain réel. Le serveur accepte les deux modes ; un jeton
Bearer n'est jamais accepté sous forme de cookie et inversement.

### Origines

- Web : même origine que l'API, aucun en-tête CORS.
- Capacitor : la WebView sert l'app depuis `https://localhost` (Android) et
  `capacitor://localhost` (iOS) ; l'API (`https://journal.eliott-roussille.fr`) répond avec
  `Access-Control-Allow-Origin` exactement égal à l'une de ces deux origines, sans
  `Allow-Credentials` (Bearer uniquement), et refuse le cookie depuis ces origines.

### Conteneur

Image multi-étapes `node:22-alpine`, utilisateur non root, `read_only: true`, `tmpfs: /tmp`,
`cap_drop: [ALL]`, `no-new-privileges`, volume nommé `data` sur `/data`, healthcheck
`GET /api/health` (qui exécute `SELECT 1` sur SQLite), `x-logging` comme les autres apps.
Journaux : méthode, route (sans paramètres de requête), statut, durée ; jamais de corps,
d'identifiant d'enregistrement ni d'en-tête d'autorisation.

## Conséquences

- Un seul processus à surveiller et sauvegarder ; restauration = volume `data` + `.env`.
- Le serveur ne fait aucun traitement métier : filtres, tri et export sont 100 % côté client.
  Le coût est un déchiffrement complet au déverrouillage (quelques milliers d'enregistrements
  par an : négligeable).
- Le format des enveloppes et le protocole sont figés dès le lot 3 ; une évolution passera par
  `v` (enveloppe) et un champ `protocol` à ajouter dans `/api/sync` si nécessaire.

## Options écartées

- **CRDT texte (Yjs, Automerge) pour le journal** : fusion automatique, mais historique
  volumineux, opaque une fois chiffré, et dépendance lourde. Le dernier écrivain gagne avec
  conservation de la version perdante couvre le cas réel (un seul utilisateur, rarement deux
  appareils hors ligne le même jour).
- **PouchDB / CouchDB, RxDB, ElectricSQL** : imposent leur protocole et voient les documents ;
  incompatibles avec des enveloppes opaques sans contorsions.
- **SQLite WASM côté client** : plus puissant que Dexie, mais OPFS est inégal dans les WebView
  Android et rien ici n'exige du SQL côté client.
- **Caddy interne au conteneur** (comme le portfolio) : voir plus haut.
