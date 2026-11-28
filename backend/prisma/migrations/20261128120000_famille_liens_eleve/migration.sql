-- Espace famille, lot A3 : l'école peut désactiver les anciens liens portail par enfant.
-- AlterTable
ALTER TABLE "ConfigNotes" ADD COLUMN     "portail_liens_eleve_actifs" BOOLEAN NOT NULL DEFAULT true;
