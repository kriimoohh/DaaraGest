import { API_BASE } from '../../lib/api';

// Client HTTP de l'espace famille : cookies de session famille (envoyés uniquement à /api/v1/famille),
// un renouvellement automatique sur 401, puis échec « non connecté ».

export class NonConnecteError extends Error {}

let renouvellement: Promise<boolean> | null = null;

function renouveler(): Promise<boolean> {
  renouvellement ??= fetch(`${API_BASE}/api/v1/famille/renouveler`, { method: 'POST', credentials: 'include' })
    .then(r => r.ok)
    .catch(() => false)
    .finally(() => { renouvellement = null; });
  return renouvellement;
}

export async function appelFamille<T>(chemin: string, init: RequestInit = {}, dejaRenouvele = false): Promise<T> {
  const headers: Record<string, string> = init.body != null ? { 'Content-Type': 'application/json' } : {};
  const r = await fetch(`${API_BASE}/api/v1/famille${chemin}`, { ...init, headers, credentials: 'include' });
  if (r.status === 401 && !dejaRenouvele && !chemin.startsWith('/verifier') && !chemin.startsWith('/code')) {
    if (await renouveler()) return appelFamille<T>(chemin, init, true);
    throw new NonConnecteError('Non connecté');
  }
  const corps = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && dejaRenouvele) throw new NonConnecteError('Non connecté');
    throw new Error((corps as { error?: string }).error ?? `Erreur ${r.status}`);
  }
  return corps as T;
}

// Fichier (PDF) de l'espace famille, avec le même renouvellement de session que appelFamille.
export async function fichierFamille(chemin: string, dejaRenouvele = false): Promise<Blob> {
  const r = await fetch(`${API_BASE}/api/v1/famille${chemin}`, { credentials: 'include' });
  if (r.status === 401 && !dejaRenouvele) {
    if (await renouveler()) return fichierFamille(chemin, true);
    throw new NonConnecteError('Non connecté');
  }
  if (!r.ok) {
    const corps = await r.json().catch(() => ({}));
    throw new Error((corps as { error?: string }).error ?? `Erreur ${r.status}`);
  }
  return r.blob();
}

// Client d'un espace (famille ou élève) pour les composants partagés : appel JSON, fichier, et le
// préfixe des routes de l'enfant (`/enfants/:id` côté famille, vide côté élève).
export interface ClientEspace {
  appel: <T>(chemin: string, init?: RequestInit) => Promise<T>;
  fichier: (chemin: string) => Promise<Blob>;
  prefixe: string;
}
export const clientFamille = (eleveId: string | null): ClientEspace => ({ appel: (c, i) => appelFamille(c, i), fichier: c => fichierFamille(c), prefixe: `/enfants/${eleveId}` });

export interface EnfantFamille { id: string; nom_fr: string; prenom_fr: string; matricule: string; sexe: string; classes: string[] }
export interface ProfilFamille {
  etablissement: { nom_fr: string; code: string; logo_url: string | null } | null;
  compte: { telephone: string; langue: string };
  enfants: EnfantFamille[];
}
export interface AppareilFamille { id: string; appareil: string | null; created_at: string; derniere_activite: string; courante: boolean }

export type CategorieAlerte = 'absences' | 'notes' | 'paiements' | 'bulletins' | 'carnet' | 'annonces' | 'messages' | 'rendez_vous' | 'cours' | 'devoirs';
export interface AlertesFamille {
  ecole: Record<CategorieAlerte, boolean>;   // ce que l'école envoie
  recues: Record<CategorieAlerte, boolean>;  // ce que ce numéro accepte
}
