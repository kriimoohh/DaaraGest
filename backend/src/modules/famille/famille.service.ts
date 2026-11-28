import crypto from 'crypto';
import prisma, { horsIsolation } from '../../config/database';
import { env } from '../../config/env';
import { normaliserTelephone } from '../../utils/telephone';
import { envoyerModele, ConfigWhatsAppPlateforme, configDepuisEnv } from '../whatsapp/whatsapp.service';

// Espace famille — connexion d'un parent par son numéro + un code à 6 chiffres (WhatsApp ou donné
// par le secrétariat), sessions longues par appareil. Conception :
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

// ─── Demande de code (WhatsApp) ─────────────────────────────────────────────

export type RaisonSansEnvoi = 'ecole' | 'numero' | 'inconnu' | 'quota';

export interface ResultatDemande {
  // Ce que voit le parent : TOUJOURS le même message, qu'on connaisse le numéro ou non.
  envoye: boolean;
  raison?: RaisonSansEnvoi;
  // Envoi WhatsApp lancé en arrière-plan (la réponse ne doit pas être plus lente pour un numéro
  // connu : sinon le délai trahirait les numéros inscrits). Exposé pour les tests.
  envoi?: Promise<unknown>;
}

export async function demanderCode(ecole: string, telephoneSaisi: string, cfg: ConfigWhatsAppPlateforme = configDepuisEnv()): Promise<ResultatDemande> {
  const etab = await ecoleParCode(ecole);
  if (!etab) return { envoye: false, raison: 'ecole' };
  const telephone = normaliserTelephone(telephoneSaisi);
  if (!telephone) return { envoye: false, raison: 'numero' };

  return horsIsolation(async () => {
    const enfants = await enfantsDuNumero(etab.id, telephone);
    if (enfants.length === 0) return { envoye: false, raison: 'inconnu' as const };

    const recents = await prisma.codeConnexionFamille.count({
      where: { etablissement_id: etab.id, telephone, origine: 'whatsapp', created_at: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
    });
    if (recents >= CODES_PAR_HEURE_MAX) return { envoye: false, raison: 'quota' as const };

    const code = genererCode();
    await prisma.codeConnexionFamille.create({
      data: {
        etablissement_id: etab.id, telephone, origine: 'whatsapp',
        code_hash: hacherCode(code, etab.id, telephone),
        expires_at: new Date(Date.now() + CODE_DUREE_MS),
      },
    });
    const compte = await prisma.compteFamille.findUnique({ where: { etablissement_id_telephone: { etablissement_id: etab.id, telephone } }, select: { id: true, langue: true } });
    const envoi = envoyerModele({
      etablissement_id: etab.id, telephone, modele: 'code_connexion', langue: compte?.langue,
      corps: [code], bouton_url: code, compte_famille_id: compte?.id,
    }, cfg).catch(() => undefined);
    return { envoye: true, envoi };
  });
}

// Code donné de vive voix par le secrétariat (parent sans WhatsApp, panne…). Renvoie le code EN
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
    const enCours = await prisma.codeConnexionFamille.findFirst({
      where: { etablissement_id: etab.id, telephone, utilise_at: null, expires_at: { gt: new Date() }, tentatives: { lt: CODE_ESSAIS_MAX } },
      orderBy: { created_at: 'desc' },
    });
    if (!enCours) throw invalide;
    // L'essai est compté AVANT la comparaison : 5 essais au plus, même en parallèle.
    const { count } = await prisma.codeConnexionFamille.updateMany({
      where: { id: enCours.id, tentatives: { lt: CODE_ESSAIS_MAX }, utilise_at: null },
      data: { tentatives: { increment: 1 } },
    });
    if (count === 0 || !egal(enCours.code_hash, hacherCode(code, etab.id, telephone))) throw invalide;
    const { count: consomme } = await prisma.codeConnexionFamille.updateMany({
      where: { id: enCours.id, utilise_at: null },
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
