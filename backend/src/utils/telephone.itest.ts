import { describe, it, expect, afterAll } from 'vitest';
import prisma from '../config/database';
import { normaliserTelephone, ECHANTILLONS_TELEPHONE } from './telephone';

// La migration famille_socle remplit Parent.telephone_norm avec la fonction SQL normaliser_telephone ;
// l'application utilise normaliserTelephone (TS). Elles doivent rester identiques, sinon une famille
// enregistrée avant la migration ne serait pas reconnue de la même façon qu'une famille saisie après.

afterAll(async () => { await prisma.$disconnect(); });

describe('normalisation des téléphones — SQL ≡ TypeScript', () => {
  it.each(ECHANTILLONS_TELEPHONE)('%j', async (entree) => {
    const [ligne] = await prisma.$queryRaw<{ n: string | null }[]>`SELECT normaliser_telephone(${entree}::text) AS n`;
    expect(ligne.n).toBe(normaliserTelephone(entree));
  });
});
