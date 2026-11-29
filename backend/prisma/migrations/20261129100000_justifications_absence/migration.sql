-- Espace famille, lot B2 : justification d'absence en ligne (demandes des parents, photo jointe).
-- Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-b2-justifications-design.md

-- CreateTable
CREATE TABLE "JustificationAbsence" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "eleve_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "absence_id" TEXT,
    "date_debut" DATE NOT NULL,
    "date_fin" DATE NOT NULL,
    "motif" TEXT NOT NULL,
    "commentaire" TEXT,
    "statut" TEXT NOT NULL DEFAULT 'en_attente',
    "motif_refus" TEXT,
    "traite_par" TEXT,
    "traite_le" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JustificationAbsence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PieceJustificative" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "justification_id" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "donnees" BYTEA NOT NULL,
    "taille" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PieceJustificative_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JustificationAbsence_etablissement_id_statut_created_at_idx" ON "JustificationAbsence"("etablissement_id", "statut", "created_at");

-- CreateIndex
CREATE INDEX "JustificationAbsence_eleve_id_idx" ON "JustificationAbsence"("eleve_id");

-- CreateIndex
CREATE UNIQUE INDEX "PieceJustificative_justification_id_key" ON "PieceJustificative"("justification_id");

-- AddForeignKey
ALTER TABLE "JustificationAbsence" ADD CONSTRAINT "JustificationAbsence_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JustificationAbsence" ADD CONSTRAINT "JustificationAbsence_eleve_id_fkey" FOREIGN KEY ("eleve_id") REFERENCES "Eleve"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PieceJustificative" ADD CONSTRAINT "PieceJustificative_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PieceJustificative" ADD CONSTRAINT "PieceJustificative_justification_id_fkey" FOREIGN KEY ("justification_id") REFERENCES "JustificationAbsence"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "JustificationAbsence", "PieceJustificative" TO daaragest_app;

ALTER TABLE "JustificationAbsence" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "JustificationAbsence"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "PieceJustificative" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PieceJustificative"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
