# Déployer l'API CorrigeIA

Ce guide met l'API en production sur un serveur Linux, avec Docker et HTTPS automatique. Pour l'application mobile, voir `corrigeia_app/DEPLOIEMENT.md`.

## Vue d'ensemble

Tout tourne sur un seul serveur, dans cinq conteneurs Docker :

```
Téléphone ──HTTPS──▶ Caddy ──▶ api  (API + correction en arrière-plan)
                       │        ├──▶ postgres  (données)
                       │        ├──▶ redis     (file des copies à corriger)
                       └──HTTPS──▶ storage     (photos, compatible S3)
                                api ──HTTPS──▶ API Claude (Anthropic)
```

- **Caddy** obtient et renouvelle seul les certificats HTTPS (Let's Encrypt).
- Seul Caddy est ouvert sur Internet. La base, Redis et l'API restent sur le réseau interne de Docker.
- Le téléphone envoie les photos à l'API. Il les relit directement depuis le stockage par des liens temporaires signés : c'est pourquoi le stockage a sa propre adresse publique.

## 1. Ce qu'il faut avant de commencer

| Élément | Détail |
|---|---|
| Un serveur (VPS) | Ubuntu 24.04, 2 vCPU, 4 Go de RAM et 40 Go de disque pour démarrer. L'image de l'API pèse environ 700 Mo ; les photos occupent ensuite l'essentiel du disque. |
| Un nom de domaine | Deux entrées DNS de type A vers l'adresse IP du serveur, par exemple `api.votre-domaine.sn` et `stockage.votre-domaine.sn`. |
| Une clé API Claude | Console Anthropic, page des clés API. Utilisez une clé dédiée à la production, différente de celle de développement. |
| Un canal d'envoi des codes de connexion | Au moins un parmi : SMS Orange, WhatsApp (Meta) ou e-mail (SMTP). En production, l'affichage des codes dans les journaux (`console`) est refusé au démarrage. Sans canal configuré, personne ne peut se connecter. |
| Le code de l'API | Dans un dépôt Git privé (GitHub, GitLab…), que le serveur peut cloner. |

**Données personnelles.** L'application stocke des copies d'élèves mineurs et les envoie à Anthropic pour la correction. Avant l'ouverture au public, faites la déclaration auprès de la CDP (loi 2008-12). Choisissez l'emplacement du serveur en connaissance de cause : ce choix fait partie de la déclaration.

## 2. Préparer le serveur

Connecté en SSH avec un utilisateur qui a les droits `sudo` :

```bash
# Docker et Docker Compose (script officiel)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # puis se déconnecter et se reconnecter

# Pare-feu : SSH et web uniquement
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443
sudo ufw enable
```

Docker contourne `ufw` pour les ports qu'il publie. C'est pourquoi seul Caddy publie des ports dans le fichier ci-dessous.

## 3. Récupérer le code

```bash
git clone <adresse-de-votre-dépôt> corrigeia-api
cd corrigeia-api
```

Le dépôt fournit le `Dockerfile` et le `.dockerignore`. Le `.dockerignore` empêche le `.env` de développement d'entrer dans l'image.

## 4. Créer les trois fichiers de production

Ces fichiers restent **sur le serveur, dans le dossier `corrigeia-api`**. Ne les mettez jamais dans Git : ils contiennent les secrets.

### 4.1 `.env.production`

Générez chaque secret avec `openssl rand -hex 32` : ce sont 64 caractères sans symbole, utilisables tels quels dans une adresse.

```ini
NODE_ENV=production
PORT=3000
LOG_LEVEL=info
CORS_ORIGINS=

# Le même mot de passe aux deux endroits.
POSTGRES_PASSWORD=<secret 1>
DATABASE_URL=postgres://corrigeia:<secret 1>@postgres:5432/corrigeia

JWT_ACCESS_SECRET=<secret 2>
OTP_SECRET=<secret 3>
JWT_ACCESS_TTL_SECONDS=900
REFRESH_TOKEN_TTL_DAYS=30
OTP_TTL_SECONDS=300
OTP_MAX_ATTEMPTS=5

# Au moins un canal réel ; les autres à disabled.
OTP_SMS=disabled
OTP_WHATSAPP=disabled
OTP_EMAIL=smtp
SMTP_URL=smtps://utilisateur:motdepasse@smtp.fournisseur.com:465
MAIL_FROM=CorrigeIA <no-reply@votre-domaine.sn>
# OTP_SMS=orange       → ORANGE_SMS_AUTHORIZATION, ORANGE_SMS_SENDER_ADDRESS
# OTP_WHATSAPP=meta    → WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN

REDIS_URL=redis://redis:6379

S3_ENDPOINT=http://storage:9000
S3_PUBLIC_ENDPOINT=https://stockage.votre-domaine.sn
S3_REGION=us-east-1
S3_BUCKET=corrigeia-pages
S3_ACCESS_KEY_ID=corrigeia
S3_SECRET_ACCESS_KEY=<secret 4>

AI_PROVIDER=anthropic
ANTHROPIC_API_KEY=<clé de production>
AI_EXTRACTION_MODEL=claude-sonnet-5-5
AI_GRADING_MODEL=claude-haiku-5-5
AI_ESCALATION_MODEL=claude-sonnet-5-5
AI_CONCURRENCY=4
```

Protégez le fichier : `chmod 600 .env.production`. La liste complète des variables est dans `.env.example`. L'API vérifie la configuration au démarrage et refuse de démarrer si une valeur manque, en disant laquelle.

### 4.2 `compose.prod.yml`

```yaml
services:
  api:
    build: .
    image: corrigeia-api
    restart: unless-stopped
    env_file: .env.production
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_started
      storage:
        condition: service_started

  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: corrigeia
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: corrigeia
    volumes:
      - postgres-data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U corrigeia -d corrigeia']
      interval: 5s
      timeout: 5s
      retries: 10

  redis:
    image: redis:8-alpine
    restart: unless-stopped
    command: ['redis-server', '--appendonly', 'yes', '--maxmemory-policy', 'noeviction']
    volumes:
      - redis-data:/data

  storage:
    image: rustfs/rustfs:1.0.7
    restart: unless-stopped
    environment:
      RUSTFS_ACCESS_KEY: ${S3_ACCESS_KEY_ID}
      RUSTFS_SECRET_KEY: ${S3_SECRET_ACCESS_KEY}
      RUSTFS_VOLUMES: /data
      RUSTFS_ADDRESS: ':9000'
    volumes:
      - storage-data:/data

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    ports:
      - '80:80'
      - '443:443'
      - '443:443/udp'
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config
    depends_on:
      - api
      - storage

volumes:
  postgres-data:
  redis-data:
  storage-data:
  caddy-data:
  caddy-config:
```

### 4.3 `Caddyfile`

```
api.votre-domaine.sn {
	reverse_proxy api:3000
}

stockage.votre-domaine.sn {
	reverse_proxy storage:9000
}
```

L'API fait confiance à l'adresse du client transmise par Caddy, car Caddy est sur le réseau privé de Docker. Chaque enseignant a ainsi sa propre limite de requêtes.

## 5. Premier démarrage

Pour raccourcir les commandes, définissez cet alias. Ajoutez-le aussi à `~/.bashrc` :

```bash
alias dc='docker compose -f compose.prod.yml --env-file .env.production'
```

Ensuite :

```bash
dc build api                        # environ 5 min la première fois
dc run --rm api node dist/migrate.js  # crée les tables ; affiche « Migrations appliquées »
```

En production, l'API ne crée pas le bucket des photos : créez-le une fois, privé.

```bash
dc run --rm api node -e "const {S3Client,CreateBucketCommand}=require('@aws-sdk/client-s3');new S3Client({endpoint:process.env.S3_ENDPOINT,region:process.env.S3_REGION,forcePathStyle:true,credentials:{accessKeyId:process.env.S3_ACCESS_KEY_ID,secretAccessKey:process.env.S3_SECRET_ACCESS_KEY}}).send(new CreateBucketCommand({Bucket:process.env.S3_BUCKET})).then(()=>console.log('Bucket créé'))"
```

Démarrez tout :

```bash
dc up -d
dc logs -f api       # attendre « API prête » ; Ctrl+C pour quitter
```

Vérifiez depuis votre ordinateur :

```bash
curl https://api.votre-domaine.sn/api/v1/health
# {"status":"ok",...}
```

La documentation Swagger (`/docs`) est désactivée en production : c'est voulu.

## 6. Brancher l'application mobile

L'application est construite avec l'adresse de l'API :

```
--dart-define=API_URL=https://api.votre-domaine.sn
```

La suite est dans `corrigeia_app/DEPLOIEMENT.md`.

**Test de bout en bout :** se connecter avec un vrai numéro ou une vraie adresse e-mail, photographier une épreuve puis une copie. Vérifiez que les photos s'affichent dans l'application. Si elles ne s'affichent pas, contrôlez `S3_PUBLIC_ENDPOINT` et l'entrée DNS `stockage`.

## 7. Mettre à jour

```bash
cd ~/corrigeia-api
git pull
dc build api
dc run --rm api node dist/migrate.js   # sans effet s'il n'y a pas de nouvelle migration
dc up -d
```

Pendant le redémarrage, l'API est indisponible quelques secondes. Les copies en cours de correction restent dans la file Redis et reprennent ensuite. Côté téléphone, les envois qui échouent sont gardés et renvoyés automatiquement.

## 8. Sauvegardes

La base de données est le plus important : barèmes, notes, validations. Sauvegardez-la chaque jour **et copiez la sauvegarde hors du serveur**.

Script `~/sauvegarde.sh` :

```bash
#!/bin/sh
set -e
cd ~/corrigeia-api
mkdir -p ~/sauvegardes
docker compose -f compose.prod.yml --env-file .env.production exec -T postgres \
  pg_dump -U corrigeia -Fc corrigeia > ~/sauvegardes/corrigeia-$(date +%F).dump
find ~/sauvegardes -name '*.dump' -mtime +30 -delete
```

Programmation chaque nuit à 2 h, avec `chmod +x ~/sauvegarde.sh` puis `crontab -e` :

```
0 2 * * * ~/sauvegarde.sh
```

Pour la copie hors du serveur, utilisez par exemple `rsync` vers une autre machine ou l'espace de sauvegarde de votre hébergeur.

Restauration. **Attention : cette commande remplace les données actuelles.**

```bash
dc exec -T postgres pg_restore -U corrigeia -d corrigeia --clean --if-exists < corrigeia-AAAA-MM-JJ.dump
```

Les photos sont dans le volume Docker `storage-data`. Elles comptent moins que les notes, car elles ne sont gardées qu'un temps limité. L'hébergeur peut les couvrir par des instantanés du disque.

## 9. Surveiller

| Quoi | Comment |
|---|---|
| L'API répond | `https://api.votre-domaine.sn/api/v1/health`, à brancher sur un service de surveillance gratuit (UptimeRobot, Better Stack…) |
| Les journaux | `dc logs --since 1h api` |
| L'état des conteneurs | `dc ps` |
| Le disque | `df -h` et `docker system df` |
| La dépense Claude | Console Anthropic, pages d'utilisation et de limites. Fixez une limite de dépense mensuelle. Le coût de chaque appel est aussi enregistré dans la table `ai_runs`. |

Pour mémoire, l'essai du 16/12/2026 a coûté environ 77 FCFA pour la lecture d'une épreuve et 3 à 4 FCFA par copie.

## 10. Vérifications de sécurité

- [ ] `.env.production` en `chmod 600`, absent de Git
- [ ] Une clé Claude propre à la production
- [ ] Aucun canal de code en `console`
- [ ] Seuls les ports 22, 80 et 443 ouverts (`sudo ufw status`)
- [ ] Connexion SSH par clé, mot de passe désactivé
- [ ] Sauvegarde quotidienne testée par une restauration au moins une fois
- [ ] Mises à jour de sécurité automatiques du système (`sudo apt install unattended-upgrades`)

## 11. Dépannage

| Symptôme | Cause probable |
|---|---|
| L'API redémarre en boucle avec « Configuration invalide » | Une variable manque ou est invalide dans `.env.production` ; le message dit laquelle. |
| `password authentication failed` | `POSTGRES_PASSWORD` et le mot de passe dans `DATABASE_URL` diffèrent. Postgres ne lit `POSTGRES_PASSWORD` qu'à la toute première création du volume. |
| Caddy n'obtient pas de certificat | L'entrée DNS ne pointe pas encore vers le serveur, ou le port 80 est fermé. |
| Photos refusées à l'envoi | Le bucket n'existe pas (étape 5). |
| Photos envoyées mais invisibles dans l'appli | `S3_PUBLIC_ENDPOINT` incorrect ou entrée DNS `stockage` manquante. |
| Copies bloquées « en cours » | `AI_PROVIDER` ou `ANTHROPIC_API_KEY` incorrect, ou crédit Anthropic épuisé : voir `dc logs api`. |
| Personne ne reçoit le code | Canal SMS, WhatsApp ou e-mail mal configuré : voir `dc logs api`. |
