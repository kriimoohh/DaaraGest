import { describe, it, expect, vi } from 'vitest';
import { genererCode, hacherCode, hacherJeton } from './famille.service';

vi.mock('../../config/database', () => ({ default: {}, horsIsolation: (f: () => unknown) => f(), definirTenant: () => {} }));

describe('codes de connexion famille', () => {
  it('toujours 6 chiffres (zéros en tête conservés)', () => {
    for (let i = 0; i < 500; i++) expect(genererCode()).toMatch(/^\d{6}$/);
  });

  it('haché : jamais le code en clair, lié à l\'école ET au numéro', () => {
    const h = hacherCode('123456', 'etab-a', '+221771234567');
    expect(h).not.toContain('123456');
    expect(h).toBe(hacherCode('123456', 'etab-a', '+221771234567'));
    expect(h).not.toBe(hacherCode('123456', 'etab-b', '+221771234567'));
    expect(h).not.toBe(hacherCode('123456', 'etab-a', '+221771234568'));
    expect(h).not.toBe(hacherCode('123457', 'etab-a', '+221771234567'));
  });

  it('jeton de renouvellement haché de façon stable', () => {
    expect(hacherJeton('abc')).toBe(hacherJeton('abc'));
    expect(hacherJeton('abc')).not.toBe('abc');
  });
});
