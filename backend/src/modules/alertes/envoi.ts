import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { NomModele } from '../whatsapp/modeles';
import { ConfigWhatsAppPlateforme, configDepuisEnv, envoyerModele } from '../whatsapp/whatsapp.service';
import { Contenu, LangueAlerte } from './textes';

// Socle commun des alertes : réglages de l'école, destinataires (numéros des fiches parents),
// coupures décidées par les parents, journal anti-doublon, envoi.

// Type d'alerte (journal) → catégorie que le parent peut couper.
export const CATEGORIE = {
  absences: 'absences',
  notes: 'notes',
  paiement: 'paiements',
  rappel: 'paiements',
  bulletin: 'bulletins',
} as const;
export type TypeAlerte = keyof typeof CATEGORIE;
export type Categorie = (typeof CATEGORIE)[TypeAlerte];
export const CATEGORIES: Categorie[] = ['absences', 'notes', 'paiements', 'bulletins'];

// ─── Réglages ───────────────────────────────────────────────────────────────

export const REGLAGES_DEFAUT = {
  actif: false,
  accord_atteste_le: null as Date | null,
  accord_atteste_par: null as string | null,
  absences_mode: 'soir',
  absences_heure: '17:00',
  notes_actif: true,
  notes_jour: 5,
  notes_heure: '18:00',
  paiement_recu_actif: true,
  rappel_actif: true,
  rappel_jour: 10,
  rappel_heure: '09:00',
  bulletin_actif: true,
  contenu: 'detail',
};
export type ReglagesAlertes = typeof REGLAGES_DEFAUT;

export async function reglagesAlertes(etablissement_id: string): Promise<ReglagesAlertes> {
  const c = await prisma.configAlertes.findUnique({ where: { etablissement_id } });
  if (!c) return { ...REGLAGES_DEFAUT };
  const { id: _i, etablissement_id: _e, updated_by: _u, created_at: _c, updated_at: _m, ...r } = c;
  return r;
}

// Les alertes ne partent que si l'école les a activées ET a attesté l'accord des parents.
export function alertesOuvertes(r: Pick<ReglagesAlertes, 'actif' | 'accord_atteste_le'>): boolean {
  return r.actif && !!r.accord_atteste_le;
}

// ─── Destinataires ──────────────────────────────────────────────────────────

export interface EleveAlerte { id: string; prenom_fr: string; nom_fr: string; sexe: string; telephones: string[] }

// Élèves actifs inscrits (inscription active, année active) de l'école, avec les numéros lisibles
// de leurs parents. `ids` restreint aux élèves donnés.
export async function elevesAvecNumeros(etablissement_id: string, ids?: string[]): Promise<Map<string, EleveAlerte>> {
  const annee = await prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } });
  if (!annee) return new Map();
  const eleves = await prisma.eleve.findMany({
    where: {
      etablissement_id, actif: true,
      ...(ids ? { id: { in: ids } } : {}),
      inscriptions: { some: { annee_scolaire_id: annee.id, statut: 'actif' } },
    },
    select: { id: true, prenom_fr: true, nom_fr: true, sexe: true, parents: { select: { telephone_norm: true } } },
    // Ordre stable des enfants dans un message (sinon il dépend du plan d'exécution de la base).
    orderBy: [{ prenom_fr: 'asc' }, { nom_fr: 'asc' }, { id: 'asc' }],
  });
  return new Map(eleves.map(e => [e.id, {
    id: e.id, prenom_fr: e.prenom_fr, nom_fr: e.nom_fr, sexe: e.sexe,
    telephones: [...new Set(e.parents.map(p => p.telephone_norm).filter((t): t is string => !!t))],
  }]));
}

// Regroupe par numéro : un parent de plusieurs enfants concernés reçoit UN message.
export function parNumero<T extends { telephones: string[] }>(eleves: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const e of eleves) {
    for (const t of e.telephones) m.set(t, [...(m.get(t) ?? []), e]);
  }
  return m;
}

// ─── Coupures (préférences des parents, STOP) ───────────────────────────────

export async function coupures(etablissement_id: string, telephones: string[]): Promise<Map<string, Set<string>>> {
  const m = new Map<string, Set<string>>();
  if (telephones.length === 0) return m;
  const lignes = await prisma.preferenceAlerte.findMany({ where: { etablissement_id, telephone: { in: telephones } }, select: { telephone: true, type: true } });
  for (const l of lignes) m.set(l.telephone, (m.get(l.telephone) ?? new Set()).add(l.type));
  return m;
}

export function estCoupe(types: Set<string> | undefined, categorie: Categorie): boolean {
  return !!types && (types.has('tout') || types.has(categorie));
}

async function languesDesNumeros(etablissement_id: string, telephones: string[]): Promise<Map<string, LangueAlerte>> {
  const comptes = telephones.length === 0 ? [] : await prisma.compteFamille.findMany({
    where: { etablissement_id, telephone: { in: telephones } }, select: { telephone: true, langue: true },
  });
  return new Map(comptes.map(c => [c.telephone, c.langue === 'ar' ? 'ar' : 'fr']));
}

// ─── Envoi ──────────────────────────────────────────────────────────────────

export interface MessageAlerte {
  telephone: string;
  // Corps du modèle selon la langue du destinataire (variables {{1}}, {{2}}…).
  corps: (langue: LangueAlerte) => string[];
}

export interface Bilan { envoyes: number; deja_envoyes: number; coupes: number; echecs: number }
export const bilanVide = (): Bilan => ({ envoyes: 0, deja_envoyes: 0, coupes: 0, echecs: 0 });

export interface OptionsDiffusion {
  whatsapp?: ConfigWhatsAppPlateforme;
  pauseMs?: number; // débit : 10 messages par seconde au plus pour une école
}

// Envoie une alerte à chaque numéro : coupures du parent respectées, puis journal (l'insertion
// échoue si la même alerte est déjà partie → rien n'est envoyé), puis envoi WhatsApp.
export async function diffuser(
  etablissement_id: string, type: TypeAlerte, cle: string, modele: NomModele, messages: MessageAlerte[], o: OptionsDiffusion = {},
): Promise<Bilan> {
  const bilan = bilanVide();
  if (messages.length === 0) return bilan;
  const tels = messages.map(m => m.telephone);
  const [coupes, langues] = await Promise.all([coupures(etablissement_id, tels), languesDesNumeros(etablissement_id, tels)]);
  const cfg = o.whatsapp ?? configDepuisEnv();
  const pause = o.pauseMs ?? 100;

  for (const m of messages) {
    if (estCoupe(coupes.get(m.telephone), CATEGORIE[type])) { bilan.coupes++; continue; }
    let journal: { id: string };
    try {
      journal = await prisma.envoiAlerte.create({ data: { etablissement_id, telephone: m.telephone, type, cle }, select: { id: true } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') { bilan.deja_envoyes++; continue; }
      throw e;
    }
    const langue = langues.get(m.telephone) ?? 'fr';
    const r = await envoyerModele({ etablissement_id, telephone: m.telephone, modele, langue, corps: m.corps(langue), type_alerte: CATEGORIE[type] }, cfg);
    await prisma.envoiAlerte.update({ where: { id: journal.id }, data: { message_whatsapp_id: r.id } });
    if (r.statut === 'envoye') bilan.envoyes++; else bilan.echecs++;
    if (pause > 0) await new Promise(res => setTimeout(res, pause));
  }
  return bilan;
}

export function contenuDe(r: Pick<ReglagesAlertes, 'contenu'>): Contenu {
  return r.contenu === 'avis' ? 'avis' : 'detail';
}
