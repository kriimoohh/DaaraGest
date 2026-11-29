-- Espace famille, lot E : devoirs rendus en photo, commentés par le professeur.
-- Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-e-devoirs-photo-design.md

-- CreateTable
CREATE TABLE "RenduDevoir" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "devoir_id" TEXT NOT NULL,
    "eleve_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "commentaire_famille" TEXT,
    "commentaire_prof" TEXT,
    "commente_par" TEXT,
    "commente_le" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RenduDevoir_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhotoRendu" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "rendu_id" TEXT NOT NULL,
    "ordre" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "donnees" BYTEA NOT NULL,
    "taille" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhotoRendu_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RenduDevoir_etablissement_id_eleve_id_idx" ON "RenduDevoir"("etablissement_id", "eleve_id");

-- CreateIndex
CREATE UNIQUE INDEX "RenduDevoir_devoir_id_eleve_id_key" ON "RenduDevoir"("devoir_id", "eleve_id");

-- CreateIndex
CREATE UNIQUE INDEX "PhotoRendu_rendu_id_ordre_key" ON "PhotoRendu"("rendu_id", "ordre");

-- AddForeignKey
ALTER TABLE "RenduDevoir" ADD CONSTRAINT "RenduDevoir_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenduDevoir" ADD CONSTRAINT "RenduDevoir_devoir_id_fkey" FOREIGN KEY ("devoir_id") REFERENCES "Devoir"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenduDevoir" ADD CONSTRAINT "RenduDevoir_eleve_id_fkey" FOREIGN KEY ("eleve_id") REFERENCES "Eleve"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhotoRendu" ADD CONSTRAINT "PhotoRendu_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhotoRendu" ADD CONSTRAINT "PhotoRendu_rendu_id_fkey" FOREIGN KEY ("rendu_id") REFERENCES "RenduDevoir"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "RenduDevoir", "PhotoRendu" TO daaragest_app;

ALTER TABLE "RenduDevoir" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "RenduDevoir"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "PhotoRendu" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PhotoRendu"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
