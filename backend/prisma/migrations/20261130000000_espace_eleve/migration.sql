-- Espace élève (lot F) : comptes élèves (matricule + mot de passe), sessions, niveaux ouverts.
-- Conception : docs/superpowers/specs/2026-11-30-espace-eleve-lot-f-design.md

-- AlterTable
ALTER TABLE "Niveau" ADD COLUMN     "espace_eleve" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CompteEleve" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "eleve_id" TEXT NOT NULL,
    "mot_de_passe" TEXT NOT NULL,
    "doit_changer" BOOLEAN NOT NULL DEFAULT true,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "echecs" INTEGER NOT NULL DEFAULT 0,
    "bloque_jusqua" TIMESTAMP(3),
    "langue" TEXT NOT NULL DEFAULT 'fr',
    "derniere_connexion" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompteEleve_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessionEleve" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "compte_eleve_id" TEXT NOT NULL,
    "refresh_hash" TEXT NOT NULL,
    "appareil" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "derniere_activite" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionEleve_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompteEleve_eleve_id_key" ON "CompteEleve"("eleve_id");

-- CreateIndex
CREATE UNIQUE INDEX "SessionEleve_refresh_hash_key" ON "SessionEleve"("refresh_hash");

-- CreateIndex
CREATE INDEX "SessionEleve_compte_eleve_id_idx" ON "SessionEleve"("compte_eleve_id");

-- AddForeignKey
ALTER TABLE "CompteEleve" ADD CONSTRAINT "CompteEleve_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompteEleve" ADD CONSTRAINT "CompteEleve_eleve_id_fkey" FOREIGN KEY ("eleve_id") REFERENCES "Eleve"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionEleve" ADD CONSTRAINT "SessionEleve_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionEleve" ADD CONSTRAINT "SessionEleve_compte_eleve_id_fkey" FOREIGN KEY ("compte_eleve_id") REFERENCES "CompteEleve"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "CompteEleve", "SessionEleve" TO daaragest_app;

ALTER TABLE "CompteEleve" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "CompteEleve"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "SessionEleve" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "SessionEleve"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
