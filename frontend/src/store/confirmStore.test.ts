import { describe, it, expect } from 'vitest';
import { confirmer, useConfirmStore } from './confirmStore';

describe('confirmer()', () => {
  it('résout selon la réponse, et une nouvelle demande vaut « non » pour la précédente', async () => {
    const oui = confirmer({ message: 'A ?' });
    expect(useConfirmStore.getState().demande?.message).toBe('A ?');
    useConfirmStore.getState().repondre(true);
    expect(await oui).toBe(true);
    expect(useConfirmStore.getState().demande).toBeNull();

    const premiere = confirmer({ message: 'B ?' });
    const seconde = confirmer({ message: 'C ?' });
    expect(await premiere).toBe(false);
    useConfirmStore.getState().repondre(false);
    expect(await seconde).toBe(false);
  });
});
