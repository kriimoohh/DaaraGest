# Plan : politiques RLS sur les tables sans `etablissement_id`

> **Statut : option A2 retenue. Lot 1 en production** (25 décembre 2026). **Lot 2 et tables globales écrits** (migration `20261225100000_rls_tables_filles_lot2`) : un merge sur `main` l'applique en production au démarrage de l'API.

## 1. Situation (avant le lot 1)

92 tables. 66 ont une politique `isolation_etablissement`. 26 n'en ont pas : le rôle `daaragest_app` les lit et les écrit toutes écoles confondues. Seuls les filtres du code les protègent.

| Table parente (déjà protégée, sauf mention) | Tables filles |
|---|---|
| `Eleve` | `Note`, `Bulletin`, `PaiementEleve`, `Parent`, `Inscription`, `NoteEvaluation`, `InscriptionActivite`, `PresenceActivite` |
| `Utilisateur` | `Personnel`, `RefreshToken` |
| `Personnel` (elle-même fille) | `PaiementPersonnel`, `PresencePersonnel`, `PersonnelCarte`, `Pointage`, `HeureTravail`, `PersonnelMatiereClasse` |
| `Classe` | `ClasseMatiere`, `ClasseMatierePeriode`, `InscriptionClasse` |
| `Conversation` | `ConversationParticipant`, `MessageConversation` |
| `Activite` | `SeanceActivite` |
| `InscriptionActivite` (elle-même fille) | `EvaluationActivite` |
| Aucune (tables globales) | `Role`, `MesureServeur`, `TailleBase` |

## 2. Revue des accès

274 accès directs à ces tables ont été relevés dans `backend/src` : 71 filtrent visiblement par `etablissement_id`, 203 ont été relus un par un. Presque tous sont précédés d'un contrôle du parent (élève, classe, personnel…).

Les exceptions étaient toutes du même type : un identifiant reçu du client, enregistré sans vérifier son école. Elles sont corrigées avec ce plan et couvertes par `rbac/tables-filles.itest.ts` :

- activités : inscription d'un élève, présences d'une séance (lecture et saisie) ;
- évaluations : saisie en lot ;
- élèves : inscription simple et en lot (année, classes) ;
- finances : inscription liée à un paiement.

Restent à revoir, dans des tables qui ont déjà une politique : `annee_scolaire_id` à la saisie des absences et les champs partiels de la modification d'un créneau d'emploi du temps. La ligne reste dans la bonne école, mais sa référence n'est pas contrôlée.

## 3. Options

Mesures sur une base jetable : 10 écoles, 10 000 élèves, 450 000 notes, sous le rôle `daaragest_app`.

| Option | Notes d'une classe | Notes d'une école | Données modifiées | Force |
|---|---|---|---|---|
| Aujourd'hui (sans politique) | 0,5 ms | 9 ms | — | code seul |
| A1. Politique par le parent, `EXISTS` | 141 ms | 21 ms | aucune | bonne |
| **A2. Politique par le parent, `IN`** | **21 ms** | **22 ms** | **aucune** | **bonne** |
| B. Colonne `etablissement_id` recopiée | 6,5 ms | 10 ms | toutes les lignes | la meilleure avec des clés étrangères composées |

Les 381 tests d'intégration passent avec les 23 politiques de l'option A.

**Recommandation : A2 pour les 23 tables.** Pas de donnée à recopier, retour arrière immédiat, coût d'environ 20 ms par requête à cette taille. L'option B ne se justifie que pour une table dont la lenteur serait mesurée en production (`Note` d'abord).

```sql
ALTER TABLE "Note" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "Note"
  USING      ("eleve_id" IN (SELECT e."id" FROM "Eleve" e))
  WITH CHECK ("eleve_id" IN (SELECT e."id" FROM "Eleve" e));
```

La sous-requête lit `Eleve` sous sa propre politique : elle ne renvoie que les élèves de l'école courante.

**Ce que A2 ne couvre pas :** le contrôle porte sur le parent principal. Les autres clés (par exemple `PaiementEleve.inscription_id`) restent contrôlées par le code, sauf à les ajouter au `WITH CHECK`. Les requêtes brutes et non authentifiées restent hors RLS.

## 4. Étapes proposées

1. **Lot 1, données sensibles** : `Personnel`, `PaiementPersonnel`, `Parent`, `PaiementEleve`, `Note`, `Bulletin`, `Inscription`, `RefreshToken`.
2. **Lot 2** : les 15 autres tables filles, dans l'ordre parent puis fille.
3. **Tables globales** : `Role` en lecture seule pour `daaragest_app` ; aucun droit sur `MesureServeur` et `TailleBase`. À vérifier d'abord : ces deux tables ne sont écrites et lues que hors isolation.
4. **Requêtes brutes** : les faire passer par le rôle isolé, ou justifier chaque exception.
5. **Tests** : retirer chaque table de la liste `SANS_POLITIQUE` de `rbac/rls.itest.ts` au fur et à mesure.

Une PR par lot, avec une sauvegarde vérifiée avant chaque merge et une surveillance des erreurs et des temps de réponse après.

**Retour arrière** : `RLS_ACTIF=false` coupe toute l'isolation par la base sans déploiement de code, à n'utiliser qu'en urgence. Pour une seule table : `ALTER TABLE "…" DISABLE ROW LEVEL SECURITY;`.

## 5. Décisions attendues

- Créneau du merge du lot 2, qui applique la migration en production.
