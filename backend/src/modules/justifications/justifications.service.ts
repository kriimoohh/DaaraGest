import prisma from '../../config/database';
import { ROLE_GROUPS } from '../../config/roles';
import { notifierRoles } from '../notifications/notifications.service';
import { captureError } from '../../config/sentry';
import { diffuser, elevesAvecNumeros, OptionsDiffusion } from '../alertes/envoi';
import { dateCourte, nettoyerVariable, titreAlerte } from '../alertes/textes';
import {
  DEMANDES_PAR_JOUR, JustificationError, Motif, absenceJustifiable, decoderPhoto, iso, jourUtc, joursDeCours, motifFiche, verifierPeriodePrevue,
} from './regles';

// Justifications d'absence envoyées par les familles (lot B2) : création (espace famille),
// file à traiter et décision (vie scolaire). Les fiches d'absence ne changent qu'à l'acceptation.

const SELECT_DEMANDE = {
  id: true, type: true, absence_id: true, date_debut: true, date_fin: true, motif: true, commentaire: true,
  statut: true, motif_refus: true, traite_le: true, created_at: true, piece: { select: { id: true } },
} as const;

type DemandeBrute = { piece: { id: string } | null; date_debut: Date; date_fin: Date } & Record<string, unknown>;
const exposer = <T extends DemandeBrute>(d: T) => {
  const { piece, ...reste } = d;
  return { ...reste, date_debut: iso(d.date_debut), date_fin: iso(d.date_fin), photo: !!piece };
};

// ─── Espace famille ─────────────────────────────────────────────────────────

export async function demandesDeLEleve(etablissement_id: string, eleve_id: string) {
  const lignes = await prisma.justificationAbsence.findMany({
    where: { etablissement_id, eleve_id }, select: SELECT_DEMANDE, orderBy: { created_at: 'desc' }, take: 100,
  });
  return lignes.map(exposer);
}

export interface SaisieDemande {
  type: 'justification' | 'prevision';
  absence_id?: string;
  date_debut?: string;
  date_fin?: string;
  motif: Motif;
  commentaire?: string;
  photo?: string;
}

async function verifierQuota(etablissement_id: string, telephone: string, maintenant: Date) {
  const n = await prisma.justificationAbsence.count({ where: { etablissement_id, telephone, created_at: { gte: jourUtc(maintenant) } } });
  if (n >= DEMANDES_PAR_JOUR) throw new JustificationError('Trop de demandes aujourd\'hui. Réessayez demain ou contactez l\'école.', 429);
}

export async function creerDemande(etablissement_id: string, telephone: string, eleve_id: string, s: SaisieDemande, maintenant = new Date()) {
  await verifierQuota(etablissement_id, telephone, maintenant);
  const photo = s.photo ? decoderPhoto(s.photo) : null;
  const commentaire = s.commentaire?.trim() || null;

  let date_debut: Date, date_fin: Date, absence_id: string | null = null;
  if (s.type === 'justification') {
    if (!s.absence_id) throw new JustificationError('Absence à justifier manquante');
    const a = await prisma.absenceEleve.findFirst({ where: { id: s.absence_id, eleve_id, etablissement_id }, select: { id: true, date: true, statut: true, justifiee: true } });
    if (!a) throw new JustificationError('Absence introuvable', 404);
    if (!absenceJustifiable(a, maintenant)) throw new JustificationError('Cette absence ne peut plus être justifiée en ligne (déjà justifiée ou trop ancienne).');
    const deja = await prisma.justificationAbsence.count({ where: { etablissement_id, absence_id: a.id, statut: 'en_attente' } });
    if (deja > 0) throw new JustificationError('Une demande est déjà en attente pour cette absence.', 409);
    absence_id = a.id; date_debut = a.date; date_fin = a.date;
  } else {
    date_debut = new Date(`${s.date_debut}T00:00:00Z`);
    date_fin = new Date(`${s.date_fin ?? s.date_debut}T00:00:00Z`);
    verifierPeriodePrevue(date_debut, date_fin, maintenant);
  }

  const demande = await prisma.justificationAbsence.create({
    data: {
      etablissement_id, eleve_id, telephone, type: s.type, absence_id, date_debut, date_fin, motif: s.motif, commentaire,
      ...(photo ? { piece: { create: { etablissement_id, mime: photo.mime, donnees: photo.donnees, taille: photo.donnees.length } } } : {}),
    },
    select: { ...SELECT_DEMANDE, eleve: { select: { prenom_fr: true, nom_fr: true } } },
  });

  const nom = `${demande.eleve.prenom_fr} ${demande.eleve.nom_fr}`;
  const quand = iso(date_debut) === iso(date_fin) ? iso(date_debut) : `${iso(date_debut)} → ${iso(date_fin)}`;
  await notifierRoles(
    etablissement_id, [...ROLE_GROUPS.SCOLARITE], 'justification_absence',
    s.type === 'prevision' ? `Absence prévue — ${nom}` : `Justification d'absence — ${nom}`,
    `${s.type === 'prevision' ? 'Absence signalée à l\'avance' : 'Justification envoyée'} par la famille (${quand}). À traiter dans Absences élèves → Justifications.`,
    'justification_absence', demande.id,
  );
  const { eleve: _e, ...sansEleve } = demande;
  return exposer(sansEleve);
}

// ─── Vie scolaire ───────────────────────────────────────────────────────────

export async function listerDemandes(etablissement_id: string, traitees: boolean) {
  const lignes = await prisma.justificationAbsence.findMany({
    where: { etablissement_id, statut: traitees ? { in: ['acceptee', 'refusee'] } : 'en_attente' },
    select: {
      ...SELECT_DEMANDE, telephone: true,
      eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true, inscriptions: {
        where: { statut: 'actif', annee_scolaire: { active: true } },
        select: { classes: { select: { classe: { select: { nom_fr: true } } } } }, take: 1,
      } } },
    },
    orderBy: { created_at: traitees ? 'desc' : 'asc' },
    take: traitees ? 100 : 500,
  });
  return lignes.map(l => {
    const { eleve, ...d } = l;
    return {
      ...exposer(d),
      eleve: { id: eleve.id, prenom_fr: eleve.prenom_fr, nom_fr: eleve.nom_fr, matricule: eleve.matricule,
        classes: eleve.inscriptions[0]?.classes.map(c => c.classe.nom_fr) ?? [] },
    };
  });
}

export async function compterEnAttente(etablissement_id: string): Promise<number> {
  return prisma.justificationAbsence.count({ where: { etablissement_id, statut: 'en_attente' } });
}

export async function photoDemande(etablissement_id: string, id: string) {
  const p = await prisma.pieceJustificative.findFirst({ where: { etablissement_id, justification_id: id }, select: { mime: true, donnees: true } });
  if (!p) throw new JustificationError('Aucune photo', 404);
  return p;
}

async function demandeEnAttente(etablissement_id: string, id: string) {
  const d = await prisma.justificationAbsence.findFirst({ where: { id, etablissement_id } });
  if (!d) throw new JustificationError('Demande introuvable', 404);
  if (d.statut !== 'en_attente') throw new JustificationError('Cette demande a déjà été traitée.', 409);
  return d;
}

export async function accepterDemande(etablissement_id: string, id: string, acteur: string): Promise<{ fiches: number }> {
  const d = await demandeEnAttente(etablissement_id, id);
  const motif = motifFiche(d.motif as Motif, d.commentaire);
  let fiches = 0;

  if (d.type === 'justification') {
    const a = d.absence_id ? await prisma.absenceEleve.findFirst({ where: { id: d.absence_id, etablissement_id, eleve_id: d.eleve_id } }) : null;
    if (!a || (a.statut !== 'absent' && a.statut !== 'retard')) {
      throw new JustificationError('Cette absence a été corrigée entre-temps (supprimée ou passée à « présent ») : refusez la demande.', 409);
    }
    await prisma.$transaction([
      prisma.absenceEleve.update({ where: { id: a.id }, data: { justifiee: true, motif } }),
      prisma.justificationAbsence.update({ where: { id: d.id }, data: { statut: 'acceptee', traite_par: acteur, traite_le: new Date() } }),
    ]);
    return { fiches: 1 };
  }

  // Absence prévue : une fiche « absent, justifié » par jour de cours et par classe de l'élève.
  const [config, fermetures, inscription] = await Promise.all([
    prisma.configNotes.findUnique({ where: { etablissement_id }, select: { jours_cours: true } }),
    prisma.evenementCalendrier.findMany({
      where: { etablissement_id, type: { in: ['vacances', 'fermeture'] }, date_debut: { lte: d.date_fin }, date_fin: { gte: d.date_debut } },
      select: { date_debut: true, date_fin: true },
    }),
    prisma.inscription.findFirst({
      where: { eleve_id: d.eleve_id, statut: 'actif', annee_scolaire: { etablissement_id, active: true } },
      select: { annee_scolaire_id: true, classes: { select: { classe_id: true } } },
    }),
  ]);
  if (!inscription || inscription.classes.length === 0) throw new JustificationError('L\'élève n\'est inscrit dans aucune classe cette année.', 409);
  const jours = joursDeCours(d.date_debut, d.date_fin, (config?.jours_cours as string[] | null) ?? ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'], fermetures);

  await prisma.$transaction(async tx => {
    for (const date of jours) {
      for (const { classe_id } of inscription.classes) {
        const existante = await tx.absenceEleve.findUnique({ where: { eleve_id_classe_id_date: { eleve_id: d.eleve_id, classe_id, date } } });
        if (existante?.statut === 'present') continue; // l'appel a déjà constaté la présence : il fait foi
        if (existante) await tx.absenceEleve.update({ where: { id: existante.id }, data: { justifiee: true, motif } });
        else await tx.absenceEleve.create({ data: { eleve_id: d.eleve_id, classe_id, annee_scolaire_id: inscription.annee_scolaire_id, etablissement_id, date, statut: 'absent', justifiee: true, motif, cree_par: acteur } });
        fiches++;
      }
    }
    await tx.justificationAbsence.update({ where: { id: d.id }, data: { statut: 'acceptee', traite_par: acteur, traite_le: new Date() } });
  }, { timeout: 15_000 });
  return { fiches };
}

export async function refuserDemande(etablissement_id: string, id: string, acteur: string, motif_refus: string): Promise<void> {
  const motif = motif_refus.trim();
  if (!motif) throw new JustificationError('Indiquez le motif du refus : la famille le verra.');
  const d = await demandeEnAttente(etablissement_id, id);
  await prisma.justificationAbsence.update({ where: { id: d.id }, data: { statut: 'refusee', motif_refus: motif.slice(0, 500), traite_par: acteur, traite_le: new Date() } });
}

// Feuille d'appel : élèves couverts ce jour-là par une demande ACCEPTÉE (leur fiche reste justifiée).
export async function elevesJustifiesLe(etablissement_id: string, eleve_ids: string[], date: Date): Promise<Map<string, string>> {
  if (eleve_ids.length === 0) return new Map();
  const jour = jourUtc(date);
  const lignes = await prisma.justificationAbsence.findMany({
    where: { etablissement_id, eleve_id: { in: eleve_ids }, statut: 'acceptee', date_debut: { lte: jour }, date_fin: { gte: jour } },
    select: { eleve_id: true, motif: true, commentaire: true },
  });
  return new Map(lignes.map(l => [l.eleve_id, motifFiche(l.motif as Motif, l.commentaire)]));
}

// ─── Notification de la décision aux parents ────────────────────────────────

// Réponse à la demande du parent : envoyée même si l'école a coupé ses alertes programmées
// (c'est une réponse, pas une alerte), mais pas au parent qui a coupé la catégorie « absences ».
export async function notifierDecision(etablissement_id: string, id: string, o: OptionsDiffusion = {}) {
  const d = await prisma.justificationAbsence.findFirst({
    where: { id, etablissement_id },
    select: { id: true, eleve_id: true, type: true, statut: true, motif_refus: true, date_debut: true, date_fin: true, etablissement: { select: { nom_fr: true } } },
  });
  if (!d || d.statut === 'en_attente') return null;
  const eleve = (await elevesAvecNumeros(etablissement_id, [d.eleve_id])).get(d.eleve_id);
  if (!eleve || eleve.telephones.length === 0) return null;
  const periode = iso(d.date_debut) === iso(d.date_fin) ? dateCourte(d.date_debut) : `${dateCourte(d.date_debut)} → ${dateCourte(d.date_fin)}`;
  const acceptee = d.statut === 'acceptee';
  const corps = (langue: 'fr' | 'ar') => {
    if (langue === 'ar') {
      return nettoyerVariable(`${eleve.prenom_fr}، ${periode}: ${acceptee ? 'تم قبول التبرير' : `تم رفض التبرير${d.motif_refus ? ` — ${d.motif_refus}` : ''}`}`);
    }
    const objet = d.type === 'prevision' ? 'absence prévue' : 'justification d\'absence';
    return nettoyerVariable(`${eleve.prenom_fr}, ${periode} : ${objet} ${acceptee ? 'acceptée' : `refusée${d.motif_refus ? ` — ${d.motif_refus}` : ''}`}`);
  };
  return diffuser(etablissement_id, 'justification', `justification:${d.id}`, eleve.telephones.map(telephone => ({
    telephone,
    notification: (langue: 'fr' | 'ar') => ({ titre: titreAlerte('justification', d.etablissement.nom_fr, langue), corps: corps(langue) }),
  })), o);
}

// En arrière-plan après la décision : ne fait jamais échouer l'acceptation ou le refus.
export function declencherNotificationDecision(etablissement_id: string, id: string): void {
  void notifierDecision(etablissement_id, id).catch(e => { captureError(e); });
}

