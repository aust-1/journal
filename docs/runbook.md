# Runbook : exploitation de journal

Commandes lancées sur le VPS, en root, depuis `/opt` (racine du dépôt opt) sauf mention
contraire. Le conteneur s'appelle `journal`, son volume `journal_data` (`/data/journal.db`).

Rappel du modèle (ADR 0002) : le serveur ne détient que des enveloppes chiffrées. **Aucune
commande serveur ne peut rouvrir les données** : sans mot de passe ni clé de récupération, elles
sont perdues, même avec un accès root et toutes les sauvegardes.

## Mise en route

```bash
scripts/update.sh                   # le sous-module apps/journal est déclaré dans opt
cp apps/journal/.env.example apps/journal/.env
nano apps/journal/.env              # PRELOGIN_SECRET=$(openssl rand -base64 48)
scripts/fix-perms.sh
scripts/app-deploy.sh journal       # build, healthcheck, route publiée
scripts/status.sh
```

Le DNS de `journal.eliott-roussille.fr` doit pointer vers le VPS avant le premier déploiement
(certificat). Puis la création du compte, ci-dessous.

## Invitation et création du compte

```bash
cd /opt/apps/journal
docker compose exec journal node apps/server/src/cli.ts create-invite
```

Le jeton est à usage unique et vaut 30 minutes ; seul son haché est gardé. Ouvrir le site,
**Créer le compte**, coller le jeton, choisir identifiant et mot de passe, recopier la clé de
récupération (l'app en fait retaper quelques groupes), enregistrer le secret TOTP. Une fois le compte créé,
`create-invite` refuse toute nouvelle invitation : il n'existe aucune route d'inscription.

## Mettre à jour

- **Serveur et web** : automatique après une CI verte sur `main` (workflow Déploiement). À la
  main : `sudo opt-deploy journal`. Les migrations SQLite s'appliquent au démarrage.
- **Navigateurs** : le service worker télécharge la nouvelle version mais ne l'active qu'avec
  mon accord (bandeau « Nouvelle version disponible. »).
- **Android** : installer l'APK de l'artefact `journal-apk` du dernier workflow CI. Le
  `versionCode` suit le numéro de run : Android accepte la mise à jour sans désinstaller, à
  condition que la signature soit la même (une debug ne remplace pas une release, et
  inversement).

## Journaux

```bash
cd /opt/apps/journal && docker compose logs -f --tail=100              # app (JSON, une ligne par requête)
docker compose -f /opt/proxy/docker-compose.yml logs caddy | grep journal   # accès, côté proxy
```

L'app journalise le motif de route (`/api/sync`, `static`), le statut et la durée, jamais l'URL
réelle, l'IP ni le contenu. Le journal d'accès du proxy est réduit (voir `Caddyfile`) à méthode,
chemin sans chaîne de requête, statut, durée et taille. Rotation : 3 × 10 Mo (`x-logging`).

## Sauvegarde et restauration

La base est sauvegardée avec les autres volumes par `scripts/backup.sh` du dépôt opt ; `--stop`
(celui du cron) arrête le conteneur pendant la copie, pour une base SQLite cohérente (le WAL est
reporté à l'arrêt).

```bash
scripts/backup.sh --stop
cd apps/journal && docker compose stop && cd /opt
scripts/restore.sh backups/opt-<horodatage>.tar.gz --only journal_data
scripts/app-deploy.sh journal
```

Après une restauration, le serveur peut être en retard sur les appareils : ceux-ci renvoient
leurs modifications plus récentes à la prochaine synchro (aucune version plus récente n'est
écrasée par une plus ancienne). Indépendamment du serveur, l'app propose un export JSON chiffré
(restaurable avec le mot de passe ou la clé de récupération) et un export CSV.

## Appareils

- **Révoquer un appareil** (perdu, vendu) : depuis un autre appareil, **Réglages → Appareils →
  Révoquer**. Son jeton cesse aussitôt d'être accepté ; ses données locales restent chiffrées
  sous le mot de passe.
- **Révoquer tous les autres** : **Réglages → Mot de passe**, case « Déconnecter les autres
  appareils ». Si un appareil révoqué a pu voir le mot de passe, le changer.
- **Plus aucun appareil connecté** : se reconnecter (mot de passe et TOTP), ou passer par la
  récupération ci-dessous, qui révoque tous les appareils.

## Perte du mot de passe

Depuis n'importe quel navigateur ou l'app : **Connexion → Mot de passe perdu ?** Identifiant,
clé de récupération, code TOTP et nouveau mot de passe rouvrent le journal. Tous les appareils
existants sont révoqués et devront se reconnecter avec le nouveau mot de passe. Aucune donnée
n'est rechiffrée.

Un appareil verrouillé dont on a oublié le mot de passe : **Se déconnecter de cet appareil**
(ses modifications non synchronisées sont perdues), puis la récupération.

Penser ensuite à **Réglages → Clé de récupération → Générer une nouvelle clé** si l'ancienne a
pu être exposée.

## Perte du TOTP (téléphone perdu ou réinitialisé)

```bash
cd /opt/apps/journal && docker compose exec journal node apps/server/src/cli.ts reset-totp
```

Affiche un nouveau secret et son URI `otpauth://` : l'ajouter dans l'application
d'authentification. L'ancien secret cesse aussitôt d'être accepté. L'accès root au VPS sert de
preuve d'identité ; le TOTP ne protège pas les données (chiffrées par le mot de passe), il
protège l'accès au serveur.

## Perte du mot de passe et de la clé de récupération

Les données sont perdues : personne, ni moi ni le serveur, ne peut les déchiffrer. Un appareil
encore ouvert (verrouillage désactivé, ou déverrouillé) peut seulement exporter ce qu'il a :
**Export → Export en clair**, puis recréer un compte et importer.

Recréer un compte : arrêter l'app, supprimer le volume, redéployer, puis l'invitation.

```bash
cd /opt/apps/journal && docker compose down && docker volume rm journal_data && cd /opt
scripts/app-deploy.sh journal
```

## Secret serveur

`PRELOGIN_SECRET` (`.env`) sert aux sels renvoyés pour un identifiant inconnu et aux clés des
compteurs de limitation de débit. Le changer ne casse rien (un identifiant inconnu reçoit un
autre sel, les compteurs repartent de zéro) : modifier `.env`, puis
`scripts/app-deploy.sh journal`.

## Signature de l'APK release

Une fois, sur un poste (jamais sur le serveur ni dans le dépôt) :

```bash
keytool -genkeypair -v -keystore journal.jks -alias journal -keyalg RSA -keysize 4096 \
  -validity 10000 -dname "CN=Eliott Roussille"
base64 -w0 journal.jks          # → secret ANDROID_KEYSTORE_BASE64
```

Secrets du dépôt journal : `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS` (`journal`), `ANDROID_KEY_PASSWORD`. Garder `journal.jks` et ses mots de
passe dans un gestionnaire de mots de passe : sans eux, aucune mise à jour de l'app installée
n'est possible (il faudrait désinstaller, donc perdre les données locales non synchronisées).

## Dépannage

| Symptôme                                                     | Cause et remède                                                                                          |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| conteneur non sain                                           | `docker compose logs` : `PRELOGIN_SECRET` absent ou trop court (32 caractères minimum), volume plein     |
| « Trop de tentatives » à la connexion                        | limitation de débit (temporisation progressive) : attendre le délai affiché                              |
| « Identifiant, mot de passe ou code incorrect » à répétition | horloge du téléphone décalée (TOTP) : la régler automatiquement ; sinon `reset-totp`                     |
| appareil « déconnecté · reconnexion requise »                | jeton révoqué (révocation, récupération, changement de mot de passe) : se reconnecter                    |
| l'APK n'atteint pas le serveur                               | DNS, certificat, ou origine refusée : seules `https://localhost` et `capacitor://localhost` sont admises |
