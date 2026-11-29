# Espace famille — Lot B2 « Justification d'absence en ligne » (conception)

Date : 2026-11-29. Suite du lot B (voir `2026-11-28-espace-famille-lot-b1-alertes-design.md` §1).

## 1. Arbitrages de l'utilisateur (à ne pas re-décider)

| Sujet | Décision |
|---|---|
| Validation | Une **personne de la vie scolaire** valide chaque demande (file « à traiter »). L'absence ne passe à « justifiée » qu'après acceptation. |
| Contenu | Un **motif choisi dans une liste** (maladie, raison familiale, transport, autre), un **commentaire**, une **photo facultative** (certificat, mot). |
| Portée | Le parent **justifie une absence ou un retard déjà relevé**, et peut aussi **prévenir d'une absence à venir** (une date ou une période). |
| Décision | Elle est **visible seulement dans l'espace famille**. Il n'y a **pas** de message WhatsApp. |

Valeurs par défaut fixées pendant la conception et acceptées par l'utilisateur :

- **Qui valide** : le groupe `SCOLARITE` (admin, directeur, conseiller pédagogique, gestionnaire, agent de scolarité). Les professeurs ne valident pas.
- **Délais** : une justification porte sur une absence des **30 derniers jours** ; une absence peut être prévue jusqu'à **60 jours** à l'avance, sur 30 jours au plus.

## 2. Données (toutes isolées par RLS)

**`JustificationAbsence`**

- Champs : `etablissement_id`, `eleve_id`, `telephone` (numéro du parent qui envoie), `type` (`justification` \| `prevision`), `absence_id?` (pour une justification), `date_debut`, `date_fin` (dates seules ; une justification couvre un seul jour), `motif`, `commentaire?`.
- Statut : `statut` (`en_attente` \| `acceptee` \| `refusee`), avec `motif_refus?`, `traite_par?` et `traite_le?`.
- Index : `(etablissement_id, statut, created_at)` et `(eleve_id)`.

**`PieceJustificative`**

- Champs : `justification_id` (unique, supprimée avec la demande), `etablissement_id`, `mime`, `donnees` (octets), `taille`.
- La photo est chargée **seulement** quand on l'ouvre.
- Formats acceptés : JPEG, PNG ou WebP, **600 Ko au plus**. Le téléphone la réduit avant l'envoi (1600 px, JPEG).

## 3. Parcours

**Parent** (onglet Absences de l'enfant, espace famille seulement) :

- **« Justifier »** apparaît sur chaque absence ou retard **non justifié** des 30 derniers jours, sauf si une demande est déjà en attente pour cette absence.
- **« Prévenir d'une absence »** : une date ou une période, le motif, le commentaire et la photo.
- La liste des demandes de l'enfant montre leur statut. Une demande refusée affiche son motif. Les deux parents voient les mêmes demandes.
- Limite : **20 demandes par jour et par numéro**.

**École** (Absences élèves → onglet **« Justifications »**, avec un compteur) :

- La file des demandes en attente (élève, classe, dates, motif, commentaire, photo) et l'historique des demandes traitées.
- **Accepter** :
  - Pour une justification : l'absence passe à `justifiee = true`, et le motif reprend le libellé et le commentaire. Si l'absence a été supprimée ou passée à « présent » entre-temps, l'école reçoit l'erreur 409 « Cette absence a été corrigée entre-temps » ; elle peut alors refuser la demande.
  - Pour une absence prévue : une fiche « absent, justifié » est créée pour chaque **jour de cours** de la période (`ConfigNotes.jours_cours`, hors vacances et fermetures du calendrier) et pour **chaque classe** de l'élève (FR, AR…). Une fiche déjà notée « présent » n'est jamais écrasée.
- **Refuser** : le motif de refus est obligatoire.
- Chaque nouvelle demande déclenche une **notification dans DaaraGest** pour la vie scolaire. Chaque décision entre au journal d'audit (`JUSTIFICATION_ABSENCE`, codes `acceptee` et `refusee`).

**Feuille d'appel** : elle **ne retire jamais** une justification acceptée. Si une demande acceptée couvre l'élève à cette date et que le professeur le note absent ou en retard, la fiche reste justifiée et garde son motif. S'il le note « présent », c'est son appel qui fait foi.

## 4. API

**Espace famille** (enfant rattaché au numéro connecté, sinon 404) :

- `GET /api/v1/famille/enfants/:id/justifications`
- `POST /api/v1/famille/enfants/:id/justifications` avec `{ type, absence_id? | date_debut + date_fin, motif, commentaire?, photo? }`, où `photo` est un data URL.

**Personnel** (groupe `SCOLARITE`) :

- `GET /api/v1/justifications?statut=en_attente|traitees`
- `GET /api/v1/justifications/compteur`
- `GET /api/v1/justifications/:id/photo`
- `POST /api/v1/justifications/:id/accepter`
- `POST /api/v1/justifications/:id/refuser` avec `{ motif_refus }`

## 5. Tests

**Tests unitaires**

- jours de cours d'une période (week-end, jour non travaillé, vacances) ;
- décodage et contrôle de la photo (format, taille) ;
- validation des dates (30 jours en arrière, 60 jours en avant).

**Tests d'intégration**

- les deux parcours complets jusqu'à l'acceptation, avec fiches créées dans chaque classe ;
- la feuille d'appel qui conserve la justification ;
- l'absence corrigée entre-temps (409) et le refus avec son motif ;
- le cloisonnement : un autre enfant ou un autre numéro donne 404 ; une autre école ne voit rien ;
- les droits : un professeur reçoit 403 ;
- les doublons et la limite quotidienne ;
- la notification interne ;
- la RLS sur les 2 tables.

## 6. Livraison

Une seule PR, avec sa migration. Elle n'est fusionnée qu'avec un « oui fusionne » explicite, après une sauvegarde de la base.
