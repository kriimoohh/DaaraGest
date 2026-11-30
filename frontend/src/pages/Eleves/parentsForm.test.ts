import { describe, it, expect } from 'vitest';
import { erreursParents, lignesParents, parentsAEnvoyer, PARENT_VIDE } from './parentsForm';

const t = (k: string) => k;

describe('parents du formulaire élève', () => {
  it('reprend TOUS les parents de la fiche (le 2e parent ne disparaît plus)', () => {
    const lignes = lignesParents([
      { nom_fr: 'Mère', lien: 'Mère', telephone: '+221771112233', email: 'm@x.sn' },
      { nom_fr: 'Père', lien: 'pere', telephone: null },
    ]);
    expect(lignes).toEqual([
      { nom_fr: 'Mère', lien: 'mere', telephone: '+221771112233', email: 'm@x.sn' },
      { nom_fr: 'Père', lien: 'pere', telephone: '' },
    ]);
    expect(lignesParents([])).toEqual([PARENT_VIDE]);
  });

  it('envoie chaque ligne remplie, ignore les lignes vides', () => {
    expect(parentsAEnvoyer([
      { nom_fr: ' Mère ', lien: 'mere', telephone: ' 771112233 ' },
      { ...PARENT_VIDE },
      { nom_fr: 'Père', lien: 'pere', telephone: '781112233', adresse: 'Dakar' },
    ])).toEqual([
      { nom_fr: 'Mère', lien: 'mere', telephone: '771112233' },
      { nom_fr: 'Père', lien: 'pere', telephone: '781112233', adresse: 'Dakar' },
    ]);
  });

  it('une ligne commencée doit être complète', () => {
    expect(erreursParents([{ ...PARENT_VIDE }], t)).toEqual({});
    expect(erreursParents([{ nom_fr: 'A', lien: 'pere', telephone: '77' }, { nom_fr: '', lien: '', telephone: '78' }], t)).toEqual({
      parent_nom_fr_1: 'eleve.err_parent_nom_req', parent_lien_1: 'eleve.err_parent_lien_req',
    });
  });
});
