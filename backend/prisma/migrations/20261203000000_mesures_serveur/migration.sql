-- Mesures du serveur, de la base et des pages (administration plateforme, phase 1.2).
-- Conception : docs/superpowers/specs/2026-11-30-administration-plateforme-design.md

-- CreateTable
CREATE TABLE "UsagePage" (
    "etablissement_id" TEXT NOT NULL,
    "jour" DATE NOT NULL,
    "profil" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "nb" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UsagePage_pkey" PRIMARY KEY ("etablissement_id","jour","profil","page")
);

-- CreateTable
CREATE TABLE "MesureServeur" (
    "id" TEXT NOT NULL,
    "horodatage" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "instance" TEXT NOT NULL,
    "rss_mo" INTEGER NOT NULL,
    "tas_mo" INTEGER NOT NULL,
    "lag_p99_ms" DOUBLE PRECISION NOT NULL,
    "requetes" INTEGER NOT NULL,
    "pdf_nb" INTEGER NOT NULL,
    "pdf_echecs" INTEGER NOT NULL,
    "pdf_duree_ms" INTEGER NOT NULL,

    CONSTRAINT "MesureServeur_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TailleBase" (
    "jour" DATE NOT NULL,
    "table_nom" TEXT NOT NULL,
    "octets" BIGINT NOT NULL,

    CONSTRAINT "TailleBase_pkey" PRIMARY KEY ("jour","table_nom")
);

-- CreateTable
CREATE TABLE "TailleEcole" (
    "etablissement_id" TEXT NOT NULL,
    "jour" DATE NOT NULL,
    "photos_octets" BIGINT NOT NULL,
    "nb_eleves" INTEGER NOT NULL,
    "nb_notes" INTEGER NOT NULL,
    "nb_absences" INTEGER NOT NULL,
    "nb_notifications" INTEGER NOT NULL,
    "nb_messages" INTEGER NOT NULL,

    CONSTRAINT "TailleEcole_pkey" PRIMARY KEY ("etablissement_id","jour")
);

-- CreateIndex
CREATE INDEX "UsagePage_jour_idx" ON "UsagePage"("jour");

-- CreateIndex
CREATE INDEX "MesureServeur_horodatage_idx" ON "MesureServeur"("horodatage");


-- MesureServeur et TailleBase ne concernent aucune école (pas de RLS). UsagePage et TailleEcole portent
-- etablissement_id : politique RLS habituelle ; écrites et lues hors isolation uniquement.
GRANT SELECT, INSERT, UPDATE, DELETE ON "UsagePage", "MesureServeur", "TailleBase", "TailleEcole" TO daaragest_app;

ALTER TABLE "UsagePage" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "UsagePage"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "TailleEcole" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "TailleEcole"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
