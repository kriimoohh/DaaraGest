-- Espace famille, lot C1 : annonces aux familles (école, niveau, classe), accusés de lecture, sondages.
-- Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-c-communication-design.md

-- CreateTable
CREATE TABLE "Annonce" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "titre" TEXT NOT NULL,
    "texte" TEXT NOT NULL,
    "auteur_id" TEXT NOT NULL,
    "cible" TEXT NOT NULL,
    "cible_id" TEXT,
    "sondage" JSONB,
    "publiee_le" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Annonce_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LectureAnnonce" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "annonce_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "lu_le" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LectureAnnonce_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReponseSondage" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "annonce_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "choix" INTEGER[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReponseSondage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Annonce_etablissement_id_publiee_le_idx" ON "Annonce"("etablissement_id", "publiee_le");

-- CreateIndex
CREATE UNIQUE INDEX "LectureAnnonce_annonce_id_telephone_key" ON "LectureAnnonce"("annonce_id", "telephone");

-- CreateIndex
CREATE UNIQUE INDEX "ReponseSondage_annonce_id_telephone_key" ON "ReponseSondage"("annonce_id", "telephone");

-- AddForeignKey
ALTER TABLE "Annonce" ADD CONSTRAINT "Annonce_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureAnnonce" ADD CONSTRAINT "LectureAnnonce_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureAnnonce" ADD CONSTRAINT "LectureAnnonce_annonce_id_fkey" FOREIGN KEY ("annonce_id") REFERENCES "Annonce"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReponseSondage" ADD CONSTRAINT "ReponseSondage_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReponseSondage" ADD CONSTRAINT "ReponseSondage_annonce_id_fkey" FOREIGN KEY ("annonce_id") REFERENCES "Annonce"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "Annonce", "LectureAnnonce", "ReponseSondage" TO daaragest_app;

ALTER TABLE "Annonce" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "Annonce"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "LectureAnnonce" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "LectureAnnonce"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "ReponseSondage" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ReponseSondage"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
