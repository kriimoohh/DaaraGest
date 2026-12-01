-- Modules par école (administration plateforme, phase 3). Absence de ligne = module autorisé et visible.
-- Conception : docs/superpowers/specs/2026-11-30-administration-plateforme-design.md

-- CreateTable
CREATE TABLE "ModuleEtablissement" (
    "etablissement_id" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "autorise" BOOLEAN NOT NULL DEFAULT true,
    "masque" BOOLEAN NOT NULL DEFAULT false,
    "options" JSONB,
    "modifie_par" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModuleEtablissement_pkey" PRIMARY KEY ("etablissement_id","module")
);

-- AddForeignKey
ALTER TABLE "ModuleEtablissement" ADD CONSTRAINT "ModuleEtablissement_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "ModuleEtablissement" TO daaragest_app;

ALTER TABLE "ModuleEtablissement" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ModuleEtablissement"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
