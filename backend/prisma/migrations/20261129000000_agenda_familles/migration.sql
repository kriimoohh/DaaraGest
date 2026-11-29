-- Espace famille, lot Agenda : un événement du calendrier peut être affiché aux familles.
-- Les réunions peuvent être internes au personnel : masquées par défaut (y compris les existantes).
-- AlterTable
ALTER TABLE "EvenementCalendrier" ADD COLUMN     "visible_familles" BOOLEAN NOT NULL DEFAULT true;

UPDATE "EvenementCalendrier" SET "visible_familles" = false WHERE "type" = 'reunion';
