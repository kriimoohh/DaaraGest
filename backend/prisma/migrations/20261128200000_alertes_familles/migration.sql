-- Espace famille, lot B1 : alertes WhatsApp (réglages par école, coupures par numéro, journal des envois).
-- Conception : docs/superpowers/specs/2026-11-28-espace-famille-lot-b1-alertes-design.md

-- AlterTable
ALTER TABLE "MessageWhatsApp" ADD COLUMN     "type_alerte" TEXT;

-- CreateTable
CREATE TABLE "ConfigAlertes" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "actif" BOOLEAN NOT NULL DEFAULT false,
    "accord_atteste_le" TIMESTAMP(3),
    "accord_atteste_par" TEXT,
    "absences_mode" TEXT NOT NULL DEFAULT 'soir',
    "absences_heure" TEXT NOT NULL DEFAULT '17:00',
    "notes_actif" BOOLEAN NOT NULL DEFAULT true,
    "notes_jour" INTEGER NOT NULL DEFAULT 5,
    "notes_heure" TEXT NOT NULL DEFAULT '18:00',
    "paiement_recu_actif" BOOLEAN NOT NULL DEFAULT true,
    "rappel_actif" BOOLEAN NOT NULL DEFAULT true,
    "rappel_jour" INTEGER NOT NULL DEFAULT 10,
    "rappel_heure" TEXT NOT NULL DEFAULT '09:00',
    "bulletin_actif" BOOLEAN NOT NULL DEFAULT true,
    "contenu" TEXT NOT NULL DEFAULT 'detail',
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfigAlertes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PreferenceAlerte" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'famille',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PreferenceAlerte_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvoiAlerte" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "cle" TEXT NOT NULL,
    "message_whatsapp_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnvoiAlerte_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConfigAlertes_etablissement_id_key" ON "ConfigAlertes"("etablissement_id");

-- CreateIndex
CREATE UNIQUE INDEX "PreferenceAlerte_etablissement_id_telephone_type_key" ON "PreferenceAlerte"("etablissement_id", "telephone", "type");

-- CreateIndex
CREATE INDEX "EnvoiAlerte_etablissement_id_type_created_at_idx" ON "EnvoiAlerte"("etablissement_id", "type", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "EnvoiAlerte_etablissement_id_telephone_type_cle_key" ON "EnvoiAlerte"("etablissement_id", "telephone", "type", "cle");

-- AddForeignKey
ALTER TABLE "ConfigAlertes" ADD CONSTRAINT "ConfigAlertes_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreferenceAlerte" ADD CONSTRAINT "PreferenceAlerte_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvoiAlerte" ADD CONSTRAINT "EnvoiAlerte_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "ConfigAlertes", "PreferenceAlerte", "EnvoiAlerte" TO daaragest_app;

ALTER TABLE "ConfigAlertes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ConfigAlertes"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "PreferenceAlerte" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "PreferenceAlerte"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "EnvoiAlerte" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "EnvoiAlerte"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
