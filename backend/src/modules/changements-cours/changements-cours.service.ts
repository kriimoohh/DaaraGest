import { z } from 'zod';
import prisma from '../../config/database';
import { captureError } from '../../config/sentry';
import { diffuser, elevesAvecNumeros, parNumero } from '../alertes/envoi';
import { nettoyerVariable, titreAlerte } from '../alertes/textes';
import { JOURS } from '../famille/agenda';

// Changements de cours (lot D1) : un cours de l'emploi du temps annulé ou remplacé un jour donné.
// Saisis À LA MAIN par la vie scolaire (arbitrage D8 : une absence de professeur n'annule rien
// automatiquement, il y a souvent un remplaçant). Conception :
// docs/superpowers/specs/2026-11-29-espace-famille-lot-d-suivi-design.md

export const JOURS_NOTIFICATION = 7; // une annulation au-delà de 7 jours ne notifie pas (trop tôt)

export class ChangementCoursError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

const dateJour = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const changementSchema = z.object({
  creneau_id: z.string().min(1).max(64),
  date: dateJour,
  type: z.enum(['annule', 'remplace']),
  remplacant_id: z.string().min(1).max(64).optional(),
  salle: z.string().trim().max(60).optional(),
  commentaire: z.string().trim().max(300).optional(),
});

const iso = (d: Date) => d.toISOString().slice(0, 10);
const aujourdhui = () => iso(new Date());
const nomPersonnel = (p: { utilisateur: { prenom_fr: string | null; nom_fr: string } } | null) =>
  p ? [p.utilisateur.prenom_fr, p.utilisateur.nom_fr].filter(Boolean).join(' ') : null;

// ─── Lecture ────────────────────────────────────────────────────────────────

// Les cours d'une classe un jour donné, avec leur éventuel changement.
export async function coursDuJour(etablissement_id: string, classe_id: string, date: string) {
  const classe = await prisma.classe.findFirst({ where: { id: classe_id, etablissement_id }, select: { id: true, annee_scolaire_id: true } });
  if (!classe) throw new ChangementCoursError('Classe introuvable', 404);
  const jour = JOURS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const creneaux = await prisma.creneau.findMany({
    where: { etablissement_id, classe_id, annee_scolaire_id: classe.annee_scolaire_id, jour },
    select: {
      id: true, heure_debut: true, heure_fin: true, salle: true,
      matiere: { select: { nom_fr: true } },
      personnel: { select: { utilisateur: { select: { prenom_fr: true, nom_fr: true } } } },
      changements: {
        where: { date: new Date(`${date}T00:00:00Z`) },
        select: { id: true, type: true, salle: true, commentaire: true, remplacant_id: true, remplacant: { select: { utilisateur: { select: { prenom_fr: true, nom_fr: true } } } } },
      },
    },
    orderBy: { heure_debut: 'asc' },
  });
  return creneaux.map(c => {
    const ch = c.changements[0];
    return {
      creneau_id: c.id, heure_debut: c.heure_debut, heure_fin: c.heure_fin, salle: c.salle, matiere: c.matiere.nom_fr, professeur: nomPersonnel(c.personnel),
      changement: ch ? { id: ch.id, type: ch.type, salle: ch.salle, commentaire: ch.commentaire, remplacant_id: ch.remplacant_id, remplacant: nomPersonnel(ch.remplacant) } : null,
    };
  });
}

// Changements à venir (aujourd'hui compris), d'une classe ou de toute l'école.
export async function changementsAVenir(etablissement_id: string, classe_id?: string) {
  const ch = await prisma.changementCours.findMany({
    where: { etablissement_id, date: { gte: new Date(`${aujourdhui()}T00:00:00Z`) }, ...(classe_id ? { creneau: { classe_id } } : {}) },
    select: {
      id: true, date: true, type: true, salle: true, commentaire: true,
      remplacant: { select: { utilisateur: { select: { prenom_fr: true, nom_fr: true } } } },
      creneau: { select: { id: true, heure_debut: true, heure_fin: true, classe: { select: { id: true, nom_fr: true } }, matiere: { select: { nom_fr: true } }, personnel: { select: { utilisateur: { select: { prenom_fr: true, nom_fr: true } } } } } },
    },
    orderBy: [{ date: 'asc' }, { creneau: { heure_debut: 'asc' } }],
    take: 200,
  });
  return ch.map(c => ({
    id: c.id, date: iso(c.date), type: c.type, salle: c.salle, commentaire: c.commentaire, remplacant: nomPersonnel(c.remplacant),
    creneau_id: c.creneau.id, heure_debut: c.creneau.heure_debut, heure_fin: c.creneau.heure_fin,
    classe: c.creneau.classe, matiere: c.creneau.matiere.nom_fr, professeur: nomPersonnel(c.creneau.personnel),
  }));
}

// ─── Saisie ─────────────────────────────────────────────────────────────────

async function creneauValide(etablissement_id: string, creneau_id: string, date: string) {
  const creneau = await prisma.creneau.findFirst({
    where: { id: creneau_id, etablissement_id },
    select: { id: true, jour: true, classe_id: true, heure_debut: true, matiere: { select: { nom_fr: true, nom_ar: true } } },
  });
  if (!creneau) throw new ChangementCoursError('Cours introuvable', 404);
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new ChangementCoursError('Date invalide.');
  if (date < aujourdhui()) throw new ChangementCoursError('Choisissez aujourd\'hui ou une date à venir.');
  if (JOURS[d.getUTCDay()] !== creneau.jour) throw new ChangementCoursError(`Ce cours a lieu le ${creneau.jour}, pas ce jour-là.`);
  return { creneau, d };
}

export async function enregistrerChangement(etablissement_id: string, acteur: string, s: z.infer<typeof changementSchema>) {
  const { creneau, d } = await creneauValide(etablissement_id, s.creneau_id, s.date);
  let remplacant_id: string | null = null;
  if (s.type === 'remplace') {
    if (!s.remplacant_id) throw new ChangementCoursError('Choisissez le professeur remplaçant.');
    const p = await prisma.personnel.findFirst({ where: { id: s.remplacant_id, utilisateur: { etablissement_id, actif: true } }, select: { id: true } });
    if (!p) throw new ChangementCoursError('Remplaçant introuvable', 404);
    remplacant_id = p.id;
  }
  const avant = await prisma.changementCours.findUnique({ where: { creneau_id_date: { creneau_id: s.creneau_id, date: d } }, select: { type: true } });
  const data = { type: s.type, remplacant_id, salle: s.salle || null, commentaire: s.commentaire || null, cree_par: acteur };
  const ch = await prisma.changementCours.upsert({
    where: { creneau_id_date: { creneau_id: s.creneau_id, date: d } },
    create: { etablissement_id, creneau_id: s.creneau_id, date: d, ...data },
    update: data,
  });
  // Notifier seulement le passage À « annulé » (pas une simple modification du commentaire).
  if (s.type === 'annule' && avant?.type !== 'annule') notifierClasse(etablissement_id, creneau, s.date, 'annule', s.commentaire);
  if (s.type === 'remplace' && avant?.type === 'annule') notifierClasse(etablissement_id, creneau, s.date, 'retabli');
  return { id: ch.id };
}

// Rétablir : le cours a lieu normalement (le changement est supprimé).
export async function retablir(etablissement_id: string, id: string) {
  const ch = await prisma.changementCours.findFirst({
    where: { id, etablissement_id },
    select: { id: true, type: true, date: true, creneau: { select: { id: true, jour: true, classe_id: true, heure_debut: true, matiere: { select: { nom_fr: true, nom_ar: true } } } } },
  });
  if (!ch) throw new ChangementCoursError('Changement introuvable', 404);
  await prisma.changementCours.delete({ where: { id } });
  if (ch.type === 'annule' && iso(ch.date) >= aujourdhui()) notifierClasse(etablissement_id, ch.creneau, iso(ch.date), 'retabli');
  return { ok: true };
}

// ─── Notifications ──────────────────────────────────────────────────────────

function dansLaFenetre(date: string): boolean {
  const ecart = (new Date(`${date}T00:00:00Z`).getTime() - new Date(`${aujourdhui()}T00:00:00Z`).getTime()) / 86_400_000;
  return ecart >= 0 && ecart <= JOURS_NOTIFICATION;
}

function dateCourte(date: string, langue: 'fr' | 'ar') {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(langue === 'ar' ? 'ar-SN' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}

// Aux parents des élèves de la classe (un message par numéro, enfants regroupés), en arrière-plan.
function notifierClasse(
  etablissement_id: string,
  creneau: { id: string; classe_id: string; heure_debut: string; matiere: { nom_fr: string; nom_ar: string | null } },
  date: string, ev: 'annule' | 'retabli', commentaire?: string,
) {
  if (!dansLaFenetre(date)) return;
  void (async () => {
    const [ecole, inscrits] = await Promise.all([
      prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
      prisma.inscriptionClasse.findMany({
        where: { classe_id: creneau.classe_id, inscription: { statut: 'actif', annee_scolaire: { active: true } } },
        select: { inscription: { select: { eleve_id: true } } },
      }),
    ]);
    if (!ecole || inscrits.length === 0) return;
    const eleves = await elevesAvecNumeros(etablissement_id, inscrits.map(i => i.inscription.eleve_id));
    const parTel = parNumero([...eleves.values()]);
    const heure = creneau.heure_debut.replace(':', ' h ');
    await diffuser(etablissement_id, 'cours', `cours:${creneau.id}:${date}:${ev}:${Date.now()}`, [...parTel.entries()].map(([telephone, enfants]) => ({
      telephone,
      notification: (langue: 'fr' | 'ar') => {
        const prenoms = enfants.map(e => e.prenom_fr).join(', ');
        const matiere = (langue === 'ar' && creneau.matiere.nom_ar) || creneau.matiere.nom_fr;
        const corps = langue === 'ar'
          ? (ev === 'annule' ? `${prenoms} — أُلغيت حصة ${matiere} يوم ${dateCourte(date, 'ar')} (${creneau.heure_debut}).${commentaire ? ` ${commentaire}` : ''}`
            : `${prenoms} — أُعيدت حصة ${matiere} يوم ${dateCourte(date, 'ar')} (${creneau.heure_debut}).`)
          : (ev === 'annule' ? `${prenoms} — cours de ${matiere} annulé le ${dateCourte(date, 'fr')} à ${heure}.${commentaire ? ` ${commentaire}` : ''}`
            : `${prenoms} — le cours de ${matiere} du ${dateCourte(date, 'fr')} à ${heure} est rétabli.`);
        return { titre: titreAlerte('cours', ecole.nom_fr, langue), corps: nettoyerVariable(corps).slice(0, 240) };
      },
    })));
  })().catch(e => { captureError(e); });
}
