# Espace famille — Lot E « Devoirs rendus en photo » (conception)

Date : 2026-11-29. Arbitrage de l'utilisateur :

- **E10 = A** : la famille envoie des **photos du devoir fait**. Le **professeur de la matière** les voit dans le cahier de texte et **commente**.

Tant que l'espace élève (lot F) n'existe pas, c'est le **parent** qui dépose, depuis l'espace famille. Le lot F réutilisera le même modèle.

## Données

`RenduDevoir`, un rendu par élève et par devoir :

- `etablissement_id`, `devoir_id`, `eleve_id` ;
- `telephone` : le numéro qui a déposé ;
- `commentaire_famille` (facultatif, 300 caractères) ;
- `commentaire_prof`, `commente_par`, `commente_le` ;
- `created_at`, `updated_at` ;
- unique (`devoir_id`, `eleve_id`).

`PhotoRendu` : `rendu_id`, `ordre`, `mime`, `donnees` (octets), `taille`.

- De 1 à **3 photos** par rendu, de **600 Ko** au plus chacune (comme les justificatifs d'absence).
- Les photos sont réduites dans le navigateur avant l'envoi.

Les deux tables sont isolées par RLS. Supprimer un devoir supprime ses rendus et leurs photos (cascade). Supprimer un élève supprime ses rendus.

## Côté famille

Dans l'onglet **Devoirs** de l'enfant, chaque devoir affiche :

- un bouton « **Rendre en photo** » ;
- une fois rendu, l'état « Rendu », puis le **commentaire du professeur**.

Règles :

- le devoir est celui d'une classe de l'enfant, pour l'année en cours ;
- dépôt possible **du jour où le devoir est donné jusqu'à 7 jours après l'échéance** ;
- tant que le professeur n'a pas commenté, la famille peut **remplacer** les photos ou **retirer** le rendu ;
- après le commentaire, le rendu est figé ;
- un rendu appartient à l'enfant : **tous ses parents** le voient, quel que soit le numéro qui l'a déposé.

## Côté école (cahier de texte)

Un onglet « **Devoirs rendus** » dans le cahier de texte :

- la liste des devoirs qui ont des rendus, avec le nombre de rendus et le nombre de rendus **à voir** (pas encore commentés) ;
- en ouvrant un devoir : chaque élève, ses photos (agrandissables), le mot de la famille et un champ de commentaire.

Qui voit et commente :

- le **professeur** auteur du devoir, ou affecté à cette classe et cette matière ;
- la **direction** (groupe `DIRECTION`).

Le commentaire peut être modifié ; la famille voit la dernière version.

## Notifications

- Quand le professeur commente, la famille reçoit une notification dans une catégorie nouvelle, « **devoirs** », qu'elle peut couper.
- Un dépôt ne notifie **pas** le professeur, pour éviter 30 notifications par devoir : l'onglet affiche un compteur « à voir ».

## Précisions de l'implémentation (livré)

- Les routes famille : `GET /famille/enfants/:id/rendus`, `PUT|DELETE /famille/enfants/:id/devoirs/:devoir_id/rendu`, `GET …/rendu/photos/:ordre`. Côté école : `/api/v1/rendus-devoirs` (groupe `ACADEMIQUE` ; périmètre filtré dans le service).
- Un dépôt **remplace** toutes les photos précédentes (pas d'ajout photo par photo).
- Le gestionnaire (groupe `ACADEMIQUE` mais ni direction ni professeur) ne voit aucun rendu.
- L'onglet « Devoirs rendus » du cahier de texte affiche le nombre de rendus à voir.

## Choix prudents pris sans question

- Le dépôt par le parent tient lieu de dépôt par l'élève jusqu'au lot F.
- La fenêtre de dépôt va jusqu'à 7 jours après l'échéance.
- Le rendu est figé une fois commenté.
- Le dépôt ne notifie pas le professeur.
