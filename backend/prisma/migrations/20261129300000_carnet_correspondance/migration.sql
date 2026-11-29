-- Espace famille, lot B3 : carnet de correspondance (échanges école ↔ famille par élève, « vu et signé »).
-- Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-b3-carnet-design.md

-- CreateTable
CREATE TABLE "MotCarnet" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "eleve_id" TEXT NOT NULL,
    "objet" TEXT NOT NULL,
    "origine" TEXT NOT NULL,
    "cree_par" TEXT,
    "cree_par_telephone" TEXT,
    "signature_requise" BOOLEAN NOT NULL DEFAULT false,
    "non_lu_ecole" BOOLEAN NOT NULL DEFAULT false,
    "dernier_message_le" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MotCarnet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageCarnet" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "mot_id" TEXT NOT NULL,
    "auteur" TEXT NOT NULL,
    "utilisateur_id" TEXT,
    "telephone" TEXT,
    "texte" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageCarnet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureCarnet" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "mot_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "signe_le" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignatureCarnet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LectureCarnet" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "mot_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "lu_le" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LectureCarnet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MotCarnet_etablissement_id_dernier_message_le_idx" ON "MotCarnet"("etablissement_id", "dernier_message_le");

-- CreateIndex
CREATE INDEX "MotCarnet_eleve_id_idx" ON "MotCarnet"("eleve_id");

-- CreateIndex
CREATE INDEX "MessageCarnet_mot_id_created_at_idx" ON "MessageCarnet"("mot_id", "created_at");

-- CreateIndex
CREATE INDEX "MessageCarnet_etablissement_id_telephone_created_at_idx" ON "MessageCarnet"("etablissement_id", "telephone", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureCarnet_mot_id_telephone_key" ON "SignatureCarnet"("mot_id", "telephone");

-- CreateIndex
CREATE UNIQUE INDEX "LectureCarnet_mot_id_telephone_key" ON "LectureCarnet"("mot_id", "telephone");

-- AddForeignKey
ALTER TABLE "MotCarnet" ADD CONSTRAINT "MotCarnet_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MotCarnet" ADD CONSTRAINT "MotCarnet_eleve_id_fkey" FOREIGN KEY ("eleve_id") REFERENCES "Eleve"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageCarnet" ADD CONSTRAINT "MessageCarnet_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageCarnet" ADD CONSTRAINT "MessageCarnet_mot_id_fkey" FOREIGN KEY ("mot_id") REFERENCES "MotCarnet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureCarnet" ADD CONSTRAINT "SignatureCarnet_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureCarnet" ADD CONSTRAINT "SignatureCarnet_mot_id_fkey" FOREIGN KEY ("mot_id") REFERENCES "MotCarnet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureCarnet" ADD CONSTRAINT "LectureCarnet_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LectureCarnet" ADD CONSTRAINT "LectureCarnet_mot_id_fkey" FOREIGN KEY ("mot_id") REFERENCES "MotCarnet"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "MotCarnet", "MessageCarnet", "SignatureCarnet", "LectureCarnet" TO daaragest_app;

ALTER TABLE "MotCarnet" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "MotCarnet"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "MessageCarnet" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "MessageCarnet"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "SignatureCarnet" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "SignatureCarnet"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "LectureCarnet" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "LectureCarnet"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
