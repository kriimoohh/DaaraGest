import { useAuthStore, type AuthUser } from '../store/authStore';

// Modules par école (administration plateforme, phase 3) côté interface du personnel.
// « Caché » = coupé par la plateforme OU masqué par l'école : ni dans le menu, ni dans les onglets.
// Catalogue : backend/src/config/modules.ts.

type U = Pick<AuthUser, 'modules_inactifs' | 'modules_masques' | 'pages_inactives' | 'pages_masquees'> | null | undefined;

export const moduleVisible = (user: U, cle: string) =>
  !(user?.modules_inactifs ?? []).includes(cle) && !(user?.modules_masques ?? []).includes(cle);

// Pages partagées par plusieurs modules : cachées seulement quand TOUS le sont (« Accès des familles »
// gère l'espace famille et l'espace élève ; chaque onglet suit son propre module).
const PAGES_PARTAGEES: Record<string, string[]> = { '/liens-portail': ['espace_famille', 'espace_eleve'] };
const touteCoupe = (user: U, cles: string[]) => cles.every(c => (user?.modules_inactifs ?? []).includes(c));
const toutCache = (user: U, cles: string[]) => cles.every(c => !moduleVisible(user, c));

export const pagesCachees = (user: U): string[] => [
  ...(user?.pages_inactives ?? []), ...(user?.pages_masquees ?? []),
  ...Object.entries(PAGES_PARTAGEES).filter(([, cles]) => toutCache(user, cles)).map(([p]) => p),
];

/** État d'une page : visible, coupée par la plateforme, ou masquée par l'école. */
export function etatPage(user: U, chemin: string): 'visible' | 'inactive' | 'masquee' {
  const partagee = PAGES_PARTAGEES[chemin];
  if ((user?.pages_inactives ?? []).includes(chemin) || (partagee && touteCoupe(user, partagee))) return 'inactive';
  if ((user?.pages_masquees ?? []).includes(chemin) || (partagee && toutCache(user, partagee))) return 'masquee';
  return 'visible';
}

/** Hook : le module est-il visible pour l'école de l'utilisateur connecté ? (réactif au profil) */
export const useModuleVisible = (cle: string) => useAuthStore(s => moduleVisible(s.user, cle));

