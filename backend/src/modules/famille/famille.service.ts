import crypto from 'crypto';
import prisma, { horsIsolation } from '../../config/database';
import { env } from '../../config/env';
import { normaliserTelephone } from '../../utils/telephone';

// Espace famille — connexion d'un parent par son numéro + un code à 6 chiffres (imprimé sur la fiche
// QR ou donné par le secrétariat), sessions longues par appareil. Conception :
// docs/superpowers/specs/2026-11-28-espace-famille-lot-a-design.md (§4).

export const CODE_DUREE_MS = 10 * 60 * 1000;
export const CODE_ESSAIS_MAX = 5;
export const CODES_PAR_HEURE_MAX = 3;
export const SESSION_DUREE_MS = 180 * 24 * 60 * 60 * 1000;
export const ACCES_DUREE = '1h';

export class AccesFamilleError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

// ─── Codes ──────────────────────────────────────────────────────────────────

export function genererCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

// HMAC avec le secret du serveur : une fuite de la base ne permet pas de retrouver les codes en
// essayant le million de combinaisons hors ligne.
export function hacherCode(code: string, etablissement_id: string, telephone: string): string {
  return crypto.createHmac('sha256', env.JWT_SECRET).update(`${etablissement_id}|${telephone}|${code}`).digest('hex');
}

function egal(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function hacherJeton(jeton: string): string {
  return crypto.createHash('sha256').update(jeton).digest('hex');
}

// ─── École et enfants ───────────────────────────────────────────────────────

export interface EcoleFamille { id: string; nom_fr: string; code: string; logo_url: string | null }

// Le parent choisit son école par son code (renvoyé par la recherche d'école). Écoles actives,
// jamais l'établissement technique de la plateforme.
export async function ecoleParCode(code: string): Promise<EcoleFamille | null> {
  const c = code.trim();
  if (!c) return null;
  return horsIsolation(() => prisma.etablissement.findFirst({
    where: { code: { equals: c, mode: 'insensitive' }, actif: true, est_plateforme: false },
    select: { id: true, nom_fr: true, code: true, logo_url: true },
  }));
}

export interface EnfantFamille { id: string; nom_fr: string; prenom_fr: string; matricule: string; sexe: string; classes: string[] }

// Enfants d'un numéro dans une école : élèves actifs, inscrits cette année (inscription active de
// l'année active), dont une fiche parent porte ce numéro. Recalculé à chaque appel : un enfant ajouté
// ou retiré par l'école apparaît ou disparaît sans autre action.
export async function enfantsDuNumero(etablissement_id: string, telephone: string): Promise<EnfantFamille[]> {
  const eleves = await prisma.eleve.findMany({
    where: {
      etablissement_id,
      actif: true,
      parents: { some: { telephone_norm: telephone } },
      inscriptions: { some: { statut: 'actif', annee_scolaire: { active: true, etablissement_id } } },
    },
    select: {
      id: true, nom_fr: true, prenom_fr: true, matricule: true, sexe: true,
      inscriptions: {
        where: { statut: 'actif', annee_scolaire: { active: true } },
        select: { classes: { select: { classe: { select: { nom_fr: true } } } } },
      },
    },
    orderBy: [{ prenom_fr: 'asc' }, { nom_fr: 'asc' }],
  });
  return eleves.map(({ inscriptions, ...e }) => ({
    ...e,
    classes: inscriptions.flatMap(i => i.classes.map(c => c.classe.nom_fr)),
  }));
}

// ─── Codes imprimés sur les fiches QR ───────────────────────────────────────

export const CODE_FICHE_DUREE_MS = 30 * 24 * 60 * 60 * 1000;

// Un code personnel par numéro, valable 30 jours et utilisable une fois : le QR de la fiche ouvre la
// connexion déjà remplie. Réimprimer annule les codes « fiche » encore inutilisés de ces numéros,
// MAIS seulement ceux de la même portée : imprimer le CE2 ne doit pas annuler la fiche déjà remise
// au même parent avec le CM1 de son autre enfant. Imprimer toute l'école annule toutes ses fiches.
export type PorteeFiche = 'ecole' | `classe:${string}`;

export async function creerCodesFiches(etablissement_id: string, telephones: string[], cree_par: string, portee: PorteeFiche = 'ecole'): Promise<Map<string, string>> {
  const codes = new Map<string, string>();
  if (telephones.length === 0) return codes;
  const expires_at = new Date(Date.now() + CODE_FICHE_DUREE_MS);
  await prisma.codeConnexionFamille.updateMany({
    where: {
      etablissement_id, telephone: { in: telephones }, origine: 'fiche', utilise_at: null, expires_at: { gt: new Date() },
      ...(portee === 'ecole' ? {} : { portee }),
    },
    data: { expires_at: new Date() },
  });
  const lignes = telephones.map(telephone => {
    const code = genererCode();
    codes.set(telephone, code);
    return { etablissement_id, telephone, origine: 'fiche', portee, code_hash: hacherCode(code, etablissement_id, telephone), expires_at, cree_par };
  });
  await prisma.codeConnexionFamille.createMany({ data: lignes });
  return codes;
}

// Code donné de vive voix par le secrétariat (fiche perdue, nouveau numéro…). Renvoie le code EN
// CLAIR une seule fois ; il n'est stocké que haché.
export async function creerCodeSecretariat(etablissement_id: string, telephoneSaisi: string, cree_par: string) {
  const telephone = normaliserTelephone(telephoneSaisi);
  if (!telephone) throw new AccesFamilleError('Numéro de téléphone invalide');
  const enfants = await enfantsDuNumero(etablissement_id, telephone);
  if (enfants.length === 0) throw new AccesFamilleError('Aucun élève inscrit cette année n\'a ce numéro sur sa fiche parent', 404);
  const code = genererCode();
  const expires_at = new Date(Date.now() + CODE_DUREE_MS);
  await prisma.codeConnexionFamille.create({
    data: { etablissement_id, telephone, origine: 'secretariat', code_hash: hacherCode(code, etablissement_id, telephone), expires_at, cree_par },
  });
  return { code, telephone, expires_at, enfants: enfants.map(e => `${e.prenom_fr} ${e.nom_fr}`) };
}

// ─── Vérification du code → session ─────────────────────────────────────────

export interface SessionOuverte {
  compte: { id: string; etablissement_id: string; telephone: string; langue: string };
  session_id: string;
  refresh: string;
}

export async function verifierCode(ecole: string, telephoneSaisi: string, codeSaisi: string, appareil?: string): Promise<SessionOuverte> {
  const invalide = new AccesFamilleError('Code incorrect ou expiré. Demandez un nouveau code.', 401);
  const etab = await ecoleParCode(ecole);
  const telephone = normaliserTelephone(telephoneSaisi);
  const code = codeSaisi.replace(/\s/g, '');
  if (!etab || !telephone || !/^\d{6}$/.test(code)) throw invalide;

  return horsIsolation(async () => {
    // Plusieurs codes peuvent être valides en même temps (fiche QR de 30 jours + code du secrétariat).
    const candidats = await prisma.codeConnexionFamille.findMany({
      where: { etablissement_id: etab.id, telephone, utilise_at: null, expires_at: { gt: new Date() }, tentatives: { lt: CODE_ESSAIS_MAX } },
      orderBy: { created_at: 'desc' }, take: 5,
    });
    if (candidats.length === 0) throw invalide;
    // L'essai est compté AVANT la comparaison, sur TOUS les codes en cours : 5 essais au plus au
    // total pour ce numéro, même en parallèle.
    const { count } = await prisma.codeConnexionFamille.updateMany({
      where: { id: { in: candidats.map(c => c.id) }, tentatives: { lt: CODE_ESSAIS_MAX }, utilise_at: null },
      data: { tentatives: { increment: 1 } },
    });
    const hash = hacherCode(code, etab.id, telephone);
    const bon = candidats.find(c => egal(c.code_hash, hash));
    if (count === 0 || !bon) throw invalide;
    const { count: consomme } = await prisma.codeConnexionFamille.updateMany({
      where: { id: bon.id, utilise_at: null },
      data: { utilise_at: new Date() },
    });
    if (consomme === 0) throw invalide;

    if ((await enfantsDuNumero(etab.id, telephone)).length === 0) {
      throw new AccesFamilleError('Ce numéro n\'est plus rattaché à un élève inscrit. Contactez l\'école.', 403);
    }
    const compte = await prisma.compteFamille.upsert({
      where: { etablissement_id_telephone: { etablissement_id: etab.id, telephone } },
      create: { etablissement_id: etab.id, telephone, derniere_connexion: new Date() },
      update: { derniere_connexion: new Date() },
    });
    if (!compte.actif) throw new AccesFamilleError('L\'accès de ce numéro a été désactivé par l\'école.', 403);
    const { session_id, refresh } = await ouvrirSession(compte.id, etab.id, appareil);
    return { compte: { id: compte.id, etablissement_id: etab.id, telephone, langue: compte.langue }, session_id, refresh };
  });
}

async function ouvrirSession(compte_famille_id: string, etablissement_id: string, appareil?: string) {
  const refresh = crypto.randomBytes(32).toString('base64url');
  const s = await prisma.sessionFamille.create({
    data: {
      etablissement_id, compte_famille_id, refresh_hash: hacherJeton(refresh),
      appareil: appareil?.slice(0, 120) || null,
      expires_at: new Date(Date.now() + SESSION_DUREE_MS),
    },
  });
  return { session_id: s.id, refresh };
}

// Renouvellement (jeton d'accès expiré) : le jeton de renouvellement est remplacé à chaque usage et la
// session prolongée (180 jours glissants). Refusé si la session est révoquée ou expirée, le compte
// désactivé ou l'école suspendue.
export async function renouvelerSession(refresh: string): Promise<SessionOuverte> {
  return horsIsolation(async () => {
    const s = await prisma.sessionFamille.findUnique({
      where: { refresh_hash: hacherJeton(refresh) },
      include: { compte: true, etablissement: { select: { actif: true } } },
    });
    if (!s || s.revoked_at || s.expires_at < new Date() || !s.compte.actif || !s.etablissement.actif) {
      throw new AccesFamilleError('Session expirée. Reconnectez-vous.', 401);
    }
    const nouveau = crypto.randomBytes(32).toString('base64url');
    const { count } = await prisma.sessionFamille.updateMany({
      where: { id: s.id, refresh_hash: s.refresh_hash, revoked_at: null },
      data: { refresh_hash: hacherJeton(nouveau), expires_at: new Date(Date.now() + SESSION_DUREE_MS), derniere_activite: new Date() },
    });
    if (count === 0) throw new AccesFamilleError('Session expirée. Reconnectez-vous.', 401);
    return {
      compte: { id: s.compte.id, etablissement_id: s.etablissement_id, telephone: s.compte.telephone, langue: s.compte.langue },
      session_id: s.id,
      refresh: nouveau,
    };
  });
}

export async function fermerSessionParRefresh(refresh: string): Promise<void> {
  await horsIsolation(() => prisma.sessionFamille.updateMany({
    where: { refresh_hash: hacherJeton(refresh), revoked_at: null },
    data: { revoked_at: new Date() },
  }));
}

// ─── État de session (lu à chaque requête de l'espace famille) ─────────────

interface EtatSessionFamille { valide: boolean }
const CACHE_MS = 15_000;
const cacheEtat = new Map<string, { etat: EtatSessionFamille; exp: number }>();

export async function etatSessionFamille(session_id: string): Promise<EtatSessionFamille> {
  const hit = cacheEtat.get(session_id);
  if (hit && hit.exp > Date.now()) return hit.etat;
  const s = await horsIsolation(() => prisma.sessionFamille.findUnique({
    where: { id: session_id },
    select: { revoked_at: true, expires_at: true, compte: { select: { actif: true } }, etablissement: { select: { actif: true } } },
  }));
  const etat = { valide: !!s && !s.revoked_at && s.expires_at > new Date() && s.compte.actif && s.etablissement.actif };
  cacheEtat.set(session_id, { etat, exp: Date.now() + CACHE_MS });
  return etat;
}

export function invaliderEtatSessionFamille(session_id?: string): void {
  if (session_id) cacheEtat.delete(session_id); else cacheEtat.clear();
}

// ─── Gestion des appareils ──────────────────────────────────────────────────

export async function revoquerSession(etablissement_id: string, session_id: string, compte_famille_id?: string): Promise<boolean> {
  const { count } = await prisma.sessionFamille.updateMany({
    where: { id: session_id, etablissement_id, ...(compte_famille_id ? { compte_famille_id } : {}), revoked_at: null },
    data: { revoked_at: new Date() },
  });
  invaliderEtatSessionFamille(session_id);
  return count > 0;
}

export async function sessionsDuCompte(compte_famille_id: string) {
  return prisma.sessionFamille.findMany({
    where: { compte_famille_id, revoked_at: null, expires_at: { gt: new Date() } },
    select: { id: true, appareil: true, created_at: true, derniere_activite: true },
    orderBy: { derniere_activite: 'desc' },
  });
}
