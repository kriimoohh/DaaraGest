import { describe, expect, it } from 'vitest';
import { genererMotDePasseTemporaire, validerForceMotDePasse } from './passwordPolicy';

describe('genererMotDePasseTemporaire', () => {
  const lot = Array.from({ length: 500 }, () => genererMotDePasseTemporaire());

  it('respecte la politique', () => {
    for (const mdp of lot) expect(validerForceMotDePasse(mdp).valide).toBe(true);
  });

  it('donne un mot de passe différent à chaque appel', () => {
    expect(new Set(lot).size).toBe(lot.length);
  });
});
