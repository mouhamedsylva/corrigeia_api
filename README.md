# CorrigeIA — API backend

API de l'application CorrigeIA : correction assistée de copies manuscrites pour les enseignants du collège et du lycée au Sénégal. L'outil propose, l'enseignant valide.

## Stack

| Rôle | Choix |
| --- | --- |
| Framework | NestJS 12 (modules ESM), TypeScript 6 strict |
| Base de données | PostgreSQL 17 + Drizzle ORM, migrations SQL versionnées dans `drizzle/` |
| Validation et documentation | Schémas Zod 4, validés nativement par Nest (Standard Schema) et convertis en OpenAPI |
| Authentification | Code OTP (SMS, WhatsApp ou e-mail) + JWT d'accès courts + refresh tokens rotatifs |
| Photos | Stockage compatible S3 (RustFS en local), nettoyage avec sharp |
| Traitements longs | BullMQ sur Redis |
| IA | Claude, derrière l'interface `AiProvider` |
| Exports | Excel (write-excel-file) et PDF (PDFKit) |
| Erreurs | Format « problem details » (RFC 9457) avec un `code` stable |
| Logs | pino (JSON en production, lisible en développement) |
| Tests | Vitest ; e2e sur PostgreSQL embarqué (PGlite), sans Docker |
| Lint et format | oxlint, Prettier |

## Démarrer en local

Prérequis : Node.js 22.12 ou plus (Node 24 LTS recommandé) et Docker Desktop.

```bash
npm install
cp .env.example .env          # puis remplacer les secrets
docker compose up -d          # PostgreSQL, Redis, stockage
npm run db:migrate            # applique les migrations
npm run start:dev
```

- API : http://localhost:3000/api/v1
- Documentation interactive : http://localhost:3000/docs (désactivée en production)
- En développement, le code OTP s'affiche dans les logs du serveur.

## Scripts

| Commande | Effet |
| --- | --- |
| `npm run start:dev` | Serveur avec rechargement automatique |
| `npm test` | Tests unitaires (règles de notation, contrôle des réponses de l'IA, photos, fournisseurs) |
| `npm run test:e2e` | Tests de bout en bout : API complète sur une base en mémoire, avec une IA, une file et un stockage simulés |
| `npm run typecheck` / `npm run lint` | Vérification des types / lint |
| `npm run db:generate` | Génère une migration après une modification de `src/database/schema` |
| `npm run db:migrate` | Applique les migrations sur `DATABASE_URL` |
| `npm run build` puis `npm run start:prod` | Build et démarrage de production |

## Organisation

```
src/
  config/            Variables d'environnement validées au démarrage (Zod)
  database/          Connexion Drizzle et schéma des tables
  storage/           Stockage des photos (interface `ObjectStorage`, version S3)
  common/            Erreurs RFC 9457, décorateurs d'auth, schémas partagés
  modules/
    auth/            OTP (Orange, WhatsApp, SMTP), JWT, sessions et rotation des refresh tokens
    users/           Profil de l'enseignant (/me)
    classrooms/      Classes, élèves, import de liste, rapprochement des noms
    assessments/     Devoirs et référentiel versionné (barème + corrigé)
    grading/         Copies, points par question, validation, relevé de notes
    pages/           Photos : redressement, compression, liens temporaires
    ai/              Interface `AiProvider`, version Claude, coût de chaque appel
    pipeline/        Capture, file de traitement, lecture d'épreuve, correction, quotas
    exports/         Relevé de notes en Excel et PDF
    access/          Contrôle d'appartenance (404 sur les ressources d'un autre)
    audit/           Journal des validations et des changements de points
    health/          Santé du service et de la base
drizzle/             Migrations SQL générées
test/                Tests e2e
```

## Règles métier garanties par l'API

- Toute route exige un jeton, sauf la santé et l'authentification.
- Un enseignant ne voit que ses classes ; une ressource d'un autre répond 404.
- Une copie ne peut être enregistrée qu'avec un barème verrouillé. Le verrouillage exige que le total des questions (hors bonus) égale la note maximale.
- Un barème verrouillé ne se modifie plus : une correction crée une nouvelle version.
- Les points respectent la fraction minimale du barème (0,25, 0,5 ou 1), le maximum de la question et l'interdiction des points négatifs, sauf exception par question.
- La note finale est arrondie selon le barème, ne descend jamais sous 0 et ne dépasse jamais le maximum, bonus compris.
- Une note n'entre dans le relevé et les statistiques qu'après une validation explicite de l'enseignant. Modifier une copie validée la renvoie en validation.
- Une seule copie par élève et par devoir.
- Codes OTP : 6 chiffres, valables 5 minutes, 5 essais au plus, 5 demandes par 15 minutes et par destinataire. Seul un HMAC du code est stocké.
- Refresh tokens : rotation à chaque usage ; rejouer un ancien jeton révoque toute la session.
- L'IA ne fait que proposer. Elle ne valide jamais une copie, ne remplace jamais des points saisis par l'enseignant et ne touche pas à une copie validée, sauf si l'enseignant demande une nouvelle correction après un changement de barème.

## De la photo à la note

`GET /assessments` donne à l'application tous les devoirs des classes actives, avec leur avancement (copies reçues, à valider, validées).

1. **Épreuve** (facultatif) : `PUT /assessments/:id/exam-pages` envoie les photos, `POST /assessments/:id/extraction` fait rédiger un barème brouillon. Suivre `extractionStatus` ; `extractionNotes` liste ce qui est à vérifier. L'enseignant corrige puis verrouille.
2. **Copie** : `POST /assessments/:id/captures` (multipart : `pages`, `captureId`, et `studentId` si l'élève est connu). `captureId` est un UUID créé par le téléphone : renvoyer la même capture après une coupure ne crée pas de doublon.
3. **Correction** en arrière-plan : suivre `aiStatus` (`none`, `queued`, `processing`, `done`, `failed`) sur `GET /submissions/:id`. Le nom lu est rapproché de la liste de classe sur le serveur ; la liste n'est jamais envoyée à l'IA.
4. **Vérification** : les questions douteuses ont `flagged: true` et un `flagReason` (`illegible`, `missing`, `low_confidence`, `points_adjusted`). L'enseignant corrige, puis valide.
5. **Export** : `GET /assessments/:id/export.xlsx` ou `.pdf`.

Un premier modèle économique lit chaque copie. Si une question est douteuse, un modèle plus fort relit toute la copie. Chaque appel est enregistré dans `ai_runs` (modèle, jetons, coût en millionièmes de dollar).

En cas d'échec, la copie et ses photos sont conservées, `aiError` donne la raison et le quota est recrédité : `POST /submissions/:id/grade` relance, ou l'enseignant note à la main.

| `aiError` / `extractionError` | Sens |
| --- | --- |
| `ai_unavailable` | L'IA n'a pas répondu après 3 essais |
| `ai_unusable_answer`, `ai_refused` | Réponse inexploitable ou refus |
| `no_question_found` | Aucune question trouvée sur l'épreuve |
| `quota_exceeded` | Quota mensuel atteint (copie conservée, non corrigée) |
| `queue_unavailable` | Redis injoignable |

Quota de copies corrigées par l'IA, par mois : découverte 30, pass 150, enseignant 400, enseignant plus 800 (`quota.service.ts`). Une nouvelle correction compte pour une copie.

## Activer les services externes

Tout est désactivé ou simulé par défaut. Les variables sont décrites dans `.env.example`.

- **Claude** : `AI_PROVIDER=anthropic`. En local, se connecter avec `ant auth login` ou renseigner `ANTHROPIC_API_KEY` ; en production, la clé est obligatoire.
- **SMS** : `OTP_SMS=orange` et un contrat SMS sur developer.orange.com. Limité aux mobiles sénégalais (+221 7…), contre la fraude aux SMS surtaxés.
- **WhatsApp** : `OTP_WHATSAPP=meta`, un numéro WhatsApp Business et un modèle d'authentification approuvé.
- **E-mail** : `OTP_EMAIL=smtp`.
- **Photos** : en production, créer le bucket au préalable, privé. Pour tester depuis un vrai téléphone, ouvrir le port 9000 sur le réseau local dans `docker-compose.yml` et régler `S3_PUBLIC_ENDPOINT`.

En production, l'envoi des codes dans les logs (`console`) est refusé au démarrage.

## Déployer

Serveur Docker avec HTTPS, sauvegardes et mises à jour : voir [DEPLOIEMENT.md](DEPLOIEMENT.md).

## Reste à faire

- Suppression automatique des photos après la durée de conservation
- Notifications (FCM), paiement mobile, export des copies annotées
