# Espace famille — Lot A « Socle famille » (conception)

Date : 2026-11-28 · Statut : validé ; A1 livré (PR #185), A2 en cours

## 1. Contexte et objectif

DaaraGest offre aujourd'hui aux parents un **portail en lecture seule** : un lien (`PortailParentToken`) **par élève**, sans compte, sans alerte, sans action possible. Inspiré des fonctions « familles » de Pronote, on construit un **espace famille** en 5 lots livrés successivement :

| Lot | Contenu |
|---|---|
| **A. Socle famille** (ce document) | Compte famille multi-enfants (connexion numéro + code WhatsApp), module d'envoi WhatsApp, appli installable (PWA), fiche de connexion avec QR |
| B. Vie scolaire | Alertes WhatsApp (absence, note, bulletin disponible, **paiement reçu**, **rappel de retard de paiement**), justification d'absence en ligne, carnet de correspondance à signer |
| C. Communication | Annonces et sondages avec accusé de lecture, messagerie familles, rendez-vous parents-professeurs |
| D. Suivi pédagogique | Emploi du temps avec cours annulés (absence prof), graphiques de notes (moyenne/min/max classe, évolution) |
| E. Devoirs en ligne | Rendu de devoir en photo, corrigé à récupérer |

Chaque lot a sa propre conception, son plan et ses PR. Ce document ne couvre que le **lot A**.

**Objectif du lot A** : un parent se connecte une fois sur son téléphone avec son numéro et un code reçu sur WhatsApp, voit **tous ses enfants** de l'école, et l'école dispose d'un canal WhatsApp fiable et traçable que les lots suivants réutiliseront.

## 2. Arbitrages de l'utilisateur (à ne pas re-décider)

1. **WhatsApp** par l'**API officielle Meta (WhatsApp Cloud API)**, sans intermédiaire.
2. **Expéditeur** : le **numéro DaaraGest par défaut** pour toutes les écoles, **et** une école peut brancher **son propre numéro**.
3. **Connexion** : **numéro de téléphone + code à 6 chiffres envoyé par WhatsApp**, pas de mot de passe ; le téléphone reste connecté.
4. **Architecture** : **compte famille séparé du personnel** (pas de rôle « parent » dans `Utilisateur`).
5. Les **anciens liens par enfant restent en service** ; chaque école peut les désactiver.

## 3. Données (Prisma)

### 3.1 `Parent.telephone_norm` (nouvelle colonne)
- `String?`, format E.164 (`+221XXXXXXXXX`), indexé.
- Rempli par la migration à partir de `Parent.telephone` puis à chaque création/modification de fiche parent (service élèves + import CSV).
- **Règle de normalisation** (fonction unique `normaliserTelephone`, partagée back) : retirer espaces, points, tirets, parenthèses ; `00` initial → `+` ; 9 chiffres commençant par `7` ou `3` → préfixe `+221` ; un numéro déjà en `+XXX…` est conservé s'il compte 8 à 15 chiffres ; sinon → `null` (numéro **illisible**).
- `Parent` n'a pas d'`etablissement_id` : l'appartenance à l'école passe par `Parent.eleve → Eleve.etablissement_id`.

### 3.2 `CompteFamille`
| Champ | Type | Note |
|---|---|---|
| id | uuid | |
| etablissement_id | String | RLS |
| telephone | String | E.164 |
| langue | String | `fr` \| `ar` \| `en`, défaut `fr` |
| actif | Boolean | défaut `true` ; `false` = accès bloqué par l'école |
| derniere_connexion | DateTime? | |
| created_at | DateTime | |

Unique `(etablissement_id, telephone)`. Créé à la **première connexion réussie**, seulement si le numéro figure (via `telephone_norm`) sur une fiche parent d'au moins un élève ayant une **inscription active** dans l'école.

### 3.3 `CodeConnexionFamille`
| Champ | Note |
|---|---|
| id, etablissement_id (RLS), telephone | |
| code_hash | hash du code (jamais le code en clair) |
| origine | `whatsapp` \| `secretariat` |
| expires_at | création + 10 min |
| tentatives | ≤ 5, au-delà le code est invalidé |
| utilise_at | usage unique |
| cree_par | id utilisateur si `secretariat` |

### 3.4 `SessionFamille`
| Champ | Note |
|---|---|
| id, etablissement_id (RLS), compte_famille_id | |
| refresh_hash | hash du jeton de renouvellement |
| appareil | user-agent résumé (« Android · Chrome ») |
| expires_at | création + 180 jours (glissant au renouvellement) |
| derniere_activite, revoked_at | |

### 3.5 `ConfigWhatsApp` (numéro propre de l'école, facultatif)
`etablissement_id` (unique, RLS), `phone_number_id`, `token_chiffre` (AES-256-GCM, clé `WHATSAPP_CLE_CHIFFREMENT`), `actif`, `updated_at`, `updated_by`. Le jeton n'est **jamais renvoyé** par l'API (seulement « configuré : oui/non »).

### 3.6 `MessageWhatsApp` (historique)
`id`, `etablissement_id` (RLS), `compte_famille_id?`, `telephone`, `modele`, `langue`, `expediteur` (`plateforme` \| `ecole`), `statut` (`en_attente` \| `envoye` \| `remis` \| `lu` \| `echec`), `erreur?`, `meta_message_id?` (indexé), `created_at`, `updated_at`. **Le contenu des codes n'y est jamais stocké.**

### 3.7 Paramètre d'école
`ConfigNotes` (une ligne par établissement, déjà porteuse des réglages de notifications comme `notif_paiement_retard`) reçoit `portail_liens_eleve_actifs Boolean @default(true)`. À `false`, `GET /portail-parent/acces/:token` et le PDF associé répondent « Lien désactivé — utilisez l'espace famille ».

**Toutes les nouvelles tables ayant `etablissement_id` reçoivent la politique RLS `isolation_etablissement`** (exigé par `rls.itest.ts`).

## 4. Connexion famille (flux)

1. `/famille/connexion` : choix de l'école (recherche existante `GET /api/v1/auth/ecoles`) + numéro. Le QR pré-remplit `?ecole=CODE&tel=+221…`.
2. `POST /api/v1/famille/code { ecole, telephone }` → normalise ; si le numéro correspond à un élève inscrit de l'école, génère un code et l'envoie par WhatsApp (modèle `code_connexion`). **Réponse identique dans tous les cas** : « Si ce numéro est connu de l'école, un code vous a été envoyé. » (pas d'énumération ; même temps de réponse approximatif).
3. `POST /api/v1/famille/verifier { ecole, telephone, code }` → vérifie hash, expiration, tentatives, usage unique ; crée le `CompteFamille` si besoin, une `SessionFamille`, et pose les cookies `daaragest_famille` (accès, 1 h) et `daaragest_famille_refresh` (180 j), httpOnly, mêmes options de domaine que les cookies du personnel.
4. `GET /api/v1/famille/enfants` → enfants dont une fiche parent a `telephone_norm = compte.telephone` **et** une inscription active dans l'école du compte. Recalculé à chaque appel (un enfant ajouté/retiré par l'école apparaît/disparaît sans action).
5. `GET /api/v1/famille/enfants/:eleve_id` → même contenu que le portail actuel (notes, évaluations, bulletins + PDF, absences, paiements, devoirs, activités), en **réutilisant** le service du portail (extraction d'une fonction `donneesEleve(etablissement_id, eleve_id)` appelée par les deux accès). Contrôle : l'élève doit appartenir à la liste de l'étape 4, sinon 404.
6. `POST /api/v1/famille/deconnexion` ; `GET/DELETE /api/v1/famille/sessions` (le parent voit et révoque ses appareils).

**Cloisonnement** : le JWT famille porte `typ: 'famille'`, `compte_famille_id`, `etablissement_id`. `authMiddleware` (personnel) **refuse** tout jeton `typ: 'famille'` ; le nouveau `familleMiddleware` refuse tout jeton sans ce type. Le contexte RLS (`definirTenant`) est posé par `familleMiddleware`.

**Limites** : 3 codes par numéro et par heure ; limite par IP sur `/famille/code` et `/famille/verifier` (l'école partage une IP : voir note rate-limit, limites assez larges pour une IP, la vraie barrière est par numéro) ; 5 essais par code.

**Code donné par le secrétariat** : `POST /api/v1/acces-familles/code { telephone }` (droits = gestion du portail actuel) → code affiché une seule fois à l'écran, `origine = secretariat`, journalisé dans `AuditLog`. Pour les parents sans WhatsApp ou en cas de panne.

**Compte suspendu** : `CompteFamille.actif = false` ou école suspendue (`Etablissement.actif = false`) → connexion et renouvellement refusés, sessions coupées (même logique que `etatSession` pour le personnel).

## 5. Module WhatsApp

- `modules/whatsapp/` expose `envoyerModele({ etablissement_id, telephone, modele, langue, variables, compte_famille_id? })` → crée la ligne `MessageWhatsApp`, choisit l'expéditeur, envoie, met à jour le statut.
- **Deux implémentations** derrière une interface `Expediteur` : `MetaCloud` (POST `https://graph.facebook.com/v{N}/{phone_number_id}/messages`, type `template`) et `Journal` (n'envoie rien, écrit la ligne et un log sans le code). Sélection par `WHATSAPP_MODE=meta|journal`, **défaut `journal`** (local, CI, tests).
- **Choix de l'expéditeur** : `ConfigWhatsApp` actif de l'école → numéro de l'école ; sinon variables plateforme `WHATSAPP_PHONE_NUMBER_ID` / `WHATSAPP_TOKEN`. Si aucun des deux en mode `meta` → échec explicite (`statut=echec`, erreur « WhatsApp non configuré »).
- **Modèles** : lot A = `code_connexion` (catégorie Meta *Authentication*, bouton « Copier le code »), langues `fr` et `ar` (en → fr). Les noms de modèles sont des constantes du code ; une école à numéro propre doit faire approuver les **mêmes noms**.
- **Envoi du code** : synchrone, délai max 8 s, une nouvelle tentative. Échec → message parent « Envoi impossible pour le moment, réessayez ou demandez un code au secrétariat », capture Sentry (sans numéro complet ni code).
- **Webhook** : `GET /api/v1/whatsapp/webhook` (défi de vérification avec `WHATSAPP_VERIFY_TOKEN`), `POST /api/v1/whatsapp/webhook` (vérification `X-Hub-Signature-256` avec `WHATSAPP_APP_SECRET` sur le corps brut ; refus 401 sinon) → met à jour `statut` par `meta_message_id` (hors isolation, recherche ciblée). Un webhook par application Meta : les écoles à numéro propre configurent la même URL ; la signature est vérifiée avec le secret de l'école si l'identifiant du numéro correspond à une `ConfigWhatsApp`.
- **Compteur** : la console plateforme affiche par école le nombre de messages du mois (par expéditeur) pour la refacturation.

## 6. Appli installable (PWA) et fiche QR

- Manifest et service worker **limités à la portée `/famille`** (`start_url` et `scope` = `/famille`) ; l'interface du personnel n'est pas concernée. Icône de l'école si `logo_url`, sinon DaaraGest.
- Le service worker ne met en cache **que la coquille** (HTML/JS/CSS/icônes), **jamais les réponses de l'API**.
- Invite « Installer » (Android) ; aide « Partager → Sur l'écran d'accueil » (iPhone).
- **Fiche de connexion famille (PDF, Puppeteer)** depuis la liste des élèves (un élève ou une classe) : **une fiche par numéro de parent** (fratrie regroupée), avec nom de l'école, prénoms des enfants concernés, QR vers `https://<front>/famille/connexion?ecole=CODE&tel=+221…`, étapes en FR et AR, rappel « code au secrétariat ». Les élèves sans numéro lisible sont listés à part.

## 7. Écrans du personnel

- **« Accès familles »** (même groupe de droits que `GestionPortail`) : comptes famille (numéro, enfants, dernière connexion, actif), appareils et révocation, bouton « Donner un code de connexion », onglet **numéros illisibles** (lien vers la fiche élève), historique `MessageWhatsApp` filtrable.
- **Paramètres → « WhatsApp de l'école »** : saisie facultative `phone_number_id` + jeton, état « configuré », bouton « Envoyer un message de test » ; interrupteur « Liens par enfant actifs ».
- i18n **fr / ar / en** (terminologie AR selon la note interne ; RTL).

## 8. Erreurs et sécurité (récapitulatif)

- Pas d'énumération des numéros ; codes et jetons hachés ; jeton WhatsApp d'école chiffré et jamais renvoyé ; numéro masqué dans Sentry et logs (`+22177•••••12`).
- Webhook signé obligatoire.
- Sessions famille et personnel strictement cloisonnées.
- Un parent ne voit que les enfants rattachés à son numéro dans **son** école (RLS + filtre applicatif).

## 9. Tests

Règle interne : chaque test **importe le code de prod** et est validé par **injection de régression**.

- **Unitaires** : `normaliserTelephone` (formats sénégalais, 00221, +221, illisibles) ; cycle du code (expiration, 5 essais, usage unique, 3/heure) ; réponse identique numéro connu/inconnu ; vérification de signature du webhook ; choix de l'expéditeur (école active / plateforme / aucun) ; chiffrement-déchiffrement du jeton.
- **Intégration (Postgres)** : connexion complète en mode Journal ; jeton famille refusé sur une route personnel **et** jeton personnel refusé sur `/famille` ; un parent ne voit pas l'enfant d'une autre famille ni d'une autre école ; RLS sur les 5 nouvelles tables ; webhook met à jour un statut.
- Avant de pousser : `npm run lint` + `npm run test:integration`.

## 10. Livraison (3 PR, chacune déployée et vérifiée en prod avant la suivante)

| PR | Contenu | Visible par les parents |
|---|---|---|
| **A1** | Migration `telephone_norm` + normalisation à l'écriture ; tables `CompteFamille`, `CodeConnexionFamille`, `SessionFamille`, `ConfigWhatsApp`, `MessageWhatsApp` + RLS ; module WhatsApp (Journal + Meta) ; webhook ; onglet « numéros illisibles » | Non |
| **A2** | Connexion famille, espace multi-enfants (réutilise le portail), code secrétariat, écran « Accès familles », cloisonnement | Oui |
| **A3** | PWA `/famille`, fiches QR, WhatsApp de l'école + test, interrupteur liens par enfant, compteur console plateforme, guide de configuration Meta (`docs/WHATSAPP-META.md`) | Oui |

Les migrations s'appliquent automatiquement au démarrage du conteneur sur Coolify (`backend/entrypoint.sh`).

## 11. Prérequis côté exploitant (hors code)

Compte Meta Business (vérification d'entreprise si demandée), application Meta avec produit WhatsApp, numéro **non déjà utilisé sur WhatsApp**, approbation du modèle `code_connexion` (fr, ar), puis variables Coolify `WHATSAPP_MODE=meta`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TOKEN` (jeton permanent d'utilisateur système), `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_CLE_CHIFFREMENT`. Tant que ce n'est pas fait : mode Journal + code donné par le secrétariat.

## 12. Hors périmètre du lot A

Alertes métier (lot B, dont paiement reçu / retard), annonces, messagerie, rendez-vous, emploi du temps parent, graphiques, rendu de devoirs ; espace **élève** ; paiement en ligne ; SMS.

## 13. Écarts décidés pendant la réalisation

- **A0 (PR #184)** : prérequis découvert en préparant A1 — le formulaire élève n'enregistrait aucun parent. Corrigé avant tout le reste.
- **Envoi du code (A2)** : l'envoi WhatsApp part **en arrière-plan** et la réponse est **toujours la même**, même en cas d'échec d'envoi (le message renvoie vers le secrétariat). Sinon le délai de réponse ou un message d'erreur trahirait qu'un numéro est inscrit. Les échecs restent visibles dans l'onglet « Messages WhatsApp » et dans Sentry.
- **Écran du personnel (A2)** : la page « Liens portail parent » devient **« Accès des familles »** avec quatre onglets (Comptes famille, Liens par enfant, Familles injoignables, Messages WhatsApp).
- **Tableaux du portail sur téléphone (A2)** : la règle globale `min-width: 600px` des tableaux masquait la colonne des notes ; les tableaux du portail/espace famille utilisent `tbl-compact`.
- **Espace élève** : confirmé par l'utilisateur le 2026-11-28 → **lot F** (voir §14).
- **Réglages (A3)** : pas dans Paramètres mais dans **Accès des familles → onglet « Réglages »**, à côté des autres écrans famille. L'interrupteur des anciens liens suit les droits de la page (groupe GESTION) ; le **WhatsApp de l'école est réservé à l'administrateur** (il engage un compte Meta payant). Journal d'audit : action `FAMILLE_REGLAGES`.
- **Anciens liens désactivés (A3)** : `GET /portail-parent/acces/:token` et le PDF répondent **410** `{ code: 'LIENS_DESACTIVES' }` ; la page du lien affiche « Ce lien n'est plus utilisé » avec un bouton vers `/famille/connexion`.
- **Message de test (A3)** : modèle d'exemple Meta `hello_world` (`en_US`), présent dans tout compte WhatsApp Business, envoyé **avec les identifiants de l'école même avant activation**, pour valider la saisie avant l'approbation de `code_connexion`.
- **Fiches QR (A3)** : lancées depuis **Accès des familles → Comptes famille → « Imprimer les fiches de connexion »** (une classe ou toute l'école), **deux fiches par page A4** à découper. Un élève dont les deux parents ont un numéro figure sur les deux fiches. Adresse du QR = `FRONTEND_URL`, sinon la première origine de `CORS_ORIGIN`.
- **Appli installable (A3)** : manifeste **statique** avec l'icône DaaraGest (pas le logo de l'école : un manifeste par école demanderait de le servir depuis l'API). Manifeste et service worker ne sont ajoutés **que** sur les pages `/famille` ; le service worker (`/sw-famille.js`, portée `/famille`) ne garde que la coquille (page + fichiers `/assets` hachés, 80 au plus), jamais l'API.
- **Compteur console (A3)** : messages **acceptés par Meta** du mois civil (statut envoyé/remis/lu), hors échecs et hors mode journal, séparés « numéro DaaraGest » / « numéro de l'école ».
- **CORS (A3)** : les en-têtes `X-Fiches`, `X-Sans-Numero` **et** `X-Cartes-Erreurs` sont exposés. Ce dernier ne l'était pas : la liste des cartes en erreur (génération en lot) n'était jamais lisible par l'interface, qui est sur une autre origine que l'API.

## 14. Lot F — Espace élève (à concevoir)

Demandé par l'utilisateur le 2026-11-28, après le lot E. Conception détaillée à faire au moment du lot (brainstorming), en réutilisant le socle famille.

**Proposition de départ :**

- **Comptes élèves séparés** de `Utilisateur` et de `CompteFamille` (jeton `typ: 'eleve'`, refusé partout ailleurs, même cloisonnement qu'au §4).
- **Contenu, lecture seule** : emploi du temps, cahier de texte et devoirs, notes et bulletins. **Pas** de paiements, et pas les messages adressés aux parents.
- **Rendu de devoirs** (lot E) fait par l'élève lui-même quand il a un compte.
- **Activation par l'école**, réglable par niveau.

**Questions ouvertes (à trancher avec l'utilisateur) :**

- Mode de connexion : matricule + mot de passe remis par l'école, code via le WhatsApp du parent, ou QR sur la carte d'élève ?
- Âge ou niveaux concernés.
- Un parent peut-il couper le compte de son enfant depuis l'espace famille ?
