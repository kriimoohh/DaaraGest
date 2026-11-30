import { API_BASE } from '../../lib/api';
import { NonConnecteError, type ClientEspace } from '../Famille/api';

// Client HTTP de l'espace élève (lot F) : cookies envoyés uniquement à /api/v1/eleve, renouvellement
// automatique sur 401. `MotDePasseAChangerError` : l'élève doit d'abord choisir son mot de passe.

export class MotDePasseAChangerError extends Error {}

let renouvellement: Promise<boolean> | null = null;
function renouveler(): Promise<boolean> {
  renouvellement ??= fetch(`${API_BASE}/api/v1/eleve/renouveler`, { method: 'POST', credentials: 'include' })
    .then(r => r.ok).catch(() => false).finally(() => { renouvellement = null; });
  return renouvellement;
}

export async function appelEleve<T>(chemin: string, init: RequestInit = {}, dejaRenouvele = false): Promise<T> {
  const headers: Record<string, string> = init.body != null ? { 'Content-Type': 'application/json' } : {};
  const r = await fetch(`${API_BASE}/api/v1/eleve${chemin}`, { ...init, headers, credentials: 'include' });
  if (r.status === 401 && !dejaRenouvele && chemin !== '/connexion') {
    if (await renouveler()) return appelEleve<T>(chemin, init, true);
    throw new NonConnecteError('Non connecté');
  }
  const corps = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && dejaRenouvele) throw new NonConnecteError('Non connecté');
    if (r.status === 403 && (corps as { code?: string }).code === 'MDP_A_CHANGER') throw new MotDePasseAChangerError('mdp');
    throw new ErreurEleve((corps as { error?: string }).error ?? `Erreur ${r.status}`, (corps as { code?: string }).code);
  }
  return corps as T;
}

// Erreur avec un code stable (ACCES_SUSPENDU, NON_OUVERT…) pour afficher le message dans la langue de l'élève.
export class ErreurEleve extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

export async function fichierEleve(chemin: string, dejaRenouvele = false): Promise<Blob> {
  const r = await fetch(`${API_BASE}/api/v1/eleve${chemin}`, { credentials: 'include' });
  if (r.status === 401 && !dejaRenouvele) {
    if (await renouveler()) return fichierEleve(chemin, true);
    throw new NonConnecteError('Non connecté');
  }
  if (!r.ok) throw new Error(`Erreur ${r.status}`);
  return r.blob();
}

export const clientEleve: ClientEspace = { appel: (c, i) => appelEleve(c, i), fichier: c => fichierEleve(c), prefixe: '' };

export interface ProfilEleve {
  etablissement: { nom_fr: string; code: string; logo_url: string | null } | null;
  eleve: { id: string; prenom_fr: string; nom_fr: string; matricule: string } | undefined;
  langue: string;
  doit_changer: boolean;
}
