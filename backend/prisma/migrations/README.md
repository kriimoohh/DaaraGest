# Migrations Prisma

## Baseline du 2026-06-07

L'historique des 40 migrations initiales (6 mai → 6 juin 2026) a été **consolidé
en une seule migration baseline** : `00000000000000_baseline`.

**Pourquoi ?** L'ancien historique n'était plus rejouable depuis zéro : certaines
migrations avaient été éditées en place (ex. `20260508_rename_caissier_role`
référençait `Role.libelle_ar`, colonne retirée plus tard) et certaines colonnes
du schéma (ex. `ConfigNotes.montant_mensualite`) n'étaient créées par aucune
migration. Conséquence : `prisma migrate deploy` sur une base vierge échouait
(nouvel env, onboarding dev, test d'intégration CI).

**Comment la baseline a été produite :**
1. La prod a d'abord été réconciliée pour correspondre exactement à `schema.prisma`
   (renommage de contraintes/index, suppression de défauts SQL et de la colonne
   orpheline `PersonnelMatiereClasse.coefficient`).
2. `prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma`
   a généré le SQL de création complet (50 tables à l'époque ; le schéma compte aujourd'hui 57 modèles).
3. La baseline a été marquée appliquée sur la prod via
   `prisma migrate resolve --applied 00000000000000_baseline`, puis les anciennes
   lignes de `_prisma_migrations` ont été nettoyées.

L'ancien historique reste consultable dans l'historique git (commit de squash) et
dans les sauvegardes `~/daaragest-backups/` (dump + `baseline_proven_*.sql`).

**Vérifié :** replay de la baseline sur base vierge = OK, et `migrate diff`
baseline ↔ `schema.prisma` = vide (aucune dérive).

## Convention pour les nouvelles migrations

Format strict `YYYYMMDDHHMMSS_libelle_snake_case` avec **heures réelles**, créées
via `npx prisma migrate dev --name <libelle>`. Ne **jamais** éditer une migration
déjà appliquée : ajouter une nouvelle migration à la place.

## Migrations postérieures à la baseline

Depuis la baseline, 35 migrations ont été ajoutées (de `20260614…` à
`20261025000000_etablissement_plateforme`). Elles sont appliquées automatiquement au
déploiement (`prisma migrate deploy` dans `backend/entrypoint.sh`), puis le seed
idempotent `prisma/seed-prod.cjs` s'exécute. Jalons :

- filières génériques : `filiere_entite`, `inscription_classe`, puis suppression
  des colonnes string (`filieres_drop_string`) ;
- bulletins : modèles éditables, combinés, génération horodatée ;
- notation : échelle par niveau, consolidation des mentions ;
- cahier de texte et visa (`cahier_de_texte`, `cahier_visa`) ;
- `restore_seq_recu_numero` : la séquence des numéros de reçu avait été perdue
  par un nettoyage de schéma et est recréée (idempotente) ;
- `role_conseiller_pedagogique` et `token_version` (révocation des sessions) ;
- `index_performance` : index manquants sur les tables les plus consultées ;
- multi-établissement : `multi_etablissement` (identifiant unique **par école**,
  drapeau `super_admin`), `rls_isolation` (rôle `daaragest_app` + politique
  `isolation_etablissement` sur les 32 tables portant `etablissement_id` et sur
  `Etablissement`), `etablissement_plateforme` (colonne `est_plateforme` +
  établissement technique `PLATEFORME`).
- espace famille, lot A1 : `famille_socle` (colonne `Parent.telephone_norm` remplie par la
  fonction SQL `normaliser_telephone` — **identique** à `src/utils/telephone.ts`, vérifié par
  `utils/telephone.itest.ts` —, tables `CompteFamille`, `CodeConnexionFamille`, `SessionFamille`,
  `ConfigWhatsApp`, `MessageWhatsApp` avec RLS).

**Règle RLS** : toute nouvelle table portant `etablissement_id` doit, dans sa
migration, activer la RLS et recevoir la politique `isolation_etablissement`
(voir `20261024000000_rls_isolation`). Le test `rbac/rls.itest.ts` échoue sinon.

Une installation neuve (base vierge) est vérifiée par la CI : migrations rejouées
depuis zéro, puis `seed-prod.cjs` exécuté deux fois.
