import prisma from '../../config/database';
import { modulesCachesEcole } from '../modules-ecole/modules.service';

// Agenda d'un élève pour l'espace famille : la semaine (lundi → dimanche) avec, jour par jour,
// les cours de l'emploi du temps de ses classes, les devoirs à rendre ce jour-là et les événements
// du calendrier de l'école marqués « visibles par les familles ». Un jour de vacances ou de
// fermeture n'affiche pas de cours. Un cours annulé ou remplacé ce jour-là (lot D1) porte son
// `changement` : il reste affiché (barré côté famille) pour que le parent comprenne.

export const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'] as const;
const SANS_COURS = new Set(['vacances', 'fermeture']);

export interface ChangementAgenda { type: 'annule' | 'remplace'; remplacant: string | null; salle: string | null; commentaire: string | null }
export interface CoursAgenda { heure_debut: string; heure_fin: string; matiere: string; matiere_ar: string | null; professeur: string | null; salle: string | null; changement: ChangementAgenda | null }
export interface DevoirAgenda { id: string; matiere: string; matiere_ar: string | null; type: string; consigne: string }
export interface EvenementAgenda { id: string; titre: string; type: string; description: string | null; date_debut: string; date_fin: string }
export interface JourAgenda { date: string; jour: string; cours_annules: boolean; cours: CoursAgenda[]; devoirs: DevoirAgenda[]; evenements: EvenementAgenda[] }
export interface Agenda { debut: string; fin: string; precedente: string; suivante: string; jours: JourAgenda[] }

const iso = (d: Date) => d.toISOString().slice(0, 10);

// Lundi (UTC) de la semaine qui contient `d`.
export function lundiDe(d: Date): Date {
  const j = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const decalage = (j.getUTCDay() + 6) % 7; // lundi = 0
  return new Date(j.getTime() - decalage * 86_400_000);
}

export async function agendaEleve(etablissement_id: string, eleve_id: string, reference: Date): Promise<Agenda> {
  const lundi = lundiDe(reference);
  const dimanche = new Date(lundi.getTime() + 6 * 86_400_000);
  const dates = Array.from({ length: 7 }, (_, i) => new Date(lundi.getTime() + i * 86_400_000));

  const inscription = await prisma.inscription.findFirst({
    where: { eleve_id, statut: 'actif', annee_scolaire: { etablissement_id, active: true } },
    select: { annee_scolaire_id: true, classes: { select: { classe_id: true } } },
  });
  const classes = inscription?.classes.map(c => c.classe_id) ?? [];
  // Modules cachés (coupés ou masqués) : pas de cours, de devoirs ni d'évènements correspondants.
  const caches = await modulesCachesEcole(etablissement_id);

  const [config, creneaux, devoirs, evenements] = await Promise.all([
    prisma.configNotes.findUnique({ where: { etablissement_id }, select: { jours_cours: true } }),
    inscription && classes.length && !caches.has('emploi_du_temps') ? prisma.creneau.findMany({
      where: { etablissement_id, annee_scolaire_id: inscription.annee_scolaire_id, classe_id: { in: classes } },
      select: {
        id: true, jour: true, heure_debut: true, heure_fin: true, salle: true,
        matiere: { select: { nom_fr: true, nom_ar: true } },
        personnel: { select: { utilisateur: { select: { nom_fr: true, prenom_fr: true } } } },
      },
      orderBy: [{ heure_debut: 'asc' }],
    }) : [],
    inscription && classes.length && !caches.has('cahier') ? prisma.devoir.findMany({
      where: { etablissement_id, annee_scolaire_id: inscription.annee_scolaire_id, classe_id: { in: classes }, pour_le: { gte: lundi, lte: dimanche } },
      select: { id: true, pour_le: true, type: true, consigne: true, matiere: { select: { nom_fr: true, nom_ar: true } } },
      orderBy: [{ pour_le: 'asc' }],
    }) : [],
    caches.has('calendrier') ? [] : prisma.evenementCalendrier.findMany({
      where: { etablissement_id, visible_familles: true, date_debut: { lte: dimanche }, date_fin: { gte: lundi } },
      select: { id: true, titre_fr: true, type: true, description: true, date_debut: true, date_fin: true },
      orderBy: { date_debut: 'asc' },
    }),
  ]);
  const nom = (u: { prenom_fr: string | null; nom_fr: string } | undefined | null) => (u ? [u.prenom_fr, u.nom_fr].filter(Boolean).join(' ') : null);
  const changements = creneaux.length ? await prisma.changementCours.findMany({
    where: { etablissement_id, creneau_id: { in: creneaux.map(c => c.id) }, date: { gte: lundi, lte: dimanche } },
    select: { creneau_id: true, date: true, type: true, salle: true, commentaire: true, remplacant: { select: { utilisateur: { select: { prenom_fr: true, nom_fr: true } } } } },
  }) : [];
  const changement = (creneau_id: string, d: Date): ChangementAgenda | null => {
    const c = changements.find(x => x.creneau_id === creneau_id && iso(x.date) === iso(d));
    return c ? { type: c.type as ChangementAgenda['type'], remplacant: nom(c.remplacant?.utilisateur), salle: c.salle, commentaire: c.commentaire } : null;
  };
  const joursCours = new Set((config?.jours_cours as string[] | null) ?? ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi']);

  const jours: JourAgenda[] = dates.map(d => {
    const nom = JOURS[d.getUTCDay()];
    const evs = evenements.filter(e => e.date_debut <= d && e.date_fin >= d);
    const cours_annules = evs.some(e => SANS_COURS.has(e.type));
    return {
      date: iso(d),
      jour: nom,
      cours_annules,
      cours: !joursCours.has(nom) || cours_annules ? [] : creneaux.filter(c => c.jour === nom).map(c => ({
        heure_debut: c.heure_debut, heure_fin: c.heure_fin, salle: c.salle,
        matiere: c.matiere.nom_fr, matiere_ar: c.matiere.nom_ar,
        professeur: c.personnel?.utilisateur ? [c.personnel.utilisateur.prenom_fr, c.personnel.utilisateur.nom_fr].filter(Boolean).join(' ') : null,
        changement: changement(c.id, d),
      })),
      devoirs: devoirs.filter(v => iso(v.pour_le) === iso(d)).map(v => ({
        id: v.id, type: v.type, consigne: v.consigne, matiere: v.matiere.nom_fr, matiere_ar: v.matiere.nom_ar,
      })),
      evenements: evs.map(e => ({ id: e.id, titre: e.titre_fr, type: e.type, description: e.description, date_debut: iso(e.date_debut), date_fin: iso(e.date_fin) })),
    };
  });

  return {
    debut: iso(lundi), fin: iso(dimanche),
    precedente: iso(new Date(lundi.getTime() - 7 * 86_400_000)),
    suivante: iso(new Date(lundi.getTime() + 7 * 86_400_000)),
    jours,
  };
}
