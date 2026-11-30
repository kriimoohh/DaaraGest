import { z } from 'zod';
import prisma from '../../config/database';
import { ROLE_GROUPS, ROLES } from '../../config/roles';
import { captureError } from '../../config/sentry';
import { diffuser, elevesAvecNumeros } from '../alertes/envoi';
import { nettoyerVariable, titreAlerte } from '../alertes/textes';
import { decoderPhoto } from '../justifications/regles';

// Devoirs rendus en photo (lot E) : la famille dépose 1 à 3 photos du devoir fait ; le professeur
// de la matière (ou la direction) les voit dans le cahier de texte et commente ; la famille est
// notifiée. Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-e-devoirs-photo-design.md

export const PHOTOS_MAX = 3;
export const JOURS_APRES_ECHEANCE = 7;
export const COMMENTAIRE_MAX = 300;
export const COMMENTAIRE_PROF_MAX = 1000;

export class RenduError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

export const renduSchema = z.object({
  photos: z.array(z.string().max(1_000_000)).min(1).max(PHOTOS_MAX),
  commentaire: z.string().trim().max(COMMENTAIRE_MAX).optional(),
});
export const commentaireSchema = z.object({ commentaire: z.string().trim().min(1).max(COMMENTAIRE_PROF_MAX) });

interface Acteur { id: string; role: string }
const JOUR = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const aujourdhui = () => new Date(`${iso(new Date())}T00:00:00Z`);

// ─── Côté famille ───────────────────────────────────────────────────────────

// Le devoir doit être celui d'une classe de l'enfant, cette année.
async function devoirDeLEnfant(etablissement_id: string, eleve_id: string, devoir_id: string) {
  const inscription = await prisma.inscription.findFirst({
    where: { eleve_id, statut: 'actif', annee_scolaire: { etablissement_id, active: true } },
    select: { annee_scolaire_id: true, classes: { select: { classe_id: true } } },
  });
  const devoir = inscription && await prisma.devoir.findFirst({
    where: { id: devoir_id, etablissement_id, annee_scolaire_id: inscription.annee_scolaire_id, classe_id: { in: inscription.classes.map(c => c.classe_id) } },
    select: { id: true, donne_le: true, pour_le: true },
  });
  if (!devoir) throw new RenduError('Devoir introuvable', 404);
  return devoir;
}

export function depotOuvert(devoir: { donne_le: Date; pour_le: Date }, maintenant = aujourdhui()): boolean {
  return maintenant.getTime() >= devoir.donne_le.getTime() && maintenant.getTime() <= devoir.pour_le.getTime() + JOURS_APRES_ECHEANCE * JOUR;
}

// Rendus de l'enfant (tous les parents les voient), pour l'onglet Devoirs.
export async function rendusEnfant(etablissement_id: string, eleve_id: string) {
  const rendus = await prisma.renduDevoir.findMany({
    where: { etablissement_id, eleve_id },
    select: { id: true, devoir_id: true, commentaire_famille: true, commentaire_prof: true, commente_le: true, created_at: true, updated_at: true, _count: { select: { photos: true } } },
    orderBy: { updated_at: 'desc' },
    take: 200,
  });
  return rendus.map(r => ({
    id: r.id, devoir_id: r.devoir_id, commentaire_famille: r.commentaire_famille, commentaire_prof: r.commentaire_prof,
    commente_le: r.commente_le, depose_le: r.updated_at, photos: r._count.photos,
  }));
}

// Déposer (ou remplacer, tant que le professeur n'a pas commenté) les photos d'un devoir.
export async function deposerRendu(etablissement_id: string, telephone: string, eleve_id: string, devoir_id: string, s: z.infer<typeof renduSchema>) {
  const devoir = await devoirDeLEnfant(etablissement_id, eleve_id, devoir_id);
  if (!depotOuvert(devoir)) throw new RenduError(`Le dépôt est fermé (possible jusqu'à ${JOURS_APRES_ECHEANCE} jours après l'échéance).`, 409);
  let photos: { mime: string; donnees: Buffer }[];
  try { photos = s.photos.map(decoderPhoto); }
  catch (e) { throw new RenduError((e as Error).message); }
  const existant = await prisma.renduDevoir.findUnique({ where: { devoir_id_eleve_id: { devoir_id, eleve_id } }, select: { id: true, commentaire_prof: true } });
  if (existant?.commentaire_prof) throw new RenduError('Le professeur a déjà commenté ce devoir : il ne peut plus être modifié.', 409);
  const rendu = await prisma.$transaction(async tx => {
    const r = existant
      ? await tx.renduDevoir.update({ where: { id: existant.id }, data: { telephone, commentaire_famille: s.commentaire || null } })
      : await tx.renduDevoir.create({ data: { etablissement_id, devoir_id, eleve_id, telephone, commentaire_famille: s.commentaire || null } });
    await tx.photoRendu.deleteMany({ where: { rendu_id: r.id } });
    await tx.photoRendu.createMany({ data: photos.map((p, ordre) => ({ etablissement_id, rendu_id: r.id, ordre, mime: p.mime, donnees: p.donnees, taille: p.donnees.length })) });
    return r;
  });
  return { id: rendu.id, photos: photos.length };
}

export async function retirerRendu(etablissement_id: string, eleve_id: string, devoir_id: string) {
  await devoirDeLEnfant(etablissement_id, eleve_id, devoir_id);
  const r = await prisma.renduDevoir.findUnique({ where: { devoir_id_eleve_id: { devoir_id, eleve_id } }, select: { id: true, commentaire_prof: true } });
  if (!r) throw new RenduError('Rendu introuvable', 404);
  if (r.commentaire_prof) throw new RenduError('Le professeur a déjà commenté ce devoir : il ne peut plus être retiré.', 409);
  await prisma.renduDevoir.delete({ where: { id: r.id } });
  return { ok: true };
}

export async function photoFamille(etablissement_id: string, eleve_id: string, devoir_id: string, ordre: number) {
  const p = await prisma.photoRendu.findFirst({
    where: { etablissement_id, ordre, rendu: { devoir_id, eleve_id } },
    select: { mime: true, donnees: true },
  });
  if (!p) throw new RenduError('Photo introuvable', 404);
  return p;
}

// ─── Côté école ─────────────────────────────────────────────────────────────

// Devoirs visibles : la direction voit tout ; un professeur, les devoirs qu'il a donnés ou ceux
// d'une classe × matière où il est affecté. Les autres rôles : rien (null).
async function whereDevoirs(etablissement_id: string, acteur: Acteur): Promise<Record<string, unknown> | null> {
  if ((ROLE_GROUPS.DIRECTION as readonly string[]).includes(acteur.role)) return { etablissement_id };
  if (acteur.role !== ROLES.PROFESSEUR) return null;
  const liens = await prisma.personnelMatiereClasse.findMany({ where: { personnel: { utilisateur_id: acteur.id } }, select: { classe_id: true, matiere_id: true } });
  return {
    etablissement_id,
    OR: [
      { personnel: { utilisateur_id: acteur.id } },
      ...liens.map(l => ({ classe_id: l.classe_id, matiere_id: l.matiere_id })),
    ],
  };
}

// Devoirs ayant des rendus, avec le nombre de rendus et de rendus « à voir » (non commentés).
export async function devoirsAvecRendus(etablissement_id: string, acteur: Acteur) {
  const where = await whereDevoirs(etablissement_id, acteur);
  if (!where) return [];
  const devoirs = await prisma.devoir.findMany({
    where: { ...where, rendus: { some: {} } },
    select: {
      id: true, consigne: true, type: true, donne_le: true, pour_le: true,
      classe: { select: { nom_fr: true } }, matiere: { select: { nom_fr: true } },
      rendus: { select: { commentaire_prof: true } },
    },
    orderBy: { pour_le: 'desc' },
    take: 200,
  });
  return devoirs.map(d => ({
    id: d.id, consigne: d.consigne, type: d.type, donne_le: iso(d.donne_le), pour_le: iso(d.pour_le), classe: d.classe.nom_fr, matiere: d.matiere.nom_fr,
    rendus: d.rendus.length, a_voir: d.rendus.filter(r => !r.commentaire_prof).length,
  }));
}

export async function compterAVoir(etablissement_id: string, acteur: Acteur): Promise<number> {
  const where = await whereDevoirs(etablissement_id, acteur);
  if (!where) return 0;
  return prisma.renduDevoir.count({ where: { etablissement_id, commentaire_prof: null, devoir: where } });
}

async function devoirVisible(etablissement_id: string, acteur: Acteur, devoir_id: string) {
  const where = await whereDevoirs(etablissement_id, acteur);
  const d = where && await prisma.devoir.findFirst({
    where: { ...where, id: devoir_id },
    select: { id: true, consigne: true, pour_le: true, classe: { select: { nom_fr: true } }, matiere: { select: { nom_fr: true, nom_ar: true } } },
  });
  if (!d) throw new RenduError('Devoir introuvable', 404);
  return d;
}

export async function rendusDuDevoir(etablissement_id: string, acteur: Acteur, devoir_id: string) {
  const d = await devoirVisible(etablissement_id, acteur, devoir_id);
  const rendus = await prisma.renduDevoir.findMany({
    where: { devoir_id },
    select: {
      id: true, telephone: true, commentaire_famille: true, commentaire_prof: true, commente_le: true, commente_par: true, updated_at: true,
      eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true } },
      photos: { select: { ordre: true }, orderBy: { ordre: 'asc' } },
    },
    orderBy: [{ eleve: { nom_fr: 'asc' } }, { eleve: { prenom_fr: 'asc' } }],
  });
  return {
    devoir: { id: d.id, consigne: d.consigne, pour_le: iso(d.pour_le), classe: d.classe.nom_fr, matiere: d.matiere.nom_fr },
    rendus: rendus.map(r => ({
      id: r.id, eleve: r.eleve, commentaire_famille: r.commentaire_famille, commentaire_prof: r.commentaire_prof, commente_le: r.commente_le,
      depose_le: r.updated_at, photos: r.photos.map(p => p.ordre),
      // L'espace élève (lot F) dépose avec la valeur « eleve » à la place d'un numéro.
      depose_par: r.telephone === 'eleve' ? 'eleve' : 'famille',
    })),
  };
}

export async function photoEcole(etablissement_id: string, acteur: Acteur, rendu_id: string, ordre: number) {
  const r = await prisma.renduDevoir.findFirst({ where: { id: rendu_id, etablissement_id }, select: { devoir_id: true } });
  if (!r) throw new RenduError('Rendu introuvable', 404);
  await devoirVisible(etablissement_id, acteur, r.devoir_id);
  const p = await prisma.photoRendu.findUnique({ where: { rendu_id_ordre: { rendu_id, ordre } }, select: { mime: true, donnees: true } });
  if (!p) throw new RenduError('Photo introuvable', 404);
  return p;
}

export async function commenter(etablissement_id: string, acteur: Acteur, rendu_id: string, commentaire: string) {
  const r = await prisma.renduDevoir.findFirst({ where: { id: rendu_id, etablissement_id }, select: { id: true, devoir_id: true, eleve_id: true } });
  if (!r) throw new RenduError('Rendu introuvable', 404);
  const d = await devoirVisible(etablissement_id, acteur, r.devoir_id);
  await prisma.renduDevoir.update({ where: { id: rendu_id }, data: { commentaire_prof: commentaire, commente_par: acteur.id, commente_le: new Date() } });
  notifierFamille(etablissement_id, r.eleve_id, rendu_id, d.matiere, commentaire);
  return { id: rendu_id };
}

// Commentaire du professeur → notification à tous les numéros de l'enfant (en arrière-plan).
function notifierFamille(etablissement_id: string, eleve_id: string, rendu_id: string, matiere: { nom_fr: string; nom_ar: string | null }, commentaire: string) {
  void (async () => {
    const [eleve, ecole] = await Promise.all([
      elevesAvecNumeros(etablissement_id, [eleve_id]).then(m => m.get(eleve_id)),
      prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
    ]);
    if (!eleve || eleve.telephones.length === 0 || !ecole) return;
    await diffuser(etablissement_id, 'devoir', `devoir:${rendu_id}:${Date.now()}`, eleve.telephones.map(telephone => ({
      telephone,
      notification: (langue: 'fr' | 'ar') => ({
        titre: titreAlerte('devoir', ecole.nom_fr, langue),
        corps: nettoyerVariable(langue === 'ar'
          ? `${eleve.prenom_fr} — ${(matiere.nom_ar || matiere.nom_fr)}: ${commentaire}`
          : `${eleve.prenom_fr} — ${matiere.nom_fr} : ${commentaire}`).slice(0, 240),
      }),
    })));
  })().catch(e => { captureError(e); });
}
