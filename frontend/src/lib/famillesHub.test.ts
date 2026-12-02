import { describe, it, expect } from 'vitest';
import { ongletsFamilles } from './famillesHub';

describe('espace Familles du menu', () => {
  const base = { modules_inactifs: [], modules_masques: [], pages_inactives: [], pages_masquees: [] };
  it('onglets selon le rôle', () => {
    expect(ongletsFamilles({ ...base, role: 'admin' }).map(o => o.cle)).toEqual(['annonces', 'carnet', 'rendez_vous', 'liens_portail']);
    expect(ongletsFamilles({ ...base, role: 'professeur' }).map(o => o.cle)).toEqual(['annonces', 'rendez_vous']);
    expect(ongletsFamilles({ ...base, role: 'pointeur' })).toEqual([]);
    expect(ongletsFamilles(null)).toEqual([]);
  });
  it('sans les modules coupés ou masqués', () => {
    const u = { ...base, role: 'admin', pages_inactives: ['/carnet'], pages_masquees: ['/annonces'] };
    expect(ongletsFamilles(u).map(o => o.cle)).toEqual(['rendez_vous', 'liens_portail']);
    // Accès des familles : caché seulement si les deux espaces le sont.
    const deux = { ...u, modules_inactifs: ['espace_famille', 'espace_eleve'] };
    expect(ongletsFamilles(deux).map(o => o.cle)).toEqual(['rendez_vous']);
  });
});
