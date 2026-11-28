import { z } from 'zod';
import prisma, { horsIsolation } from '../../config/database';
import { normaliserTelephone } from '../../utils/telephone';
import { heureValide } from './echeances';
import { CATEGORIES, Categorie, ReglagesAlertes, alertesOuvertes, reglagesAlertes } from './envoi';

export class AlertesError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

// ─── Réglages de l'école ────────────────────────────────────────────────────

const heure = z.string().refine(heureValide, 'Heure invalide (HH:MM)');

export const reglagesSchema = z.object({
  actif: z.boolean(),
  attester: z.boolean().optional(),   // coche « J'atteste que les parents ont accepté… »
  absences_mode: z.enum(['off', 'soir', 'immediat']),
  absences_heure: heure,
  notes_actif: z.boolean(),
  notes_jour: z.number().int().min(0).max(6),
  notes_heure: heure,
  paiement_recu_actif: z.boolean(),
  rappel_actif: z.boolean(),
  rappel_jour: z.number().int().min(1).max(28),
  rappel_heure: heure,
  bulletin_actif: z.boolean(),
  contenu: z.enum(['detail', 'avis']),
});
export type SaisieReglages = z.infer<typeof reglagesSchema>;

export async function enregistrerReglages(etablissement_id: string, s: SaisieReglages, acteur: string): Promise<{ reglages: ReglagesAlertes; attestation: 'donnee' | 'retiree' | null }> {
  const avant = await reglagesAlertes(etablissement_id);
  let accord_atteste_le = avant.accord_atteste_le;
  let accord_atteste_par = avant.accord_atteste_par;
  let attestation: 'donnee' | 'retiree' | null = null;
  if (s.attester === true && !accord_atteste_le) { accord_atteste_le = new Date(); accord_atteste_par = acteur; attestation = 'donnee'; }
  if (s.attester === false && accord_atteste_le) { accord_atteste_le = null; accord_atteste_par = null; attestation = 'retiree'; }
  if (s.actif && !accord_atteste_le) {
    throw new AlertesError('Cochez d\'abord l\'attestation : les parents doivent avoir accepté de recevoir des messages de l\'école sur WhatsApp.');
  }
  const { attester: _a, ...champs } = s;
  const data = { ...champs, accord_atteste_le, accord_atteste_par, updated_by: acteur };
  await prisma.configAlertes.upsert({ where: { etablissement_id }, create: { etablissement_id, ...data }, update: data });
  return { reglages: await reglagesAlertes(etablissement_id), attestation };
}

const ENVOIS_NOTES_BULLETINS = false; // lot B1b

// Catégories que l'école envoie réellement (le parent ne peut régler que celles-là).
export function categoriesOuvertes(r: ReglagesAlertes): Record<Categorie, boolean> {
  const ouvert = alertesOuvertes(r);
  return {
    absences: ouvert && r.absences_mode !== 'off',
    // Notes et bulletins : envoyés à partir du lot B1b (on n'annonce pas aux parents ce qui ne part pas).
    notes: ouvert && r.notes_actif && ENVOIS_NOTES_BULLETINS,
    paiements: ouvert && (r.paiement_recu_actif || r.rappel_actif),
    bulletins: ouvert && r.bulletin_actif && ENVOIS_NOTES_BULLETINS,
  };
}

// ─── Préférences d'un parent (espace famille) ───────────────────────────────

export interface PreferencesFamille {
  ecole: Record<Categorie, boolean>;   // ce que l'école envoie
  recues: Record<Categorie, boolean>;  // ce que ce numéro accepte de recevoir
  stop: boolean;                       // le parent a répondu STOP
}

export async function preferencesFamille(etablissement_id: string, telephone: string): Promise<PreferencesFamille> {
  const [r, lignes] = await Promise.all([
    reglagesAlertes(etablissement_id),
    prisma.preferenceAlerte.findMany({ where: { etablissement_id, telephone }, select: { type: true } }),
  ]);
  const coupe = new Set(lignes.map(l => l.type));
  const stop = coupe.has('tout');
  const recues = Object.fromEntries(CATEGORIES.map(c => [c, !stop && !coupe.has(c)])) as Record<Categorie, boolean>;
  return { ecole: categoriesOuvertes(r), recues, stop };
}

export const preferencesSchema = z.object(Object.fromEntries(CATEGORIES.map(c => [c, z.boolean()])) as Record<Categorie, z.ZodBoolean>);

// Enregistre les choix du parent. Toute enregistrement annule un STOP : le parent a choisi ici,
// type par type, ce qu'il veut recevoir.
export async function enregistrerPreferences(etablissement_id: string, telephone: string, recues: Record<Categorie, boolean>): Promise<PreferencesFamille> {
  const coupees = CATEGORIES.filter(c => !recues[c]);
  await prisma.$transaction([
    prisma.preferenceAlerte.deleteMany({ where: { etablissement_id, telephone } }),
    prisma.preferenceAlerte.createMany({ data: coupees.map(type => ({ etablissement_id, telephone, type, source: 'famille' })) }),
  ]);
  return preferencesFamille(etablissement_id, telephone);
}

// ─── STOP reçu sur WhatsApp ─────────────────────────────────────────────────

const MOTS_STOP = new Set(['STOP', 'ARRET', 'ARRÊT', 'توقف']);

export function estStop(texte: string | undefined | null): boolean {
  if (!texte) return false;
  return MOTS_STOP.has(texte.replace(/\s+/g, '').toUpperCase());
}

interface PayloadMessages {
  entry?: { changes?: { value?: {
    metadata?: { phone_number_id?: string };
    messages?: { from?: string; type?: string; text?: { body?: string } }[];
  } }[] }[];
}

export interface StopRecu { telephone: string; phone_number_id: string | null }

export function extraireStops(payload: unknown): StopRecu[] {
  const stops: StopRecu[] = [];
  for (const entry of (payload as PayloadMessages)?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      for (const m of v?.messages ?? []) {
        if (m.type !== 'text' || !estStop(m.text?.body)) continue;
        const telephone = normaliserTelephone(m.from ? `+${m.from.replace(/^\+/, '')}` : null);
        if (telephone) stops.push({ telephone, phone_number_id: v?.metadata?.phone_number_id ?? null });
      }
    }
  }
  return stops;
}

// Numéro d'une école → cette école seulement. Numéro de la plateforme → toutes les écoles qui
// envoient depuis la plateforme (sans numéro propre actif) et où ce numéro est sur une fiche parent.
export async function appliquerStops(stops: StopRecu[]): Promise<number> {
  let n = 0;
  await horsIsolation(async () => {
    for (const s of stops) {
      const ecole = s.phone_number_id
        ? await prisma.configWhatsApp.findFirst({ where: { phone_number_id: s.phone_number_id, actif: true }, select: { etablissement_id: true } })
        : null;
      let etabs: string[];
      if (ecole) etabs = [ecole.etablissement_id];
      else {
        const parents = await prisma.parent.findMany({
          where: { telephone_norm: s.telephone, eleve: { etablissement: { OR: [{ config_whatsapp: null }, { config_whatsapp: { actif: false } }] } } },
          select: { eleve: { select: { etablissement_id: true } } },
        });
        etabs = [...new Set(parents.map(p => p.eleve.etablissement_id))];
      }
      for (const etablissement_id of etabs) {
        await prisma.preferenceAlerte.upsert({
          where: { etablissement_id_telephone_type: { etablissement_id, telephone: s.telephone, type: 'tout' } },
          create: { etablissement_id, telephone: s.telephone, type: 'tout', source: 'stop' },
          update: {},
        });
        n++;
      }
    }
  });
  return n;
}
