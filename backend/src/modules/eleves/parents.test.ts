import { describe, it, expect } from 'vitest';
import { eleveSchema, normaliserLien } from './eleves.schema';

// Le formulaire élève envoyait `parent` (objet) et un lien accentué (« père ») alors que l'API attendait
// `parents` (tableau) et « pere » : le parent était ignoré en silence à la création. Ces tests
// verrouillent le contrat accepté par l'API.

const base = { nom_fr: 'Diop', prenom_fr: 'Awa', date_naissance: '2016-03-02', sexe: 'F' as const };

describe('normaliserLien', () => {
  it.each([
    ['pere', 'pere'], ['père', 'pere'], ['Père', 'pere'], [' PERE ', 'pere'],
    ['mere', 'mere'], ['mère', 'mere'], ['Mère', 'mere'],
    ['tuteur', 'tuteur'], ['Tutrice', 'tuteur'], ['tuteur légal', 'tuteur'],
  ])('%s → %s', (entree, attendu) => expect(normaliserLien(entree)).toBe(attendu));

  it('valeur inconnue → inchangée (rejetée ensuite par le schéma)', () => {
    expect(normaliserLien('voisin')).toBe('voisin');
  });
});

describe('eleveSchema — parents', () => {
  it('accepte le tableau `parents` avec un lien accentué', () => {
    const r = eleveSchema.parse({ ...base, parents: [{ nom_fr: 'Moussa Diop', lien: 'père', telephone: '77 123 45 67' }] });
    expect(r.parents).toEqual([{ nom_fr: 'Moussa Diop', lien: 'pere', telephone: '77 123 45 67' }]);
  });

  it('accepte l\'ancien champ `parent` (objet) et le convertit en `parents`', () => {
    const r = eleveSchema.parse({ ...base, parent: { nom_fr: 'Fatou Sow', lien: 'mère', telephone: '781234567' } });
    expect(r.parents).toEqual([{ nom_fr: 'Fatou Sow', lien: 'mere', telephone: '781234567' }]);
  });

  it('accepte une fiche existante sans téléphone ni e-mail (null)', () => {
    const r = eleveSchema.parse({ ...base, parents: [{ nom_fr: 'Tuteur', lien: 'tuteur', telephone: '', email: null, adresse: null }] });
    expect(r.parents).toEqual([{ nom_fr: 'Tuteur', lien: 'tuteur', telephone: '' }]);
  });

  it('tableau vide = retirer tous les parents ; absence = ne rien changer', () => {
    expect(eleveSchema.parse({ ...base, parents: [] }).parents).toEqual([]);
    expect(eleveSchema.parse(base).parents).toBeUndefined();
  });

  it('refuse un lien inconnu', () => {
    expect(eleveSchema.safeParse({ ...base, parents: [{ nom_fr: 'X', lien: 'voisin', telephone: '77' }] }).success).toBe(false);
  });
});

describe('eleveSchema — date de naissance', () => {
  // Le formulaire ne l'exigeait pas : l'API répondait par un message technique en anglais (« Required »).
  const sansDate = { nom_fr: 'Diop', prenom_fr: 'Awa', sexe: 'F' as const };
  const erreur = (v: unknown) => {
    const r = eleveSchema.safeParse(v);
    return r.success ? null : r.error.errors[0].message;
  };

  it('absente ou vide → message clair en français', () => {
    expect(erreur(sansDate)).toBe('La date de naissance est requise');
    expect(erreur({ ...sansDate, date_naissance: '' })).toBe('La date de naissance est requise');
  });

  it('mal formée → message clair en français', () => {
    expect(erreur({ ...sansDate, date_naissance: '15/03/2016' })).toBe('Date de naissance invalide (format AAAA-MM-JJ)');
  });

  it('valide → acceptée', () => {
    expect(erreur({ ...sansDate, date_naissance: '2016-03-15' })).toBeNull();
  });

  it('date de naissance : jour réel et passé', () => {
    const avec = (date_naissance: string) => eleveSchema.safeParse({ ...base, date_naissance }).success;
    expect(avec('2016-02-29')).toBe(true);
    for (const d of ['2015-02-29', '2999-01-01', '0216-01-01']) expect(avec(d), d).toBe(false);
  });
});
