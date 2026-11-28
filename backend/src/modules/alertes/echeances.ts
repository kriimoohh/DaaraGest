// Échéances des alertes programmées et clés du journal. Fonctions pures, heures en UTC (= Dakar).

export const FENETRE_RATTRAPAGE_MS = 3 * 60 * 60 * 1000;

export type TypeProgramme = 'absences' | 'notes' | 'rappel';

export interface ReglagesProgrammes {
  absences_mode: string;
  absences_heure: string;
  notes_actif: boolean;
  notes_jour: number;
  notes_heure: string;
  rappel_actif: boolean;
  rappel_jour: number;
  rappel_heure: string;
}

export interface Echeance { type: TypeProgramme; prevue: Date; cle: string }

export function cleJour(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function cleMois(d: Date): string {
  return d.toISOString().slice(0, 7);
}

// Semaine ISO 8601 (lundi = premier jour ; la semaine 1 contient le premier jeudi de l'année).
export function cleSemaine(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const jour = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - jour);
  const debutAnnee = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const semaine = Math.ceil(((t.getTime() - debutAnnee.getTime()) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(semaine).padStart(2, '0')}`;
}

export function heureValide(h: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(h);
}

function aLHeure(jour: Date, heure: string): Date {
  const [h, m] = heure.split(':').map(Number);
  return new Date(Date.UTC(jour.getUTCFullYear(), jour.getUTCMonth(), jour.getUTCDate(), h, m));
}

// Échéances dont l'heure est passée depuis moins de 3 h. On regarde aujourd'hui ET hier, pour
// qu'une échéance à 23 h puisse être rattrapée juste après minuit. Au-delà de 3 h, abandon.
export function echeancesDues(c: ReglagesProgrammes, maintenant: Date): Echeance[] {
  const dues: Echeance[] = [];
  const aujourdhui = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate()));
  for (const decalage of [0, -1]) {
    const jour = new Date(aujourdhui.getTime() + decalage * 86_400_000);
    const candidats: Echeance[] = [];
    if (c.absences_mode === 'soir' && heureValide(c.absences_heure)) {
      candidats.push({ type: 'absences', prevue: aLHeure(jour, c.absences_heure), cle: cleJour(jour) });
    }
    if (c.notes_actif && jour.getUTCDay() === c.notes_jour && heureValide(c.notes_heure)) {
      candidats.push({ type: 'notes', prevue: aLHeure(jour, c.notes_heure), cle: cleSemaine(jour) });
    }
    if (c.rappel_actif && jour.getUTCDate() === c.rappel_jour && heureValide(c.rappel_heure)) {
      candidats.push({ type: 'rappel', prevue: aLHeure(jour, c.rappel_heure), cle: cleMois(jour) });
    }
    for (const e of candidats) {
      const ecart = maintenant.getTime() - e.prevue.getTime();
      if (ecart >= 0 && ecart < FENETRE_RATTRAPAGE_MS) dues.push(e);
    }
  }
  return dues;
}
