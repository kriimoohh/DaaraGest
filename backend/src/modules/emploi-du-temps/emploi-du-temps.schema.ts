import { z } from 'zod';

const heureRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const TOUS_LES_JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'] as const;

// Chaque message nomme son champ : c'est lui que l'utilisateur lit.
const requis = (champ: string) => z.string({ required_error: `${champ} : champ obligatoire` });

export const creneauSchema = z.object({
  annee_scolaire_id: requis('Année scolaire').uuid('Année scolaire : choix invalide'),
  classe_id: requis('Classe').uuid('Classe : choix invalide'),
  matiere_id: requis('Matière').uuid('Matière : choix invalide'),
  personnel_id: requis('Professeur').uuid('Professeur : choix invalide'),
  // Validation contre les jours actifs de l'établissement se fait dans le service
  jour: z.enum(TOUS_LES_JOURS, { errorMap: () => ({ message: 'Jour : choix invalide' }) }),
  heure_debut: requis('Heure de début').regex(heureRegex, 'Heure de début : format HH:MM attendu'),
  heure_fin: requis('Heure de fin').regex(heureRegex, 'Heure de fin : format HH:MM attendu'),
  salle: z.string().max(100).optional(),
});

export type CreneauInput = z.infer<typeof creneauSchema>;
