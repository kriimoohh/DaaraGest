# Espace famille — Lot D « Suivi » (conception)

Date : 2026-11-29. Arbitrages de l'utilisateur :

- **D8 = B** : les cours annulés sont saisis **seulement à la main**. Une absence de professeur n'annule pas ses cours automatiquement, car il y a parfois un professeur remplaçant.
- **D9 = A** : des graphiques de la moyenne de l'enfant, par période et par matière, comparée à la moyenne de la classe.

Le lot est livré en **deux PR** : D1 (changements de cours) et D2 (graphiques). Chacune passe par la CI, la sauvegarde de la base et la vérification en prod.

## D1 — Changements de cours

**Données** : `ChangementCours`.

- `etablissement_id`, `creneau_id` (le cours de l'emploi du temps) et `date` (le jour concerné).
- `type` : `annule` ou `remplace`.
- `remplacant_id` (un `Personnel`), pour un remplacement.
- `salle` (facultatif) : nouvelle salle.
- `commentaire` (facultatif) : visible des familles.
- `cree_par`, `created_at`, `updated_at`.
- Unique par (`creneau_id`, `date`) : un seul changement par cours et par jour. Le modifier remplace l'ancien ; le **rétablir** le supprime.
- Isolée par RLS.

**Qui saisit** : la vie scolaire et la direction (groupe `SCOLARITE`). Un professeur ne saisit pas.

**Saisie** : dans la page Emploi du temps, un onglet « Changements ».

1. On choisit la classe et le jour.
2. Les cours de ce jour s'affichent.
3. Pour chaque cours, trois actions :
   - « Annuler le cours » ;
   - « Remplaçant », avec le choix du professeur et, au besoin, de la salle ;
   - « Rétablir ».
4. En dessous, la liste des changements à venir de la classe.

Contrôles :

- la date est aujourd'hui ou plus tard ;
- elle tombe le bon jour de la semaine pour ce créneau ;
- le remplaçant est un personnel de l'école.

**Espace famille (Agenda)** :

- un cours annulé reste affiché, **barré**, avec la mention « Cours annulé » et le commentaire ;
- un cours remplacé affiche « Remplacé par M. X » et la nouvelle salle.

**Notifications** : une annulation de cours, pour aujourd'hui ou les 7 jours suivants, envoie une notification aux parents de la classe.

- Elle relève d'une catégorie nouvelle, « cours », que le parent peut couper.
- Un remplacement ne notifie pas, car le cours a lieu.
- Rétablir un cours annulé notifie « cours rétabli », pour la même période.

**Précisions de l'implémentation (D1, livré)**

- La saisie est ouverte à la direction, au conseiller pédagogique, au gestionnaire et à l'agent de scolarité (groupe `SCOLARITE`). Le pointeur et les professeurs n'y ont pas accès.
- Le remplaçant doit être un personnel **actif** de l'école.
- Modifier le commentaire d'une annulation ne renvoie pas de notification. Passer d'« annulé » à « remplacé » notifie « cours rétabli ».
- Supprimer un cours de l'emploi du temps supprime ses changements (cascade).
- Le cloisonnement entre écoles repose sur le filtre applicatif **et** sur la RLS. Les tests d'intégration tournent sous RLS : retirer le seul filtre applicatif reste bloqué par la base, ce qui est le comportement voulu.
- Reste à faire : afficher les cours annulés dans « Ma journée » du professeur (cahier de texte).

## D2 — Graphiques de notes

Un **onglet « Graphiques »** dans l'espace famille, par enfant.

**Par période** : la moyenne générale de l'enfant (bulletin de chaque filière) et la moyenne générale de la classe (moyenne des bulletins des élèves de la même classe).

**Par matière, pour la période choisie** :

- la note de l'enfant ;
- la moyenne, le minimum et le maximum de la classe dans cette matière.

**Évolution d'une matière** au fil des périodes : l'enfant et la classe.

**Échelle** :

- tout est ramené à l'**échelle d'affichage du niveau** (`Niveau.note_max`, sinon `ConfigNotes.note_max`), comme les bulletins ;
- une note est normalisée par son barème effectif.

**Confidentialité** : seules des statistiques de classe sont exposées (moyenne, minimum, maximum). Aucune note d'un autre élève n'est visible.

- Une matière où moins de **3 élèves** ont une note n'affiche pas de statistiques de classe, pour qu'on ne puisse pas déduire la note d'un camarade.

**Calcul** : côté serveur, à la demande (pas de stockage). Les graphiques sont dessinés en SVG simple, sans nouvelle bibliothèque.

**Précisions de l'implémentation (D2, livré)**

- Une matière n'apparaît que si l'enfant y a au moins une note ; seuls les camarades **inscrits actifs** dans la même classe comptent.
- La moyenne générale vient des bulletins de chaque filière (FR, AR, EN) ; le bulletin combiné n'est pas tracé.
- Si une donnée dépasse l'échelle (barème mal saisi), l'axe s'étend jusqu'au multiple de 5 supérieur, pour qu'aucune marque ne sorte du cadre.
- Les couleurs des séries (`--serie-eleve`, `--serie-classe`) sont validées pour le daltonisme en clair et en sombre. Les deux séries sont aussi distinguées par la forme (point, trait, bande) et par les valeurs écrites.
- Une vue **tableau** donne les mêmes chiffres, pour l'accessibilité et l'impression.

## Choix prudents pris sans question

- Le professeur ne saisit pas les changements de cours : la vie scolaire centralise.
- Seuil de 3 notes pour afficher les statistiques de classe.
- Les cours annulés restent affichés (barrés) plutôt que retirés, pour que le parent comprenne pourquoi l'enfant rentre plus tôt.
