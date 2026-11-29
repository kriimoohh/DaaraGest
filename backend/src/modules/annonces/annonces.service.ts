import { z } from 'zod';
import prisma from '../../config/database';
import { captureError } from '../../config/sentry';
import { porteeDe } from '../../utils/portee';
import { diffuser, elevesAvecNumeros } from '../alertes/envoi';
import { nettoyerVariable, titreAlerte } from '../alertes/textes';

// Annonces aux familles (lot C1) : à toute l'école, un niveau ou une classe, avec accusé de lecture
// et sondage facultatif. La vie scolaire et la direction publient partout ; un professeur seulement
// pour ses classes. Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-c-communication-design.md

export class AnnonceError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

export const sondageSchema = z.object({
  question: z.string().trim().min(1).max(300),
  choix: z.array(z.string().trim().min(1).max(120)).min(2).max(10),
  multiple: z.boolean().default(false),
});
export type Sondage = z.infer<typeof sondageSchema>;

export const annonceSchema = z.object({
  titre: z.string().trim().min(1).max(150),
  texte: z.string().trim().min(1).max(4000),
  cible: z.enum(['ecole', 'niveau', 'classe']),
  cible_id: z.string().min(1).max(64).optional(),
  sondage: sondageSchema.optional(),
});
export type SaisieAnnonce = z.infer<typeof annonceSchema>;

interface Auteur { id: string; role: string }

async function anneeActive(etablissement_id: string) {
  return prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } });
}

// Classes visées par une annonce (année active).
async function classesCibles(etablissement_id: string, cible: string, cible_id: string | null): Promise<string[]> {
  const annee = await anneeActive(etablissement_id);
  if (!annee) return [];
  const where = cible === 'ecole' ? {} : cible === 'niveau' ? { niveau_id: cible_id ?? '' } : { id: cible_id ?? '' };
  const classes = await prisma.classe.findMany({ where: { etablissement_id, annee_scolaire_id: annee.id, ...where }, select: { id: true } });
  return classes.map(c => c.id);
}

async function elevesCibles(etablissement_id: string, cible: string, cible_id: string | null): Promise<string[]> {
  const classes = await classesCibles(etablissement_id, cible, cible_id);
  if (classes.length === 0) return [];
  const inscriptions = await prisma.inscription.findMany({
    where: { statut: 'actif', annee_scolaire: { active: true, etablissement_id }, classes: { some: { classe_id: { in: classes } } }, eleve: { actif: true } },
    select: { eleve_id: true },
  });
  return [...new Set(inscriptions.map(i => i.eleve_id))];
}

export async function numerosCibles(etablissement_id: string, cible: string, cible_id: string | null): Promise<string[]> {
  const eleves = await elevesAvecNumeros(etablissement_id, await elevesCibles(etablissement_id, cible, cible_id));
  return [...new Set([...eleves.values()].flatMap(e => e.telephones))];
}

// ─── Personnel ──────────────────────────────────────────────────────────────

export async function publierAnnonce(etablissement_id: string, auteur: Auteur, s: SaisieAnnonce) {
  const portee = await porteeDe(auteur);
  if (s.cible !== 'ecole' && !s.cible_id) throw new AnnonceError('Choisissez le niveau ou la classe visée.');
  if (portee) {
    // Professeur : seulement une classe où il est affecté.
    if (s.cible !== 'classe' || !s.cible_id || !portee.classe_ids.includes(s.cible_id)) {
      throw new AnnonceError('Un professeur publie seulement pour les classes où il est affecté.', 403);
    }
  }
  if (s.cible === 'classe' && !(await prisma.classe.findFirst({ where: { id: s.cible_id!, etablissement_id }, select: { id: true } }))) throw new AnnonceError('Classe introuvable', 404);
  if (s.cible === 'niveau' && !(await prisma.niveau.findFirst({ where: { id: s.cible_id!, etablissement_id }, select: { id: true } }))) throw new AnnonceError('Niveau introuvable', 404);

  const annonce = await prisma.annonce.create({
    data: { etablissement_id, titre: s.titre, texte: s.texte, auteur_id: auteur.id, cible: s.cible, cible_id: s.cible === 'ecole' ? null : s.cible_id, sondage: s.sondage ?? undefined },
  });
  // Notification aux familles visées, en arrière-plan.
  void (async () => {
    const [numeros, ecole] = await Promise.all([
      numerosCibles(etablissement_id, annonce.cible, annonce.cible_id),
      prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
    ]);
    if (!ecole) return;
    await diffuser(etablissement_id, 'annonce', `annonce:${annonce.id}`, numeros.map(telephone => ({
      telephone,
      notification: (langue: 'fr' | 'ar') => ({ titre: titreAlerte('annonce', ecole.nom_fr, langue), corps: nettoyerVariable(`${annonce.titre} — ${annonce.texte}`).slice(0, 240) }),
    })));
  })().catch(e => { captureError(e); });
  return { id: annonce.id };
}

function decompte(sondage: Sondage | null, reponses: { choix: number[] }[]): number[] | null {
  if (!sondage) return null;
  const n = sondage.choix.map(() => 0);
  for (const r of reponses) for (const c of r.choix) if (c >= 0 && c < n.length) n[c]++;
  return n;
}

// Vie scolaire et direction : toutes les annonces ; professeur : les siennes.
export async function listerAnnonces(etablissement_id: string, auteur: Auteur) {
  const portee = await porteeDe(auteur);
  const annonces = await prisma.annonce.findMany({
    where: { etablissement_id, ...(portee ? { auteur_id: auteur.id } : {}) },
    include: { lectures: { select: { telephone: true } }, reponses: { select: { choix: true } } },
    orderBy: { publiee_le: 'desc' },
    take: 200,
  });
  const auteurs = await prisma.utilisateur.findMany({ where: { id: { in: [...new Set(annonces.map(a => a.auteur_id))] } }, select: { id: true, prenom_fr: true, nom_fr: true } });
  const nomAuteur = new Map(auteurs.map(a => [a.id, [a.prenom_fr, a.nom_fr].filter(Boolean).join(' ')]));
  return Promise.all(annonces.map(async a => ({
    id: a.id, titre: a.titre, texte: a.texte, cible: a.cible, cible_id: a.cible_id, publiee_le: a.publiee_le,
    auteur: nomAuteur.get(a.auteur_id) ?? null,
    sondage: a.sondage as Sondage | null,
    familles: (await numerosCibles(etablissement_id, a.cible, a.cible_id)).length,
    lectures: a.lectures.length,
    reponses: a.reponses.length,
    resultats: decompte(a.sondage as Sondage | null, a.reponses),
  })));
}

async function annonceAccessible(etablissement_id: string, auteur: Auteur, id: string) {
  const portee = await porteeDe(auteur);
  const a = await prisma.annonce.findFirst({ where: { id, etablissement_id, ...(portee ? { auteur_id: auteur.id } : {}) } });
  if (!a) throw new AnnonceError('Annonce introuvable', 404);
  return a;
}

// Détail par numéro : lu ou non, réponse au sondage.
export async function detailAnnonce(etablissement_id: string, auteur: Auteur, id: string) {
  const a = await annonceAccessible(etablissement_id, auteur, id);
  const [numeros, lectures, reponses] = await Promise.all([
    numerosCibles(etablissement_id, a.cible, a.cible_id),
    prisma.lectureAnnonce.findMany({ where: { annonce_id: id }, select: { telephone: true, lu_le: true } }),
    prisma.reponseSondage.findMany({ where: { annonce_id: id }, select: { telephone: true, choix: true } }),
  ]);
  const lu = new Map(lectures.map(l => [l.telephone, l.lu_le]));
  const rep = new Map(reponses.map(r => [r.telephone, r.choix]));
  return { id: a.id, titre: a.titre, familles: numeros.map(t => ({ telephone: t, lu_le: lu.get(t) ?? null, choix: rep.get(t) ?? null })) };
}

export async function supprimerAnnonce(etablissement_id: string, auteur: Auteur, id: string) {
  await annonceAccessible(etablissement_id, auteur, id);
  await prisma.annonce.delete({ where: { id } });
}

// ─── Espace famille ─────────────────────────────────────────────────────────

// Annonces qui concernent ce numéro : toute l'école, ou un niveau / une classe d'un de ses enfants.
export async function annoncesFamille(etablissement_id: string, telephone: string, eleve_ids: string[]) {
  const liens = eleve_ids.length === 0 ? [] : await prisma.inscriptionClasse.findMany({
    where: { inscription: { eleve_id: { in: eleve_ids }, statut: 'actif', annee_scolaire: { active: true, etablissement_id } } },
    select: { classe_id: true, classe: { select: { niveau_id: true } } },
  });
  const classes = [...new Set(liens.map(l => l.classe_id))];
  const niveaux = [...new Set(liens.map(l => l.classe.niveau_id).filter((n): n is string => !!n))];
  if (eleve_ids.length === 0) return [];
  const annonces = await prisma.annonce.findMany({
    where: { etablissement_id, OR: [{ cible: 'ecole' }, { cible: 'classe', cible_id: { in: classes } }, { cible: 'niveau', cible_id: { in: niveaux } }] },
    include: { lectures: { where: { telephone }, select: { lu_le: true } }, reponses: { where: { telephone }, select: { choix: true } } },
    orderBy: { publiee_le: 'desc' },
    take: 50,
  });
  return annonces.map(a => ({
    id: a.id, titre: a.titre, texte: a.texte, publiee_le: a.publiee_le, sondage: a.sondage as Sondage | null,
    lu: a.lectures.length > 0, ma_reponse: a.reponses[0]?.choix ?? null,
  }));
}

export async function marquerLue(etablissement_id: string, telephone: string, annonce_id: string, eleve_ids: string[]) {
  const visibles = await annoncesFamille(etablissement_id, telephone, eleve_ids);
  if (!visibles.some(a => a.id === annonce_id)) throw new AnnonceError('Annonce introuvable', 404);
  await prisma.lectureAnnonce.upsert({
    where: { annonce_id_telephone: { annonce_id, telephone } },
    create: { etablissement_id, annonce_id, telephone }, update: {},
  });
}

export async function repondreSondage(etablissement_id: string, telephone: string, annonce_id: string, choix: number[], eleve_ids: string[]) {
  const a = (await annoncesFamille(etablissement_id, telephone, eleve_ids)).find(x => x.id === annonce_id);
  if (!a) throw new AnnonceError('Annonce introuvable', 404);
  if (!a.sondage) throw new AnnonceError('Cette annonce n\'a pas de sondage.');
  if (a.ma_reponse) throw new AnnonceError('Vous avez déjà répondu à ce sondage.', 409);
  const uniques = [...new Set(choix)];
  if (uniques.length === 0 || uniques.some(c => !Number.isInteger(c) || c < 0 || c >= a.sondage!.choix.length)) throw new AnnonceError('Choix invalide');
  if (!a.sondage.multiple && uniques.length > 1) throw new AnnonceError('Un seul choix possible.');
  await prisma.reponseSondage.create({ data: { etablissement_id, annonce_id, telephone, choix: uniques.sort((x, y) => x - y) } });
  await prisma.lectureAnnonce.upsert({ where: { annonce_id_telephone: { annonce_id, telephone } }, create: { etablissement_id, annonce_id, telephone }, update: {} });
}
