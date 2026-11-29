import { z } from 'zod';
import prisma from '../../config/database';
import { ROLE_GROUPS, ROLES } from '../../config/roles';
import { captureError } from '../../config/sentry';
import { creerNotification, notifierRoles } from '../notifications/notifications.service';
import { diffuser } from '../alertes/envoi';
import { nettoyerVariable, titreAlerte } from '../alertes/textes';
import { eleveVisible, porteeDe } from '../../utils/portee';

// Messagerie avec les familles (lot C2) : échanges libres entre UN parent (son numéro) et la vie
// scolaire ou un professeur de son enfant. Distincte du carnet (mots officiels, signature).
// Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-c-communication-design.md
//
// Règles d'accès côté école :
//   - la vie scolaire (groupe SCOLARITE) voit les conversations adressées à la « vie scolaire » ;
//   - un professeur voit UNIQUEMENT celles qui lui sont adressées (professeur_id = lui).
// Hors de ce périmètre, une conversation est « introuvable » (404).

export const TEXTE_MAX = 2000;
export const SUJET_MAX = 150;
export const MESSAGES_FAMILLE_PAR_JOUR = 30;

export class MessagerieFamilleError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

export type Interlocuteur = 'vie_scolaire' | 'professeur';
interface Acteur { id: string; role: string }

export const nouvelleConversationFamilleSchema = z.object({
  interlocuteur: z.enum(['vie_scolaire', 'professeur']),
  professeur_id: z.string().min(1).max(64).optional(),
  sujet: z.string().trim().min(1).max(SUJET_MAX),
  texte: z.string().trim().min(1).max(TEXTE_MAX),
});

export const nouvelleConversationEcoleSchema = z.object({
  eleve_id: z.string().min(1).max(64),
  // Numéros visés parmi ceux des parents de l'élève ; absent = tous (une conversation par numéro).
  telephones: z.array(z.string().min(6).max(20)).max(10).optional(),
  sujet: z.string().trim().min(1).max(SUJET_MAX),
  texte: z.string().trim().min(1).max(TEXTE_MAX),
});

const debutJour = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const nomComplet = (u: { prenom_fr: string | null; nom_fr: string }) => [u.prenom_fr, u.nom_fr].filter(Boolean).join(' ');

function verifierTexte(texte: string) {
  if (!texte.trim()) throw new MessagerieFamilleError('Le message est vide.');
  if (texte.length > TEXTE_MAX) throw new MessagerieFamilleError(`Message trop long (${TEXTE_MAX} caractères au plus).`);
}

// ─── Professeurs de l'enfant ────────────────────────────────────────────────

// Enseignants (comptes actifs, rôle professeur) affectés cette année à une classe où l'enfant est
// inscrit, avec les matières qu'ils lui enseignent.
export async function professeursDeLEleve(etablissement_id: string, eleve_id: string) {
  const annee = await prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } });
  if (!annee) return [];
  const classes = await prisma.inscriptionClasse.findMany({
    where: { inscription: { eleve_id, annee_scolaire_id: annee.id, statut: 'actif' } },
    select: { classe_id: true },
  });
  if (classes.length === 0) return [];
  const liens = await prisma.personnelMatiereClasse.findMany({
    where: {
      classe_id: { in: classes.map(c => c.classe_id) },
      annee_scolaire_id: annee.id,
      personnel: { utilisateur: { etablissement_id, actif: true, role: { libelle_fr: ROLES.PROFESSEUR } } },
    },
    select: {
      matiere: { select: { nom_fr: true, nom_ar: true } },
      personnel: { select: { utilisateur: { select: { id: true, prenom_fr: true, nom_fr: true } } } },
    },
  });
  const parProf = new Map<string, { id: string; nom: string; matieres: { fr: string; ar: string | null }[] }>();
  for (const l of liens) {
    const u = l.personnel.utilisateur;
    const p = parProf.get(u.id) ?? { id: u.id, nom: nomComplet(u), matieres: [] };
    if (!p.matieres.some(m => m.fr === l.matiere.nom_fr)) p.matieres.push({ fr: l.matiere.nom_fr, ar: l.matiere.nom_ar });
    parProf.set(u.id, p);
  }
  return [...parProf.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

async function estProfesseurDe(etablissement_id: string, professeur_id: string, eleve_id: string) {
  return (await professeursDeLEleve(etablissement_id, eleve_id)).some(p => p.id === professeur_id);
}

// ─── Notifications ──────────────────────────────────────────────────────────

// Message de l'école → notification de l'appli au numéro de la conversation (en arrière-plan).
function notifierFamille(etablissement_id: string, telephone: string, message_id: string, prenom: string, sujet: string, extrait: string) {
  void (async () => {
    const ecole = await prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } });
    if (!ecole) return;
    await diffuser(etablissement_id, 'message', `message:${message_id}`, [{
      telephone,
      notification: (langue: 'fr' | 'ar') => ({
        titre: titreAlerte('message', ecole.nom_fr, langue),
        corps: nettoyerVariable(`${prenom} — ${sujet} : ${extrait}`).slice(0, 240),
      }),
    }]);
  })().catch(e => { captureError(e); });
}

// Message de la famille → notification interne : la vie scolaire, ou le professeur concerné.
async function notifierEcole(
  etablissement_id: string,
  conv: { id: string; interlocuteur: string; professeur_id: string | null; sujet: string },
  eleve: { prenom_fr: string; nom_fr: string },
) {
  const titre = `Message d'un parent — ${eleve.prenom_fr} ${eleve.nom_fr}`;
  const message = `« ${conv.sujet} ». À lire dans Messagerie, onglet Familles.`;
  if (conv.interlocuteur === 'professeur' && conv.professeur_id) {
    await creerNotification({ etablissement_id, destinataire_id: conv.professeur_id, type: 'message_famille', titre, message, entite_type: 'conversation_famille', entite_id: conv.id });
  } else {
    await notifierRoles(etablissement_id, [...ROLE_GROUPS.SCOLARITE], 'message_famille', titre, message, 'conversation_famille', conv.id);
  }
}

// ─── Côté école ─────────────────────────────────────────────────────────────

// Filtre Prisma des conversations visibles par l'acteur (null = aucune).
function perimetre(acteur: Acteur): { interlocuteur: Interlocuteur; professeur_id?: string } | null {
  if (acteur.role === ROLES.PROFESSEUR) return { interlocuteur: 'professeur', professeur_id: acteur.id };
  if ((ROLE_GROUPS.SCOLARITE as readonly string[]).includes(acteur.role)) return { interlocuteur: 'vie_scolaire' };
  return null;
}

export async function listerConversationsEcole(etablissement_id: string, acteur: Acteur, filtre: 'toutes' | 'non_lues' = 'toutes') {
  const p = perimetre(acteur);
  if (!p) return [];
  const convs = await prisma.conversationFamille.findMany({
    where: { etablissement_id, ...p, ...(filtre === 'non_lues' ? { non_lu_ecole: true } : {}) },
    select: {
      id: true, sujet: true, origine: true, telephone: true, non_lu_ecole: true, dernier_message_le: true, created_at: true,
      eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true, parents: { select: { telephone_norm: true, nom_fr: true, lien: true } } } },
      messages: { select: { texte: true, auteur: true }, orderBy: { created_at: 'desc' }, take: 1 },
    },
    orderBy: { dernier_message_le: 'desc' },
    take: 300,
  });
  return convs.map(c => ({
    id: c.id, sujet: c.sujet, origine: c.origine, telephone: c.telephone, non_lu: c.non_lu_ecole,
    dernier_message_le: c.dernier_message_le, created_at: c.created_at,
    eleve: { id: c.eleve.id, prenom_fr: c.eleve.prenom_fr, nom_fr: c.eleve.nom_fr, matricule: c.eleve.matricule },
    parent: parentDuNumero(c.eleve.parents, c.telephone),
    dernier: c.messages[0] ? { auteur: c.messages[0].auteur, extrait: c.messages[0].texte.slice(0, 140) } : null,
  }));
}

function parentDuNumero(parents: { telephone_norm: string | null; nom_fr: string; lien: string }[], telephone: string) {
  const p = parents.find(x => x.telephone_norm === telephone);
  return p ? { nom: p.nom_fr || null, lien: p.lien } : { nom: null, lien: null };
}

export async function compterNonLuesEcole(etablissement_id: string, acteur: Acteur): Promise<number> {
  const p = perimetre(acteur);
  if (!p) return 0;
  return prisma.conversationFamille.count({ where: { etablissement_id, ...p, non_lu_ecole: true } });
}

async function conversationEcole(etablissement_id: string, acteur: Acteur, id: string) {
  const p = perimetre(acteur);
  const conv = p && await prisma.conversationFamille.findFirst({
    where: { id, etablissement_id, ...p },
    include: { eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true, parents: { select: { telephone_norm: true, nom_fr: true, lien: true } } } } },
  });
  if (!conv) throw new MessagerieFamilleError('Conversation introuvable', 404);
  return conv;
}

// Ouvrir une conversation côté école la marque lue.
export async function lireConversationEcole(etablissement_id: string, acteur: Acteur, id: string) {
  const conv = await conversationEcole(etablissement_id, acteur, id);
  if (conv.non_lu_ecole) await prisma.conversationFamille.update({ where: { id }, data: { non_lu_ecole: false } });
  const messages = await prisma.messageFamille.findMany({ where: { conversation_id: id }, orderBy: { created_at: 'asc' } });
  const auteurs = await prisma.utilisateur.findMany({
    where: { id: { in: [...new Set(messages.map(m => m.utilisateur_id).filter((x): x is string => !!x))] } },
    select: { id: true, prenom_fr: true, nom_fr: true },
  });
  const nom = new Map(auteurs.map(a => [a.id, nomComplet(a)]));
  return {
    id: conv.id, sujet: conv.sujet, origine: conv.origine, telephone: conv.telephone, interlocuteur: conv.interlocuteur, created_at: conv.created_at,
    eleve: { id: conv.eleve.id, prenom_fr: conv.eleve.prenom_fr, nom_fr: conv.eleve.nom_fr, matricule: conv.eleve.matricule },
    parent: parentDuNumero(conv.eleve.parents, conv.telephone),
    messages: messages.map(m => ({ id: m.id, auteur: m.auteur, texte: m.texte, created_at: m.created_at, signataire: m.utilisateur_id ? nom.get(m.utilisateur_id) ?? null : null })),
  };
}

export async function repondreEcole(etablissement_id: string, acteur: Acteur, id: string, texte: string) {
  verifierTexte(texte);
  const conv = await conversationEcole(etablissement_id, acteur, id);
  const [message] = await prisma.$transaction([
    prisma.messageFamille.create({ data: { etablissement_id, conversation_id: id, auteur: 'ecole', utilisateur_id: acteur.id, texte: texte.trim() } }),
    prisma.conversationFamille.update({ where: { id }, data: { dernier_message_le: new Date(), non_lu_ecole: false } }),
  ]);
  notifierFamille(etablissement_id, conv.telephone, message.id, conv.eleve.prenom_fr, conv.sujet, texte.trim());
  return { id: message.id };
}

// L'école écrit aux parents d'un élève : UNE conversation par numéro (chaque parent a son fil).
// Un professeur ne peut écrire qu'aux parents d'un élève de ses classes.
export async function ouvrirConversationEcole(etablissement_id: string, acteur: Acteur, s: z.infer<typeof nouvelleConversationEcoleSchema>) {
  const p = perimetre(acteur);
  if (!p) throw new MessagerieFamilleError('Accès refusé', 403);
  verifierTexte(s.texte);
  const eleve = await prisma.eleve.findFirst({
    where: { id: s.eleve_id, etablissement_id },
    select: { id: true, prenom_fr: true, parents: { select: { telephone_norm: true } } },
  });
  if (!eleve || !(await eleveVisible(await porteeDe(acteur), eleve.id))) throw new MessagerieFamilleError('Élève introuvable', 404);
  const numeros = [...new Set(eleve.parents.map(x => x.telephone_norm).filter((t): t is string => !!t))];
  const vises = s.telephones ? numeros.filter(n => s.telephones!.includes(n)) : numeros;
  if (vises.length === 0) throw new MessagerieFamilleError('Aucun numéro de parent joignable pour cet élève.');
  const sujet = s.sujet.trim();
  const texte = s.texte.trim();
  const ids: string[] = [];
  for (const telephone of vises) {
    const conv = await prisma.conversationFamille.create({
      data: {
        etablissement_id, eleve_id: eleve.id, telephone, interlocuteur: p.interlocuteur, professeur_id: p.professeur_id ?? null, sujet, origine: 'ecole',
        messages: { create: { etablissement_id, auteur: 'ecole', utilisateur_id: acteur.id, texte } },
      },
      select: { id: true, messages: { select: { id: true } } },
    });
    ids.push(conv.id);
    notifierFamille(etablissement_id, telephone, conv.messages[0].id, eleve.prenom_fr, sujet, texte);
  }
  return { crees: ids.length, ids };
}

// ─── Côté famille ───────────────────────────────────────────────────────────

const nonLuFamille = (luLe: Date | null, dernierEcole: Date | undefined) => !!dernierEcole && (!luLe || luLe < dernierEcole);

async function nomsProfesseurs(ids: (string | null)[]) {
  const u = await prisma.utilisateur.findMany({ where: { id: { in: [...new Set(ids.filter((x): x is string => !!x))] } }, select: { id: true, prenom_fr: true, nom_fr: true } });
  return new Map(u.map(x => [x.id, nomComplet(x)]));
}

export async function conversationsFamille(etablissement_id: string, telephone: string, eleve_id: string) {
  const convs = await prisma.conversationFamille.findMany({
    where: { etablissement_id, eleve_id, telephone },
    select: {
      id: true, sujet: true, origine: true, interlocuteur: true, professeur_id: true, lu_famille_le: true, dernier_message_le: true, created_at: true,
      messages: { where: { auteur: 'ecole' }, select: { created_at: true }, orderBy: { created_at: 'desc' }, take: 1 },
    },
    orderBy: { dernier_message_le: 'desc' },
    take: 200,
  });
  const noms = await nomsProfesseurs(convs.map(c => c.professeur_id));
  return convs.map(c => ({
    id: c.id, sujet: c.sujet, origine: c.origine, interlocuteur: c.interlocuteur,
    professeur: c.professeur_id ? noms.get(c.professeur_id) ?? null : null,
    dernier_message_le: c.dernier_message_le, created_at: c.created_at,
    non_lu: nonLuFamille(c.lu_famille_le, c.messages[0]?.created_at),
  }));
}

async function conversationFamille(etablissement_id: string, telephone: string, eleve_id: string, id: string) {
  const conv = await prisma.conversationFamille.findFirst({ where: { id, etablissement_id, eleve_id, telephone } });
  if (!conv) throw new MessagerieFamilleError('Conversation introuvable', 404);
  return conv;
}

// Ouvrir une conversation côté famille la marque lue.
export async function lireConversationFamille(etablissement_id: string, telephone: string, eleve_id: string, id: string) {
  const conv = await conversationFamille(etablissement_id, telephone, eleve_id, id);
  await prisma.conversationFamille.update({ where: { id }, data: { lu_famille_le: new Date() } });
  const messages = await prisma.messageFamille.findMany({ where: { conversation_id: id }, orderBy: { created_at: 'asc' } });
  const noms = await nomsProfesseurs([conv.professeur_id]);
  return {
    id: conv.id, sujet: conv.sujet, origine: conv.origine, interlocuteur: conv.interlocuteur,
    professeur: conv.professeur_id ? noms.get(conv.professeur_id) ?? null : null,
    // Le parent peut répondre tant que le professeur enseigne encore à l'enfant.
    peut_repondre: conv.interlocuteur !== 'professeur' || (!!conv.professeur_id && await estProfesseurDe(etablissement_id, conv.professeur_id, eleve_id)),
    created_at: conv.created_at,
    // Côté famille, on ne nomme pas l'agent de la vie scolaire qui a écrit (c'est « la vie scolaire ») ;
    // pour un professeur, c'est lui qui écrit.
    messages: messages.map(m => ({ id: m.id, auteur: m.auteur, texte: m.texte, created_at: m.created_at })),
  };
}

async function verifierQuotaFamille(etablissement_id: string, telephone: string) {
  const n = await prisma.messageFamille.count({
    where: { etablissement_id, auteur: 'famille', conversation: { telephone }, created_at: { gte: debutJour() } },
  });
  if (n >= MESSAGES_FAMILLE_PAR_JOUR) throw new MessagerieFamilleError('Trop de messages aujourd\'hui. Réessayez demain ou contactez l\'école.', 429);
}

export async function creerConversationFamille(etablissement_id: string, telephone: string, eleve_id: string, s: z.infer<typeof nouvelleConversationFamilleSchema>) {
  verifierTexte(s.texte);
  const eleve = await prisma.eleve.findFirst({ where: { id: eleve_id, etablissement_id }, select: { prenom_fr: true, nom_fr: true } });
  if (!eleve) throw new MessagerieFamilleError('Élève introuvable', 404);
  let professeur_id: string | null = null;
  if (s.interlocuteur === 'professeur') {
    if (!s.professeur_id || !(await estProfesseurDe(etablissement_id, s.professeur_id, eleve_id))) {
      throw new MessagerieFamilleError('Choisissez un professeur de votre enfant.');
    }
    professeur_id = s.professeur_id;
  }
  await verifierQuotaFamille(etablissement_id, telephone);
  const conv = await prisma.conversationFamille.create({
    data: {
      etablissement_id, eleve_id, telephone, interlocuteur: s.interlocuteur, professeur_id, sujet: s.sujet.trim(), origine: 'famille',
      non_lu_ecole: true, lu_famille_le: new Date(),
      messages: { create: { etablissement_id, auteur: 'famille', texte: s.texte.trim() } },
    },
    select: { id: true, interlocuteur: true, professeur_id: true, sujet: true },
  });
  await notifierEcole(etablissement_id, conv, eleve);
  return { id: conv.id };
}

export async function repondreFamille(etablissement_id: string, telephone: string, eleve_id: string, id: string, texte: string) {
  verifierTexte(texte);
  const conv = await conversationFamille(etablissement_id, telephone, eleve_id, id);
  if (conv.interlocuteur === 'professeur' && !(conv.professeur_id && await estProfesseurDe(etablissement_id, conv.professeur_id, eleve_id))) {
    throw new MessagerieFamilleError('Ce professeur n\'enseigne plus à votre enfant. Écrivez à la vie scolaire.', 409);
  }
  await verifierQuotaFamille(etablissement_id, telephone);
  const eleve = await prisma.eleve.findFirst({ where: { id: eleve_id, etablissement_id }, select: { prenom_fr: true, nom_fr: true } });
  const [message] = await prisma.$transaction([
    prisma.messageFamille.create({ data: { etablissement_id, conversation_id: id, auteur: 'famille', texte: texte.trim() } }),
    prisma.conversationFamille.update({ where: { id }, data: { dernier_message_le: new Date(), non_lu_ecole: true, lu_famille_le: new Date() } }),
  ]);
  await notifierEcole(etablissement_id, conv, eleve ?? { prenom_fr: '', nom_fr: '' });
  return { id: message.id };
}
