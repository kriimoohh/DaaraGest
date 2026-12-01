import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MODULES, CLES_MODULES, moduleDeRoute, modulesInactifs, pagesInactives } from './modules';

describe('catalogue des modules', () => {
  it('rattache une route au module le plus précis, en respectant les frontières de segment', () => {
    expect(moduleDeRoute('/api/v1/finances/paiements/:id')).toBe('finances');
    expect(moduleDeRoute('/api/v1/famille/enfants/:eleve_id/carnet/:mot_id')).toBe('famille_carnet');
    expect(moduleDeRoute('/api/v1/famille/enfants/:eleve_id')).toBe('espace_famille');
    expect(moduleDeRoute('/api/v1/famille/annonces/:id/lu')).toBe('famille_annonces');
    expect(moduleDeRoute('/api/v1/messagerie-familles/conversations')).toBe('famille_messagerie');
    expect(moduleDeRoute('/api/v1/messagerie/conversations')).toBe('messagerie');
    expect(moduleDeRoute('/api/v1/eleve/graphiques')).toBe('graphiques');
    expect(moduleDeRoute('/api/v1/eleve/moi')).toBe('espace_eleve');
    expect(moduleDeRoute('/api/v1/eleves/:id')).toBeNull();          // socle (≠ /eleve)
    expect(moduleDeRoute('/api/v1/notes')).toBeNull();
    expect(moduleDeRoute('/api/v1/auth/login')).toBeNull();
    expect(moduleDeRoute(undefined)).toBeNull();
  });

  it('un module est inactif s\'il est refusé, si son parent l\'est ou si une dépendance l\'est', () => {
    expect(modulesInactifs([])).toEqual(new Set());
    expect(modulesInactifs(['espace_famille'])).toEqual(new Set(['espace_famille', 'famille_carnet', 'famille_annonces', 'famille_messagerie', 'famille_rendez_vous', 'famille_justifications']));
    expect(modulesInactifs(['absences'])).toEqual(new Set(['absences', 'famille_justifications']));
    expect(modulesInactifs(['cahier'])).toEqual(new Set(['cahier', 'devoirs_photo']));
    expect(modulesInactifs(['inconnu'])).toEqual(new Set());
  });

  it('pages à masquer des modules inactifs', () => {
    expect(pagesInactives(new Set(['finances', 'famille_carnet']))).toEqual(['/finances', '/carnet']);
  });

  it('catalogue cohérent : clés uniques, parents et dépendances connus, routes sous /api/v1', () => {
    expect(new Set(CLES_MODULES).size).toBe(CLES_MODULES.length);
    for (const m of MODULES) {
      if (m.parent) expect(CLES_MODULES).toContain(m.parent);
      for (const d of m.dependances ?? []) expect(CLES_MODULES).toContain(d);
      for (const r of m.routes) expect(r).toMatch(/^\/api\/v1\/[a-z]/);
    }
    // Aucune route ne figure dans deux modules.
    const toutes = MODULES.flatMap(m => m.routes);
    expect(new Set(toutes).size).toBe(toutes.length);
  });
});

describe('catalogue ↔ traductions du front', () => {
  for (const l of ['fr', 'ar', 'en']) {
    it(`chaque module a un nom modules.<clé>.nom en ${l}`, () => {
      const i18n = JSON.parse(readFileSync(resolve(__dirname, `../../../frontend/src/i18n/${l}/common.json`), 'utf-8'));
      const manquants = CLES_MODULES.filter(c => !i18n.modules?.[c]?.nom?.trim());
      expect(manquants).toEqual([]);
    });
  }
});


describe('catalogue ↔ routes déclarées', () => {
  // Un préfixe qui ne correspond plus à aucune route (route renommée) laisserait le module ouvert sans
  // qu'on le voie : chaque préfixe doit exister dans server.ts, et ses sous-chemins dans le fichier de routes.
  const lire = (f: string) => readFileSync(resolve(__dirname, '..', f), 'utf-8');
  const serveur = lire('server.ts');
  const sousFichiers: Record<string, string> = { famille: lire('modules/famille/famille.routes.ts'), eleve: lire('modules/espace-eleve/eleve.routes.ts') };

  it('chaque préfixe correspond à une route enregistrée', () => {
    const absents: string[] = [];
    for (const r of MODULES.flatMap(m => m.routes)) {
      const [, , , seg, ...reste] = r.split('/');
      if (!serveur.includes(`prefix: '/${seg}'`)) { absents.push(r); continue; }
      if (reste.length) {
        const fichier = sousFichiers[seg];
        if (!fichier || !fichier.includes(`'/${reste.join('/')}`)) absents.push(r);
      }
    }
    expect(absents).toEqual([]);
  });
});
