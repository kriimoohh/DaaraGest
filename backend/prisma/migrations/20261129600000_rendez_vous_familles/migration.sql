-- Espace famille, lot C3 : rendez-vous demandés par les parents et convocations de l'école.
-- Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-c-communication-design.md

-- CreateTable
CREATE TABLE "RendezVous" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "eleve_id" TEXT NOT NULL,
    "telephones" TEXT[],
    "origine" TEXT NOT NULL,
    "interlocuteur" TEXT NOT NULL,
    "professeur_id" TEXT,
    "motif" TEXT NOT NULL,
    "disponibilites" TEXT,
    "statut" TEXT NOT NULL DEFAULT 'demande',
    "date_heure" TIMESTAMP(3),
    "lieu" TEXT,
    "reponse_ecole" TEXT,
    "annule_par" TEXT,
    "cree_par" TEXT,
    "traite_par" TEXT,
    "traite_le" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RendezVous_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReponseRendezVous" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "rendez_vous_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "presence" TEXT NOT NULL,
    "message" TEXT,
    "repondu_le" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReponseRendezVous_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RendezVous_etablissement_id_statut_date_heure_idx" ON "RendezVous"("etablissement_id", "statut", "date_heure");

-- CreateIndex
CREATE INDEX "RendezVous_eleve_id_idx" ON "RendezVous"("eleve_id");

-- CreateIndex
CREATE UNIQUE INDEX "ReponseRendezVous_rendez_vous_id_telephone_key" ON "ReponseRendezVous"("rendez_vous_id", "telephone");

-- AddForeignKey
ALTER TABLE "RendezVous" ADD CONSTRAINT "RendezVous_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RendezVous" ADD CONSTRAINT "RendezVous_eleve_id_fkey" FOREIGN KEY ("eleve_id") REFERENCES "Eleve"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReponseRendezVous" ADD CONSTRAINT "ReponseRendezVous_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReponseRendezVous" ADD CONSTRAINT "ReponseRendezVous_rendez_vous_id_fkey" FOREIGN KEY ("rendez_vous_id") REFERENCES "RendezVous"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "RendezVous", "ReponseRendezVous" TO daaragest_app;

ALTER TABLE "RendezVous" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "RendezVous"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "ReponseRendezVous" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ReponseRendezVous"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
