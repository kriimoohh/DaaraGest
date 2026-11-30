-- Portée d'impression d'un code « fiche » : « ecole » ou « classe:<id> ». Réimprimer une classe
-- n'annule plus que les codes de cette même classe : un parent qui a des enfants dans deux classes
-- garde la fiche reçue pour la première (avant, imprimer la 2e classe annulait la 1re fiche).
-- Les codes existants restent sans portée (traités comme imprimés avant le correctif).
ALTER TABLE "CodeConnexionFamille" ADD COLUMN "portee" TEXT;
