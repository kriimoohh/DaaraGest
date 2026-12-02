# Administration de la plateforme : mesures, tableau de bord, modules par école (conception)

Date : 2026-11-30. Arbitrages de l'utilisateur :

1. **Activation des modules = B** : la plateforme fixe les modules auxquels l'école a droit. L'administrateur de l'école peut ensuite masquer ceux qu'il n'utilise pas.
2. **Accès par rôle = B** : quelques réglages prédéfinis par école, sans grille libre rôle × module. Les choix de sécurité déjà faits restent acquis (le directeur n'a pas accès aux finances, l'audit est réservé à l'admin et au gestionnaire).
3. **Mesures agrégées** par école et par rôle. Aucun détail par personne n'est visible.
4. **Offres et abonnements : plus tard.** Le catalogue de modules doit pouvoir les accueillir.
5. **Ordre** : on mesure d'abord. Le menu est réorganisé après 2 à 3 semaines de collecte.

Point de départ :
- La console plateforme (`modules/plateforme`, page `/plateforme`) liste les écoles, leurs effectifs et la dernière connexion, et tient un journal.
- On ne mesure rien de l'usage.
- Coolify (Sentinel) mesure le processeur, la mémoire et le disque du serveur entier.

---

## Phase 1 — Mesurer

### Principes

- **On compte, on ne trace pas.** On n'enregistre que des compteurs agrégés par école, profil, route et heure. On ne conserve ni contenu de requête, ni paramètre, ni identifiant d'élève, ni adresse IP.
- **Coût quasi nul pour l'application.** Les requêtes sont comptées en mémoire. Une écriture groupée en base a lieu chaque minute, jamais une par requête.
- **Pas de doublon pendant un déploiement**, même si deux conteneurs tournent en même temps : chaque processus *ajoute* ses compteurs (`INSERT … ON CONFLICT DO UPDATE SET nb = nb + EXCLUDED.nb`).
- **Isolation des tables** : les tables qui portent `etablissement_id` reçoivent la politique RLS habituelle, car le test `rls.itest.ts` l'exige. Elles ne sont écrites et lues que hors isolation : par l'horloge des mesures et par la console plateforme.
- **Mesurer ne doit jamais casser l'application** : toute erreur d'écriture est envoyée à Sentry et le lot est abandonné. Une requête utilisateur n'échoue jamais à cause de la mesure.

### Données

**`UsageApi`** : appels à l'API, par heure.

- **Clé unique** : (`etablissement_id`, `heure`, `profil`, `methode`, `route`).
  - `etablissement_id` vaut `''` pour une requête sans école (connexion, pages publiques). Il n'y a pas de clé étrangère.
- **Champs** :
  - `module` : premier segment après `/api/v1/` ;
  - `route` : modèle de route Fastify (`/api/v1/eleves/:id`), jamais l'adresse réelle. Une route inconnue (404) est notée `(inconnue)` ;
  - `profil` : rôle du personnel, `famille`, `eleve` ou `anonyme` ;
  - `nb`, `nb_4xx`, `nb_5xx` ;
  - `duree_totale_ms`, `duree_max_ms` ;
  - histogramme de durée en 5 seaux (`d_100`, `d_300`, `d_1000`, `d_3000`, `d_plus`), pour estimer le 95ᵉ centile sans garder chaque durée ;
  - `octets` : taille des réponses, quand elle est connue.
- **Conservation** : 90 jours.

**`UsageApiJour`** : mêmes colonnes, mais par `jour`.

- Alimentée par la même écriture groupée.
- Conservée sans limite.
- C'est elle qui sert aux tendances longues.

**`ActiviteJour`** : présence d'un utilisateur un jour donné. Elle sert à compter les actifs par jour, sur 7 jours et sur 30 jours.

- **Clé unique** : (`etablissement_id`, `jour`, `profil`, `acteur`).
- **`acteur`** : empreinte HMAC-SHA256 (16 caractères) de l'identifiant du compte (utilisateur, compte famille ou compte élève).
  - La clé est dérivée de `JWT_SECRET`.
  - L'empreinte permet de compter des personnes distinctes, mais ne permet pas de retrouver qui. Elle n'est jamais renvoyée par l'API.
- **Conservation** : 90 jours.
  - Avant purge, l'horloge consolide chaque jour dans **`ActiviteResume`** (`etablissement_id`, `jour`, `profil`, `actifs_jour`, `actifs_7j`, `actifs_30j`), conservée sans limite.

**`UsagePage`** : pages ouvertes dans l'interface.

- **Clé unique** : (`etablissement_id`, `jour`, `profil`, `page`).
- `page` est le **modèle** de route du front (`/eleves/:id`), jamais l'adresse réelle.
- Le front cumule les ouvertures et les envoie toutes les 60 s, et à la fermeture de l'onglet (`sendBeacon`), sur `POST /api/v1/mesures/pages`.
  - La route se protège seule : liste de pages limitée à 50 lignes, modèles validés par une expression régulière, compteurs plafonnés.
- Conservation sans limite : le volume est faible.

**`MesureServeur`** : état du processus toutes les 5 minutes, une ligne par conteneur (`instance`). Elle n'est pas rattachée à une école et n'a donc pas de RLS.

- `rss_mo`, `tas_mo` ;
- latence de la boucle d'évènements : `lag_p99_ms` (`monitorEventLoopDelay`) ;
- requêtes de la période ;
- `pdf_nb`, `pdf_echecs` et `pdf_duree_ms` : compteurs de `renderPdfHtml`, attente dans la file comprise.
- Conservation : 90 jours.

Les notifications (y compris les alertes) ne demandent pas de compteur : chaque envoi est déjà journalisé avec son résultat dans `NotificationFamille`. Le tableau de bord les lira directement.

**`TailleBase`** : relevé quotidien de la base.

- Taille de chaque table (`pg_total_relation_size`) et taille totale (`pg_database_size`) ;
- **`TailleEcole`** : octets de photos par école (somme de `taille` sur `PieceJustificative` et `PhotoRendu`) et nombre de lignes des principales tables (élèves, notes, absences, notifications, messages des familles).
- Conservation sans limite : une ligne par table et par jour, pour projeter la croissance.

### Collecte

- **`utils/mesures.ts`** contient le collecteur en mémoire, une `Map` clé → compteurs. Il est pur et testable sans base.
- **Hook `onResponse`** dans `server.ts` :
  - il ignore `OPTIONS` et `/health` ;
  - il lit l'école et le profil :
    - `request.user` (personnel, posé par `authMiddleware`) ;
    - `request.famille` ;
    - `request.eleveConnecte` ;
    - à défaut, profil `anonyme` et école `''` ;
  - il prend `request.routeOptions.url` et `reply.elapsedTime`.
- **`ActiviteJour`** : le même hook note (école, jour, profil, acteur) dans un `Set` en mémoire. Il n'y a qu'une ligne par personne et par jour, même avec 500 requêtes.
- **Horloge des mesures** (`modules/mesures/horloge.ts`), lancée comme celle des alertes :
  - **chaque minute** : vidage du collecteur dans `UsageApi`, `UsageApiJour` et `ActiviteJour`, en `INSERT … ON CONFLICT` groupés ;
  - **toutes les 5 minutes** : une ligne `MesureServeur` ;
  - **chaque nuit** : `TailleBase`, `TailleEcole`, `ActiviteResume` de la veille, puis purges à 90 jours ;
  - **à l'arrêt** (`onClose`) : un dernier vidage.

### Livraison

- **PR 1.1** :
  - tables `UsageApi`, `UsageApiJour`, `ActiviteJour` et `ActiviteResume` ;
  - collecteur, hook, horloge (vidage, consolidation, purge) ;
  - tests.
- **PR 1.2** :
  - `MesureServeur`, `TailleBase`, `TailleEcole` ;
  - compteur des PDF ;
  - `UsagePage` avec sa route et le suivi côté front.

**Tests** :
- **unitaires** : agrégation, seaux, normalisation des routes, empreinte ;
- **d'intégration** :
  - une requête réelle (`app.inject`) incrémente le bon compteur ;
  - deux vidages s'additionnent ;
  - la purge ne touche que ce qui a plus de 90 jours ;
  - la consolidation compte les personnes distinctes ;
  - aucune adresse réelle n'est stockée (`/eleves/123` est stocké `/eleves/:id`).
- Chaque test est vérifié par injection de régression.

---

## Phase 2 — Tableau de bord super-admin

La page `/plateforme` (accueil) devient un tableau de bord. Les données viennent de nouvelles routes `GET /api/v1/plateforme/mesures/*`, réservées au super-admin et lues hors isolation. Toutes ont une période : 7, 30 ou 90 jours, ou depuis le début.

- **Vue d'ensemble** :
  - écoles actives ;
  - actifs du jour, des 7 jours et des 30 jours, par profil, avec la tendance par rapport à la période précédente ;
  - adoption de l'espace famille : comptes ouverts et familles actives sur 30 jours, par rapport au nombre d'élèves.
- **Usage des fonctionnalités** :
  - classement des modules (appels, pages ouvertes, nombre d'écoles qui s'en servent) ;
  - pour chaque école, une carte des modules utilisés ou jamais utilisés ;
  - filtres par profil.
- **Performance** :
  - routes les plus lentes (95ᵉ centile estimé), routes les plus appelées ;
  - taux d'erreurs 5xx ;
  - PDF générés et leur durée moyenne.
- **Capacité** :
  - mémoire et latence du processus ;
  - taille de la base et projection : « au rythme des 30 derniers jours, +X Go par mois » ;
  - photos par école ;
  - processeur et disque du serveur : renvoi vers Coolify (Sentinel), sans le recopier.
- **Fiche d'une école** :
  - dernière activité, actifs par profil ;
  - modules utilisés ;
  - volume de données ;
  - alertes : administrateur bloqué, aucune activité depuis 7 jours, fiches famille jamais imprimées, élèves sans numéro de parent.

PR 2.1 : routes de lecture et vue d'ensemble. PR 2.2 : fonctionnalités, performance, capacité et fiche école.

---

## Phase 3 — Modules et accès par école

- **Catalogue** (`backend/src/config/modules.ts`, dans le code) : clé, préfixes de modèles de route de l'API, pages du front, parent, dépendances. Ce qui n'est rattaché à aucun module est le **socle**, toujours actif. Les libellés fr, ar et en sont côté front (`modules.<clé>.nom`), et un test vérifie qu'il n'en manque aucun et que chaque préfixe correspond à une route déclarée.
  - **Socle** : élèves, classes, matières, notes, bulletins, années scolaires, paramètres, utilisateurs, personnel (et tout ce qui n'est pas listé ci-dessous).
  - **Optionnels** : finances ; absences ; pointage ; congés ; emploi du temps (avec les changements de cours) ; calendrier ; cahier de texte ; évaluations ; activités ; bibliothèque ; documents ; rapports ; messagerie interne ; espace élève.
  - **Espace famille** (avec les alertes et les accès des familles) et ses sous-modules : carnet, annonces, messagerie avec les familles, rendez-vous, justifications d'absence.
  - **Partagés** par les espaces famille et élève : devoirs rendus en photo (dépend du cahier de texte), graphiques de notes.
  - **Règle de rattachement** : le préfixe le plus précis l'emporte (`/famille/enfants/:eleve_id/carnet` → carnet, pas espace famille), avec une frontière de segment (`/messagerie` ne couvre pas `/messagerie-familles`).
  - **Actif** = autorisé par la plateforme, parent actif et dépendances actives.
- **`ModuleEtablissement`** (`etablissement_id`, `module`, `autorise`, `masque`, `options` JSON) :
  - **absence de ligne = autorisé et visible**, donc rien ne change pour les écoles existantes ;
  - `autorise` est réglé par la plateforme, `masque` par l'administrateur de l'école ;
  - `options` est le futur emplacement des quotas et de l'offre.
- **Garde serveur** :
  - les middlewares d'authentification (personnel, famille, élève), une fois l'école connue, associent le modèle de route à son module ;
  - il répond `403 { code: 'MODULE_INACTIF' }` si le module n'est pas autorisé pour l'école ;
  - les droits sont gardés en cache 60 s et vidés à chaque modification ;
  - un module **masqué** par l'école reste accessible à l'API : c'est un choix d'affichage, pas de sécurité.
- **Interface** :
  - le menu, les routes, les onglets de l'espace famille et de l'espace élève, et les notifications ignorent les modules inactifs ;
  - page **Plateforme → École → Modules** (autoriser) et page **Paramètres → Modules** (masquer).
- **Réglages d'accès prédéfinis** : une liste fermée, enregistrée dans `options` du module concerné. Exemples :
  - « les professeurs voient les absences de toute la classe » ;
  - « le surveillant saisit les retards » ;
  - « les professeurs voient les paiements de leurs élèves » : **non**, reste interdit.
  
  Chaque réglage fait l'objet d'une décision au moment de son ajout.

PR 3.1 : catalogue, table, garde serveur, console plateforme, menu / pages / tableau de bord / palette du personnel, alertes programmées. PR 3.2 : masquage par l'école, onglets des pages et espaces famille et élève (sections des données comprises). PR 3.3 : premiers réglages d'accès.

---

## Phase 4 — Réorganiser l'expérience

Arbitrage de l'utilisateur (2026-12-02) : construire tout de suite le regroupement par domaines avec l'espace « Familles », sans attendre les 2 à 3 semaines de mesures ; les raccourcis s'appuient sur les mesures et s'enrichissent seuls.

- **Menu par domaines** (`frontend/src/components/layout/Sidebar.tsx`) : Tableau de bord ; Raccourcis ; Scolarité (élèves, classes, absences, emploi du temps, calendrier) ; Pédagogie (notes, évaluations, cahier de texte, bulletins, progression, activités) ; Familles & communication (Familles, Messagerie) ; Personnel (personnel, pointage, congés) ; Gestion (finances, bibliothèque, documents, rapports) ; Configuration, repliée par défaut (années, matières, domaines, utilisateurs, audit, paramètres). « Accueil » (page publique du site) est retiré.
- **Espace Familles** (`lib/famillesHub.ts`) : une entrée unique ouvre le premier onglet visible ; Annonces, Carnet, Rendez-vous et Accès des familles gardent leurs adresses (liens et notifications existants) et partagent une barre d'onglets. Visible si au moins un onglet l'est (rôle + modules).
- **Raccourcis** : `GET /api/v1/mesures/raccourcis` renvoie les pages les plus ouvertes par le rôle de l'utilisateur dans son école sur 30 jours (UsagePage, agrégé), seulement au-delà de 30 ouvertures cumulées ; le menu en garde 4, accessibles au rôle et non cachées.
- **Démarrage guidé** (`GET /api/v1/stats/demarrage`, rôles de direction ; carte `DemarrageGuide` sur le tableau de bord) : étapes cochées d'après les données — année active, classes, matières de chaque classe, élèves inscrits, professeurs affectés, fiches famille imprimées ou comptes ouverts (étape absente si l'espace famille est caché). Proposé seulement aux écoles créées depuis moins de 90 jours et pas encore prêtes ; la direction peut le masquer (mémorisé sur l'appareil).
