import crypto from 'node:crypto';

// ─── Collecteur des mesures d'usage (en mémoire) ────────────────────────────────
// Chaque réponse de l'API est comptée ici, sans aucune écriture en base : l'horloge des mesures vide
// le collecteur chaque minute (modules/mesures/horloge.ts). On ne garde que des COMPTEURS agrégés par
// (école, heure, profil, méthode, modèle de route) : ni contenu, ni paramètre, ni adresse réelle.
// Conception : docs/superpowers/specs/2026-11-30-administration-plateforme-design.md

/** Bornes hautes (ms) des seaux de durée ; au-delà de la dernière : seau `d_plus`. */
export const SEAUX_MS = [100, 300, 1000, 3000] as const;

export interface Compteurs {
  nb: number; nb_4xx: number; nb_5xx: number;
  duree_totale_ms: number; duree_max_ms: number;
  seaux: [number, number, number, number, number];
  octets: number;
}

export interface LigneUsage extends Compteurs {
  etablissement_id: string;
  heure: string;   // 'YYYY-MM-DD HH:00:00' (UTC)
  jour: string;    // 'YYYY-MM-DD' (UTC)
  profil: string;
  methode: string;
  route: string;
  module: string;
}

export interface LigneActivite { etablissement_id: string; jour: string; profil: string; acteur: string }

export interface Observation {
  etablissement_id: string;   // '' sans école
  profil: string;
  methode: string;
  route: string | undefined;  // modèle de route Fastify (routeOptions.url) ; absent → 404
  statut: number;
  duree_ms: number;
  octets?: number;
  acteur?: string;            // empreinte (voir empreinteActeur), si la personne est identifiée
  maintenant?: Date;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const jourUtc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const heureUtc = (d: Date) => `${jourUtc(d)} ${pad(d.getUTCHours())}:00:00`;

export const ROUTE_INCONNUE = '(inconnue)';

/** Module = premier segment après /api/v1/ ; hors API → '(hors-api)'. */
export function moduleDeRoute(route: string): string {
  if (route === ROUTE_INCONNUE) return ROUTE_INCONNUE;
  const m = /^\/api\/v1\/([^/?]+)/.exec(route);
  return m ? m[1] : '(hors-api)';
}

export function seau(duree_ms: number): number {
  const i = SEAUX_MS.findIndex(b => duree_ms < b);
  return i === -1 ? SEAUX_MS.length : i;
}

/**
 * Empreinte non réversible d'un compte (HMAC-SHA256 tronqué) : permet de compter les personnes
 * distinctes sans pouvoir dire lesquelles. `type` sépare les espaces (u = personnel, f = famille, e = élève).
 */
export function empreinteActeur(secret: string, type: 'u' | 'f' | 'e', id: string): string {
  return crypto.createHmac('sha256', secret).update(`${type}:${id}`).digest('hex').slice(0, 16);
}

const compteursVides = (): Compteurs => ({
  nb: 0, nb_4xx: 0, nb_5xx: 0, duree_totale_ms: 0, duree_max_ms: 0, seaux: [0, 0, 0, 0, 0], octets: 0,
});

export class CollecteurMesures {
  private usage = new Map<string, LigneUsage>();
  private activiteEnAttente = new Map<string, LigneActivite>();
  // Personnes déjà notées aujourd'hui : une seule ligne ActiviteJour par personne et par jour, même
  // après 500 requêtes. Remis à zéro au changement de jour.
  private vusDuJour = new Set<string>();
  private jourVus = '';

  enregistrer(o: Observation): void {
    const maintenant = o.maintenant ?? new Date();
    const route = o.route || ROUTE_INCONNUE;
    const heure = heureUtc(maintenant);
    const jour = jourUtc(maintenant);
    const cle = [o.etablissement_id, heure, o.profil, o.methode, route].join('\u0000');
    let l = this.usage.get(cle);
    if (!l) {
      l = { etablissement_id: o.etablissement_id, heure, jour, profil: o.profil, methode: o.methode, route, module: moduleDeRoute(route), ...compteursVides() };
      this.usage.set(cle, l);
    }
    const duree = Math.max(0, Math.round(o.duree_ms));
    l.nb += 1;
    if (o.statut >= 500) l.nb_5xx += 1;
    else if (o.statut >= 400) l.nb_4xx += 1;
    l.duree_totale_ms += duree;
    if (duree > l.duree_max_ms) l.duree_max_ms = duree;
    l.seaux[seau(duree)] += 1;
    if (o.octets && Number.isFinite(o.octets) && o.octets > 0) l.octets += o.octets;

    if (o.acteur) {
      if (jour !== this.jourVus) { this.vusDuJour.clear(); this.jourVus = jour; }
      const cleA = [o.etablissement_id, jour, o.profil, o.acteur].join('\u0000');
      if (!this.vusDuJour.has(cleA)) {
        this.vusDuJour.add(cleA);
        this.activiteEnAttente.set(cleA, { etablissement_id: o.etablissement_id, jour, profil: o.profil, acteur: o.acteur });
      }
    }
  }

  /** Rend tout ce qui a été compté depuis le dernier vidage et repart de zéro. */
  vider(): { usage: LigneUsage[]; activite: LigneActivite[] } {
    const usage = [...this.usage.values()];
    const activite = [...this.activiteEnAttente.values()];
    this.usage = new Map();
    this.activiteEnAttente = new Map();
    return { usage, activite };
  }

  /** Remet dans le collecteur un lot qui n'a pas pu être écrit (base indisponible). */
  restituer(lot: { usage: LigneUsage[]; activite: LigneActivite[] }): void {
    for (const r of lot.usage) {
      const cle = [r.etablissement_id, r.heure, r.profil, r.methode, r.route].join('\u0000');
      const l = this.usage.get(cle);
      if (!l) { this.usage.set(cle, { ...r, seaux: [...r.seaux] as Compteurs['seaux'] }); continue; }
      l.nb += r.nb; l.nb_4xx += r.nb_4xx; l.nb_5xx += r.nb_5xx;
      l.duree_totale_ms += r.duree_totale_ms; l.duree_max_ms = Math.max(l.duree_max_ms, r.duree_max_ms);
      r.seaux.forEach((v, i) => { l.seaux[i] += v; });
      l.octets += r.octets;
    }
    for (const a of lot.activite) this.activiteEnAttente.set([a.etablissement_id, a.jour, a.profil, a.acteur].join('\u0000'), a);
  }

  /** Nombre de lignes en attente (garde-fou mémoire). */
  get taille(): number { return this.usage.size + this.activiteEnAttente.size; }
}

/** Collecteur du processus (le hook onResponse y écrit, l'horloge le vide). */
export const collecteur = new CollecteurMesures();
