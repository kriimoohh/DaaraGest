// Règles pures des justifications d'absence (lot B2) : motifs, photo jointe, dates, jours de cours.

export const MOTIFS = ['maladie', 'famille', 'transport', 'autre'] as const;
export type Motif = (typeof MOTIFS)[number];
export const LIBELLE_MOTIF: Record<Motif, string> = {
  maladie: 'Maladie', famille: 'Raison familiale', transport: 'Transport', autre: 'Autre',
};

export const JOURS_RETRO = 30;       // une absence relevée se justifie dans les 30 jours
export const JOURS_AVANCE = 60;      // une absence se prévoit au plus 60 jours à l'avance
export const DUREE_PREVISION_MAX = 30;
export const DEMANDES_PAR_JOUR = 20; // par numéro
export const PHOTO_MAX_OCTETS = 600 * 1024;

export class JustificationError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

const JOUR_MS = 86_400_000;
export const jourUtc = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const iso = (d: Date) => d.toISOString().slice(0, 10);

// Photo envoyée en data URL ; refusée si autre chose qu'une image JPEG/PNG/WebP ou si trop lourde.
export function decoderPhoto(dataUrl: string): { mime: string; donnees: Buffer } {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) throw new JustificationError('Photo invalide (JPEG, PNG ou WebP attendu)');
  const donnees = Buffer.from(m[2], 'base64');
  if (donnees.length === 0) throw new JustificationError('Photo vide');
  if (donnees.length > PHOTO_MAX_OCTETS) throw new JustificationError('Photo trop lourde (600 Ko au plus)');
  return { mime: m[1], donnees };
}

// Absence relevée justifiable : absente ou en retard, non justifiée, des 30 derniers jours.
export function absenceJustifiable(a: { statut: string; justifiee: boolean; date: Date }, maintenant: Date): boolean {
  if (a.justifiee || (a.statut !== 'absent' && a.statut !== 'retard')) return false;
  const ecart = jourUtc(maintenant).getTime() - jourUtc(a.date).getTime();
  return ecart >= 0 && ecart <= JOURS_RETRO * JOUR_MS;
}

// Absence prévue : de aujourd'hui à 60 jours, 30 jours au plus, fin après début.
export function verifierPeriodePrevue(debut: Date, fin: Date, maintenant: Date): void {
  const aujourdhui = jourUtc(maintenant).getTime();
  if (Number.isNaN(debut.getTime()) || Number.isNaN(fin.getTime())) throw new JustificationError('Dates invalides');
  if (fin < debut) throw new JustificationError('La date de fin doit suivre la date de début');
  if (debut.getTime() < aujourdhui) throw new JustificationError('Une absence prévue commence aujourd\'hui ou plus tard ; pour une absence passée, utilisez « Justifier ».');
  if (fin.getTime() > aujourdhui + JOURS_AVANCE * JOUR_MS) throw new JustificationError(`Une absence ne peut pas être signalée plus de ${JOURS_AVANCE} jours à l'avance`);
  if ((fin.getTime() - debut.getTime()) / JOUR_MS + 1 > DUREE_PREVISION_MAX) throw new JustificationError(`Période trop longue (${DUREE_PREVISION_MAX} jours au plus)`);
}

const NOMS_JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

// Jours de cours d'une période : jours travaillés de l'école, hors vacances et fermetures.
export function joursDeCours(debut: Date, fin: Date, joursCours: string[], fermetures: { date_debut: Date; date_fin: Date }[]): Date[] {
  const jours: Date[] = [];
  for (let t = jourUtc(debut).getTime(); t <= jourUtc(fin).getTime(); t += JOUR_MS) {
    const d = new Date(t);
    if (!joursCours.includes(NOMS_JOURS[d.getUTCDay()])) continue;
    if (fermetures.some(f => jourUtc(f.date_debut) <= d && jourUtc(f.date_fin) >= d)) continue;
    jours.push(d);
  }
  return jours;
}

export function motifFiche(motif: Motif, commentaire: string | null): string {
  return [LIBELLE_MOTIF[motif], commentaire?.trim()].filter(Boolean).join(' — ').slice(0, 500);
}
