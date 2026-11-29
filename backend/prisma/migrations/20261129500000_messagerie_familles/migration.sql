-- Espace famille, lot C2 : messagerie entre un parent et la vie scolaire ou un professeur de son enfant.
-- Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-c-communication-design.md

-- CreateTable
CREATE TABLE "ConversationFamille" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "eleve_id" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "interlocuteur" TEXT NOT NULL,
    "professeur_id" TEXT,
    "sujet" TEXT NOT NULL,
    "origine" TEXT NOT NULL,
    "non_lu_ecole" BOOLEAN NOT NULL DEFAULT false,
    "lu_famille_le" TIMESTAMP(3),
    "dernier_message_le" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversationFamille_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageFamille" (
    "id" TEXT NOT NULL,
    "etablissement_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "auteur" TEXT NOT NULL,
    "utilisateur_id" TEXT,
    "texte" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageFamille_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConversationFamille_etablissement_id_interlocuteur_dernier__idx" ON "ConversationFamille"("etablissement_id", "interlocuteur", "dernier_message_le");

-- CreateIndex
CREATE INDEX "ConversationFamille_eleve_id_telephone_idx" ON "ConversationFamille"("eleve_id", "telephone");

-- CreateIndex
CREATE INDEX "MessageFamille_conversation_id_created_at_idx" ON "MessageFamille"("conversation_id", "created_at");

-- AddForeignKey
ALTER TABLE "ConversationFamille" ADD CONSTRAINT "ConversationFamille_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationFamille" ADD CONSTRAINT "ConversationFamille_eleve_id_fkey" FOREIGN KEY ("eleve_id") REFERENCES "Eleve"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageFamille" ADD CONSTRAINT "MessageFamille_etablissement_id_fkey" FOREIGN KEY ("etablissement_id") REFERENCES "Etablissement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageFamille" ADD CONSTRAINT "MessageFamille_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "ConversationFamille"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Isolation par établissement (RLS) — même politique que les autres tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON "ConversationFamille", "MessageFamille" TO daaragest_app;

ALTER TABLE "ConversationFamille" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "ConversationFamille"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));

ALTER TABLE "MessageFamille" ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolation_etablissement ON "MessageFamille"
  USING ("etablissement_id" = current_setting('app.etab_id', true))
  WITH CHECK ("etablissement_id" = current_setting('app.etab_id', true));
