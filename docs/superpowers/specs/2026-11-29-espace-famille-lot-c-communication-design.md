# Espace famille — Lot C « Communication » (conception)

Date : 2026-11-29. Arbitrages de l'utilisateur (questions 4 à 7) :

- **C4 = B** : les annonces sont publiées par la vie scolaire et la direction, **et par les professeurs pour leurs classes**.
- **C5 = A** : les sondages proposent un choix unique ou multiple. Chaque parent répond une fois. Seule l'école voit les résultats.
- **C6 = B** : une **messagerie séparée**, en plus du carnet de correspondance.
- **C7** : un rendez-vous peut venir du parent ou de l'école.
  - Le **parent demande** un rendez-vous dans l'espace famille ; **l'école valide et fixe l'heure**.
  - **L'école peut convoquer** un parent.

Le lot est livré en **trois PR** : C1 (annonces et sondages), C2 (messagerie), C3 (rendez-vous et convocations). Chacune passe par la CI, la sauvegarde de la base et la vérification en prod. Toutes les tables sont isolées par RLS. Toutes les notifications aux parents passent par les notifications de l'appli (lot Notifications), dans une catégorie que le parent peut couper.

## C1 — Annonces et sondages

**Données**

- `Annonce` :
  - `etablissement_id`, `titre`, `texte`, `auteur_id` ;
  - `cible` (`ecole` \| `niveau` \| `classe`) et `cible_id` (null pour toute l'école) ;
  - `sondage` (JSON facultatif : `{ question, choix: string[], multiple: boolean }`) ;
  - `publiee_le`, `created_at`.
- `LectureAnnonce` : `annonce_id`, `telephone`, `lu_le`, unique par (annonce, numéro). C'est l'**accusé de lecture**.
- `ReponseSondage` : `annonce_id`, `telephone`, `choix` (indices), `created_at`, unique par (annonce, numéro). Une réponse par parent, **définitive**.

**Qui publie**

- Le groupe `GESTION` (admin, directeur, conseiller pédagogique, gestionnaire) publie pour toute l'école, un niveau ou une classe.
- Un **professeur** ne publie que pour **les classes où il est affecté** (`PersonnelMatiereClasse`) et ne voit que ses propres annonces.

**Côté parent**

- Une annonce s'adresse aux parents dont un enfant est inscrit cette année dans la cible.
- Elle apparaît dans un bloc « Annonces » en tête de l'espace famille, avec le badge « Nouveau » tant qu'elle n'est pas lue.
- L'ouvrir enregistre la lecture.
- Un sondage se répond depuis l'annonce.

**Côté école**

- Pour chaque annonce : le nombre de familles ciblées (numéros joignables), le nombre de lectures, et pour un sondage le décompte par choix.
- Le détail par numéro (lu ou pas) est visible par l'auteur et par le groupe `GESTION`.

**Notifications** : une notification à chaque numéro ciblé (catégorie **« annonces »**, nouvelle, toujours proposée au parent).

**Modification** : une annonce publiée ne se modifie pas. Elle se **supprime** (retirée des espaces famille), puis on en publie une autre. On évite ainsi qu'une annonce change après avoir été lue ou après des réponses au sondage.

## C2 — Messagerie avec les familles

Elle se distingue du carnet de correspondance (B3) :

- le carnet contient les mots officiels de la vie scolaire, avec signature ;
- la messagerie sert aux **échanges libres** entre un parent et **la vie scolaire ou un professeur de son enfant**.

**Données**

- `ConversationFamille` :
  - `etablissement_id`, `eleve_id`, `telephone` (parent) ;
  - `interlocuteur` (`vie_scolaire` \| `professeur`) et `professeur_id` (Utilisateur) ;
  - `sujet`, `non_lu_ecole`, `dernier_message_le`.
- `MessageFamille` : `conversation_id`, `auteur` (`famille` \| `ecole`), `utilisateur_id` ou `telephone`, `texte`, `created_at`.
- ~~`LectureConversationFamille`~~ : inutile, une conversation appartient à **un seul numéro** ; la dernière lecture du parent est la colonne `lu_famille_le` de la conversation.

**Parcours**

- Le **parent** ouvre une conversation depuis l'onglet « Messages » de l'enfant. Il choisit « Vie scolaire » ou un **professeur de l'enfant**, c'est-à-dire un enseignant affecté à une de ses classes.
- La **vie scolaire** (groupe `SCOLARITE`) voit les conversations adressées à la vie scolaire.
- Un **professeur** voit uniquement les conversations qui lui sont adressées. Il peut aussi en ouvrir une avec les parents d'un élève de ses classes.
- Côté école, le tout est réuni dans un onglet **« Familles »** de la page Messagerie existante.
- Les notifications vont dans les deux sens : notification de l'appli au parent (catégorie **« messages »**), notification interne au destinataire côté école.
- Limites : 30 messages par jour et par numéro, 2000 caractères par message.

**Écarts et précisions de l'implémentation (C2, livré)**

- Quand l'école écrit aux parents d'un élève, elle crée **une conversation par numéro** (tous les parents, ou un seul choisi). Chaque parent a son propre fil ; l'autre parent ne le voit pas.
- Les « professeurs de l'enfant » sont les comptes **actifs**, de rôle professeur, affectés **cette année** (`PersonnelMatiereClasse` de l'année active) à une classe où l'enfant est inscrit. Le parent les voit avec leurs matières.
- Si le professeur n'enseigne plus à l'enfant (affectation retirée, compte désactivé), le parent **lit toujours** la conversation mais **ne peut plus y répondre** (409) : il est invité à écrire à la vie scolaire.
- Côté famille, un message de l'école est signé « Vie scolaire » ou du nom du professeur ; le nom de l'agent de la vie scolaire qui a écrit n'est pas montré (comme le carnet). Côté école, chaque message porte le nom de son auteur.
- La direction (groupe `SCOLARITE`) ne lit **pas** les conversations adressées à un professeur : chacun ne voit que ce qui lui est adressé.
- Le pointeur n'a pas l'onglet « Familles ».
- Les compteurs « Messages (n) » et « Carnet (n) » de l'espace famille sont chargés dès le choix de l'enfant (avant, le compteur du carnet n'apparaissait qu'après l'ouverture de l'onglet).

## C3 — Rendez-vous et convocations

**Données** : `RendezVous`

- `etablissement_id`, `eleve_id`, `telephone` (parent concerné) ;
- `origine` (`famille` \| `ecole`), `motif`, `interlocuteur` (`vie_scolaire` \| `direction` \| `professeur`), `professeur_id?` ;
- `disponibilites` (texte libre du parent) ;
- `statut` (`demande` \| `confirme` \| `refuse` \| `annule` \| `honore`) ;
- `date_heure?`, `lieu?`, `reponse_ecole?` ;
- `presence_famille` (`en_attente` \| `confirmee` \| `empechee`) pour une convocation ;
- `cree_par?` et `traite_par?`.

**Parcours**

- **Demande du parent** (onglet « Rendez-vous ») : le parent indique un motif, l'interlocuteur souhaité et ses disponibilités.
  - L'école **confirme** en fixant la date, l'heure et le lieu, ou **refuse** avec un message.
  - Le parent est notifié.
- **Convocation de l'école** : l'école choisit l'élève, le parent (un numéro ou tous les numéros de l'élève), la date et l'heure, le lieu et le motif.
  - Le parent est notifié.
  - Le parent répond « Je serai présent » ou « Je ne pourrai pas venir », avec un message.
  - L'école voit la réponse.
- **Côté école**, une page **« Rendez-vous »** (groupe `SCOLARITE`, et les professeurs pour ceux qui les concernent) regroupe :
  - les demandes à traiter ;
  - l'agenda des rendez-vous confirmés ;
  - un bouton pour marquer un rendez-vous « honoré » ou « annulé ».
- Un rendez-vous confirmé apparaît aussi dans l'**Agenda** de l'espace famille, le jour prévu.
- Les notifications relèvent de la catégorie « rendez-vous ».

**Écarts et précisions de l'implémentation (C3, livré)**

- `telephones` est une **liste** : une convocation à tous les parents est **un seul** rendez-vous ; chaque parent répond séparément (table `ReponseRendezVous`, une réponse par numéro, modifiable jusqu'à l'heure du rendez-vous). Le champ unique `presence_famille` de la conception est donc remplacé par cette table.
- Une demande du parent ne concerne que **son** numéro ; l'autre parent ne la voit pas.
- La vie scolaire (groupe `SCOLARITE`) voit et traite **tous** les rendez-vous, y compris ceux d'un professeur (c'est l'agenda de l'école) ; un professeur ne voit et ne traite que les siens. Une convocation faite par un professeur est avec lui ; il ne convoque que pour un élève de ses classes.
- « Confirmer » sert aussi à **reprogrammer** un rendez-vous confirmé : le parent est renotifié.
- Le parent **annule** sa propre demande (en attente ou confirmée), mais pas une convocation : il répond « Je ne pourrai pas venir » avec un message.
- « Honoré » n'est possible qu'une fois l'heure passée.
- Au plus **5 demandes en attente** par numéro.
- Heures saisies et affichées en **heure de Dakar (UTC)**, indépendamment du fuseau du téléphone ou du poste.
- La suppression d'un élève purge aussi ses rendez-vous.

## Choix prudents pris sans question

- Les **professeurs** publient seulement pour leurs classes et ne voient que leurs propres annonces et conversations.
- Une **annonce ne se modifie pas** : on la supprime et on en publie une autre.
- La **réponse à un sondage** est définitive.
- Les **nouvelles catégories de notification** (annonces, messages, rendez-vous) sont toujours proposées au parent, qui peut les couper. Elles ne dépendent pas de l'interrupteur des alertes programmées de l'école.
