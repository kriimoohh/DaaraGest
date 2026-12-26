import { ROLES } from '../../config/roles';
import prisma from '../../config/database';
import { assertProfPeutModifierNotes } from '../../utils/teachingPolicy';
import { filtreClasseId, type Portee } from '../../utils/portee';
import { EvaluationInput, NoteEvaluationItem } from './evaluations.schema';
import { logAction } from '../../utils/audit';
import { ForbiddenError, NotFoundError } from '../../utils/errors';
import type { CorrectionAudit } from '../audit/audit-phrases';
import { assertAnneeDeLEcole, assertElevesDeLEcole } from '../../utils/appartenance';

export async function listerEvaluations(
  etablissement_id: string,
  classe_id?: string,
  matiere_id?: string,
  periode?: number,
  annee_scolaire_id?: string,
  portee: Portee = null,
) {
  const where: Record<string, unknown> = { etablissement_id };
  const cid = filtreClasseId(portee, classe_id); // professeur : ses classes seulement
  if (cid)                where.classe_id         = cid;
  if (matiere_id)         where.matiere_id         = matiere_id;
  if (periode !== undefined) where.periode         = periode;
  if (annee_scolaire_id)  where.annee_scolaire_id  = annee_scolaire_id;

  return prisma.evaluation.findMany({
    where,
    include: {
      classe:  { select: { nom_fr: true } },
      matiere: { select: { nom_fr: true, nom_ar: true } },
      _count:  { select: { notes_eleves: true } },
    },
    orderBy: [{ periode: 'asc' }, { date: 'desc' }],
  });
}

/** Ce que le journal doit citer d'une évaluation (elle peut être supprimée ensuite). */
const contexteAudit = (ev: { titre: string; classe_id: string; matiere_id: string; periode: number }) =>
  ({ titre: ev.titre, classe_id: ev.classe_id, matiere_id: ev.matiere_id, periode: ev.periode });

const CHAMPS_SUIVIS = ['titre', 'type', 'date', 'coefficient', 'note_max', 'periode'] as const;
const valeurSuivie = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' ? v : Number(v));

export async function creerEvaluation(etablissement_id: string, data: EvaluationInput, created_by: string, role?: string) {
  const classe = await prisma.classe.findFirst({ where: { id: data.classe_id, etablissement_id } });
  if (!classe) throw new NotFoundError('Classe introuvable');

  const matiere = await prisma.matiere.findFirst({ where: { id: data.matiere_id, etablissement_id } });
  if (!matiere) throw new NotFoundError('Matière introuvable');
  await assertAnneeDeLEcole(etablissement_id, data.annee_scolaire_id);

  if (role) {
    await assertProfPeutModifierNotes(role, created_by, data.classe_id, [data.matiere_id]);
  }

  const cree = await prisma.evaluation.create({
    data: {
      etablissement_id,
      classe_id:         data.classe_id,
      matiere_id:        data.matiere_id,
      annee_scolaire_id: data.annee_scolaire_id,
      periode:           data.periode,
      titre:             data.titre,
      type:              data.type,
      date:              new Date(data.date),
      coefficient:       data.coefficient,
      note_max:          data.note_max,
      created_by,
    },
    include: {
      classe:  { select: { nom_fr: true } },
      matiere: { select: { nom_fr: true, nom_ar: true } },
    },
  });
  await logAction(etablissement_id, created_by, 'CREATE', 'Evaluation', cree.id, contexteAudit(cree));
  return cree;
}

export async function modifierEvaluation(id: string, etablissement_id: string, data: Partial<EvaluationInput>, role?: string, acteurId?: string) {
  const existing = await prisma.evaluation.findFirst({ where: { id, etablissement_id } });
  if (!existing) throw new NotFoundError('Évaluation introuvable');

  if (role && acteurId) {
    await assertProfPeutModifierNotes(role, acteurId, existing.classe_id, [existing.matiere_id]);
  }
  // Changer le barème reviendrait à changer les notes déjà saisies, verrouillées pour un professeur.
  if (role === ROLES.PROFESSEUR && data.note_max !== undefined && data.note_max !== Number(existing.note_max)
    && await prisma.noteEvaluation.count({ where: { evaluation_id: id, valeur: { not: null } } })) {
    throw new ForbiddenError('Des notes sont déjà saisies : seule la direction peut changer le barème');
  }

  const modifiee = await prisma.evaluation.update({
    where: { id },
    data: {
      ...(data.titre       !== undefined && { titre: data.titre }),
      ...(data.type        !== undefined && { type: data.type }),
      ...(data.date        !== undefined && { date: new Date(data.date) }),
      ...(data.coefficient !== undefined && { coefficient: data.coefficient }),
      ...(data.note_max    !== undefined && { note_max: data.note_max }),
      ...(data.periode     !== undefined && { periode: data.periode }),
    },
  });
  const changes = Object.fromEntries(CHAMPS_SUIVIS
    .map(c => [c, { avant: valeurSuivie(existing[c]), apres: valeurSuivie(modifiee[c]) }] as const)
    .filter(([, v]) => v.avant !== v.apres));
  if (acteurId && Object.keys(changes).length) {
    await logAction(etablissement_id, acteurId, 'UPDATE', 'Evaluation', id, { ...contexteAudit(modifiee), changes });
  }
  return modifiee;
}

export async function supprimerEvaluation(id: string, etablissement_id: string, acteurId?: string) {
  const existing = await prisma.evaluation.findFirst({ where: { id, etablissement_id } });
  if (!existing) throw new NotFoundError('Évaluation introuvable');
  const count = await prisma.noteEvaluation.count({ where: { evaluation_id: id, valeur: { not: null } } });
  const supprimee = await prisma.evaluation.delete({ where: { id } });
  if (acteurId) await logAction(etablissement_id, acteurId, 'DELETE', 'Evaluation', id, { ...contexteAudit(existing), count });
  return supprimee;
}

export async function listerNotesEvaluation(evaluation_id: string, etablissement_id: string) {
  const evaluation = await prisma.evaluation.findFirst({ where: { id: evaluation_id, etablissement_id } });
  if (!evaluation) throw new NotFoundError('Évaluation introuvable');

  return prisma.noteEvaluation.findMany({
    where: { evaluation_id },
    include: {
      eleve: { select: { id: true, matricule: true, nom_fr: true, prenom_fr: true } },
    },
    orderBy: { eleve: { nom_fr: 'asc' } },
  });
}

export async function bulkUpsertNotesEvaluation(
  evaluation_id: string,
  etablissement_id: string,
  notes: NoteEvaluationItem[],
  role?: string,
  acteurId?: string,
) {
  const evaluation = await prisma.evaluation.findFirst({ where: { id: evaluation_id, etablissement_id } });
  if (!evaluation) throw new NotFoundError('Évaluation introuvable');
  await assertElevesDeLEcole(etablissement_id, notes.map(n => n.eleve_id));

  if (role && acteurId) {
    await assertProfPeutModifierNotes(role, acteurId, evaluation.classe_id, [evaluation.matiere_id]);
  }

  const noteMax = Number(evaluation.note_max);
  for (const note of notes) {
    if (!note.absent && note.valeur !== null && note.valeur !== undefined && note.valeur > noteMax) {
      throw new Error(`La note ${note.valeur} dépasse le maximum autorisé (${noteMax})`);
    }
  }

  const { ajoutees, corrections, ...resultat } = await prisma.$transaction(async (tx) => {
    // Même verrou que la page Notes : un professeur ajoute des notes, il ne réécrit jamais une note déjà saisie.
    // Un élève absent ou sans note reste à compléter.
    const avant = new Map((await tx.noteEvaluation.findMany({ where: { evaluation_id }, select: { eleve_id: true, valeur: true, absent: true } }))
      .map(n => [n.eleve_id, { valeur: n.valeur === null ? null : Number(n.valeur), absent: n.absent }]));
    const saved = [];
    // Pour le journal : première saisie (note ou absence) d'un côté, notes existantes changées de l'autre.
    let ajoutees = 0;
    const corrections: CorrectionAudit[] = [];
    let ignorees = 0;
    for (const note of notes) {
      const etat = avant.get(note.eleve_id);
      const enBase = etat?.valeur ?? null;
      if (role === ROLES.PROFESSEUR && enBase !== null) {
        if (note.absent || note.valeur !== enBase) ignorees++;
        continue;
      }
      const result = await tx.noteEvaluation.upsert({
        where: { evaluation_id_eleve_id: { evaluation_id, eleve_id: note.eleve_id } },
        create: {
          evaluation_id,
          eleve_id:    note.eleve_id,
          valeur:      note.absent ? null : (note.valeur ?? null),
          absent:      note.absent ?? false,
          commentaire: note.commentaire,
        },
        update: {
          valeur:      note.absent ? null : (note.valeur ?? null),
          absent:      note.absent ?? false,
          commentaire: note.commentaire,
        },
      });
      saved.push(result);
      const valeur = result.valeur === null ? null : Number(result.valeur);
      if (enBase !== null) {
        if (valeur !== enBase) corrections.push({ eleve_id: note.eleve_id, avant: enBase, apres: valeur });
      } else if (valeur !== null || result.absent !== (etat?.absent ?? false)) ajoutees++;
    }
    return { enregistrees: saved, ignorees, ajoutees, corrections };
  }, { timeout: 20000, maxWait: 10000 }); // marge pour une classe entière (cf. bulkUpsertNotes)

  if (acteurId) {
    const contexte = contexteAudit(evaluation);
    if (ajoutees) await logAction(etablissement_id, acteurId, 'CREATE', 'NoteEvaluation', evaluation_id, { ...contexte, count: ajoutees });
    if (corrections.length) await logAction(etablissement_id, acteurId, 'UPDATE', 'NoteEvaluation', evaluation_id, { ...contexte, count: corrections.length, corrections });
  }
  return resultat;
}

export async function calculerMoyenneEvaluation(
  eleve_id: string,
  classe_id: string,
  matiere_id: string,
  periode: number,
  annee_scolaire_id: string,
  etablissement_id: string,
) {
  const evaluations = await prisma.evaluation.findMany({
    where: { classe_id, matiere_id, periode, annee_scolaire_id, etablissement_id },
    include: { notes_eleves: { where: { eleve_id } } },
  });

  if (evaluations.length === 0) return { moyenne: null, detail: [] };

  let totalPondere = 0;
  let totalCoeff   = 0;
  const detail = [];

  for (const ev of evaluations) {
    const noteEleve = ev.notes_eleves[0];
    if (noteEleve && !noteEleve.absent && noteEleve.valeur !== null) {
      const coeff = Number(ev.coefficient);
      totalPondere += Number(noteEleve.valeur) * coeff;
      totalCoeff   += coeff;
      detail.push({
        evaluation_id: ev.id,
        titre:         ev.titre,
        type:          ev.type,
        coefficient:   coeff,
        valeur:        Number(noteEleve.valeur),
      });
    }
  }

  return {
    moyenne: totalCoeff > 0 ? Math.round((totalPondere / totalCoeff) * 100) / 100 : null,
    detail,
  };
}
