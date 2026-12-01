import { API_BASE } from './api';

// Mesure d'usage : pages ouvertes dans l'interface, cumulées ici et envoyées par lots (toutes les 60 s
// et quand l'onglet passe en arrière-plan ou se ferme). Seul le chemin est envoyé (sans requête ni ancre) ;
// le serveur le ramène à son modèle (identifiants remplacés par :id) avant de compter.
// text/plain : pas de requête préalable CORS, et `keepalive` permet l'envoi pendant la fermeture.

export const PAGES_PAR_ENVOI = 50;
const NB_MAX = 500;
const PERIODE_MS = 60_000;

const enAttente = new Map<string, number>();

export function noterPage(chemin: string): void {
  const page = chemin.split(/[?#]/)[0] || '/';
  enAttente.set(page, (enAttente.get(page) ?? 0) + 1);
  if (enAttente.size >= PAGES_PAR_ENVOI) envoyerPages();
}

export function envoyerPages(envoyer: typeof fetch = fetch): void {
  if (enAttente.size === 0) return;
  const pages = [...enAttente].slice(0, PAGES_PAR_ENVOI).map(([page, nb]) => ({ page, nb: Math.min(nb, NB_MAX) }));
  enAttente.clear();
  try {
    void envoyer(`${API_BASE}/api/v1/mesures/pages`, {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ pages }),
    }).catch(() => undefined);
  } catch {
    // La mesure ne doit jamais gêner l'utilisateur.
  }
}

let demarre = false;

export function demarrerSuiviPages(): void {
  if (demarre) return;
  demarre = true;
  setInterval(() => envoyerPages(), PERIODE_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') envoyerPages();
  });
  // Safari ne signale pas toujours la fermeture par visibilitychange.
  window.addEventListener('pagehide', () => envoyerPages());
}
