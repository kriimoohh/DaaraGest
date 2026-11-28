import { describe, it, expect } from 'vitest';
import { normaliserTelephone, masquerTelephone, ECHANTILLONS_TELEPHONE } from './telephone';

describe('normaliserTelephone', () => {
  it.each(ECHANTILLONS_TELEPHONE)('%j → %j', (entree, attendu) => {
    expect(normaliserTelephone(entree)).toBe(attendu);
  });
});

describe('masquerTelephone', () => {
  it('ne garde que l\'indicatif, les 2 premiers et les 2 derniers chiffres', () => {
    expect(masquerTelephone('+221771234567')).toBe('+22177•••••67');
  });
  it('valeur vide ou trop courte → masquée entièrement', () => {
    expect(masquerTelephone('')).toBe('•••');
    expect(masquerTelephone(null)).toBe('•••');
    expect(masquerTelephone('+2217')).toBe('•••');
  });
});
