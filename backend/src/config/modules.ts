// ─── Catalogue des modules (administration plateforme, phase 3) ───────────────
// Chaque module optionnel regroupe des routes de l'API (PRÉFIXES de modèles de route Fastify) et des
// pages du front. Ce qui n'est rattaché à aucun module fait partie du SOCLE, toujours actif (élèves,
// classes, matières, notes, bulletins, années, paramètres, utilisateurs, personnel, connexion…).
//
// Un module est ACTIF pour une école si : la plateforme l'autorise (ModuleEtablissement.autorise,
// vrai par défaut), son parent est actif, et chacune de ses dépendances est active. Le masquage par
// l'école (ModuleEtablissement.masque) n'est qu'un choix d'affichage (phase 3.2), pas un refus d'accès.
// Conception : docs/superpowers/specs/2026-11-30-administration-plateforme-design.md (phase 3)

export interface DefinitionModule {
  cle: string;
  /** Module dont celui-ci est un sous-module : couper le parent coupe aussi le sous-module. */
  parent?: string;
  /** Modules nécessaires : le module est inactif tant que l'un d'eux l'est. */
  dependances?: string[];
  /** Préfixes de modèles de route de l'API (frontière de segment : `/a` couvre `/a` et `/a/...`). */
  routes: string[];
  /** Pages du front (chemins exacts) masquées quand le module est inactif. */
  pages: string[];
}

const F = '/api/v1/famille/enfants/:eleve_id';

export const MODULES: DefinitionModule[] = [
  { cle: 'finances', routes: ['/api/v1/finances', '/api/v1/tarifs', `${F}/paiements`], pages: ['/finances'] },
  { cle: 'absences', routes: ['/api/v1/absences'], pages: ['/absences'] },
  { cle: 'pointage', routes: ['/api/v1/pointage'], pages: ['/pointage', '/scanner'] },
  { cle: 'conges', routes: ['/api/v1/demandes-absence-personnel'], pages: ['/demandes-absence-personnel'] },
  { cle: 'emploi_du_temps', routes: ['/api/v1/emploi-du-temps', '/api/v1/changements-cours'], pages: ['/emploi-du-temps'] },
  { cle: 'calendrier', routes: ['/api/v1/calendrier'], pages: ['/calendrier'] },
  { cle: 'cahier', routes: ['/api/v1/cahier'], pages: ['/cahier-texte'] },
  { cle: 'evaluations', routes: ['/api/v1/evaluations'], pages: ['/evaluations'] },
  { cle: 'activites', routes: ['/api/v1/activites'], pages: ['/activites'] },
  { cle: 'bibliotheque', routes: ['/api/v1/bibliotheque'], pages: ['/bibliotheque'] },
  { cle: 'documents', routes: ['/api/v1/documents'], pages: ['/documents'] },
  { cle: 'rapports', routes: ['/api/v1/rapports'], pages: ['/rapports'] },
  { cle: 'messagerie', routes: ['/api/v1/messagerie'], pages: ['/messagerie'] },

  // Espace famille et ses sous-modules.
  // « Accès des familles » (/liens-portail) n'est pas listée : elle porte aussi l'onglet de l'espace
  // élève ; le front ne la cache que si les deux espaces le sont (frontend/src/lib/modules.ts).
  { cle: 'espace_famille', routes: ['/api/v1/famille', '/api/v1/acces-familles', '/api/v1/alertes'], pages: ['/famille', '/famille/connexion'] },
  { cle: 'famille_carnet', parent: 'espace_famille', routes: ['/api/v1/carnet', `${F}/carnet`], pages: ['/carnet'] },
  { cle: 'famille_annonces', parent: 'espace_famille', routes: ['/api/v1/annonces', '/api/v1/famille/annonces'], pages: ['/annonces'] },
  { cle: 'famille_messagerie', parent: 'espace_famille', routes: ['/api/v1/messagerie-familles', `${F}/messages`], pages: [] },
  { cle: 'famille_rendez_vous', parent: 'espace_famille', routes: ['/api/v1/rendez-vous', `${F}/rendez-vous`], pages: ['/rendez-vous'] },
  { cle: 'famille_justifications', parent: 'espace_famille', dependances: ['absences'], routes: ['/api/v1/justifications', `${F}/justifications`], pages: [] },

  // Partagés par l'espace famille et l'espace élève.
  { cle: 'devoirs_photo', dependances: ['cahier'], routes: ['/api/v1/rendus-devoirs', `${F}/rendus`, `${F}/devoirs`, '/api/v1/eleve/rendus', '/api/v1/eleve/devoirs'], pages: [] },
  { cle: 'graphiques', routes: [`${F}/graphiques`, '/api/v1/eleve/graphiques'], pages: [] },

  { cle: 'espace_eleve', routes: ['/api/v1/eleve', '/api/v1/acces-eleves'], pages: ['/eleve', '/eleve/connexion'] },
];

export const CLES_MODULES = MODULES.map(m => m.cle);
const PAR_CLE = new Map(MODULES.map(m => [m.cle, m]));
export const definitionModule = (cle: string) => PAR_CLE.get(cle);

// Préfixes triés du plus long au plus court : la règle la plus précise l'emporte
// (`/api/v1/famille/enfants/:eleve_id/carnet` → famille_carnet, pas espace_famille).
const PREFIXES = MODULES.flatMap(m => m.routes.map(r => ({ r, cle: m.cle }))).sort((a, b) => b.r.length - a.r.length);

/** Module d'un modèle de route Fastify, ou null s'il fait partie du socle. */
export function moduleDeRoute(route: string | undefined): string | null {
  if (!route) return null;
  for (const { r, cle } of PREFIXES) if (route === r || route.startsWith(`${r}/`)) return cle;
  return null;
}

/**
 * Modules inactifs d'une école à partir des modules que la plateforme n'autorise pas : un module est
 * inactif s'il n'est pas autorisé, si son parent est inactif ou si l'une de ses dépendances l'est.
 */
export function modulesInactifs(nonAutorises: Iterable<string>): Set<string> {
  const refuses = new Set(nonAutorises);
  const memo = new Map<string, boolean>();
  const inactif = (cle: string, pile: Set<string> = new Set()): boolean => {
    if (memo.has(cle)) return memo.get(cle)!;
    const d = PAR_CLE.get(cle);
    if (!d || pile.has(cle)) return false; // cycle impossible par construction : prudence
    pile.add(cle);
    const r = refuses.has(cle) || (!!d.parent && inactif(d.parent, pile)) || (d.dependances ?? []).some(x => inactif(x, pile));
    pile.delete(cle);
    memo.set(cle, r);
    return r;
  };
  return new Set(MODULES.filter(m => inactif(m.cle)).map(m => m.cle));
}

/** Pages du front à masquer pour un ensemble de modules inactifs. */
export const pagesInactives = (inactifs: Set<string>) => MODULES.filter(m => inactifs.has(m.cle)).flatMap(m => m.pages);
