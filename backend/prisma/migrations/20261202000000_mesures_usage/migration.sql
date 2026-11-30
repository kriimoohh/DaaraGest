-- Mesures d'usage agrégées (administration plateforme, phase 1).
-- Conception : docs/superpowers/specs/2026-11-30-administration-plateforme-design.md

-- CreateTable
CREATE TABLE "UsageApi" (
    "etablissement_id" TEXT NOT NULL,
    "heure" TIMESTAMP(3) NOT NULL,
    "profil" TEXT NOT NULL,
    "methode" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "nb" INTEGER NOT NULL DEFAULT 0,
    "nb_4xx" INTEGER NOT NULL DEFAULT 0,
    "nb_5xx" INTEGER NOT NULL DEFAULT 0,
    "duree_totale_ms" BIGINT NOT NULL DEFAULT 0,
    "duree_max_ms" INTEGER NOT NULL DEFAULT 0,
    "d_100" INTEGER NOT NULL DEFAULT 0,
    "d_300" INTEGER NOT NULL DEFAULT 0,
    "d_1000" INTEGER NOT NULL DEFAULT 0,
    "d_3000" INTEGER NOT NULL DEFAULT 0,
    "d_plus" INTEGER NOT NULL DEFAULT 0,
    "octets" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "UsageApi_pkey" PRIMARY KEY ("etablissement_id","heure","profil","methode","route")
);

-- CreateTable
CREATE TABLE "UsageApiJour" (
    "etablissement_id" TEXT NOT NULL,
    "jour" DATE NOT NULL,
    "profil" TEXT NOT NULL,
    "methode" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "nb" INTEGER NOT NULL DEFAULT 0,
    "nb_4xx" INTEGER NOT NULL DEFAULT 0,
    "nb_5xx" INTEGER NOT NULL DEFAULT 0,
    "duree_totale_ms" BIGINT NOT NULL DEFAULT 0,
    "duree_max_ms" INTEGER NOT NULL DEFAULT 0,
    "d_100" INTEGER NOT NULL DEFAULT 0,
    "d_300" INTEGER NOT NULL DEFAULT 0,
    "d_1000" INTEGER NOT NULL DEFAULT 0,
    "d_3000" INTEGER NOT NULL DEFAULT 0,
    "d_plus" INTEGER NOT NULL DEFAULT 0,
    "octets" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "UsageApiJour_pkey" PRIMARY KEY ("etablissement_id","jour","profil","methode","route")
);

-- CreateTable
CREATE TABLE "ActiviteJour" (
    "etablissement_id" TEXT NOT NULL,
    "jour" DATE NOT NULL,
    "profil" TEXT NOT NULL,
    "acteur" TEXT NOT NULL,

    CONSTRAINT "ActiviteJour_pkey" PRIMARY KEY ("etablissement_id","jour","profil","acteur")
);

-- CreateTable
CREATE TABLE "ActiviteResume" (
    "etablissement_id" TEXT NOT NULL,
    "jour" DATE NOT NULL,
    "profil" TEXT NOT NULL,
    "actifs_jour" INTEGER NOT NULL,
    "actifs_7j" INTEGER NOT NULL,
    "actifs_30j" INTEGER NOT NULL,

    CONSTRAINT "ActiviteResume_pkey" PRIMARY KEY ("etablissement_id","jour","profil")
);

-- CreateIndex
CREATE INDEX "UsageApi_heure_idx" ON "UsageApi"("heure");

-- CreateIndex
CREATE INDEX "UsageApiJour_jour_idx" ON "UsageApiJour"("jour");

-- CreateIndex
CREATE INDEX "ActiviteJour_jour_idx" ON "ActiviteJour"("jour");


-- Isolation par établissement (RLS), comme toute table portant etablissement_id. Ces tables ne sont
-- écrites (horloge des mesures) et lues (console plateforme) que hors isolation.
GRANT SELECT, INSERT, UPDATE, DELETE ON "UsageApi", "UsageApiJour", "ActiviteJour", "ActiviteResume" TO daaragest_app;

ALTER TABLE "UsageApi" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "UsageApi"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "UsageApiJour" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "UsageApiJour"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "ActiviteJour" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ActiviteJour"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "ActiviteResume" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ActiviteResume"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
