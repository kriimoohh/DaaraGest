import prisma from '../../config/database';
import { captureError } from '../../config/sentry';
import { cleJour } from './echeances';
import { Bilan, OptionsDiffusion, alertesOuvertes, bilanVide, contenuDe, diffuser, elevesAvecNumeros, parNumero, reglagesAlertes } from './envoi';
import { AbsenceJour, dateCourte, texteAbsences, titreAlerte } from './textes';

// Alertes d'absences et de retards : récapitulatif du soir (horloge) ou envoi immédiat après la
// feuille d'appel. Le contenu est relu AU MOMENT de l'envoi : une absence corrigée en « présent »
// avant le récapitulatif n'est jamais annoncée.

function jourUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export async function envoyerAbsences(etablissement_id: string, jour: Date, o: OptionsDiffusion & { eleve_ids?: string[] } = {}): Promise<Bilan> {
  const date = jourUtc(jour);
  const [reglages, ecole, fiches] = await Promise.all([
    reglagesAlertes(etablissement_id),
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
    prisma.absenceEleve.findMany({
      where: { etablissement_id, date, statut: { in: ['absent', 'retard'] }, ...(o.eleve_ids ? { eleve_id: { in: o.eleve_ids } } : {}) },
      select: { eleve_id: true, statut: true, justifiee: true, heure_arrivee: true },
    }),
  ]);
  if (!ecole || fiches.length === 0) return bilanVide();

  const parEleve = new Map<string, AbsenceJour[]>();
  for (const f of fiches) {
    parEleve.set(f.eleve_id, [...(parEleve.get(f.eleve_id) ?? []), { statut: f.statut as AbsenceJour['statut'], justifiee: f.justifiee, heure_arrivee: f.heure_arrivee }]);
  }
  const eleves = await elevesAvecNumeros(etablissement_id, [...parEleve.keys()]);
  const contenu = contenuDe(reglages);
  const messages = [...parNumero([...eleves.values()])].map(([telephone, enfants]) => ({
    telephone,
    notification: (langue: 'fr' | 'ar') => ({
      titre: titreAlerte('absences', ecole.nom_fr, langue, dateCourte(date)),
      corps: texteAbsences(enfants.map(e => ({ prenom: e.prenom_fr, sexe: e.sexe, absences: parEleve.get(e.id) ?? [] })), contenu, langue),
    }),
  }));
  return diffuser(etablissement_id, 'absences', cleJour(date), messages, o);
}

// Après l'enregistrement d'une feuille d'appel : en mode immédiat seulement, en arrière-plan.
// Ne lève jamais (une alerte ne doit pas faire échouer la saisie des absences).
export function declencherAbsencesImmediates(etablissement_id: string, eleve_ids: string[], jour: Date | string, o: OptionsDiffusion = {}): Promise<void> {
  return (async () => {
    if (eleve_ids.length === 0) return;
    const r = await reglagesAlertes(etablissement_id);
    if (!alertesOuvertes(r) || r.absences_mode !== 'immediat') return;
    await envoyerAbsences(etablissement_id, new Date(jour), { ...o, eleve_ids });
  })().catch(e => { captureError(e); });
}
