import { z } from 'zod';
import prisma from '../../config/database';
import { heureValide } from './echeances';
import { CATEGORIES, Categorie, ReglagesAlertes, alertesOuvertes, reglagesAlertes } from './envoi';

export class AlertesError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

// ─── Réglages de l'école ────────────────────────────────────────────────────

const heure = z.string().refine(heureValide, 'Heure invalide (HH:MM)');

export const reglagesSchema = z.object({
  actif: z.boolean(),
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

export async function enregistrerReglages(etablissement_id: string, s: SaisieReglages, acteur: string): Promise<ReglagesAlertes> {
  const data = { ...s, updated_by: acteur };
  await prisma.configAlertes.upsert({ where: { etablissement_id }, create: { etablissement_id, ...data }, update: data });
  return reglagesAlertes(etablissement_id);
}

// Catégories que l'école envoie réellement (le parent ne peut régler que celles-là).
export function categoriesOuvertes(r: ReglagesAlertes): Record<Categorie, boolean> {
  const ouvert = alertesOuvertes(r);
  return {
    absences: ouvert && r.absences_mode !== 'off',
    notes: ouvert && r.notes_actif,
    paiements: ouvert && (r.paiement_recu_actif || r.rappel_actif),
    bulletins: ouvert && r.bulletin_actif,
    // Carnet de correspondance : messages de l'école, toujours proposés (indépendants des alertes).
    carnet: true,
    annonces: true,
    messages: true,
    rendez_vous: true,
    cours: true,
    devoirs: true,
  };
}

// ─── Préférences d'un parent (espace famille) ───────────────────────────────

export interface PreferencesFamille {
  ecole: Record<Categorie, boolean>;   // ce que l'école envoie
  recues: Record<Categorie, boolean>;  // ce que ce numéro accepte de recevoir
}

export async function preferencesFamille(etablissement_id: string, telephone: string): Promise<PreferencesFamille> {
  const [r, lignes] = await Promise.all([
    reglagesAlertes(etablissement_id),
    prisma.preferenceAlerte.findMany({ where: { etablissement_id, telephone }, select: { type: true } }),
  ]);
  const coupe = new Set(lignes.map(l => l.type));
  // « tout » : ancienne réponse STOP (WhatsApp) ; elle coupe encore tout jusqu'au prochain choix du parent.
  const recues = Object.fromEntries(CATEGORIES.map(c => [c, !coupe.has('tout') && !coupe.has(c)])) as Record<Categorie, boolean>;
  return { ecole: categoriesOuvertes(r), recues };
}

export const preferencesSchema = z.object(Object.fromEntries(CATEGORIES.map(c => [c, z.boolean()])) as Record<Categorie, z.ZodBoolean>);

// Enregistre les choix du parent, type par type (remplace toute coupure précédente, y compris un ancien STOP).
export async function enregistrerPreferences(etablissement_id: string, telephone: string, recues: Record<Categorie, boolean>): Promise<PreferencesFamille> {
  const coupees = CATEGORIES.filter(c => !recues[c]);
  await prisma.$transaction([
    prisma.preferenceAlerte.deleteMany({ where: { etablissement_id, telephone } }),
    prisma.preferenceAlerte.createMany({ data: coupees.map(type => ({ etablissement_id, telephone, type, source: 'famille' })) }),
  ]);
  return preferencesFamille(etablissement_id, telephone);
}
