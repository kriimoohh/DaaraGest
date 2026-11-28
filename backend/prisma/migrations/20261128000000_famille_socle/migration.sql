-- Espace famille, lot A1 (socle) : numéro canonique des parents, comptes et sessions famille, codes
-- de connexion, configuration et historique WhatsApp. Aucun changement visible pour les parents.
-- Conception : docs/superpowers/specs/2026-11-28-espace-famille-lot-a-design.md

-- AlterTable
ALTER TABLE "Parent" ADD COLUMN     "telephone_norm" TEXT;

-- CreateTable
CREATE TABLE "CompteFamille" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "langue" TEXT NOT NULL DEFAULT 'fr',
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "derniere_connexion" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompteFamille_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CodeConnexionFamille" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "origine" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "tentatives" INTEGER NOT NULL DEFAULT 0,
    "utilise_at" TIMESTAMP(3),
    "cree_par" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodeConnexionFamille_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessionFamille" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "compte_famille_id" TEXT NOT NULL,
    "refresh_hash" TEXT NOT NULL,
    "appareil" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "derniere_activite" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionFamille_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfigWhatsApp" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "phone_number_id" TEXT NOT NULL,
    "token_chiffre" TEXT NOT NULL,
    "app_secret_chiffre" TEXT,
    "actif" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfigWhatsApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageWhatsApp" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "compte_famille_id" TEXT,
    "telephone" TEXT NOT NULL,
    "modele" TEXT NOT NULL,
    "langue" TEXT NOT NULL,
    "expediteur" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'en_attente',
    "erreur" TEXT,
    "meta_message_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessageWhatsApp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompteFamille_etablissement_id_telephone_key" ON "CompteFamille"("etablissement_id", "telephone");

-- CreateIndex
CREATE INDEX "CodeConnexionFamille_etablissement_id_telephone_created_at_idx" ON "CodeConnexionFamille"("etablissement_id", "telephone", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "SessionFamille_refresh_hash_key" ON "SessionFamille"("refresh_hash");

-- CreateIndex
CREATE INDEX "SessionFamille_compte_famille_id_idx" ON "SessionFamille"("compte_famille_id");

-- CreateIndex
CREATE UNIQUE INDEX "ConfigWhatsApp_etablissement_id_key" ON "ConfigWhatsApp"("etablissement_id");

-- CreateIndex
CREATE UNIQUE INDEX "MessageWhatsApp_meta_message_id_key" ON "MessageWhatsApp"("meta_message_id");

-- CreateIndex
CREATE INDEX "MessageWhatsApp_etablissement_id_created_at_idx" ON "MessageWhatsApp"("etablissement_id", "created_at");

-- CreateIndex
CREATE INDEX "Parent_telephone_norm_idx" ON "Parent"("telephone_norm");

-- AddForeignKey
ALTER TABLE "CompteFamille" ADD CONSTRAINT "CompteFamille_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodeConnexionFamille" ADD CONSTRAINT "CodeConnexionFamille_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionFamille" ADD CONSTRAINT "SessionFamille_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionFamille" ADD CONSTRAINT "SessionFamille_compte_famille_id_fkey" FOREIGN KEY ("compte_famille_id") REFERENCES "CompteFamille"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigWhatsApp" ADD CONSTRAINT "ConfigWhatsApp_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageWhatsApp" ADD CONSTRAINT "MessageWhatsApp_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageWhatsApp" ADD CONSTRAINT "MessageWhatsApp_compte_famille_id_fkey" FOREIGN KEY ("compte_famille_id") REFERENCES "CompteFamille"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Normalisation des numéros en E.164 (+221XXXXXXXXX). ⚠️ Doit rester IDENTIQUE à
-- normaliserTelephone (src/utils/telephone.ts) : telephone.itest.ts compare les deux sur des
-- échantillons. Sert ici à remplir les fiches existantes.
CREATE OR REPLACE FUNCTION normaliser_telephone(brut text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  s text;
  d text;
BEGIN
  IF brut IS NULL OR brut = '' THEN RETURN NULL; END IF;
  s := regexp_replace(brut, '[[:space:]' || chr(160) || '.()/-]', '', 'g');
  IF s LIKE '00%' THEN s := '+' || substr(s, 3); END IF;
  IF s LIKE '+%' THEN
    d := substr(s, 2);
    IF d !~ '^[0-9]+$' THEN RETURN NULL; END IF;
    IF d LIKE '221%' THEN
      IF d ~ '^221[37][0-9]{8}$' THEN RETURN '+' || d; END IF;
      RETURN NULL;
    END IF;
    IF length(d) BETWEEN 8 AND 15 THEN RETURN '+' || d; END IF;
    RETURN NULL;
  END IF;
  IF s !~ '^[0-9]+$' THEN RETURN NULL; END IF;
  IF s ~ '^[37][0-9]{8}$' THEN RETURN '+221' || s; END IF;
  IF s ~ '^221[37][0-9]{8}$' THEN RETURN '+' || s; END IF;
  RETURN NULL;
END $$;

UPDATE "Parent" SET "telephone_norm" = normaliser_telephone("telephone");

-- Isolation par établissement (RLS) — même politique que les autres tables (20261024000000_rls_isolation).
GRANT SELECT, INSERT, UPDATE, DELETE ON "CompteFamille", "CodeConnexionFamille", "SessionFamille", "ConfigWhatsApp", "MessageWhatsApp" TO daaragest_app;

ALTER TABLE "CompteFamille" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "CompteFamille"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "CodeConnexionFamille" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "CodeConnexionFamille"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "SessionFamille" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "SessionFamille"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "ConfigWhatsApp" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ConfigWhatsApp"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "MessageWhatsApp" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "MessageWhatsApp"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
