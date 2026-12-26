-- Option « Afficher les coefficients » des bulletins (Paramètres > Bulletins). Masqués par défaut, comme avant.
ALTER TABLE "ConfigNotes" ADD COLUMN "bulletin_afficher_coefficients" BOOLEAN NOT NULL DEFAULT false;
