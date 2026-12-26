import prisma from '../../config/database';
import { AbsenceInput, BulkAbsenceInput } from './absences.schema';
import { notifierRoles } from '../notifications/notifications.service';
import { declencherAbsencesImmediates } from '../alertes/alertes-absences';
import { elevesJustifiesLe } from '../justifications/justifications.service';
import { assertProfPeutAccederClasse } from '../../utils/teachingPolicy';
import { filtreClasseId, type Portee } from '../../utils/portee';
import { assertDateNonVacances } from '../../utils/calendrier';
import { logAction } from '../../utils/audit';
import type { CorrectionAudit } from '../audit/audit-phrases';
import { NotFoundError } from '../../utils/errors';

export async function getElevesJour(
  etablissement_id: string,
  classe_id: string,
  annee_scolaire_id: string,
  date: string,
) {
  const classe = await prisma.classe.findFirst({ where: { id: classe_id, etablissement_id } });
  if (!classe) throw new NotFoundError('Classe introuvable');

  const inscriptions = await prisma.inscription.findMany({
    where: {
      annee_scolaire_id,
      statut: 'actif',
      classes: { some: { classe_id } },
    },
    include: { eleve: { select: { id: true, nom_fr: true, prenom_fr: true, matricule: true, sexe: true } } },
    orderBy: { eleve: { nom_fr: 'asc' } },
  });

  const existantes = await prisma.absenceEleve.findMany({
    where: { classe_id, annee_scolaire_id, date: new Date(date) },
  });
  const absenceByEleve = new Map(existantes.map(a => [a.eleve_id, a]));

  return inscriptions.map(i => ({
    eleve_id: i.eleve_id,
    nom_fr: i.eleve.nom_fr,
    prenom_fr: i.eleve.prenom_fr,
    matricule: i.eleve.matricule,
    sexe: i.eleve.sexe,
    absence: absenceByEleve.get(i.eleve_id) ?? null,
  }));
}

export async function listerAbsences(
  etablissement_id: string,
  classe_id?: string,
  eleve_id?: string,
  annee_scolaire_id?: string,
  mois?: number,
  annee?: number,
  statut?: string,
  page = 1,
  portee: Portee = null,
) {
  const limit = 30;
  const skip = (page - 1) * limit;
  const where: Record<string, unknown> = { etablissement_id };

  const cid = filtreClasseId(portee, classe_id); // professeur : ses classes seulement
  if (cid) where.classe_id = cid;
  if (eleve_id) where.eleve_id = eleve_id;
  if (annee_scolaire_id) where.annee_scolaire_id = annee_scolaire_id;
  if (statut) where.statut = statut;
  if (mois && annee) {
    const debut = new Date(annee, mois - 1, 1);
    const fin = new Date(annee, mois, 0, 23, 59, 59);
    where.date = { gte: debut, lte: fin };
  }

  const [total, items] = await Promise.all([
    prisma.absenceEleve.count({ where }),
    prisma.absenceEleve.findMany({
      where, skip, take: limit,
      include: {
        eleve: { select: { id: true, nom_fr: true, prenom_fr: true, matricule: true } },
        classe: { select: { id: true, nom_fr: true } },
        annee_scolaire: { select: { id: true, libelle: true } },
      },
      orderBy: [{ date: 'desc' }, { created_at: 'desc' }],
    }),
  ]);

  return { total, page, limit, data: items };
}

type EtatAppel = { eleve_id: string; statut: string; justifiee: boolean; motif: string | null; heure_arrivee: string | null };
/** « absent », « absent:justifiee »… : traduit par la page Journal. */
const codeStatut = (a: EtatAppel) => (a.justifiee && a.statut !== 'present' ? `${a.statut}:justifiee` : a.statut);

/** Journal : une ligne pour les élèves appelés, une autre pour ceux dont l'appel déjà fait a changé. Rien si tout est identique. */
async function journaliserAppel(etablissement_id: string, acteurId: string, classe_id: string, date: Date, avant: EtatAppel[], apres: EtatAppel[]) {
  const parEleve = new Map(avant.map(a => [a.eleve_id, a]));
  const nouveaux = apres.filter(a => !parEleve.has(a.eleve_id));
  const corrections: CorrectionAudit[] = apres.flatMap(a => {
    const v = parEleve.get(a.eleve_id);
    const change = v && (codeStatut(v) !== codeStatut(a) || v.motif !== a.motif || v.heure_arrivee !== a.heure_arrivee);
    return change ? [{ eleve_id: a.eleve_id, avant: codeStatut(v), apres: codeStatut(a) }] : [];
  });
  const contexte = { classe_id, date: date.toISOString().slice(0, 10) };
  if (nouveaux.length) {
    await logAction(etablissement_id, acteurId, 'CREATE', 'AbsenceEleve', 'bulk', {
      ...contexte, count: nouveaux.length,
      absents: nouveaux.filter(a => a.statut === 'absent').length, retards: nouveaux.filter(a => a.statut === 'retard').length,
    });
  }
  if (corrections.length) {
    await logAction(etablissement_id, acteurId, 'UPDATE', 'AbsenceEleve', 'bulk', { ...contexte, count: corrections.length, corrections });
  }
}

export async function upsertAbsence(etablissement_id: string, data: AbsenceInput, cree_par: string, role?: string) {
  const eleve = await prisma.eleve.findFirst({ where: { id: data.eleve_id, etablissement_id } });
  if (!eleve) throw new NotFoundError('Élève introuvable');
  const classe = await prisma.classe.findFirst({ where: { id: data.classe_id, etablissement_id } });
  if (!classe) throw new NotFoundError('Classe introuvable');

  if (role) {
    await assertProfPeutAccederClasse(role, cree_par, data.classe_id);
  }

  await assertDateNonVacances(etablissement_id, data.date, 'absence');

  const date = new Date(data.date);
  // Une justification acceptée (espace famille) n'est jamais retirée par l'appel : l'élève
  // absent ou en retard reste justifié. « Présent » fait foi (l'élève est finalement venu).
  const justifie = data.statut !== 'present' ? (await elevesJustifiesLe(etablissement_id, [data.eleve_id], date)).get(data.eleve_id) : undefined;
  const payload = {
    statut: data.statut,
    justifiee: justifie !== undefined ? true : (data.justifiee ?? false),
    motif: data.motif || justifie || null,
    heure_arrivee: data.heure_arrivee ?? null,
    cree_par,
  };

  const avant = await prisma.absenceEleve.findMany({ where: { eleve_id: data.eleve_id, classe_id: data.classe_id, date } });
  const absence = await prisma.absenceEleve.upsert({
    where: { eleve_id_classe_id_date: { eleve_id: data.eleve_id, classe_id: data.classe_id, date } },
    create: {
      eleve_id: data.eleve_id,
      classe_id: data.classe_id,
      annee_scolaire_id: data.annee_scolaire_id,
      etablissement_id,
      date,
      ...payload,
    },
    update: payload,
    include: {
      eleve: { select: { id: true, nom_fr: true, prenom_fr: true, matricule: true } },
    },
  });
  await journaliserAppel(etablissement_id, cree_par, data.classe_id, date, avant, [absence]);
  if (absence.statut === 'absent' || absence.statut === 'retard') {
    void declencherAbsencesImmediates(etablissement_id, [absence.eleve_id], date);
  }
  return absence;
}

export async function bulkUpsertAbsences(
  etablissement_id: string,
  data: BulkAbsenceInput,
  cree_par: string,
  role?: string,
) {
  const classe = await prisma.classe.findFirst({ where: { id: data.classe_id, etablissement_id } });
  if (!classe) throw new NotFoundError('Classe introuvable');

  if (role) {
    await assertProfPeutAccederClasse(role, cree_par, data.classe_id);
  }

  await assertDateNonVacances(etablissement_id, data.date, 'feuille d\'absences');

  // Charger tous les élèves valides en une seule requête (élimine le N+1)
  const eleveIds = data.absences.map(a => a.eleve_id);
  const elevesValides = await prisma.eleve.findMany({
    where: { id: { in: eleveIds }, etablissement_id },
    select: { id: true },
  });
  const eleveIdSet = new Set(elevesValides.map(e => e.id));

  const date = new Date(data.date);
  const results = [];
  // Justifications acceptées couvrant ce jour : jamais retirées par l'appel (voir upsertAbsence).
  const justifies = await elevesJustifiesLe(etablissement_id, [...eleveIdSet], date);

  const avant = await prisma.absenceEleve.findMany({ where: { classe_id: data.classe_id, date, eleve_id: { in: [...eleveIdSet] } } });

  for (const a of data.absences) {
    if (!eleveIdSet.has(a.eleve_id)) continue;

    const justifie = a.statut !== 'present' ? justifies.get(a.eleve_id) : undefined;
    const payload = {
      statut: a.statut,
      justifiee: justifie !== undefined ? true : (a.justifiee ?? false),
      motif: a.motif || justifie || null,
      heure_arrivee: a.heure_arrivee ?? null,
      cree_par,
    };
    const r = await prisma.absenceEleve.upsert({
      where: { eleve_id_classe_id_date: { eleve_id: a.eleve_id, classe_id: data.classe_id, date } },
      create: {
        eleve_id: a.eleve_id,
        classe_id: data.classe_id,
        annee_scolaire_id: data.annee_scolaire_id,
        etablissement_id,
        date,
        ...payload,
      },
      update: payload,
    });
    results.push(r);
  }
  await journaliserAppel(etablissement_id, cree_par, data.classe_id, date, avant, results);

  // Check absences threshold and notify
  const SEUIL = 3;
  const eleveIdsAbsents = data.absences.filter(a => a.statut === 'absent' && !a.justifiee).map(a => a.eleve_id);
  for (const eleve_id of eleveIdsAbsents) {
    const count = await prisma.absenceEleve.count({
      where: { eleve_id, annee_scolaire_id: data.annee_scolaire_id, statut: 'absent', justifiee: false },
    });
    if (count >= SEUIL && count % SEUIL === 0) {
      const eleve = await prisma.eleve.findFirst({ where: { id: eleve_id }, select: { nom_fr: true, prenom_fr: true, matricule: true } });
      if (eleve) {
        await notifierRoles(
          etablissement_id,
          ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire'],
          'absence_eleve',
          `Absences répétées — ${eleve.prenom_fr} ${eleve.nom_fr}`,
          `L'élève ${eleve.prenom_fr} ${eleve.nom_fr} (${eleve.matricule}) a cumulé ${count} absences non justifiées.`,
          'eleve',
          eleve_id,
        );
      }
    }
  }

  // Alertes WhatsApp aux familles (mode immédiat seulement), en arrière-plan.
  void declencherAbsencesImmediates(etablissement_id, results.filter(r => r.statut === 'absent' || r.statut === 'retard').map(r => r.eleve_id), data.date);

  return { saved: results.length };
}

export async function getStatsAbsences(
  etablissement_id: string,
  annee_scolaire_id: string,
  classe_id?: string,
  mois?: number,
  annee?: number,
  portee: Portee = null,
) {
  const where: Record<string, unknown> = { etablissement_id, annee_scolaire_id };
  const cid = filtreClasseId(portee, classe_id); // professeur : ses classes seulement
  if (cid) where.classe_id = cid;
  if (mois && annee) {
    const debut = new Date(annee, mois - 1, 1);
    const fin = new Date(annee, mois, 0, 23, 59, 59);
    where.date = { gte: debut, lte: fin };
  }

  const absences = await prisma.absenceEleve.findMany({
    where,
    include: {
      eleve: { select: { id: true, nom_fr: true, prenom_fr: true, matricule: true } },
    },
  });

  // Regrouper par élève
  const byEleve = new Map<string, { eleve: { id: string; nom_fr: string; prenom_fr: string; matricule: string }; presents: number; absents: number; retards: number; dispenses: number; absents_njustifies: number }>();
  for (const a of absences) {
    if (!byEleve.has(a.eleve_id)) {
      byEleve.set(a.eleve_id, { eleve: a.eleve, presents: 0, absents: 0, retards: 0, dispenses: 0, absents_njustifies: 0 });
    }
    const s = byEleve.get(a.eleve_id)!;
    if (a.statut === 'present') s.presents++;
    else if (a.statut === 'absent') { s.absents++; if (!a.justifiee) s.absents_njustifies++; }
    else if (a.statut === 'retard') s.retards++;
    else if (a.statut === 'dispense') s.dispenses++;
  }

  return Array.from(byEleve.values()).map(s => ({
    ...s,
    total_jours: s.presents + s.absents + s.retards + s.dispenses,
    taux_presence: (s.presents + s.absents + s.retards + s.dispenses) > 0
      ? Math.round((s.presents / (s.presents + s.absents + s.retards + s.dispenses)) * 100)
      : null,
  })).sort((a, b) => a.eleve.nom_fr.localeCompare(b.eleve.nom_fr));
}

export async function getAbsencesEleve(
  eleve_id: string,
  etablissement_id: string,
  annee_scolaire_id?: string,
) {
  const where: Record<string, unknown> = { eleve_id, etablissement_id };
  if (annee_scolaire_id) where.annee_scolaire_id = annee_scolaire_id;

  return prisma.absenceEleve.findMany({
    where,
    include: {
      classe: { select: { id: true, nom_fr: true } },
      annee_scolaire: { select: { id: true, libelle: true } },
    },
    orderBy: { date: 'desc' },
  });
}
