-- Espace famille, lot D1 : cours annulés ou remplacés, saisis à la main par la vie scolaire.
-- Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-d-suivi-design.md

-- CreateTable
CREATE TABLE "ChangementCours" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "creneau_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "type" TEXT NOT NULL,
    "remplacant_id" TEXT,
    "salle" TEXT,
    "commentaire" TEXT,
    "cree_par" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChangementCours_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChangementCours_etablissement_id_date_idx" ON "ChangementCours"("etablissement_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "ChangementCours_creneau_id_date_key" ON "ChangementCours"("creneau_id", "date");

-- AddForeignKey
ALTER TABLE "ChangementCours" ADD CONSTRAINT "ChangementCours_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangementCours" ADD CONSTRAINT "ChangementCours_creneau_id_fkey" FOREIGN KEY ("creneau_id") REFERENCES "Creneau"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangementCours" ADD CONSTRAINT "ChangementCours_remplacant_id_fkey" FOREIGN KEY ("remplacant_id") REFERENCES "Personnel"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "ChangementCours" TO daaragest_app;

ALTER TABLE "ChangementCours" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ChangementCours"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
