-- Isolation des établissements par la base, lot 1 : les tables sensibles SANS etablissement_id
-- (docs/PLAN-RLS-TABLES-FILLES.md, option A2). Aucune donnée n'est lue ni modifiée.
--
-- La ligne suit son parent : la sous-requête lit le parent sous SA propre politique, elle ne renvoie donc
-- que les parents de l'école courante. « IN » et non « EXISTS » : environ sept fois plus rapide sur Note.
-- Le compte de connexion n'est pas soumis aux politiques (connexion, scripts, migrations : inchangés).
--
-- Retour arrière, table par table : ALTER TABLE "…" DISABLE ROW LEVEL SECURITY;

ALTER TABLE "Personnel" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "Personnel"
  USING ("utilisateur_id" IN (SELECT p."id" FROM "Utilisateur" p))
  WITH CHECK ("utilisateur_id" IN (SELECT p."id" FROM "Utilisateur" p));

ALTER TABLE "RefreshToken" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "RefreshToken"
  USING ("utilisateur_id" IN (SELECT p."id" FROM "Utilisateur" p))
  WITH CHECK ("utilisateur_id" IN (SELECT p."id" FROM "Utilisateur" p));

ALTER TABLE "PaiementPersonnel" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PaiementPersonnel"
  USING ("personnel_id" IN (SELECT p."id" FROM "Personnel" p))
  WITH CHECK ("personnel_id" IN (SELECT p."id" FROM "Personnel" p));

ALTER TABLE "Parent" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "Parent"
  USING ("eleve_id" IN (SELECT p."id" FROM "Eleve" p))
  WITH CHECK ("eleve_id" IN (SELECT p."id" FROM "Eleve" p));

ALTER TABLE "PaiementEleve" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PaiementEleve"
  USING ("eleve_id" IN (SELECT p."id" FROM "Eleve" p))
  WITH CHECK ("eleve_id" IN (SELECT p."id" FROM "Eleve" p));

ALTER TABLE "Note" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "Note"
  USING ("eleve_id" IN (SELECT p."id" FROM "Eleve" p))
  WITH CHECK ("eleve_id" IN (SELECT p."id" FROM "Eleve" p));

ALTER TABLE "Bulletin" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "Bulletin"
  USING ("eleve_id" IN (SELECT p."id" FROM "Eleve" p))
  WITH CHECK ("eleve_id" IN (SELECT p."id" FROM "Eleve" p));

ALTER TABLE "Inscription" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "Inscription"
  USING ("eleve_id" IN (SELECT p."id" FROM "Eleve" p))
  WITH CHECK ("eleve_id" IN (SELECT p."id" FROM "Eleve" p));
