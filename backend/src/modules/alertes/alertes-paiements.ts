import prisma from '../../config/database';
import { captureError } from '../../config/sentry';
import { getReliquats } from '../finances/finances.service';
import { cleMois } from './echeances';
import { Bilan, OptionsDiffusion, alertesOuvertes, bilanVide, contenuDe, diffuser, elevesAvecNumeros, parNumero, reglagesAlertes } from './envoi';
import { textePaiementRecu, texteRappel } from './textes';

// Paiement reçu (dès l'enregistrement) et rappel mensuel de retard (horloge, jour fixé par l'école).

async function libellesTarifs(etablissement_id: string): Promise<Map<string, string>> {
  const tarifs = await prisma.tarif.findMany({ where: { etablissement_id }, select: { code: true, libelle_fr: true } });
  return new Map(tarifs.map(t => [t.code, t.libelle_fr]));
}

const LIBELLES_COURANTS: Record<string, string> = { mensualite: 'mensualité', inscription: 'inscription' };

// Un message par paiement (clé paiement:<id>), à chaque parent de l'élève.
export async function envoyerPaiementsRecus(etablissement_id: string, paiement_ids: string[], o: OptionsDiffusion = {}): Promise<Bilan> {
  const bilan = { envoyes: 0, deja_envoyes: 0, coupes: 0, echecs: 0 };
  if (paiement_ids.length === 0) return bilan;
  const [ecole, paiements, libelles] = await Promise.all([
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true, devise: true } }),
    prisma.paiementEleve.findMany({
      where: { id: { in: paiement_ids }, eleve: { etablissement_id } },
      select: { id: true, eleve_id: true, type: true, montant: true, mois: true, annee: true, recu_numero: true },
    }),
    libellesTarifs(etablissement_id),
  ]);
  if (!ecole || paiements.length === 0) return bilan;
  const eleves = await elevesAvecNumeros(etablissement_id, [...new Set(paiements.map(p => p.eleve_id))]);

  for (const p of paiements) {
    const eleve = eleves.get(p.eleve_id);
    if (!eleve) continue;
    const texte = {
      montant: Number(p.montant), libelle: libelles.get(p.type) ?? LIBELLES_COURANTS[p.type] ?? p.type,
      mois: p.mois, annee: p.annee, recu: p.recu_numero, prenom: eleve.prenom_fr,
    };
    const messages = eleve.telephones.map(telephone => ({
      telephone,
      corps: (langue: 'fr' | 'ar') => [ecole.nom_fr, textePaiementRecu(texte, ecole.devise, langue)],
    }));
    const b = await diffuser(etablissement_id, 'paiement', `paiement:${p.id}`, 'paiement_recu', messages, o);
    bilan.envoyes += b.envoyes; bilan.deja_envoyes += b.deja_envoyes; bilan.coupes += b.coupes; bilan.echecs += b.echecs;
  }
  return bilan;
}

// Après la création d'un ou plusieurs paiements, en arrière-plan. Ne lève jamais.
export function declencherPaiementsRecus(etablissement_id: string, paiement_ids: string[], o: OptionsDiffusion = {}): Promise<void> {
  return (async () => {
    const r = await reglagesAlertes(etablissement_id);
    if (!alertesOuvertes(r) || !r.paiement_recu_actif) return;
    await envoyerPaiementsRecus(etablissement_id, paiement_ids, o);
  })().catch(e => { captureError(e); });
}

// Rappel du mois : mensualités dues depuis septembre (même calcul que l'écran des reliquats).
export async function envoyerRappels(etablissement_id: string, maintenant: Date, o: OptionsDiffusion = {}): Promise<Bilan> {
  const [reglages, ecole, annee] = await Promise.all([
    reglagesAlertes(etablissement_id),
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true, devise: true } }),
    prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } }),
  ]);
  if (!ecole || !annee) return bilanVide();
  const reliquats = await getReliquats(etablissement_id, annee.id);
  if (reliquats.length === 0) return bilanVide();
  const dus = new Map(reliquats.map(r => [r.eleve.id, r]));
  const eleves = await elevesAvecNumeros(etablissement_id, [...dus.keys()]);
  const contenu = contenuDe(reglages);
  const messages = [...parNumero([...eleves.values()])].map(([telephone, enfants]) => ({
    telephone,
    corps: (langue: 'fr' | 'ar') => [
      ecole.nom_fr,
      texteRappel(enfants.map(e => ({ prenom: e.prenom_fr, mois: dus.get(e.id)!.mois_manquants, montant_du: dus.get(e.id)!.montant_du })), contenu, ecole.devise, langue),
    ],
  }));
  return diffuser(etablissement_id, 'rappel', cleMois(maintenant), 'rappel_paiement', messages, o);
}
