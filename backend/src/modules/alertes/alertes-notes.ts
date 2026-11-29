import prisma from '../../config/database';
import { getBaremesClasse } from '../bulletins/bulletins.service';
import { DEFAULT_NOTE_MAX } from '../../utils/notes';
import { cleSemaine } from './echeances';
import { Bilan, OptionsDiffusion, bilanVide, contenuDe, diffuser, elevesAvecNumeros, parNumero, reglagesAlertes } from './envoi';
import { EnfantNotes, NoteTexte, texteNotes, titreAlerte } from './textes';

// Récapitulatif hebdomadaire des notes : notes d'évaluation et notes de période saisies ou
// modifiées depuis le dernier récapitulatif de l'école (7 jours au plus), chacune sur son barème
// (celui de l'évaluation, ou le barème de période de la classe, comme les bulletins).

export const FENETRE_NOTES_MS = 7 * 86_400_000;

interface NoteBrute { eleve_id: string; matiere: { fr: string; ar: string | null }; valeur: number; max: number }

export async function debutFenetreNotes(etablissement_id: string, maintenant: Date): Promise<Date> {
  const plancher = new Date(maintenant.getTime() - FENETRE_NOTES_MS);
  const dernier = await prisma.envoiAlerte.findFirst({
    where: { etablissement_id, type: 'notes', created_at: { lt: maintenant } },
    orderBy: { created_at: 'desc' }, select: { created_at: true },
  });
  return dernier && dernier.created_at > plancher ? dernier.created_at : plancher;
}

async function notesDeLaFenetre(etablissement_id: string, annee_id: string, depuis: Date, maintenant: Date): Promise<NoteBrute[]> {
  const fenetre = { gte: depuis, lte: maintenant };
  const [config, evaluations, periodes] = await Promise.all([
    prisma.configNotes.findUnique({ where: { etablissement_id }, select: { note_max: true } }),
    prisma.noteEvaluation.findMany({
      where: { updated_at: fenetre, absent: false, valeur: { not: null }, eleve: { etablissement_id }, evaluation: { etablissement_id, annee_scolaire_id: annee_id } },
      select: { eleve_id: true, valeur: true, evaluation: { select: { note_max: true, matiere: { select: { nom_fr: true, nom_ar: true } } } } },
    }),
    prisma.note.findMany({
      where: { updated_at: fenetre, annee_scolaire_id: annee_id, eleve: { etablissement_id } },
      select: { eleve_id: true, valeur: true, periode: true, matiere_id: true, matiere: { select: { nom_fr: true, nom_ar: true, filiere_ref: { select: { code: true } } } } },
    }),
  ]);
  const base = Number(config?.note_max ?? DEFAULT_NOTE_MAX);
  const notes: NoteBrute[] = evaluations.map(n => ({
    eleve_id: n.eleve_id, matiere: { fr: n.evaluation.matiere.nom_fr, ar: n.evaluation.matiere.nom_ar },
    valeur: Number(n.valeur), max: Number(n.evaluation.note_max),
  }));
  if (periodes.length === 0) return notes;

  // Barème d'une note de période = celui de la classe de l'élève dans la filière de la matière.
  const liens = await prisma.inscriptionClasse.findMany({
    where: { inscription: { annee_scolaire_id: annee_id, statut: 'actif', eleve_id: { in: [...new Set(periodes.map(n => n.eleve_id))] } } },
    select: { classe_id: true, filiere: { select: { code: true } }, inscription: { select: { eleve_id: true } } },
  });
  const classeDe = new Map(liens.map(l => [`${l.inscription.eleve_id}|${l.filiere.code}`, l.classe_id]));
  const cache = new Map<string, Map<string, { note_max: number }>>();
  for (const n of periodes) {
    const code = n.matiere.filiere_ref?.code ?? '';
    const classe = classeDe.get(`${n.eleve_id}|${code}`);
    let max = base;
    if (classe) {
      const cle = `${classe}|${code}|${n.periode}`;
      if (!cache.has(cle)) cache.set(cle, await getBaremesClasse(classe, [n.periode], [code as 'FR' | 'AR' | 'EN'], base));
      max = cache.get(cle)!.get(`${n.matiere_id}|${n.periode}`)?.note_max ?? base;
    }
    notes.push({ eleve_id: n.eleve_id, matiere: { fr: n.matiere.nom_fr, ar: n.matiere.nom_ar }, valeur: Number(n.valeur), max });
  }
  return notes;
}

export async function envoyerNotes(etablissement_id: string, maintenant: Date, o: OptionsDiffusion = {}): Promise<Bilan> {
  const [reglages, ecole, annee] = await Promise.all([
    reglagesAlertes(etablissement_id),
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
    prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } }),
  ]);
  if (!ecole || !annee) return bilanVide();
  const depuis = await debutFenetreNotes(etablissement_id, maintenant);
  const notes = await notesDeLaFenetre(etablissement_id, annee.id, depuis, maintenant);
  if (notes.length === 0) return bilanVide();

  const parEleve = new Map<string, NoteBrute[]>();
  for (const n of notes) parEleve.set(n.eleve_id, [...(parEleve.get(n.eleve_id) ?? []), n]);
  const eleves = await elevesAvecNumeros(etablissement_id, [...parEleve.keys()]);
  const contenu = contenuDe(reglages);
  const messages = [...parNumero([...eleves.values()])].map(([telephone, enfants]) => ({
    telephone,
    notification: (langue: 'fr' | 'ar') => {
      const blocs: EnfantNotes[] = enfants.map(e => ({
        prenom: e.prenom_fr,
        notes: (parEleve.get(e.id) ?? [])
          .map((n): NoteTexte => ({ matiere: (langue === 'ar' && n.matiere.ar) || n.matiere.fr, valeur: n.valeur, max: n.max }))
          .sort((a, b) => a.matiere.localeCompare(b.matiere)),
      }));
      return { titre: titreAlerte('notes', ecole.nom_fr, langue), corps: texteNotes(blocs, contenu, langue) };
    },
  }));
  return diffuser(etablissement_id, 'notes', cleSemaine(maintenant), messages, o);
}
