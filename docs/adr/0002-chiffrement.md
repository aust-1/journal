# ADR 0002 : chiffrement de bout en bout

- Statut : accepté (2026-12-07)
- Date : 2026-12-07
- Modèle de référence : Bitwarden (clé maître dérivée côté client, clé de données enveloppée)
- Liée à : [ADR 0001, architecture](0001-architecture.md)

## Objectif

Le serveur, ses sauvegardes et quiconque compromet le VPS ne doivent rien pouvoir lire : ni
valeurs, ni journal, ni libellés ou options des champs, ni filtres, ni réglages, ni noms
d'appareils. Le serveur ne stocke et ne fusionne que des enveloppes opaques et leurs
métadonnées de synchronisation.

## Modèle de menace

| Adversaire                                                 | Capacité                                                 | Résultat attendu                                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vol d'une sauvegarde (`backup.sh` : volume + `.env`)       | lit SQLite et le `.env`                                  | ne lit aucune donnée ; peut attaquer le mot de passe hors ligne (voir « Force du mot de passe »)                                                                                                                                                      |
| VPS compromis, **passif** (lecture)                        | lit la base, les journaux, le trafic déchiffré par Caddy | idem, plus les métadonnées de synchro en temps réel                                                                                                                                                                                                   |
| VPS compromis, **actif** (modifie la base et les réponses) | rejoue, retient, supprime, permute des enveloppes        | ne peut ni lire, ni forger, ni déplacer une enveloppe (données associées) ; **peut** retenir ou rejouer des versions anciennes (limite, voir plus bas)                                                                                                |
| VPS compromis, **actif, sert le code web**                 | remplace le JavaScript de la PWA                         | **peut tout lire au prochain déverrouillage dans le navigateur.** Limite structurelle de tout coffre web servi par le même serveur (Bitwarden compris). L'APK n'est pas concerné : son code est embarqué et signé. Voir « Code servi par le serveur » |
| Réseau                                                     | écoute, modifie                                          | TLS (Caddy, HSTS) ; et de toute façon que des enveloppes                                                                                                                                                                                              |
| Appareil perdu ou volé, verrouillé                         | accès au disque                                          | enveloppes chiffrées ; clé absente si le verrouillage local est actif                                                                                                                                                                                 |
| Appareil perdu ou volé, non verrouillé                     | accès au disque                                          | clé présente (non extractible sur le web, Keystore sous Android) : données lisibles via l'app. Le verrouillage local existe pour ce cas                                                                                                               |
| XSS / dépendance compromise                                | exécute du code dans l'origine                           | peut utiliser la clé dans la page ; ne peut pas l'extraire. Barrière : CSP stricte, aucune ressource tierce, dépendances épinglées                                                                                                                    |

Hors périmètre : appareil compromis (logiciel espion, root), contrainte physique.

## Primitives et bibliothèques

| Usage                            | Primitive                            | Implémentation                                                      |
| -------------------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| Dérivation du mot de passe       | Argon2id                             | `libsodium-wrappers-sumo` (`crypto_pwhash`, `ALG_ARGON2ID13`), WASM |
| Dérivation de sous-clés          | HKDF-SHA-256                         | WebCrypto                                                           |
| Chiffrement, enveloppement       | AES-256-GCM, nonce aléatoire 96 bits | WebCrypto                                                           |
| Identifiants opaques             | HMAC-SHA-256                         | WebCrypto                                                           |
| Aléa                             | `crypto.getRandomValues`             | WebCrypto                                                           |
| Re-hachage serveur de `auth_key` | Argon2id                             | `@node-rs/argon2`                                                   |
| TOTP (serveur)                   | RFC 6238, SHA-1, 6 chiffres, 30 s    | `otpauth`                                                           |

**Pourquoi libsodium pour Argon2id** : c'est la seule implémentation WASM qui soit à la fois
maintenue et issue d'un projet audité (libsodium, audit de 2017 ; l'implémentation d'Argon2 y
est la référence portée). Écartées : `argon2-browser` (plus maintenu depuis 2021),
`hash-wasm` (maintenu, jamais audité), `@noble/hashes/argon2` (audité pour d'autres
primitives que celle-ci, et JavaScript pur 3 à 5 fois plus lent : il faudrait affaiblir les
paramètres pour tenir 1 s). Coût : environ 800 Kio de WASM, chargé uniquement aux écrans de
déverrouillage, création et changement de mot de passe (import dynamique, précaché par le
service worker pour le hors connexion). libsodium ne sert **qu'à** Argon2id : tout le reste
passe par WebCrypto.

## Hiérarchie des clés

```plaintext
mot de passe ──Argon2id(sel 16 o, m, t, p)──▶ master_key (32 o, jamais stockée)
                                                ├─ HKDF(info "journal/v1/auth") ─▶ auth_key ─▶ serveur (re-haché Argon2id)
                                                └─ HKDF(info "journal/v1/wrap") ─▶ wrap_key ─┐
clé de récupération (32 o aléatoires) ──────────┬─ HKDF(info "journal/v1/recovery-wrap") ─▶ ─┤ enveloppent
                                                └─ HKDF(info "journal/v1/recovery-auth") ─▶ recovery_auth_key ─▶ serveur (re-haché)
                                                                                              ▼
data_key (32 o aléatoires, créée une fois) ──┬─ HKDF(info "journal/v1/enc") ─▶ enc_key  (AES-256-GCM des enregistrements)
                                             └─ HKDF(info "journal/v1/ids") ─▶ id_key   (HMAC des identifiants de cellule)
```

- HKDF : sel vide (les entrées sont déjà uniformes), `info` distinct par usage, préfixé du nom
  de l'app et d'une version pour la séparation de domaines.
- **Écart par rapport à la consigne** : `data_key` n'est jamais utilisée directement comme clé
  AES ; `enc_key` et `id_key` en sont deux dérivations. Utiliser la même clé à la fois comme
  clé AES et comme entrée d'HKDF est une réutilisation entre primitives, à éviter même sans
  attaque connue.
- Paramètres Argon2id stockés avec le compte et versionnés :
  `{ "alg": "argon2id", "v": 1, "m_kib": 65536, "t": 3, "p": 1 }` à titre de départ.
  Calibrage au lot 3 : objectif ≤ 1 s sur un Android milieu de gamme. Mesure réelle sur mon
  Samsung S26 (haut de gamme) : cible ≤ 0,4 s sur celui-ci pour garder la marge d'un
  appareil milieu de gamme environ deux fois plus lent ; `p = 1` car le WASM de
  libsodium est mono-fil. Durcir les paramètres = re-dériver à la prochaine connexion et
  ré-envelopper `data_key`, sans toucher aux données.
- **Clé de récupération** : 32 octets, affichée une seule fois en Base32 Crockford par groupes
  de 4 (ex. `7K2Q-…`, 52 caractères) et en QR. L'écran exige de la recopier (vérification de
  trois groupes tirés au hasard) avant de continuer, et dit clairement que perdre le mot de
  passe **et** la clé de récupération rend les données irrécupérables. Pas d'Argon2id : son
  entropie (256 bits) rend une dérivation lente inutile.

### Enveloppement de `data_key`

`wrapped = AES-256-GCM(clé, nonce, data_key, AD = "journal/v1/wrap/<password|recovery>")`.
Le serveur stocke les deux enveloppes ; il ne peut en ouvrir aucune.

### Changement de mot de passe

Connecté, re-saisie de l'ancien mot de passe + TOTP ; le client dérive la nouvelle
`master_key` (nouveau sel), ré-enveloppe `data_key`, envoie nouveaux sel, paramètres,
`auth_key` et enveloppe. Aucune donnée n'est rechiffrée. Option : révoquer les autres
appareils. Les autres appareils récupèrent le nouvel enveloppement à leur prochaine synchro
(leur déverrouillage hors ligne accepte l'ancien mot de passe jusque-là).

### Récupération

En deux temps, soumis à la même limitation de débit que la connexion :

1. `POST /api/auth/recover/start { identifiant, recovery_auth_key, totp }` : le serveur
   vérifie `recovery_auth_key` (re-hachée Argon2id comme `auth_key`) et le TOTP, puis renvoie
   l'enveloppe « recovery » et un jeton de récupération à usage unique valable 10 min.
2. Le client ouvre `data_key`, je choisis un nouveau mot de passe, puis
   `POST /api/auth/recover/finish { jeton, sel, paramètres, auth_key, enveloppe « password » }`
   remplace l'enveloppe « password » et révoque tous les appareils.

TOTP perdu en plus du mot de passe : `docker compose exec journal node dist/cli.js reset-totp`
sur le serveur (accès root au VPS = preuve d'identité suffisante pour un compte unique).
Régénérer la clé de
récupération (connecté, mot de passe + TOTP) remplace l'enveloppe « recovery » et
`recovery_auth_key`.

## Enveloppe d'un enregistrement

```jsonc
{ "v": 1, "kid": 1, "nonce": "<12 o, base64url>", "ct": "<chiffré + tag 16 o, base64url>" }
```

- `v` : version du format ; `kid` : génération de `data_key` (rotation).
- **Données associées** (authentifiées, non chiffrées), encodage canonique avec longueurs
  préfixées pour exclure toute ambiguïté de concaténation :
  `"journal/rec" ‖ v ‖ kid ‖ type ‖ id ‖ hlc ‖ deleted ‖ device_id`.
  La consigne demande type + identifiant + version ; j'ajoute `hlc`, `deleted` et `device_id`.
  Sans eux, le serveur pourrait attacher une enveloppe ancienne à une HLC récente (elle
  gagnerait toutes les fusions) ou basculer le drapeau de suppression d'un enregistrement.
- **Tombstones** : une suppression porte elle aussi une enveloppe (contenu vide, bourré). Le
  serveur ne peut donc pas fabriquer une suppression.
- **Contenu** : JSON de l'enregistrement, puis bourrage à un palier : 256 o, puis puissances de
  2 jusqu'à 16 Kio, puis multiples de 16 Kio. Le bourrage s'applique à **tous** les types,
  pas seulement au journal, pour qu'une cellule booléenne et un journal court soient
  indiscernables.
- Nonce aléatoire de 96 bits : avec moins de 2^32 chiffrements par clé (des millions
  d'années à ce rythme), le risque de collision est négligeable.

## Identifiants opaques

| Enregistrement                        | Identifiant                                                            |
| ------------------------------------- | ---------------------------------------------------------------------- |
| cellule `(date, champ)`               | `base64url(HMAC(id_key, "cell" ‖ date ‖ field_id))` tronqué à 128 bits |
| définition de champ                   | UUID v4 aléatoire                                                      |
| filtre enregistré                     | UUID v4 aléatoire                                                      |
| réglages                              | `base64url(HMAC(id_key, "settings"))` tronqué à 128 bits               |
| résolution de conflit, nom d'appareil | UUID v4 aléatoire                                                      |

**Écart par rapport à la consigne** : la section « modèle de données » demande des UUID v7
pour les définitions de champs ; un UUID v7 révèle sa date de création au serveur. J'utilise
des UUID v4 (la section chiffrement de la consigne demande d'ailleurs des UUID aléatoires).
L'ordre des champs vient de `position`, chiffrée, pas de l'identifiant.

## Sur l'appareil

- **Web** : au déverrouillage, `data_key` est importée en clé HKDF non extractible, d'où sont
  dérivées `enc_key` (AES-GCM) et `id_key` (HMAC), elles aussi non extractibles. Si le
  verrouillage local est désactivé, ces deux `CryptoKey` sont conservées dans IndexedDB
  (clonage structuré, toujours non extractibles) : l'app s'ouvre sans mot de passe.
- **Capacitor (Android)** : si le verrouillage local est désactivé, les octets de `data_key`
  sont conservés dans le stockage sécurisé natif (plugin `capacitor-secure-storage-plugin` :
  valeurs chiffrées par une clé AES du Keystore Android), puis importés en non extractible au
  lancement. Le jeton d'appareil (Bearer) y est aussi, jamais dans IndexedDB. Le Keystore ne
  range que des chaînes : contrairement au web, les octets de `data_key` restent en mémoire
  tant que le journal est ouvert, pour être réenregistrés si le réglage change ; ils sont
  effacés au verrouillage. `@aparajita/capacitor-secure-storage`, envisagé d'abord, n'existe
  pas pour Capacitor 9. Sauvegarde cloud et transfert d'appareil à appareil sont désactivés
  (`allowBackup="false"`, `data_extraction_rules.xml`).
- **Verrouillage local** (option, délai d'inactivité réglable) : les clés ne sont plus
  persistées ; seules l'enveloppe « password » et les paramètres sont gardés localement, et
  le déverrouillage hors ligne redemande le **mot de passe** (Argon2id, ~1 s). Un code court
  (PIN) seul ne protège rien face à qui a copié le disque (10^6 essais hors ligne) : il n'est
  pas proposé en v1. Un déverrouillage biométrique adossé au Keystore pourrait le remplacer
  plus tard.
- Données au repos : les enveloppes telles que synchronisées. L'index déchiffré n'existe
  qu'en mémoire et est effacé au verrouillage.

## Ce qui fuit, et pourquoi c'est assumé

| Fuite                                                       | Pourquoi                                                                                         | Atténuation                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Nombre d'enregistrements par type                           | `type` est en clair (nécessaire aux données associées et au client pour router le déchiffrement) | aucune en v1 ; nombre de champs ≈ déductible                                        |
| Tailles, au palier près                                     | un chiffré a la taille de son clair                                                              | bourrage par paliers sur tous les types                                             |
| Horodatages de synchro et HLC (ms)                          | nécessaires à la fusion                                                                          | aucune : saisir le jour même révèle _quand_ j'écris, pas _quoi_ ni _pour quel jour_ |
| Nombre d'appareils, leurs `device_id`, dernière utilisation | révocation                                                                                       | noms d'appareils chiffrés                                                           |
| IP de connexion                                             | réseau ; limitation de débit                                                                     | haché dans `auth_attempts` ; journaux sans IP                                       |
| Identifiant de connexion, secret TOTP                       | le serveur doit vérifier le second facteur                                                       | identifiant libre (pas forcément l'adresse mail)                                    |
| Qu'une cellule a été modifiée en concurrence                | détection des conflits                                                                           | aucune                                                                              |

## Limites face à un serveur actif

- **Retenue et rejeu** : le serveur peut ne pas transmettre une mise à jour, ou renvoyer une
  version plus ancienne (authentique). Un appareil qui connaît déjà une HLC plus récente pour
  cet identifiant la garde (le client ne régresse jamais) ; un appareil neuf ne peut pas le
  détecter. Une protection complète (journal signé, arbre de Merkle) dépasse la v1.
- **Code servi par le serveur** : décrit dans le modèle de menace. Atténuations proposées :
  service worker qui ne s'auto-met à jour qu'avec mon accord (bannière « nouvelle version »,
  pas de `skipWaiting` automatique), et usage de l'APK de préférence sur téléphone. Elles
  réduisent la fenêtre, elles ne la ferment pas.

## Force du mot de passe

Qui vole la base peut tester des mots de passe contre l'enveloppe « password » au coût d'un
Argon2id client par essai. Création et changement exigent au moins 12 caractères et un score
`zxcvbn` ≥ 3 (`@zxcvbn-ts/core`, chargé à la demande, hors connexion).

## Exports

- **JSON chiffré** : compte (sel, paramètres, deux enveloppes de `data_key`) + toutes les
  enveloppes. Restaurable sur un compte neuf avec le mot de passe ou la clé de récupération.
- **JSON en clair** et **CSV** : produits en mémoire, jamais écrits ailleurs que dans le
  fichier demandé ; avertissement explicite avant le JSON en clair.

## Rotation de `data_key` (format prêt, commande hors v1)

Nouvelle `data_key` → nouveau `kid`, nouvelles `enc_key` et `id_key`. Les identifiants de
cellule changent (ils dérivent de `id_key`) : la commande « rechiffrer tout » écrit chaque
enregistrement sous son nouvel identifiant et une tombstone sous l'ancien, puis ré-enveloppe
la nouvelle clé. Les clients acceptent plusieurs `kid` pendant la transition. Rien dans le
format v1 n'empêche cette opération.

## Tests exigés (lot 3, `packages/core`)

- Vecteurs connus : HKDF-SHA-256 (RFC 5869, cas 1 à 3), HMAC-SHA-256 (RFC 4231), Argon2id
  (RFC 9106, vecteur de référence) par @noble/hashes, et libsodium identique à @noble/hashes.
- Aller-retour d'enveloppe pour chaque type ; paliers de bourrage.
- Refus : tag altéré, nonce altéré, enveloppe déplacée sur un autre `id`, une autre `hlc`, un
  autre `type`, `deleted` basculé, `kid` inconnu.
- Changement de mot de passe sans perte ; récupération par la clé de récupération ; refus
  d'un mauvais mot de passe et d'une mauvaise clé de récupération.
- Déterminisme et séparation des identifiants de cellule (même date, champs différents, et
  inversement).
