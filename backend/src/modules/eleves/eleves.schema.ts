import { z } from 'zod';
import { photoUrlSchema } from '../../utils/photoUrl';

// Le formulaire et les données historiques portent des liens accentués ou capitalisés (« Père »,
// « mère », « Tutrice ») : on les ramène aux trois valeurs canoniques.
export function normaliserLien(lien: string): string {
  const s = lien.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  if (s === 'pere') return 'pere';
  if (s === 'mere') return 'mere';
  if (s.startsWith('tut')) return 'tuteur';
  return lien;
}

// Jour réel, passé, et postérieur à 1950 (année mal tapée). null si la date convient.
export function erreurDateNaissance(v: string, aujourdhui = new Date()): string | null {
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v || v < '1950-01-01') return 'Date de naissance invalide';
  return v > aujourdhui.toISOString().slice(0, 10) ? 'La date de naissance ne peut pas être dans le futur' : null;
}

// Champ facultatif : null (valeur en base) et chaîne vide valent « absent ».
const facultatif = <T extends z.ZodTypeAny>(s: T) =>
  z.preprocess(v => (v === null || v === '' ? undefined : v), s.optional());

export const parentSchema = z.object({
  nom_fr: z.string().trim().min(1),
  lien: z.preprocess(v => (typeof v === 'string' ? normaliserLien(v) : v), z.enum(['pere', 'mere', 'tuteur'])),
  // Vide autorisé : des fiches importées n'ont pas de numéro, et on doit pouvoir les renvoyer telles quelles.
  telephone: z.string().trim().default(''),
  email: facultatif(z.string().email()),
  adresse: facultatif(z.string()),
});

const eleveBaseSchema = z.object({
  matricule: z.string().optional(),
  nom_fr: z.string().min(1),
  prenom_fr: z.string().min(1),
  // Obligatoire (colonne non nulle, imprimée sur les bulletins) : messages lisibles plutôt que « Required ».
  date_naissance: z
    .string({ required_error: 'La date de naissance est requise' })
    .min(1, 'La date de naissance est requise')
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date de naissance invalide (format AAAA-MM-JJ)')
    .superRefine((v, ctx) => { const message = erreurDateNaissance(v); if (message) ctx.addIssue({ code: 'custom', message }); }),
  lieu_naissance: z.string().optional(),
  sexe: z.enum(['M', 'F']),
  photo_url: photoUrlSchema,
  // Absent = ne pas toucher aux parents ; tableau (même vide) = remplacer la liste.
  parents: z.array(parentSchema).max(4).optional(),
  // Ancien contrat du formulaire (un seul parent, objet) : accepté et converti en `parents`.
  parent: parentSchema.optional(),
});

export const eleveSchema = eleveBaseSchema.transform(({ parent, parents, ...reste }) => ({
  ...reste,
  parents: parents ?? (parent ? [parent] : undefined),
}));

export const inscriptionSchema = z.object({
  annee_scolaire_id: z.string().uuid(),
  classe_fr_id: z.string().optional().transform(v => (v && v.length > 0) ? v : undefined),
  classe_ar_id: z.string().optional().transform(v => (v && v.length > 0) ? v : undefined),
  // Rattachements génériques par filière (dont l'anglais). Complète/remplace les
  // deux champs FR/AR ci-dessus : chaque entrée { filiere_code, classe_id } crée
  // la ligne de jointure ; FR/AR alimentent en plus la colonne dédiée (rétro-compat).
  classes: z.array(z.object({
    filiere_code: z.enum(['FR', 'AR', 'EN']),
    classe_id: z.string().uuid(),
  })).optional(),
});

// Transfert d'un élève d'une classe à l'autre EN COURS D'ANNÉE, pour une seule
// filière à la fois (l'autre filière reste inchangée). Met à jour l'inscription
// de l'année plutôt que d'en créer une nouvelle (évite les doublons).
export const transfertSchema = z.object({
  annee_scolaire_id: z.string().uuid(),
  filiere: z.enum(['FR', 'AR', 'EN']),
  nouvelle_classe_id: z.string().uuid(),
});

export type EleveInput = z.infer<typeof eleveSchema>;
export type InscriptionInput = z.infer<typeof inscriptionSchema>;
export type TransfertInput = z.infer<typeof transfertSchema>;
