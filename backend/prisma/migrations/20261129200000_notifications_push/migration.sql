-- Espace famille, lot Notifications : les alertes passent en notifications de l'appli (Web Push, gratuites)
-- et WhatsApp est supprimé (décision de l'utilisateur, 2026-11-29). Sauvegarde de la base faite avant la mise en prod.
-- Conception : docs/superpowers/specs/2026-11-29-espace-famille-notifications-design.md

-- DropForeignKey
ALTER TABLE "ConfigWhatsApp" DROP CONSTRAINT "ConfigWhatsApp_etablissement_id_fkey";

-- DropForeignKey
ALTER TABLE "MessageWhatsApp" DROP CONSTRAINT "MessageWhatsApp_compte_famille_id_fkey";

-- DropForeignKey
ALTER TABLE "MessageWhatsApp" DROP CONSTRAINT "MessageWhatsApp_etablissement_id_fkey";

-- AlterTable
ALTER TABLE "EnvoiAlerte" DROP COLUMN "message_whatsapp_id",
ADD COLUMN     "notification_id" TEXT;

-- DropTable
DROP TABLE "ConfigWhatsApp";

-- DropTable
DROP TABLE "MessageWhatsApp";

-- CreateTable
CREATE TABLE "AbonnementPush" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "compte_famille_id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "appareil" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "derniere_utilisation" TIMESTAMP(3),

    CONSTRAINT "AbonnementPush_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationFamille" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "titre" TEXT NOT NULL,
    "corps" TEXT NOT NULL,
    "statut" TEXT NOT NULL,
    "appareils" INTEGER NOT NULL DEFAULT 0,
    "erreur" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationFamille_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AbonnementPush_endpoint_key" ON "AbonnementPush"("endpoint");

-- CreateIndex
CREATE INDEX "AbonnementPush_etablissement_id_telephone_idx" ON "AbonnementPush"("etablissement_id", "telephone");

-- CreateIndex
CREATE INDEX "NotificationFamille_etablissement_id_created_at_idx" ON "NotificationFamille"("etablissement_id", "created_at");

-- AddForeignKey
ALTER TABLE "AbonnementPush" ADD CONSTRAINT "AbonnementPush_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AbonnementPush" ADD CONSTRAINT "AbonnementPush_compte_famille_id_fkey" FOREIGN KEY ("compte_famille_id") REFERENCES "CompteFamille"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationFamille" ADD CONSTRAINT "NotificationFamille_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "AbonnementPush", "NotificationFamille" TO daaragest_app;

ALTER TABLE "AbonnementPush" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "AbonnementPush"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "NotificationFamille" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "NotificationFamille"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
