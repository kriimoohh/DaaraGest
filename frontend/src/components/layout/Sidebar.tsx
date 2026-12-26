import { NavLink, useLocation } from 'react-router-dom';
import { pagesCachees } from '../../lib/modules';
import { CHEMINS_FAMILLES, ONGLETS_FAMILLES, ongletsFamilles } from '../../lib/famillesHub';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../store/authStore';
import { useAnneeCourante } from '../../store/anneeStore';
import { useState, useEffect } from 'react';
import { api } from '../../lib/api';

const TOUS = ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'agent de scolarité', 'professeur', 'pointeur'];
const DIRECTION = ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire'];

// Menu des écoles, par domaine (phase 4 de l'administration plateforme, arbitrage du 2026-12-02).
// « Familles » réunit Annonces, Carnet, Rendez-vous et Accès des familles (onglets communs, adresses
// inchangées : lib/famillesHub.ts). La Configuration est repliée par défaut.
const NAV_SECTIONS = [
  {
    groupKey: 'groupe_accueil',
    items: [
      { key: 'dashboard', path: '/dashboard', roles: TOUS },
    ],
  },
  {
    groupKey: 'groupe_scolarite',
    items: [
      { key: 'eleves',          path: '/eleves',          roles: [...DIRECTION, 'agent de scolarité'] },
      { key: 'classes',         path: '/classes',         roles: [...DIRECTION, 'professeur'] },
      { key: 'absences',        path: '/absences',        roles: TOUS },
      { key: 'emploi_du_temps', path: '/emploi-du-temps', roles: TOUS },
      { key: 'calendrier',      path: '/calendrier',      roles: TOUS },
    ],
  },
  {
    groupKey: 'groupe_pedagogie',
    items: [
      { key: 'notes',        path: '/notes',        roles: [...DIRECTION, 'professeur'] },
      { key: 'evaluations',  path: '/evaluations',  roles: [...DIRECTION, 'professeur'] },
      { key: 'cahier_texte', path: '/cahier-texte', roles: [...DIRECTION, 'professeur'] },
      { key: 'bulletins',    path: '/bulletins',    roles: [...DIRECTION, 'professeur'] },
      { key: 'progression',  path: '/progression',  roles: DIRECTION },
      { key: 'activites',    path: '/activites',    roles: DIRECTION },
    ],
  },
  {
    groupKey: 'groupe_familles',
    items: [
      // Visible si au moins un onglet de l'espace Familles l'est (rôle + modules) : voir estVisible.
      { key: 'familles',   path: '/familles',   roles: [...DIRECTION, 'agent de scolarité', 'professeur'] },
      { key: 'messagerie', path: '/messagerie', roles: TOUS },
    ],
  },
  {
    groupKey: 'groupe_personnel',
    items: [
      { key: 'personnel', path: '/personnel', roles: DIRECTION },
      { key: 'pointage',  path: '/pointage',  roles: [...DIRECTION, 'pointeur'] },
      { key: 'demandes_absence_personnel', path: '/demandes-absence-personnel', roles: DIRECTION },
    ],
  },
  {
    groupKey: 'groupe_gestion',
    items: [
      { key: 'finances',     path: '/finances',     roles: ['admin', 'gestionnaire', 'agent de scolarité'] },
      { key: 'bibliotheque', path: '/bibliotheque', roles: [...DIRECTION, 'agent de scolarité'] },
      { key: 'documents',    path: '/documents',    roles: DIRECTION },
      { key: 'rapports',     path: '/rapports',     roles: DIRECTION },
    ],
  },
  {
    groupKey: 'groupe_configuration',
    items: [
      { key: 'annees_scolaires', path: '/annees-scolaires', roles: DIRECTION },
      { key: 'matieres',         path: '/matieres',         roles: DIRECTION },
      { key: 'domaines',         path: '/domaines',         roles: DIRECTION },
      { key: 'utilisateurs',     path: '/utilisateurs',     roles: ['admin'] },
      { key: 'audit',            path: '/audit',            roles: ['admin', 'gestionnaire'] },
      { key: 'parametres',       path: '/parametres',       roles: ['admin'] },
      // Visible des seuls super-admins plateforme (drapeau du compte, pas un rôle).
      { key: 'plateforme',       path: '/plateforme',       roles: [] as string[], superAdmin: true },
    ],
  },
];

// Groupes repliés tant que l'utilisateur ne les a pas ouverts (pages rares).
const REPLIES_PAR_DEFAUT = new Set(['groupe_configuration']);
// Nombre de raccourcis automatiques (pages les plus ouvertes par le rôle dans l'école).
const NB_RACCOURCIS = 4;

// Menu du compte de la PLATEFORME (console) : remplace celui des écoles.
const NAV_SECTIONS_PLATEFORME = [
  {
    groupKey: 'groupe_plateforme',
    items: [
      { key: 'plateforme_accueil', path: '/plateforme',         roles: [] as string[] },
      { key: 'plateforme_usage',   path: '/plateforme/usage',   roles: [] as string[] },
      { key: 'plateforme_serveur', path: '/plateforme/serveur', roles: [] as string[] },
      { key: 'plateforme_ecoles',  path: '/plateforme/ecoles',  roles: [] as string[] },
      { key: 'plateforme_journal', path: '/plateforme/journal', roles: [] as string[] },
    ],
  },
];

const NAV_ICONS: Record<string, string> = {
  familles:         'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  annonces:         'M18 11v2h4v-2h-4zm-2 6.61c.96.71 2.21 1.65 3.2 2.39.4-.53.8-1.07 1.2-1.6-.99-.74-2.24-1.68-3.2-2.4-.4.54-.8 1.08-1.2 1.61zM20.4 5.6c-.4-.53-.8-1.07-1.2-1.6-.99.74-2.24 1.68-3.2 2.4.4.53.8 1.07 1.2 1.6.96-.72 2.21-1.65 3.2-2.4zM4 9c-1.1 0-2 .9-2 2v2c0 1.1.9 2 2 2h1v4h2v-4h1l5 3V6L8 9H4zm11.5 3c0-1.33-.58-2.53-1.5-3.35v6.69c.92-.81 1.5-2.01 1.5-3.34z',
  rendez_vous:      'M17 12h-5v5h5v-5zM16 1v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-1V1h-2zm3 18H5V8h14v11z',
  carnet:           'M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1zm0 13.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5v11.5z',
  accueil:          'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
  dashboard:        'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
  eleves:           'M12 3C9.79 3 8 4.79 8 7s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm0 10c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  personnel:        'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  classes:          'M12 3L1 9l4 2.18V15c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2v-3.82L21 9 12 3zm6 12H6v-2.5l6-3.27 6 3.27V15zm0-7.28L12 10.72 6 7.72 12 4.72l6 3z',
  annees_scolaires: 'M17 12h-5v5h5v-5zM16 1v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-1V1h-2zm3 18H5V8h14v11z',
  matieres:         'M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z',
  cahier_texte:     'M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1zm0 13.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5v11.5z',
  domaines:         'M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z',
  notes:            'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
  evaluations:      'M9 11H7v2h2v-2zm4 0h-2v2h2v-2zm4 0h-2v2h2v-2zm2-7h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V9h14v11z',
  progression:      'M16 6l2.29 2.29-4.88 4.88-4-4L2 16.59 3.41 18l6-6 4 4 6.3-6.29L22 12V6h-6z',
  bulletins:        'M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z',
  absences:         'M19 3h-1V1h-2v2H8V1H6v2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V8h14v11zM7 10h5v5H7z',
  demandes_absence_personnel: 'M9 11H7v2h2v-2zm4 0h-2v2h2v-2zm4 0h-2v2h2v-2zm2-7h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V9h14v11z',
  pointage:         'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z',
  finances:         'M21 18v1c0 1.1-.9 2-2 2H5c-1.11 0-2-.9-2-2V5c0-1.1.89-2 2-2h14c1.1 0 2 .9 2 2v1h-9c-1.11 0-2 .9-2 2v8c0 1.1.89 2 2 2h9zm-9-2h10V8H12v8zm4-2.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',
  emploi_du_temps:  'M19 3h-1V1h-2v2H8V1H6v2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V8h14v11zM9 10h2v2H9zm4 0h2v2h-2zm-4 4h2v2H9zm4 0h2v2h-2zm4-4h2v2h-2z',
  calendrier:       'M17 12h-5v5h5v-5zM16 1v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-1V1h-2zm3 18H5V8h14v11z',
  messagerie:       'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-2 12H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z',
  activites:        'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14H9V8h2v8zm4 0h-2V8h2v8z',
  documents:        'M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z',
  rapports:         'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z',
  bibliotheque:     'M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z',
  audit:            'M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 0 9-4.03 9-9s-4.03-9-9-9zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z',
  liens_portail:    'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
  utilisateurs:     'M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 4l5 2.18V11c0 3.5-2.33 6.79-5 7.93-2.67-1.14-5-4.43-5-7.93V7.18L12 5z',
  parametres:       'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 00.12-.61l-1.92-3.32a.488.488 0 00-.59-.22l-2.39.96a7.06 7.06 0 00-1.62-.94l-.36-2.54a.484.484 0 00-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.477.477 0 00-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 00-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
  plateforme:       'M12 7V3H2v18h20V7H12zM6 19H4v-2h2v2zm0-4H4v-2h2v2zm0-4H4V9h2v2zm0-4H4V5h2v2zm4 12H8v-2h2v2zm0-4H8v-2h2v2zm0-4H8V9h2v2zm0-4H8V5h2v2zm10 12h-8v-2h2v-2h-2v-2h2v-2h-2V9h8v10zm-2-8h-2v2h2v-2zm0 4h-2v2h2v-2z',
  plateforme_accueil: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
  plateforme_ecoles:  'M12 7V3H2v18h20V7H12zM6 19H4v-2h2v2zm0-4H4v-2h2v2zm0-4H4V9h2v2zm0-4H4V5h2v2zm4 12H8v-2h2v2zm0-4H8v-2h2v2zm0-4H8V9h2v2zm0-4H8V5h2v2zm10 12h-8v-2h2v-2h-2v-2h2v-2h-2V9h8v10zm-2-8h-2v2h2v-2zm0 4h-2v2h2v-2z',
  plateforme_usage:   'M5 9.2h3V19H5V9.2zM10.6 5h2.8v14h-2.8V5zm5.6 8H19v6h-2.8v-6z',
  plateforme_serveur: 'M4 4h16v6H4V4zm2 2v2h2V6H6zm-2 8h16v6H4v-6zm2 2v2h2v-2H6z',
  plateforme_journal: 'M13 3a9 9 0 00-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0013 21a9 9 0 000-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z',
};

function NavIcon({ path, size = 16 }: { path: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ flexShrink: 0 }}>
      <path d={path} />
    </svg>
  );
}

const COLLAPSE_STORAGE_KEY = 'daaragest-sb-collapsed';

export function Sidebar() {
  const { t } = useTranslation();
  const { user } = useAuthStore();
  const location = useLocation();
  const role = user?.role ?? '';

  const { currentId: anneeId } = useAnneeCourante();
  const [counts, setCounts] = useState<Record<string, number>>({});
  // Sections repliées par l'utilisateur, mémorisées entre les sessions.
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(COLLAPSE_STORAGE_KEY) ?? '{}'); } catch { return {}; }
  });

  const toggleSection = (groupKey: string) => {
    setCollapsed(prev => {
      const next = { ...prev, [groupKey]: !(prev[groupKey] ?? REPLIES_PAR_DEFAUT.has(groupKey)) };
      try { localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(next)); } catch { /* stockage plein/privé */ }
      return next;
    });
  };

  const plateforme = !!user?.compte_plateforme;
  const cachees = pagesCachees(user);
  // Raccourcis : pages les plus ouvertes par le rôle dans l'école (mesures agrégées, 30 jours).
  const [raccourcisBruts, setRaccourcisBruts] = useState<string[]>([]);
  useEffect(() => {
    if (plateforme) return;
    api.get<{ pages: string[] }>('/api/v1/mesures/raccourcis').then(r => setRaccourcisBruts(r.pages)).catch(() => undefined);
  }, [plateforme]);

  type Item = { key: string; path: string; roles: string[]; superAdmin?: boolean };
  // Entrée visible : rôle (ou drapeau super-admin), module ni coupé ni masqué ; « Familles » si au moins
  // un de ses onglets l'est.
  const estVisible = (item: Item) =>
    plateforme
    || (item.key === 'familles' ? ongletsFamilles(user).length > 0
      : ('superAdmin' in item && item.superAdmin ? !!user?.super_admin : item.roles.includes(role)) && !cachees.includes(item.path));
  const estActif = (path: string) =>
    path === '/familles' ? CHEMINS_FAMILLES.includes(location.pathname)
      : path === '/' || path === '/plateforme' ? location.pathname === path
        : location.pathname === path || location.pathname.startsWith(path + '/');

  const toutesEntrees: Item[] = [...NAV_SECTIONS.flatMap(sec => sec.items as Item[]), ...ONGLETS_FAMILLES.map(o => ({ key: o.cle, path: o.chemin, roles: o.roles }))];
  const raccourcis = raccourcisBruts
    .map(p => toutesEntrees.find(i => i.path === p && i.key !== 'familles'))
    .filter((i): i is Item => !!i && !i.superAdmin && i.roles.includes(role) && !cachees.includes(i.path))
    .filter((i, n, tous) => tous.findIndex(x => x.path === i.path) === n)
    .slice(0, NB_RACCOURCIS);
  const sections = plateforme ? NAV_SECTIONS_PLATEFORME : [
    NAV_SECTIONS[0],
    ...(raccourcis.length ? [{ groupKey: 'groupe_raccourcis', items: raccourcis, raccourci: true }] : []),
    ...NAV_SECTIONS.slice(1),
  ];

  useEffect(() => {
    if (plateforme) return; // pas de compteurs d'école pour la console
    let perime = false; // l'année arrive après le premier rendu : la réponse « toutes années » ne doit pas écraser la bonne
    Promise.allSettled([
      api.get<{ total: number }>('/api/v1/eleves?limit=1'),
      api.get<{ total: number }>('/api/v1/personnel?limit=1'),
      // Une seule année : « CE1 A » existe chaque année.
      api.get<unknown[]>(`/api/v1/classes${anneeId ? `?annee_scolaire_id=${anneeId}` : ''}`),
    ]).then(([eleves, profs, classes]) => {
      if (perime) return;
      setCounts({
        eleves: eleves.status === 'fulfilled' ? (eleves.value as { total: number }).total : 0,
        personnel: profs.status === 'fulfilled' ? (profs.value as { total: number }).total : 0,
        classes: classes.status === 'fulfilled' ? (classes.value as unknown[]).length : 0,
      });
    });
    return () => { perime = true; };
  }, [plateforme, anneeId]);

  return (
    <aside className="sidebar">
      {/* Brand */}
      <div className="sb-brand">
        <NavLink to="/dashboard" style={{ textDecoration: 'none' }}>
          <div className="sb-mark">Dg</div>
        </NavLink>
        <div>
          <div className="sb-name">Daara<span style={{ color: 'var(--terra)' }}>Gest</span></div>
          <div className="sb-tag">{t('app.tagline')}</div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="sb-nav">
        {sections.map((section) => {
          const raccourci = 'raccourci' in section && section.raccourci;
          const visible = (section.items as Item[]).filter(estVisible);
          if (visible.length === 0) return null;
          // La section contenant la page courante reste toujours dépliée : on ne
          // « perd » jamais visuellement l'endroit où l'on se trouve. (Les raccourcis ne comptent
          // pas : la page reste signalée dans son groupe.)
          const contientActif = !raccourci && visible.some(item => estActif(item.path));
          const replie = collapsed[section.groupKey] ?? REPLIES_PAR_DEFAUT.has(section.groupKey);
          const estRepliee = replie && !contientActif;
          // Le groupe Accueil n'a qu'une entrée homonyme : pas d'en-tête au-dessus.
          const sansEntete = section.groupKey === 'groupe_accueil';
          return (
            <div key={section.groupKey} className={`sb-section${estRepliee ? ' collapsed' : ''}`}>
              {!sansEntete && (
                <button
                  type="button"
                  className="sb-section-hd"
                  onClick={() => toggleSection(section.groupKey)}
                  aria-expanded={!estRepliee}
                >
                  <span className="sb-section-label">{t(`nav.${section.groupKey}`)}</span>
                  <svg className="sb-chevron" width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
              )}
              <div className="sb-items">
                {visible.map(item => {
                  // Un raccourci n'est jamais surligné : la page l'est dans son groupe.
                  const isActive = !raccourci && estActif(item.path);
                  return (
                    <NavLink
                      key={`${section.groupKey}-${item.key}`}
                      to={item.path}
                      // Fonction : sinon NavLink ajoute lui-même « active » par préfixe (/plateforme
                      // restait surligné sur /plateforme/usage, /ecoles, /journal) ; seul estActif décide.
                      className={() => `sb-item${isActive ? ' active' : ''}`}
                    >
                      {NAV_ICONS[item.key] && (
                        <NavIcon path={NAV_ICONS[item.key]} size={16} />
                      )}
                      <span className="sb-item-label">{t(`nav.${item.key}`)}</span>
                      {counts[item.key] !== undefined && !raccourci && (
                        <span className="badge-num">{counts[item.key]}</span>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

    </aside>
  );
}
