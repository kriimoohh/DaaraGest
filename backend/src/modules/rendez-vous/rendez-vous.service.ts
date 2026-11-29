import { z } from 'zod';
import prisma from '../../config/database';
import { ROLE_GROUPS, ROLES } from '../../config/roles';
import { captureError } from '../../config/sentry';
import { creerNotification, notifierRoles } from '../notifications/notifications.service';
import { diffuser } from '../alertes/envoi';
import { nettoyerVariable, titreAlerte } from '../alertes/textes';
import { eleveVisible, porteeDe } from '../../utils/portee';
import { professeursDeLEleve } from '../messagerie-familles/messagerie-familles.service';

// Rendez-vous et convocations (lot C3). Deux origines :
//   - le PARENT demande un rendez-vous (motif, interlocuteur, disponibilités) ; l'école le CONFIRME
//     en fixant la date, l'heure et le lieu, ou le REFUSE avec un message ;
//   - l'école CONVOQUE un ou plusieurs parents d'un élève ; chaque parent répond « présent » ou
//     « empêché ».
// Côté école : la vie scolaire (groupe SCOLARITE) voit et traite tous les rendez-vous ; un
// professeur, seulement ceux qui lui sont adressés. Conception :
// docs/superpowers/specs/2026-11-29-espace-famille-lot-c-communication-design.md
//
// Heures : saisies et affichées en heure de Dakar, qui est UTC toute l'année (pas d'heure d'été).

export const MOTIF_MAX = 500;
export const DEMANDES_OUVERTES_MAX = 5;

export class RendezVousError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

interface Acteur { id: string; role: string }
type Interlocuteur = 'vie_scolaire' | 'direction' | 'professeur';

export const demandeSchema = z.object({
  interlocuteur: z.enum(['vie_scolaire', 'direction', 'professeur']),
  professeur_id: z.string().min(1).max(64).optional(),
  motif: z.string().trim().min(1).max(MOTIF_MAX),
  disponibilites: z.string().trim().max(MOTIF_MAX).optional(),
});

export const presenceSchema = z.object({
  presence: z.enum(['confirmee', 'empechee']),
  message: z.string().trim().max(MOTIF_MAX).optional(),
});

const dateHeure = z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).transform(v => `${v}:00Z`));

export const confirmationSchema = z.object({
  date_heure: dateHeure,
  lieu: z.string().trim().min(1).max(150),
  message: z.string().trim().max(MOTIF_MAX).optional(),
});

export const convocationSchema = z.object({
  eleve_id: z.string().min(1).max(64),
  telephones: z.array(z.string().min(6).max(20)).max(10).optional(), // absent = tous les parents
  motif: z.string().trim().min(1).max(MOTIF_MAX),
  date_heure: dateHeure,
  lieu: z.string().trim().min(1).max(150),
  interlocuteur: z.enum(['vie_scolaire', 'direction']).optional(), // ignoré pour un professeur
});

export const messageSchema = z.object({ message: z.string().trim().max(MOTIF_MAX).optional() });
export const refusSchema = z.object({ message: z.string().trim().min(1).max(MOTIF_MAX) });

function dateFuture(v: string): Date {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new RendezVousError('Date invalide.');
  if (d.getTime() < Date.now()) throw new RendezVousError('Choisissez une date à venir.');
  return d;
}

// « jeudi 3 décembre à 10 h 30 » / « الخميس 3 ديسمبر على 10:30 » (heure de Dakar = UTC).
export function quandTexte(d: Date, langue: 'fr' | 'ar'): string {
  const jour = d.toLocaleDateString(langue === 'ar' ? 'ar-SN' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const h = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return langue === 'ar' ? `${jour} على ${h}` : `${jour} à ${h.replace(':', ' h ')}`;
}

// ─── Notifications ──────────────────────────────────────────────────────────

type Evenement = 'confirme' | 'refuse' | 'annule' | 'convocation';

// Vers les parents concernés (notification de l'appli, en arrière-plan).
function notifierFamille(etablissement_id: string, rdv: { id: string; telephones: string[]; date_heure: Date | null; lieu: string | null; motif: string }, prenom: string, ev: Evenement) {
  void (async () => {
    const ecole = await prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } });
    if (!ecole || rdv.telephones.length === 0) return;
    const corps = (langue: 'fr' | 'ar') => {
      const quand = rdv.date_heure ? quandTexte(rdv.date_heure, langue) : '';
      if (langue === 'ar') {
        return ev === 'refuse' ? `${prenom} — لم يُقبل طلب الموعد. افتحوا فضاء الأسرة لقراءة الرد.`
          : ev === 'annule' ? `${prenom} — أُلغي الموعد${quand ? ` (${quand})` : ''}.`
          : ev === 'convocation' ? `${prenom} — استدعاء: ${quand}، ${rdv.lieu ?? ''}. ${rdv.motif}`
          : `${prenom} — تم تأكيد الموعد: ${quand}، ${rdv.lieu ?? ''}.`;
      }
      return ev === 'refuse' ? `${prenom} — votre demande de rendez-vous n'a pas été acceptée. Ouvrez l'espace famille pour lire la réponse.`
        : ev === 'annule' ? `${prenom} — le rendez-vous${quand ? ` du ${quand}` : ''} est annulé.`
        : ev === 'convocation' ? `${prenom} — convocation le ${quand}, ${rdv.lieu ?? ''}. Motif : ${rdv.motif}`
        : `${prenom} — rendez-vous confirmé le ${quand}, ${rdv.lieu ?? ''}.`;
    };
    // Clé unique par événement ET par horaire : une reprogrammation renotifie.
    const cle = `rdv:${rdv.id}:${ev}:${rdv.date_heure?.toISOString() ?? ''}`;
    await diffuser(etablissement_id, 'rdv', cle, rdv.telephones.map(telephone => ({
      telephone,
      notification: (langue: 'fr' | 'ar') => ({ titre: titreAlerte('rdv', ecole.nom_fr, langue), corps: nettoyerVariable(corps(langue)).slice(0, 240) }),
    })));
  })().catch(e => { captureError(e); });
}

// Vers l'école : le professeur concerné, sinon la vie scolaire.
async function notifierEcole(etablissement_id: string, rdv: { id: string; interlocuteur: string; professeur_id: string | null }, titre: string, message: string) {
  if (rdv.interlocuteur === 'professeur' && rdv.professeur_id) {
    await creerNotification({ etablissement_id, destinataire_id: rdv.professeur_id, type: 'rendez_vous', titre, message, entite_type: 'rendez_vous', entite_id: rdv.id });
  } else {
    await notifierRoles(etablissement_id, [...ROLE_GROUPS.SCOLARITE], 'rendez_vous', titre, message, 'rendez_vous', rdv.id);
  }
}

// ─── Côté école ─────────────────────────────────────────────────────────────

function perimetre(acteur: Acteur): Record<string, unknown> | null {
  if (acteur.role === ROLES.PROFESSEUR) return { interlocuteur: 'professeur', professeur_id: acteur.id };
  if ((ROLE_GROUPS.SCOLARITE as readonly string[]).includes(acteur.role)) return {};
  return null;
}

export type FiltreRdv = 'a_traiter' | 'a_venir' | 'passes' | 'tous';

export async function listerRendezVous(etablissement_id: string, acteur: Acteur, filtre: FiltreRdv = 'a_traiter') {
  const p = perimetre(acteur);
  if (!p) return [];
  const maintenant = new Date();
  const where = {
    etablissement_id, ...p,
    ...(filtre === 'a_traiter' ? { statut: 'demande' } : {}),
    ...(filtre === 'a_venir' ? { statut: 'confirme', date_heure: { gte: maintenant } } : {}),
    ...(filtre === 'passes' ? { OR: [{ date_heure: { lt: maintenant } }, { statut: { in: ['refuse', 'annule', 'honore'] } }] } : {}),
  };
  const rdvs = await prisma.rendezVous.findMany({
    where,
    include: {
      eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true, parents: { select: { telephone_norm: true, nom_fr: true, lien: true } } } },
      reponses: { select: { telephone: true, presence: true, message: true, repondu_le: true } },
    },
    orderBy: filtre === 'a_venir' ? { date_heure: 'asc' } : filtre === 'a_traiter' ? { created_at: 'asc' } : { updated_at: 'desc' },
    take: 300,
  });
  const profs = await prisma.utilisateur.findMany({
    where: { id: { in: [...new Set(rdvs.map(r => r.professeur_id).filter((x): x is string => !!x))] } },
    select: { id: true, prenom_fr: true, nom_fr: true },
  });
  const nomProf = new Map(profs.map(u => [u.id, [u.prenom_fr, u.nom_fr].filter(Boolean).join(' ')]));
  return rdvs.map(r => ({
    id: r.id, origine: r.origine, interlocuteur: r.interlocuteur, professeur: r.professeur_id ? nomProf.get(r.professeur_id) ?? null : null,
    motif: r.motif, disponibilites: r.disponibilites, statut: r.statut, date_heure: r.date_heure, lieu: r.lieu, reponse_ecole: r.reponse_ecole,
    annule_par: r.annule_par, created_at: r.created_at,
    eleve: { id: r.eleve.id, prenom_fr: r.eleve.prenom_fr, nom_fr: r.eleve.nom_fr, matricule: r.eleve.matricule },
    parents: r.telephones.map(t => {
      const p = r.eleve.parents.find(x => x.telephone_norm === t);
      const rep = r.reponses.find(x => x.telephone === t);
      return { telephone: t, nom: p?.nom_fr ?? null, lien: p?.lien ?? null, presence: rep?.presence ?? null, message: rep?.message ?? null };
    }),
  }));
}

export async function compterATraiter(etablissement_id: string, acteur: Acteur): Promise<number> {
  const p = perimetre(acteur);
  if (!p) return 0;
  return prisma.rendezVous.count({ where: { etablissement_id, ...p, statut: 'demande' } });
}

async function rdvEcole(etablissement_id: string, acteur: Acteur, id: string) {
  const p = perimetre(acteur);
  const rdv = p && await prisma.rendezVous.findFirst({ where: { id, etablissement_id, ...p }, include: { eleve: { select: { prenom_fr: true } } } });
  if (!rdv) throw new RendezVousError('Rendez-vous introuvable', 404);
  return rdv;
}

// Confirmer une demande (ou reprogrammer un rendez-vous confirmé) : date, heure, lieu.
export async function confirmer(etablissement_id: string, acteur: Acteur, id: string, s: z.infer<typeof confirmationSchema>) {
  const rdv = await rdvEcole(etablissement_id, acteur, id);
  if (!['demande', 'confirme'].includes(rdv.statut)) throw new RendezVousError('Ce rendez-vous ne peut plus être confirmé.', 409);
  const date_heure = dateFuture(s.date_heure);
  const maj = await prisma.rendezVous.update({
    where: { id },
    data: { statut: 'confirme', date_heure, lieu: s.lieu, reponse_ecole: s.message || null, traite_par: acteur.id, traite_le: new Date() },
  });
  notifierFamille(etablissement_id, maj, rdv.eleve.prenom_fr, rdv.origine === 'ecole' ? 'convocation' : 'confirme');
  return { id };
}

export async function refuser(etablissement_id: string, acteur: Acteur, id: string, message: string) {
  const rdv = await rdvEcole(etablissement_id, acteur, id);
  if (rdv.statut !== 'demande') throw new RendezVousError('Seule une demande en attente peut être refusée.', 409);
  const maj = await prisma.rendezVous.update({ where: { id }, data: { statut: 'refuse', reponse_ecole: message, traite_par: acteur.id, traite_le: new Date() } });
  notifierFamille(etablissement_id, maj, rdv.eleve.prenom_fr, 'refuse');
  return { id };
}

export async function annulerEcole(etablissement_id: string, acteur: Acteur, id: string, message?: string) {
  const rdv = await rdvEcole(etablissement_id, acteur, id);
  if (!['demande', 'confirme'].includes(rdv.statut)) throw new RendezVousError('Ce rendez-vous est déjà clos.', 409);
  const maj = await prisma.rendezVous.update({
    where: { id },
    data: { statut: 'annule', annule_par: 'ecole', reponse_ecole: message || rdv.reponse_ecole, traite_par: acteur.id, traite_le: new Date() },
  });
  notifierFamille(etablissement_id, maj, rdv.eleve.prenom_fr, 'annule');
  return { id };
}

// « Honoré » : le rendez-vous a eu lieu (seulement un rendez-vous confirmé dont l'heure est passée).
export async function marquerHonore(etablissement_id: string, acteur: Acteur, id: string) {
  const rdv = await rdvEcole(etablissement_id, acteur, id);
  if (rdv.statut !== 'confirme' || !rdv.date_heure || rdv.date_heure.getTime() > Date.now()) {
    throw new RendezVousError('Seul un rendez-vous confirmé et passé peut être marqué honoré.', 409);
  }
  await prisma.rendezVous.update({ where: { id }, data: { statut: 'honore', traite_par: acteur.id, traite_le: new Date() } });
  return { id };
}

// Convocation : l'école fixe tout ; un ou plusieurs parents de l'élève. Un professeur convoque
// seulement pour un élève de ses classes, et le rendez-vous est avec lui.
export async function convoquer(etablissement_id: string, acteur: Acteur, s: z.infer<typeof convocationSchema>) {
  const p = perimetre(acteur);
  if (!p) throw new RendezVousError('Accès refusé', 403);
  const eleve = await prisma.eleve.findFirst({
    where: { id: s.eleve_id, etablissement_id },
    select: { id: true, prenom_fr: true, parents: { select: { telephone_norm: true } } },
  });
  if (!eleve || !(await eleveVisible(await porteeDe(acteur), eleve.id))) throw new RendezVousError('Élève introuvable', 404);
  const numeros = [...new Set(eleve.parents.map(x => x.telephone_norm).filter((t): t is string => !!t))];
  const telephones = s.telephones ? numeros.filter(n => s.telephones!.includes(n)) : numeros;
  if (telephones.length === 0) throw new RendezVousError('Aucun numéro de parent joignable pour cet élève.');
  const date_heure = dateFuture(s.date_heure);
  const prof = acteur.role === ROLES.PROFESSEUR;
  const rdv = await prisma.rendezVous.create({
    data: {
      etablissement_id, eleve_id: eleve.id, telephones, origine: 'ecole',
      interlocuteur: prof ? 'professeur' : (s.interlocuteur ?? 'vie_scolaire'), professeur_id: prof ? acteur.id : null,
      motif: s.motif, statut: 'confirme', date_heure, lieu: s.lieu, cree_par: acteur.id, traite_par: acteur.id, traite_le: new Date(),
    },
  });
  notifierFamille(etablissement_id, rdv, eleve.prenom_fr, 'convocation');
  return { id: rdv.id, parents: telephones.length };
}

// ─── Côté famille ───────────────────────────────────────────────────────────

export async function rendezVousFamille(etablissement_id: string, telephone: string, eleve_id: string) {
  const rdvs = await prisma.rendezVous.findMany({
    where: { etablissement_id, eleve_id, telephones: { has: telephone } },
    include: { reponses: { where: { telephone }, select: { presence: true, message: true } } },
    orderBy: [{ created_at: 'desc' }],
    take: 100,
  });
  const profs = await prisma.utilisateur.findMany({
    where: { id: { in: [...new Set(rdvs.map(r => r.professeur_id).filter((x): x is string => !!x))] } },
    select: { id: true, prenom_fr: true, nom_fr: true },
  });
  const nomProf = new Map(profs.map(u => [u.id, [u.prenom_fr, u.nom_fr].filter(Boolean).join(' ')]));
  return rdvs.map(r => ({
    id: r.id, origine: r.origine, interlocuteur: r.interlocuteur, professeur: r.professeur_id ? nomProf.get(r.professeur_id) ?? null : null,
    motif: r.motif, disponibilites: r.disponibilites, statut: r.statut, date_heure: r.date_heure, lieu: r.lieu,
    reponse_ecole: r.reponse_ecole, annule_par: r.annule_par, created_at: r.created_at,
    ma_presence: r.reponses[0]?.presence ?? null, mon_message: r.reponses[0]?.message ?? null,
  }));
}

export async function demanderRendezVous(etablissement_id: string, telephone: string, eleve_id: string, s: z.infer<typeof demandeSchema>) {
  const eleve = await prisma.eleve.findFirst({ where: { id: eleve_id, etablissement_id }, select: { prenom_fr: true, nom_fr: true } });
  if (!eleve) throw new RendezVousError('Élève introuvable', 404);
  let professeur_id: string | null = null;
  if (s.interlocuteur === 'professeur') {
    if (!s.professeur_id || !(await professeursDeLEleve(etablissement_id, eleve_id)).some(p => p.id === s.professeur_id)) {
      throw new RendezVousError('Choisissez un professeur de votre enfant.');
    }
    professeur_id = s.professeur_id;
  }
  const ouvertes = await prisma.rendezVous.count({ where: { etablissement_id, telephones: { has: telephone }, origine: 'famille', statut: 'demande' } });
  if (ouvertes >= DEMANDES_OUVERTES_MAX) throw new RendezVousError('Vous avez déjà plusieurs demandes en attente. Attendez la réponse de l\'école.', 429);
  const rdv = await prisma.rendezVous.create({
    data: {
      etablissement_id, eleve_id, telephones: [telephone], origine: 'famille', interlocuteur: s.interlocuteur as Interlocuteur, professeur_id,
      motif: s.motif, disponibilites: s.disponibilites || null, statut: 'demande',
    },
  });
  await notifierEcole(etablissement_id, rdv, `Demande de rendez-vous — ${eleve.prenom_fr} ${eleve.nom_fr}`, `« ${s.motif.slice(0, 120)} ». À traiter dans Rendez-vous.`);
  return { id: rdv.id };
}

async function rdvFamille(etablissement_id: string, telephone: string, eleve_id: string, id: string) {
  const rdv = await prisma.rendezVous.findFirst({
    where: { id, etablissement_id, eleve_id, telephones: { has: telephone } },
    include: { eleve: { select: { prenom_fr: true, nom_fr: true } } },
  });
  if (!rdv) throw new RendezVousError('Rendez-vous introuvable', 404);
  return rdv;
}

// Le parent annule SA demande (en attente ou confirmée), pas une convocation : il y répond « empêché ».
export async function annulerFamille(etablissement_id: string, telephone: string, eleve_id: string, id: string) {
  const rdv = await rdvFamille(etablissement_id, telephone, eleve_id, id);
  if (rdv.origine !== 'famille') throw new RendezVousError('Pour une convocation, indiquez que vous ne pourrez pas venir.', 409);
  if (!['demande', 'confirme'].includes(rdv.statut)) throw new RendezVousError('Ce rendez-vous est déjà clos.', 409);
  await prisma.rendezVous.update({ where: { id }, data: { statut: 'annule', annule_par: 'famille' } });
  await notifierEcole(etablissement_id, rdv, `Rendez-vous annulé par la famille — ${rdv.eleve.prenom_fr} ${rdv.eleve.nom_fr}`,
    rdv.date_heure ? `Le rendez-vous du ${quandTexte(rdv.date_heure, 'fr')} est annulé.` : 'La demande de rendez-vous est retirée.');
  return { id };
}

// Réponse à une convocation (ou à un rendez-vous confirmé) : présent / empêché, modifiable jusqu'à l'heure.
export async function repondrePresence(etablissement_id: string, telephone: string, eleve_id: string, id: string, s: z.infer<typeof presenceSchema>) {
  const rdv = await rdvFamille(etablissement_id, telephone, eleve_id, id);
  if (rdv.statut !== 'confirme' || !rdv.date_heure) throw new RendezVousError('Ce rendez-vous n\'attend pas de réponse.', 409);
  if (rdv.date_heure.getTime() < Date.now()) throw new RendezVousError('Ce rendez-vous est passé.', 409);
  await prisma.reponseRendezVous.upsert({
    where: { rendez_vous_id_telephone: { rendez_vous_id: id, telephone } },
    create: { etablissement_id, rendez_vous_id: id, telephone, presence: s.presence, message: s.message || null },
    update: { presence: s.presence, message: s.message || null, repondu_le: new Date() },
  });
  await notifierEcole(etablissement_id, rdv, `${s.presence === 'confirmee' ? 'Présence confirmée' : 'Parent empêché'} — ${rdv.eleve.prenom_fr} ${rdv.eleve.nom_fr}`,
    `Rendez-vous du ${quandTexte(rdv.date_heure, 'fr')}${s.message ? ` : « ${s.message.slice(0, 120)} »` : '.'}`);
  return { id };
}

// Pour l'agenda de l'espace famille : rendez-vous confirmés de la semaine pour ce numéro.
export async function rendezVousAgenda(etablissement_id: string, telephone: string, eleve_id: string, debut: Date, fin: Date) {
  return prisma.rendezVous.findMany({
    where: { etablissement_id, eleve_id, telephones: { has: telephone }, statut: 'confirme', date_heure: { gte: debut, lt: fin } },
    select: { id: true, date_heure: true, lieu: true, motif: true, origine: true },
    orderBy: { date_heure: 'asc' },
  });
}
