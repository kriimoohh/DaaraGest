# Espace famille — Lot B3 « Carnet de correspondance » (conception)

Date : 2026-11-29. Conception validée par l'utilisateur (« oui ça me convient »).

## Arbitrages (à ne pas re-décider)

- **Deux sens, par enfant** : l'école écrit aux parents, et les parents répondent ou écrivent à l'école. Un mot de l'école peut demander un **« vu et signé »**.
- **Pas de WhatsApp** : l'information passe par l'espace famille (compteur sur l'onglet) et par une **notification de l'appli**, ajoutée après le lot Notifications.
- **Côté école, la vie scolaire seulement** (groupe `SCOLARITE`) voit tout le carnet de l'école. DaaraGest n'a pas de « professeur principal ».

## Données (RLS)

| Table | Contenu |
|---|---|
| `MotCarnet` | Échange sur un élève : `objet`, `origine` (ecole \| famille), `cree_par` ou `cree_par_telephone`, `signature_requise`, `non_lu_ecole`, `dernier_message_le`. |
| `MessageCarnet` | `auteur` (ecole \| famille), `utilisateur_id` ou `telephone`, `texte` (2000 caractères au plus). |
| `SignatureCarnet` | Une signature par numéro de parent, unique, définitive. |
| `LectureCarnet` | Dernière lecture d'un mot par un numéro, pour calculer les non lus côté famille. |

## Parcours

**École** (page « Carnet de correspondance », menu Communication)

- Une liste filtrable : tous, non lus, signatures en attente, par classe.
- Ouvrir un échange le marque lu. On y voit les messages, avec le nom de l'auteur pour l'école, puis les signatures (numéro et date).
- On peut répondre depuis l'échange ouvert.
- **Nouveau mot** à un élève ou à **toute une classe**. Une classe crée **un échange par élève**, pour que chaque famille réponde pour son enfant.
- Les parents de l'élève sont **notifiés** de chaque mot ou réponse de l'école (catégorie « carnet »).

**Famille** (onglet « Carnet » de l'enfant, avec le nombre de mots non lus ou à signer)

- La liste des mots, avec les marques « Nouveau » et « À signer ».
- Ouvrir un mot le marque lu pour ce numéro.
- Un bouton **« Vu et signé »** apparaît sur les mots de l'école qui le demandent. Chaque parent signe pour lui-même.
- Le parent peut répondre, ou **« Écrire à l'école »** (objet et message).
- Côté famille, l'école signe « L'école » : le nom de la personne du personnel n'apparaît pas.
- Chaque message de la famille envoie une **notification interne** à la vie scolaire et marque l'échange « non lu » côté école.

**Signatures en attente** : un mot reste dans ce filtre tant que **tous les numéros de parent** de l'élève n'ont pas signé (au moins une signature).

## Limites

- 30 messages par jour et par numéro de parent.
- Objet : 150 caractères au plus. Texte : 2000 caractères au plus.
- Un mot de la famille ne se signe pas.

## Préférences de notification

Une 5ᵉ catégorie, **« Carnet de correspondance »**, est toujours proposée au parent, même si l'école a désactivé ses alertes programmées.

## Tests

`carnet.itest.ts` couvre :

- un mot à une classe : un échange par élève et 3 notifications ;
- lu et non lu ;
- la signature : une par numéro, aucun effet si on signe deux fois, une pour chaque parent ;
- le filtre « signatures en attente » ;
- les réponses dans les deux sens, avec notification interne et compteurs ;
- un mot de la famille, impossible à signer ;
- le cloisonnement : autre enfant, mot d'un autre enfant, autre école ;
- les droits : un professeur reçoit 403 ;
- la validation et la limite quotidienne.
