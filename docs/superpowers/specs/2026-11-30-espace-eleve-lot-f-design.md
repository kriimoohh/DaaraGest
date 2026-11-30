# Espace élève — Lot F (conception)

Date : 2026-11-30. Arbitrages de l'utilisateur (questions 11 à 13) :

- **F11 = A** : l'élève se connecte avec son **matricule** et un **mot de passe remis par l'école**, sur une fiche imprimable par classe.
- **F12 = A** : l'école **choisit les niveaux** qui ont accès à l'espace élève.
- **F13 = B** : le parent **ne peut pas couper** l'accès de son enfant. Seule l'école le peut.

Point de départ : §14 de `2026-11-28-espace-famille-lot-a-design.md`.

## Comptes et connexion

**Données**

- `Niveau.espace_eleve` (booléen, faux par défaut) : niveau ouvert à l'espace élève.
- `CompteEleve` :
  - `etablissement_id`, `eleve_id` (unique) ;
  - `mot_de_passe` (bcrypt) et `doit_changer` (vrai après chaque mot de passe donné par l'école) ;
  - `actif` ;
  - `echecs` et `bloque_jusqua` (verrouillage) ;
  - `langue`, `derniere_connexion`.
- `SessionEleve` : comme `SessionFamille`. Un jeton de renouvellement par appareil, haché, remplacé à chaque usage. Session de **90 jours glissants**.
- Ces tables sont isolées par RLS. La suppression d'un élève les supprime.

**Éligibilité** : l'élève est actif et inscrit (actif) cette année dans au moins **une classe dont le niveau est ouvert**. Une classe sans niveau n'est pas éligible.

**Connexion** (`/eleve/connexion`) : code de l'école, matricule (sans tenir compte des majuscules) et mot de passe.

- Réponse identique pour « matricule inconnu », « mauvais mot de passe », « compte désactivé » et « non éligible », pour ne pas révéler qu'un matricule existe.
- Après **5 échecs**, le compte est bloqué **15 minutes**. S'y ajoute la limite de débit par adresse.
- Après un mot de passe donné par l'école, l'élève doit **choisir le sien** (8 caractères au moins) avant d'accéder à quoi que ce soit.

**Jeton** : `typ: 'eleve'`, cookie limité au chemin `/api/v1/eleve`.

- Il est refusé par les routes du personnel et par celles de la famille, comme le jeton famille est refusé ailleurs.
- L'état de la session est revérifié à chaque requête (cache de 15 s) : session révoquée, compte désactivé, école suspendue, niveau refermé.

## Côté école

Dans « Accès des familles », un onglet **« Espace élève »** :

- **Niveaux ouverts** : cases à cocher (groupe `GESTION`).
- **Par classe** (groupe `SCOLARITE`) : la liste des élèves avec l'état de leur compte (aucun, à activer, actif, désactivé, non éligible).
  - « **Imprimer les fiches** » crée un mot de passe pour les élèves **qui n'ont pas encore de compte**, et produit une fiche par élève (matricule, mot de passe, adresse, QR vers la page de connexion), deux par page A4.
  - « Imprimer pour **toute la classe** » réinitialise aussi les comptes existants, après confirmation.
  - Par élève : **réinitialiser** le mot de passe (affiché une seule fois et imprimable), **désactiver** ou réactiver.
- Le mot de passe n'est **jamais stocké en clair** : seule la fiche le porte.
- Chaque action est inscrite au journal d'audit.

## Espace élève (`/eleve`)

En **lecture seule**, comme l'espace famille d'un enfant, **sans** les paiements :

- Agenda (emploi du temps avec les changements de cours, devoirs, événements) ;
- Notes, bulletins (PDF), évaluations, absences, activités ;
- Graphiques ;
- Devoirs.

**Pas** de carnet, de messagerie, de rendez-vous ni d'annonces : ils s'adressent aux parents.

**Devoirs rendus** : l'élève rend lui-même ses devoirs en photo (lot E). Le rendu est le même que celui de ses parents : un seul rendu par devoir, que l'un ou l'autre peut déposer tant que le professeur n'a pas commenté. Le professeur voit « déposé par l'élève » ou « par la famille ».

Pas de notifications pour l'élève dans ce lot, faute de numéro propre.

## Précisions de l'implémentation (livré)

- Routes élève : `/api/v1/eleve` (`connexion`, `renouveler`, `deconnexion`, `moi`, `mot-de-passe`, `donnees`, `agenda`, `graphiques`, `bulletins/:id/pdf`, `rendus`, `devoirs/:id/rendu`). Routes école : `/api/v1/acces-eleves` (`niveaux` GET pour `SCOLARITE`, PUT pour `GESTION` ; `classes/:id`, `fiches`, `eleves/:id/reinitialiser`, `eleves/:id`).
- Un élève sans compte peut recevoir sa fiche individuelle (« Créer et imprimer »).
- La fiche porte aussi l'adresse de connexion en clair, sous le QR.
- Changer son mot de passe déconnecte les **autres** appareils de l'élève. Un nouveau mot de passe donné par l'école, ou un compte coupé, les déconnecte **tous**. Une session ne revit pas quand le compte est rétabli.
- Un rendu déposé par l'élève est marqué `telephone = 'eleve'`. Le professeur voit « par l'élève ».
- Nouvelle action d'audit `ESPACE_ELEVE` (niveaux, fiches, réinitialisation, coupure, rétablissement).

## Choix prudents pris sans question

- « Imprimer les fiches » ne réinitialise **pas** les comptes existants par défaut.
- Les messages d'erreur de connexion sont identiques, quel que soit le cas.
- Verrouillage de 15 minutes après 5 échecs.
- Session de 90 jours (plus courte que les 180 jours des parents).
- L'élève ne voit pas les paiements ni les échanges école ↔ parents.
- Pas de notifications pour l'élève.
