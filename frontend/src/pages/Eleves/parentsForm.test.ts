import { describe, it, expect } from 'vitest';
import { erreursParents, lignesParents, parentsAEnvoyer, PARENT_VIDE, telephoneLisible } from './parentsForm';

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
    expect(erreursParents([{ nom_fr: 'A', lien: 'pere', telephone: '771112233' }, { nom_fr: '', lien: '', telephone: '781112233' }], t)).toEqual({
      parent_nom_fr_1: 'eleve.err_parent_nom_req', parent_lien_1: 'eleve.err_parent_lien_req',
    });
  });

  it('refuse un numéro illisible, sauf celui déjà enregistré sur la fiche', () => {
    for (const ok of ['77 123 45 67', '+221 77 123 45 67', '00221771234567', '33 821 12 34', '+33 6 12 34 56 78']) expect(telephoneLisible(ok), ok).toBe(true);
    for (const ko of ['77', '12345', '871234567', '+2217712345678', 'néant']) expect(telephoneLisible(ko), ko).toBe(false);
    const [ancien] = lignesParents([{ nom_fr: 'A', lien: 'pere', telephone: '770000' }]);
    expect(erreursParents([ancien], t)).toEqual({});
    expect(erreursParents([{ ...ancien, telephone: '77000' }], t)).toEqual({ parent_telephone_0: 'eleve.err_parent_tel_invalide' });
    expect(parentsAEnvoyer([ancien])[0]).toEqual({ nom_fr: 'A', lien: 'pere', telephone: '770000' });
  });
});
