import prisma from '../../config/database';
import { ROLE_GROUPS } from '../../config/roles';
import { captureError } from '../../config/sentry';
import { notifierRoles } from '../notifications/notifications.service';
import { diffuser, elevesAvecNumeros } from '../alertes/envoi';
import { nettoyerVariable, titreAlerte } from '../alertes/textes';

// Carnet de correspondance (lot B3) : échanges au sujet d'un élève entre la vie scolaire et sa
// famille, dans les deux sens, avec « vu et signé » demandé par l'école. Conception :
// docs/superpowers/specs/2026-11-29-espace-famille-lot-b3-carnet-design.md

export const TEXTE_MAX = 2000;
export const OBJET_MAX = 150;
export const MESSAGES_FAMILLE_PAR_JOUR = 30;

export class CarnetError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

const debutJour = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

function verifierTexte(texte: string, objet?: string) {
  if (!texte.trim()) throw new CarnetError('Le message est vide.');
  if (texte.length > TEXTE_MAX) throw new CarnetError(`Message trop long (${TEXTE_MAX} caractères au plus).`);
  if (objet !== undefined && !objet.trim()) throw new CarnetError('Indiquez l\'objet du mot.');
  if (objet && objet.length > OBJET_MAX) throw new CarnetError(`Objet trop long (${OBJET_MAX} caractères au plus).`);
}

// ─── Notifications ──────────────────────────────────────────────────────────

// Message de l'école → notification à chaque numéro de parent de l'élève (en arrière-plan).
function notifierFamille(etablissement_id: string, eleve_id: string, message_id: string, objet: string, extrait: string) {
  void (async () => {
    const [eleve, ecole] = await Promise.all([
      elevesAvecNumeros(etablissement_id, [eleve_id]).then(m => m.get(eleve_id)),
      prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
    ]);
    if (!eleve || eleve.telephones.length === 0 || !ecole) return;
    await diffuser(etablissement_id, 'carnet', `carnet:${message_id}`, eleve.telephones.map(telephone => ({
      telephone,
      notification: (langue: 'fr' | 'ar') => ({
        titre: titreAlerte('carnet', ecole.nom_fr, langue),
        corps: nettoyerVariable(`${eleve.prenom_fr} — ${objet} : ${extrait}`).slice(0, 240),
      }),
    })));
  })().catch(e => { captureError(e); });
}

// Message de la famille → notification interne à la vie scolaire.
async function notifierEcole(etablissement_id: string, mot_id: string, objet: string, eleve: { prenom_fr: string; nom_fr: string }) {
  await notifierRoles(etablissement_id, [...ROLE_GROUPS.SCOLARITE], 'carnet',
    `Carnet — ${eleve.prenom_fr} ${eleve.nom_fr}`, `Nouveau message de la famille : « ${objet} ». À lire dans Carnet de correspondance.`, 'mot_carnet', mot_id);
}

// ─── Vie scolaire ───────────────────────────────────────────────────────────

export interface FiltreCarnet { filtre?: 'tous' | 'non_lus' | 'a_signer'; classe_id?: string }

export async function listerMots(etablissement_id: string, f: FiltreCarnet = {}) {
  const mots = await prisma.motCarnet.findMany({
    where: {
      etablissement_id,
      ...(f.filtre === 'non_lus' ? { non_lu_ecole: true } : {}),
      ...(f.filtre === 'a_signer' ? { signature_requise: true } : {}),
      ...(f.classe_id ? { eleve: { inscriptions: { some: { statut: 'actif', annee_scolaire: { active: true }, classes: { some: { classe_id: f.classe_id } } } } } } : {}),
    },
    select: {
      id: true, objet: true, origine: true, signature_requise: true, non_lu_ecole: true, dernier_message_le: true, created_at: true,
      eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true, parents: { select: { telephone_norm: true } } } },
      signatures: { select: { telephone: true, signe_le: true } },
      messages: { select: { texte: true, auteur: true }, orderBy: { created_at: 'desc' }, take: 1 },
    },
    orderBy: { dernier_message_le: 'desc' },
    take: 300,
  });
  return mots.map(m => {
    const numeros = [...new Set(m.eleve.parents.map(p => p.telephone_norm).filter((t): t is string => !!t))];
    return {
      id: m.id, objet: m.objet, origine: m.origine, signature_requise: m.signature_requise, non_lu_ecole: m.non_lu_ecole,
      dernier_message_le: m.dernier_message_le, created_at: m.created_at,
      eleve: { id: m.eleve.id, prenom_fr: m.eleve.prenom_fr, nom_fr: m.eleve.nom_fr, matricule: m.eleve.matricule },
      signatures: m.signatures.length, parents_attendus: numeros.length,
      dernier: m.messages[0] ? { auteur: m.messages[0].auteur, extrait: m.messages[0].texte.slice(0, 140) } : null,
    };
  }).filter(m => f.filtre !== 'a_signer' || m.signatures < Math.max(1, m.parents_attendus));
}

export async function compterNonLus(etablissement_id: string): Promise<number> {
  return prisma.motCarnet.count({ where: { etablissement_id, non_lu_ecole: true } });
}

// Ouvrir un mot côté école le marque lu.
export async function lireMotEcole(etablissement_id: string, id: string) {
  const mot = await prisma.motCarnet.findFirst({
    where: { id, etablissement_id },
    include: {
      eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true, parents: { select: { nom_fr: true, telephone_norm: true } } } },
      messages: { orderBy: { created_at: 'asc' } },
      signatures: { orderBy: { signe_le: 'asc' } },
    },
  });
  if (!mot) throw new CarnetError('Mot introuvable', 404);
  if (mot.non_lu_ecole) await prisma.motCarnet.update({ where: { id }, data: { non_lu_ecole: false } });
  const auteurs = await prisma.utilisateur.findMany({
    where: { id: { in: [...new Set(mot.messages.map(m => m.utilisateur_id).filter((x): x is string => !!x))] } },
    select: { id: true, prenom_fr: true, nom_fr: true },
  });
  const nom = new Map(auteurs.map(a => [a.id, [a.prenom_fr, a.nom_fr].filter(Boolean).join(' ')]));
  // Côté famille, on connaît un numéro : on y rattache le nom du parent de la fiche élève.
  const { parents, ...eleve } = mot.eleve;
  const parent = new Map(parents.filter(p => p.telephone_norm).map(p => [p.telephone_norm!, p.nom_fr]));
  const famille = (telephone: string | null) => (telephone ? (parent.has(telephone) ? `${parent.get(telephone)} (${telephone})` : telephone) : null);
  return {
    id: mot.id, objet: mot.objet, origine: mot.origine, signature_requise: mot.signature_requise, created_at: mot.created_at, eleve,
    messages: mot.messages.map(m => ({ id: m.id, auteur: m.auteur, texte: m.texte, created_at: m.created_at, signataire: m.utilisateur_id ? nom.get(m.utilisateur_id) ?? null : famille(m.telephone) })),
    signatures: mot.signatures.map(s => ({ telephone: s.telephone, nom: parent.get(s.telephone) ?? null, signe_le: s.signe_le })),
  };
}

export interface NouveauMotEcole { eleve_ids?: string[]; classe_id?: string; objet: string; texte: string; signature_requise: boolean }

// Un mot à un ou plusieurs élèves, ou à toute une classe : UN échange par élève (chaque famille
// répond pour son enfant). Les familles sont notifiées.
export async function creerMotsEcole(etablissement_id: string, acteur: string, n: NouveauMotEcole): Promise<{ crees: number }> {
  verifierTexte(n.texte, n.objet);
  let eleve_ids = n.eleve_ids ?? [];
  if (n.classe_id) {
    const classe = await prisma.classe.findFirst({ where: { id: n.classe_id, etablissement_id }, select: { id: true } });
    if (!classe) throw new CarnetError('Classe introuvable', 404);
    const inscrits = await prisma.inscription.findMany({
      where: { statut: 'actif', annee_scolaire: { active: true, etablissement_id }, classes: { some: { classe_id: n.classe_id } }, eleve: { actif: true } },
      select: { eleve_id: true },
    });
    eleve_ids = [...new Set([...eleve_ids, ...inscrits.map(i => i.eleve_id)])];
  }
  const eleves = await prisma.eleve.findMany({ where: { id: { in: eleve_ids }, etablissement_id }, select: { id: true } });
  if (eleves.length === 0) throw new CarnetError('Choisissez au moins un élève de l\'école.');
  const objet = n.objet.trim();
  const texte = n.texte.trim();
  for (const e of eleves) {
    const mot = await prisma.motCarnet.create({
      data: {
        etablissement_id, eleve_id: e.id, objet, origine: 'ecole', cree_par: acteur, signature_requise: n.signature_requise,
        messages: { create: { etablissement_id, auteur: 'ecole', utilisateur_id: acteur, texte } },
      },
      select: { id: true, messages: { select: { id: true } } },
    });
    notifierFamille(etablissement_id, e.id, mot.messages[0].id, objet, texte);
  }
  return { crees: eleves.length };
}

export async function repondreEcole(etablissement_id: string, acteur: string, mot_id: string, texte: string) {
  verifierTexte(texte);
  const mot = await prisma.motCarnet.findFirst({ where: { id: mot_id, etablissement_id }, select: { id: true, eleve_id: true, objet: true } });
  if (!mot) throw new CarnetError('Mot introuvable', 404);
  const [message] = await prisma.$transaction([
    prisma.messageCarnet.create({ data: { etablissement_id, mot_id, auteur: 'ecole', utilisateur_id: acteur, texte: texte.trim() } }),
    prisma.motCarnet.update({ where: { id: mot_id }, data: { dernier_message_le: new Date(), non_lu_ecole: false } }),
  ]);
  notifierFamille(etablissement_id, mot.eleve_id, message.id, mot.objet, texte.trim());
  return { id: message.id };
}

// ─── Espace famille ─────────────────────────────────────────────────────────

export async function motsFamille(etablissement_id: string, telephone: string, eleve_id: string) {
  const mots = await prisma.motCarnet.findMany({
    where: { etablissement_id, eleve_id },
    select: {
      id: true, objet: true, origine: true, signature_requise: true, dernier_message_le: true, created_at: true,
      signatures: { where: { telephone }, select: { signe_le: true } },
      lectures: { where: { telephone }, select: { lu_le: true } },
      messages: { where: { auteur: 'ecole' }, select: { created_at: true }, orderBy: { created_at: 'desc' }, take: 1 },
    },
    orderBy: { dernier_message_le: 'desc' },
    take: 200,
  });
  return mots.map(m => {
    const lu = m.lectures[0]?.lu_le;
    const dernierEcole = m.messages[0]?.created_at;
    return {
      id: m.id, objet: m.objet, origine: m.origine, signature_requise: m.signature_requise, dernier_message_le: m.dernier_message_le, created_at: m.created_at,
      non_lu: !!dernierEcole && (!lu || lu < dernierEcole),
      a_signer: m.signature_requise && m.origine === 'ecole' && m.signatures.length === 0,
      signe_le: m.signatures[0]?.signe_le ?? null,
    };
  });
}

// Ouvrir un mot côté famille le marque lu pour CE numéro.
export async function lireMotFamille(etablissement_id: string, telephone: string, eleve_id: string, mot_id: string) {
  const mot = await prisma.motCarnet.findFirst({
    where: { id: mot_id, etablissement_id, eleve_id },
    include: { messages: { orderBy: { created_at: 'asc' } }, signatures: { where: { telephone } } },
  });
  if (!mot) throw new CarnetError('Mot introuvable', 404);
  await prisma.lectureCarnet.upsert({
    where: { mot_id_telephone: { mot_id, telephone } },
    create: { etablissement_id, mot_id, telephone },
    update: { lu_le: new Date() },
  });
  return {
    id: mot.id, objet: mot.objet, origine: mot.origine, signature_requise: mot.signature_requise, created_at: mot.created_at,
    signe_le: mot.signatures[0]?.signe_le ?? null,
    // Côté famille, on ne montre pas qui, dans le personnel, a écrit : c'est « l'école ».
    messages: mot.messages.map(m => ({ id: m.id, auteur: m.auteur, texte: m.texte, created_at: m.created_at, moi: m.auteur === 'famille' && m.telephone === telephone })),
  };
}

async function verifierQuotaFamille(etablissement_id: string, telephone: string) {
  const n = await prisma.messageCarnet.count({ where: { etablissement_id, telephone, created_at: { gte: debutJour() } } });
  if (n >= MESSAGES_FAMILLE_PAR_JOUR) throw new CarnetError('Trop de messages aujourd\'hui. Réessayez demain ou contactez l\'école.', 429);
}

export async function creerMotFamille(etablissement_id: string, telephone: string, eleve_id: string, objet: string, texte: string) {
  verifierTexte(texte, objet);
  await verifierQuotaFamille(etablissement_id, telephone);
  const eleve = await prisma.eleve.findFirst({ where: { id: eleve_id, etablissement_id }, select: { prenom_fr: true, nom_fr: true } });
  if (!eleve) throw new CarnetError('Élève introuvable', 404);
  const mot = await prisma.motCarnet.create({
    data: {
      etablissement_id, eleve_id, objet: objet.trim(), origine: 'famille', cree_par_telephone: telephone, non_lu_ecole: true,
      messages: { create: { etablissement_id, auteur: 'famille', telephone, texte: texte.trim() } },
      lectures: { create: { etablissement_id, telephone } },
    },
    select: { id: true },
  });
  await notifierEcole(etablissement_id, mot.id, objet.trim(), eleve);
  return { id: mot.id };
}

export async function repondreFamille(etablissement_id: string, telephone: string, eleve_id: string, mot_id: string, texte: string) {
  verifierTexte(texte);
  await verifierQuotaFamille(etablissement_id, telephone);
  const mot = await prisma.motCarnet.findFirst({ where: { id: mot_id, etablissement_id, eleve_id }, select: { id: true, objet: true, eleve: { select: { prenom_fr: true, nom_fr: true } } } });
  if (!mot) throw new CarnetError('Mot introuvable', 404);
  const [message] = await prisma.$transaction([
    prisma.messageCarnet.create({ data: { etablissement_id, mot_id, auteur: 'famille', telephone, texte: texte.trim() } }),
    prisma.motCarnet.update({ where: { id: mot_id }, data: { dernier_message_le: new Date(), non_lu_ecole: true } }),
    prisma.lectureCarnet.upsert({ where: { mot_id_telephone: { mot_id, telephone } }, create: { etablissement_id, mot_id, telephone }, update: { lu_le: new Date() } }),
  ]);
  await notifierEcole(etablissement_id, mot_id, mot.objet, mot.eleve);
  return { id: message.id };
}

// « Vu et signé » : seulement sur un mot de l'école qui le demande ; une fois par numéro, définitif.
export async function signerMot(etablissement_id: string, telephone: string, eleve_id: string, mot_id: string) {
  const mot = await prisma.motCarnet.findFirst({ where: { id: mot_id, etablissement_id, eleve_id }, select: { id: true, origine: true, signature_requise: true } });
  if (!mot) throw new CarnetError('Mot introuvable', 404);
  if (mot.origine !== 'ecole' || !mot.signature_requise) throw new CarnetError('Ce mot ne demande pas de signature.');
  const s = await prisma.signatureCarnet.upsert({
    where: { mot_id_telephone: { mot_id, telephone } },
    create: { etablissement_id, mot_id, telephone },
    update: {},
  });
  return { signe_le: s.signe_le };
}
