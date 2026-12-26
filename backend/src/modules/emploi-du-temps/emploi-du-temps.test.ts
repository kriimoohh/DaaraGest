import { describe, it, expect } from 'vitest';
import { creneauSchema } from './emploi-du-temps.schema';

const ID = '11111111-1111-4111-8111-111111111111';
const valide = { annee_scolaire_id: ID, classe_id: ID, matiere_id: ID, personnel_id: ID, jour: 'lundi', heure_debut: '08:00', heure_fin: '09:00' };
const message = (donnees: Record<string, unknown>) => creneauSchema.safeParse(donnees).error?.errors[0].message;

describe('créneau : le message nomme le champ fautif', () => {
  it('accepte un créneau complet', () => expect(message(valide)).toBeUndefined());
  it.each([
    ['matiere_id', undefined, 'Matière : champ obligatoire'],
    ['personnel_id', '', 'Professeur : choix invalide'],
    ['jour', '', 'Jour : choix invalide'],
    ['heure_fin', '9h', 'Heure de fin : format HH:MM attendu'],
  ])('%s = %s', (champ, valeur, attendu) => expect(message({ ...valide, [champ]: valeur })).toBe(attendu));
});
