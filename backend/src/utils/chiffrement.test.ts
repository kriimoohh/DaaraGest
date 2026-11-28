import { describe, it, expect } from 'vitest';
import { chiffrer, dechiffrer } from './chiffrement';

const CLE = 'une-cle-de-chiffrement-de-test-tres-longue-0123456789';

describe('chiffrement des secrets', () => {
  it('aller-retour', () => {
    expect(dechiffrer(chiffrer('EAAG-jeton-meta', CLE), CLE)).toBe('EAAG-jeton-meta');
  });

  it('le texte clair n\'apparaît pas et deux chiffrements diffèrent (IV aléatoire)', () => {
    const a = chiffrer('EAAG-jeton-meta', CLE);
    const b = chiffrer('EAAG-jeton-meta', CLE);
    expect(a).not.toContain('EAAG');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1:')).toBe(true);
  });

  it('mauvaise clé → refus', () => {
    expect(() => dechiffrer(chiffrer('secret', CLE), `${CLE}-autre`)).toThrow();
  });

  it('valeur altérée → refus', () => {
    const [v, iv, tag, ct] = chiffrer('secret', CLE).split(':');
    const altere = Buffer.from(ct, 'base64');
    altere[0] ^= 1;
    expect(() => dechiffrer([v, iv, tag, altere.toString('base64')].join(':'), CLE)).toThrow();
  });

  it('clé absente ou trop courte → refus explicite', () => {
    expect(() => chiffrer('x', '')).toThrow(/32 caractères/);
    expect(() => chiffrer('x', 'courte')).toThrow(/32 caractères/);
  });

  it('format inconnu → refus', () => {
    expect(() => dechiffrer('texte-en-clair', CLE)).toThrow(/Format/);
  });
});
