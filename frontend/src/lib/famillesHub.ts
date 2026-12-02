import type { AuthUser } from '../store/authStore';
import { pagesCachees } from './modules';

// Espace « Familles » du menu (phase 4) : une seule entrée qui réunit les pages tournées vers les
// familles. Chaque page garde son adresse (liens, notifications) ; une barre d'onglets commune
// (components/layout/OngletsFamilles) permet de passer de l'une à l'autre.

export interface OngletFamilles { cle: string; chemin: string; roles: string[] }

const DIRECTION = ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire'];

export const ONGLETS_FAMILLES: OngletFamilles[] = [
  { cle: 'annonces', chemin: '/annonces', roles: [...DIRECTION, 'professeur'] },
  { cle: 'carnet', chemin: '/carnet', roles: [...DIRECTION, 'agent de scolarité'] },
  { cle: 'rendez_vous', chemin: '/rendez-vous', roles: [...DIRECTION, 'agent de scolarité', 'professeur'] },
  { cle: 'liens_portail', chemin: '/liens-portail', roles: DIRECTION },
];

export const CHEMINS_FAMILLES = ONGLETS_FAMILLES.map(o => o.chemin);

/** Onglets que l'utilisateur peut voir : son rôle, et modules ni coupés ni masqués pour l'école. */
export function ongletsFamilles(user: Pick<AuthUser, 'role' | 'modules_inactifs' | 'modules_masques' | 'pages_inactives' | 'pages_masquees'> | null | undefined): OngletFamilles[] {
  const caches = pagesCachees(user);
  return ONGLETS_FAMILLES.filter(o => o.roles.includes(user?.role ?? '') && !caches.includes(o.chemin));
}
