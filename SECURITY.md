# Sécurité

Ce que DaaraGest protège, contre qui, et ce qu'il ne faut jamais casser. Écrit à partir du code de décembre 2026. En cas d'écart, le code fait foi : corriger ce fichier dans la même PR.

Voir aussi [`PRODUCT.md`](PRODUCT.md), [`DESIGN.md`](DESIGN.md), [`docs/EXPLOITATION.md`](docs/EXPLOITATION.md) et la section Sécurité du [`README.md`](README.md#sécurité).

**Signaler une faille** : ne pas ouvrir d'issue publique, ce dépôt est public. Écrire en privé à l'éditeur.

## Données à protéger

La plupart des personnes concernées sont **mineures**.

| Niveau | Données | Où |
|---|---|---|
| Critique | Mots de passe du personnel et des élèves (bcrypt) | `Utilisateur`, `CompteEleve` |
| Critique | Secrets du serveur : `JWT_SECRET`, `QR_SECRET`, `VAPID_PRIVATE_KEY`, `DATABASE_URL` | variables d'environnement |
| Critique | Jetons de session et codes de connexion | `RefreshToken`, `SessionFamille`, `SessionEleve`, `CodeConnexionFamille`, `PortailParentToken` |
| Élevé | Élèves : identité, date de naissance, photo, notes, bulletins, absences | `Eleve`, `Note`, `Bulletin`, `AbsenceEleve` |
| Élevé | Justificatifs d'absence, parfois médicaux, avec photo | `JustificationAbsence`, `PieceJustificative` |
| Élevé | Parents : téléphone, adresse, paiements | `Parent`, `CompteFamille`, `PaiementEleve` |
| Élevé | Personnel : CNI, salaire, paiements | `Personnel`, `PaiementPersonnel` |
| Élevé | Échanges entre école, familles et élèves ; photos de devoirs | `MessageFamille`, `MotCarnet`, `MessageConversation`, `PhotoRendu` |
| Moyen | Journal d'audit ; jetons de pointage | `AuditLog`, `Personnel.qr_token` |

## Acteurs

| Acteur | Accès | Limite |
|---|---|---|
| Visiteur | pages publiques | aucune donnée d'école, sauf nom et code dans la recherche |
| Parent | espace famille (numéro + code à 6 chiffres) ou ancien lien `/portail/:token` | ses enfants inscrits cette année |
| Élève | matricule + mot de passe | lui-même, si son niveau est ouvert |
| Professeur | session du personnel | ses classes seulement (`utils/portee.ts`) |
| Pointeur, agent de scolarité, gestionnaire | session du personnel | leur groupe de rôles (`config/roles.ts`) |
| Directeur, conseiller pédagogique | mêmes droits l'un et l'autre | ni finances, ni journal d'audit |
| Admin d'école | toute son école | seul à gérer les comptes ; jamais une autre école |
| Super-admin | compte de l'établissement `PLATEFORME` | console seulement (`super_admin` relu en base) |

Menaces prises en compte : essais de mots de passe, vol de téléphone ou de lien, utilisateur qui sort de son rôle ou de son école, site tiers qui forge une requête, carte QR falsifiée, contenu piégé dans un document.

## Surfaces publiques

Tout ce qui répond **sans session**, sous `/api/v1` sauf mention :

| Route | Protection |
|---|---|
| `POST /auth/login` | 10 essais/min par (IP, école, identifiant) ; 30 échecs/10 min par IP ; verrouillage progressif du compte, de 1 à 60 min |
| `POST /auth/refresh` | cookie httpOnly, rotation, 60 s de grâce |
| `GET /auth/ecoles` | 3 caractères minimum, 8 résultats, jamais la liste complète |
| `POST /famille/verifier` | code haché, à usage unique, 5 essais au total |
| `POST /famille/renouveler`, `/deconnexion` | jeton haché en base, rotation |
| `POST /eleve/connexion` | même réponse pour compte absent ou mot de passe faux ; blocage de 15 min après 5 échecs |
| `POST /eleve/renouveler`, `/deconnexion` | jeton haché en base, rotation |
| `GET /portail-parent/acces/:token` (et PDF d'un bulletin) | jeton UUID, révocable, expirant, refusé si l'école est suspendue |
| `POST /pointage/scan` | jeton QR en base ou carte signée (HMAC) |
| `POST /mesures/pages` | compteurs agrégés, sans contenu |
| `GET /health` (hors `/api/v1`) | état de la base et du moteur PDF, aucune donnée |

Pages du site sans session : `/`, `/guide`, `/login`, `/scanner`, `/portail/:token`, `/famille/connexion`, `/eleve/connexion`.

**Toute nouvelle route sans session s'ajoute à ce tableau.**

## Règles à ne jamais casser

**Isolation des écoles**

1. Une fois l'utilisateur connecté, l'école vient toujours de sa session, jamais du corps, de l'URL ou d'un paramètre.
2. Chaque requête filtre par `etablissement_id`, directement ou par le parent, même si la RLS existe.
3. Tout identifiant reçu du client est vérifié dans l'école **avant** d'être enregistré. PostgreSQL vérifie les clés étrangères sans appliquer la RLS.
4. Toute nouvelle table portant `etablissement_id` reçoit sa politique dans la même migration (`rbac/rls.itest.ts`).
5. `horsIsolation` sert à la console, aux connexions et aux tâches programmées. Seule exception dans une route : retirer l'ancien abonnement d'un téléphone partagé (`push.ts`). En ajouter une autre demande une justification dans le code.
6. Une ressource d'une autre école, ou hors du périmètre d'un professeur, répond « introuvable », pas « interdit ».

**Rôles et réponses**

7. Chaque route d'école déclare `authMiddleware`, et `requireRole` avec un groupe de `config/roles.ts` dès que l'accès dépend du rôle. Le masquage dans l'interface ne protège rien.
8. Le directeur et le conseiller pédagogique n'ont accès ni aux finances ni à l'audit.
9. Le hash d'un mot de passe ne sort jamais de l'API. CNI, salaire et jeton QR sont réservés à la gestion (`utils/sanitize.ts`, `rbac/payloads.itest.ts`).
10. Les jetons du personnel, des familles et des élèves ne sont pas interchangeables (`typ`).

**Sessions et mots de passe**

11. Les jetons restent en cookies httpOnly. Aucun jeton dans `localStorage` ni dans le corps d'une réponse.
12. Désactiver un compte, changer son rôle ou son mot de passe révoque ses sessions (`revoquerSessions`).
13. Un mot de passe initial est aléatoire, propre à chaque compte, et doit être changé à la première connexion. Jamais de mot de passe commun ni écrit dans le dépôt, hors comptes de démonstration du seed local.
14. La vérification de l'en-tête `Origin` reste active : en production les cookies sont `SameSite=None`.

**Contenus**

15. Toute donnée insérée dans un document HTML ou PDF passe par `escapeHtml`.
16. Une photo reçue est contrôlée (format et taille) par `utils/photoUrl.ts` ou `decoderPhoto` (`justifications/regles.ts`).
17. Une erreur 500 ne renvoie jamais son détail. Mots de passe et cookies n'entrent pas dans les logs.

**Production**

18. Les clés VAPID ne changent jamais (voir [`docs/EXPLOITATION.md`](docs/EXPLOITATION.md)).
19. Changer `JWT_SECRET` déconnecte le personnel et annule les codes déjà imprimés sur les fiches des familles. Changer `QR_SECRET` annule les cartes signées déjà imprimées.
20. Une migration appliquée ne se modifie pas. Un merge sur `main` déploie et applique les migrations.
21. Aucune donnée réelle dans le dépôt, les tests ou les captures. L'API n'est jamais exposée sans son proxy.

## Risques acceptés

| Risque | Pourquoi | Ce qui le limite |
|---|---|---|
| Un ancien lien portail donne accès à l'élève à qui le possède | familles sans compte | expiration en fin d'année, révocation, rotation, fermeture par école |
| Un mot de passe visible à qui voit une fiche élève imprimée | l'école remet les accès sur papier | changement obligatoire, réinitialisation |
| Un numéro de téléphone vaut identité du parent | usage local | code remis par l'école, sessions révocables |
| La borne `/pointage/scan` est publique | borne sans compte | jeton propre à la personne ; une photo du QR permet tout de même de pointer à sa place |
| Une session famille dure 180 jours, une session élève 90 | mobiles personnels | révocation par appareil, contrôle à chaque requête |
| Une révocation peut prendre 15 s avec plusieurs instances | cache en mémoire | immédiate sur une seule instance |
| La recherche confirme qu'une école est cliente | connexion plus simple | 8 résultats, écoles suspendues exclues |
| Un échec d'écriture du journal d'audit ne bloque pas l'action | disponibilité | avertissement dans les logs |
| La direction modifie le HTML des modèles de documents | personnalisation | réservé à la direction ; ces comptes doivent rester de confiance |

## Limites connues

- **RLS et clés étrangères** : la base sépare les écoles sur 89 tables, mais ne contrôle pas toutes les références. Une ligne peut encore pointer vers une autre école si le service ne vérifie pas l'identifiant (règle 3).
- **Hors RLS** : requêtes SQL brutes (`$queryRaw`), routes sans session et scripts.
- **Jetons en clair dans la base** : jetons de renouvellement du personnel, liens portail et jetons de pointage. Ceux des familles et des élèves sont hachés. Une copie de la base se protège donc comme un secret. Les journaux du serveur aussi : ils contiennent l'adresse complète des liens portail ouverts.
- **Limites de requêtes en mémoire** : elles repartent de zéro au redémarrage et ne sont pas partagées entre instances. La vraie protection des comptes est le verrouillage en base.
- **Adresse IP** : l'API fait confiance à `X-Forwarded-For`. Le proxy doit écraser cette valeur ; à revérifier à chaque changement d'hébergement.
- **Images dans la base** (photos, justificatifs), sans chiffrement propre à l'application.
- **Pas de double authentification**, y compris pour les admins et la plateforme.
- **Pas de durée de conservation** ni d'export par école pour les données personnelles.
- **Dépendances** : des montées majeures sont reportées (README, Dette technique). `npm audit` se lit avant chaque version.
- **Services externes** : Google Fonts (site et PDF), services de notification des navigateurs, Sentry si `SENTRY_DSN` est réglé.

## Vérifier

`npm run test:integration` couvre l'isolation, les rôles et le contenu des réponses (`backend/src/modules/rbac/`). À lancer pour tout changement de route, de rôle, de session ou de table.
