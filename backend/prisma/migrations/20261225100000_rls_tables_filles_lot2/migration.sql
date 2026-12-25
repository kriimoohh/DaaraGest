-- Isolation des établissements par la base, lot 2 : les 15 tables filles restantes, puis les 3 tables
-- globales (docs/PLAN-RLS-TABLES-FILLES.md, option A2). Aucune donnée n'est lue ni modifiée.
--
-- Comme au lot 1, la ligne suit son parent. Une table de liaison a plusieurs parents : la lecture en suit un,
-- l'ÉCRITURE les contrôle tous. Les clés étrangères ne le font pas (PostgreSQL les vérifie sans la RLS) :
-- sans cela, un élève d'une autre école pourrait être rattaché à une évaluation de la sienne.
--
-- Retour arrière, table par table : ALTER TABLE "…" DISABLE ROW LEVEL SECURITY;

ALTER TABLE "ClasseMatiere" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ClasseMatiere"
  USING ("classe_id" IN (SELECT p."id" FROM "Classe" p))
  WITH CHECK ("classe_id" IN (SELECT p."id" FROM "Classe" p)
    AND "matiere_id" IN (SELECT p."id" FROM "Matiere" p));

ALTER TABLE "ClasseMatierePeriode" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ClasseMatierePeriode"
  USING ("classe_id" IN (SELECT p."id" FROM "Classe" p))
  WITH CHECK ("classe_id" IN (SELECT p."id" FROM "Classe" p)
    AND "matiere_id" IN (SELECT p."id" FROM "Matiere" p));

ALTER TABLE "InscriptionClasse" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "InscriptionClasse"
  USING ("classe_id" IN (SELECT p."id" FROM "Classe" p))
  WITH CHECK ("classe_id" IN (SELECT p."id" FROM "Classe" p)
    AND "inscription_id" IN (SELECT p."id" FROM "Inscription" p));

ALTER TABLE "PersonnelMatiereClasse" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PersonnelMatiereClasse"
  USING ("classe_id" IN (SELECT p."id" FROM "Classe" p))
  WITH CHECK ("classe_id" IN (SELECT p."id" FROM "Classe" p)
    AND "personnel_id" IN (SELECT p."id" FROM "Personnel" p)
    AND "matiere_id" IN (SELECT p."id" FROM "Matiere" p));

ALTER TABLE "PersonnelCarte" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PersonnelCarte"
  USING ("personnel_id" IN (SELECT p."id" FROM "Personnel" p))
  WITH CHECK ("personnel_id" IN (SELECT p."id" FROM "Personnel" p));

ALTER TABLE "Pointage" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "Pointage"
  USING ("personnel_id" IN (SELECT p."id" FROM "Personnel" p))
  WITH CHECK ("personnel_id" IN (SELECT p."id" FROM "Personnel" p));

ALTER TABLE "HeureTravail" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "HeureTravail"
  USING ("personnel_id" IN (SELECT p."id" FROM "Personnel" p))
  WITH CHECK ("personnel_id" IN (SELECT p."id" FROM "Personnel" p));

ALTER TABLE "PresencePersonnel" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PresencePersonnel"
  USING ("personnel_id" IN (SELECT p."id" FROM "Personnel" p))
  WITH CHECK ("personnel_id" IN (SELECT p."id" FROM "Personnel" p));

ALTER TABLE "ConversationParticipant" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ConversationParticipant"
  USING ("conversation_id" IN (SELECT p."id" FROM "Conversation" p))
  WITH CHECK ("conversation_id" IN (SELECT p."id" FROM "Conversation" p)
    AND "utilisateur_id" IN (SELECT p."id" FROM "Utilisateur" p));

ALTER TABLE "MessageConversation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "MessageConversation"
  USING ("conversation_id" IN (SELECT p."id" FROM "Conversation" p))
  WITH CHECK ("conversation_id" IN (SELECT p."id" FROM "Conversation" p)
    AND "expediteur_id" IN (SELECT p."id" FROM "Utilisateur" p));

ALTER TABLE "NoteEvaluation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "NoteEvaluation"
  USING ("evaluation_id" IN (SELECT p."id" FROM "Evaluation" p))
  WITH CHECK ("evaluation_id" IN (SELECT p."id" FROM "Evaluation" p)
    AND "eleve_id" IN (SELECT p."id" FROM "Eleve" p));

ALTER TABLE "InscriptionActivite" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "InscriptionActivite"
  USING ("activite_id" IN (SELECT p."id" FROM "Activite" p))
  WITH CHECK ("activite_id" IN (SELECT p."id" FROM "Activite" p)
    AND "eleve_id" IN (SELECT p."id" FROM "Eleve" p));

ALTER TABLE "EvaluationActivite" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "EvaluationActivite"
  USING ("inscription_activite_id" IN (SELECT p."id" FROM "InscriptionActivite" p))
  WITH CHECK ("inscription_activite_id" IN (SELECT p."id" FROM "InscriptionActivite" p));

ALTER TABLE "SeanceActivite" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "SeanceActivite"
  USING ("activite_id" IN (SELECT p."id" FROM "Activite" p))
  WITH CHECK ("activite_id" IN (SELECT p."id" FROM "Activite" p));

ALTER TABLE "PresenceActivite" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PresenceActivite"
  USING ("seance_id" IN (SELECT p."id" FROM "SeanceActivite" p))
  WITH CHECK ("seance_id" IN (SELECT p."id" FROM "SeanceActivite" p)
    AND "eleve_id" IN (SELECT p."id" FROM "Eleve" p));

-- Tables globales : le rôle isolé lit les rôles sans pouvoir les changer, et n'a rien à faire des mesures
-- du serveur (écrites et lues hors isolation : modules mesures et plateforme).
REVOKE INSERT, UPDATE, DELETE ON "Role" FROM daaragest_app;
REVOKE ALL ON "MesureServeur", "TailleBase" FROM daaragest_app;
