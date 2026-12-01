// Outils purs du tableau de bord « Usage » de la plateforme (testés à part).

export const PERIODES = [7, 30, 90] as const;
export type Periode = (typeof PERIODES)[number];
export const CATEGORIES = ['personnel', 'famille', 'eleve'] as const;
export type Categorie = (typeof CATEGORIES)[number];

export const COULEUR_CATEGORIE: Record<Categorie, string> = {
  personnel: 'var(--serie-personnel)',
  famille: 'var(--serie-famille)',
  eleve: 'var(--serie-eleve-cat)',
};

export interface ActifsCategorie { categorie: Categorie; jour: number; j7: number; j7_prec: number; j30: number; j30_prec: number }
export interface Apercu {
  periode: Periode;
  collecte_depuis: string | null;
  ecoles: { total: number; actives_7j: number };
  actifs: ActifsCategorie[];
  famille: { comptes: number; eleves: number; actives_30j: number };
  serie_actifs: { jour: string; categorie: Categorie; actifs: number }[];
  serie_requetes: { jour: string; nb: number; nb_5xx: number }[];
}
export interface Fonctionnalites {
  periode: Periode;
  categorie: Categorie | null;
  modules: { module: string; nb: number; nb_5xx: number; ecoles: number; jours_ecole: number }[];
  ecoles: { id: string; nom_fr: string; code: string }[];
  matrice: { etablissement_id: string; module: string; nb: number; jours: number }[];
  pages: { page: string; nb: number; ecoles: number }[];
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoUtc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Les `jours` derniers jours (UTC), du plus ancien à aujourd'hui inclus — comme la fenêtre du serveur. */
export function joursPeriode(jours: number, maintenant = new Date()): string[] {
  const fin = Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate());
  return Array.from({ length: jours }, (_, i) => isoUtc(new Date(fin - (jours - 1 - i) * 86_400_000)));
}

/** Valeur de chaque jour de la période (0 pour un jour sans donnée). */
export function remplir<T extends { jour: string }>(jours: string[], lignes: T[], valeur: (l: T) => number): number[] {
  const parJour = new Map<string, number>();
  for (const l of lignes) parJour.set(l.jour, (parJour.get(l.jour) ?? 0) + valeur(l));
  return jours.map(j => parJour.get(j) ?? 0);
}

export type Tendance = { sens: 'hausse' | 'baisse' | 'stable' | 'nouveau' | 'aucune'; p: number };

/** Évolution par rapport à la période précédente, arrondie au pour cent. */
export function tendance(actuel: number, precedent: number): Tendance {
  if (precedent === 0) return actuel > 0 ? { sens: 'nouveau', p: 0 } : { sens: 'aucune', p: 0 };
  const p = Math.round(((actuel - precedent) / precedent) * 100);
  if (p === 0) return { sens: 'stable', p: 0 };
  return { sens: p > 0 ? 'hausse' : 'baisse', p: Math.abs(p) };
}

/** Clé de libellé d'un module de l'API (`emploi-du-temps` → `emploi_du_temps`). */
export const cleModule = (m: string) => m.replace(/[^a-z0-9]+/gi, '_');

/** Clé de libellé d'une page du front (`/famille/connexion` → `famille_connexion`, `/` → `racine`). */
export const clePage = (page: string) => page.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '_') || 'racine';

/** Nombre de jours de la période réellement couverts par la collecte (null si toute la période l'est). */
export function joursCouverts(collecteDepuis: string | null, jours: string[]): number | null {
  if (!collecteDepuis || jours.length === 0) return null;
  if (collecteDepuis <= jours[0]) return null;
  return jours.filter(j => j >= collecteDepuis).length;
}

/** Graduations « rondes » de 0 au maximum (au plus ~4 traits). */
export function graduations(max: number): number[] {
  if (max <= 0) return [0, 1];
  const brut = max / 4;
  const puissance = 10 ** Math.floor(Math.log10(brut));
  const pas = [1, 2, 5, 10].map(m => m * puissance).find(s => s >= brut) ?? brut;
  const haut = Math.ceil(max / pas) * pas;
  return Array.from({ length: Math.round(haut / pas) + 1 }, (_, i) => i * pas);
}

// ─── Performance, capacité, fiche école (phase 2.2) ───────────────────────────

export interface RouteMesuree { methode: string; route: string; module: string; nb: number; nb_5xx: number; duree_moy_ms: number; duree_max_ms: number; p95_seau: number }
export interface Performance {
  periode: Periode; total: number; total_5xx: number;
  lentes: RouteMesuree[]; appelees: RouteMesuree[]; erreurs: RouteMesuree[];
  pdf: { jour: string; nb: number; echecs: number; duree_moy_ms: number }[];
  serveur: { pas: 'hour' | 'day'; points: { t: string; rss_mo: number; tas_mo: number; lag_p99_ms: number; requetes: number }[] };
}
export interface Capacite {
  periode: Periode;
  base: { actuelle: number | null; croissance_jour: number | null; projection_30j: number | null; serie: { jour: string; octets: number }[] };
  tables: { table: string; octets: number }[];
  ecoles: { id: string; nom_fr: string; code: string; photos_octets: number; nb_eleves: number; nb_notes: number; nb_absences: number; nb_notifications: number; nb_messages: number }[];
  notifications: Record<string, number>;
}
export interface FicheEcole {
  ecole: { id: string; nom_fr: string; code: string; actif: boolean };
  periode: Periode;
  derniere_activite: string | null;
  actifs: { profil: string; nb: number }[];
  modules: { module: string; nb: number; jours: number }[];
  taille: { jour: string; photos_octets: number; nb_eleves: number; nb_notes: number; nb_absences: number; nb_notifications: number; nb_messages: number } | null;
  chiffres: { eleves: number; sans_numero: number; comptes_famille: number; codes_fiches: number; admins_bloques: number };
  alertes: { code: string; niveau: 'danger' | 'warning' | 'info'; n?: number }[];
}

/** Libellés des seaux de durée (95ᵉ centile estimé), dans l'ordre du serveur. */
export const SEAUX_P95 = ['< 100 ms', '100–300 ms', '300 ms – 1 s', '1–3 s', '> 3 s'] as const;

export type UniteOctets = 'o' | 'ko' | 'mo' | 'go';
/** Taille lisible : valeur arrondie (1 décimale sous 10) et unité (base 1024). */
export function octets(n: number): { valeur: number; unite: UniteOctets } {
  const unites: UniteOctets[] = ['o', 'ko', 'mo', 'go'];
  let v = Math.max(0, n), i = 0;
  while (v >= 1024 && i < unites.length - 1) { v /= 1024; i++; }
  return { valeur: v < 10 && i > 0 ? Math.round(v * 10) / 10 : Math.round(v), unite: unites[i] };
}
