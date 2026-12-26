import { describe, it, expect } from 'vitest';
import { abreger } from './rapports.service';

const m = (id: string, nom_fr: string, code_court: string | null = null) => ({ id, nom_fr, code_court });

describe('titres de colonnes du relevé', () => {
  it('code court, sinon début du nom, allongé seulement en cas de doublon', () => {
    expect(abreger([m('a', 'Matière 1'), m('b', 'Matière 2'), m('c', 'Calcul mental'), m('d', 'Lecture', 'LEC')]))
      .toEqual({ a: 'Matière 1', b: 'Matière 2', c: 'Calcu', d: 'LEC' });
  });
  it('deux matières de même nom : pas de boucle sans fin', () => {
    expect(abreger([m('a', 'Dictée'), m('b', 'Dictée')])).toEqual({ a: 'Dictée', b: 'Dictée' });
  });
});
