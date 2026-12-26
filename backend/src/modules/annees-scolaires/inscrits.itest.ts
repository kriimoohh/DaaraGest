import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { listerAnneesScolaires } from './annees-scolaires.service';
import { listerEleves } from '../eleves/eleves.service';

const RUN = randomUUID().slice(0, 8);
const E = `ins-etab-${RUN}`, n1 = `ins-n1-${RUN}`, n2 = `ins-n2-${RUN}`;
const eleves = ['a', 'b', 'c'].map(x => `ins-${x}-${RUN}`);

beforeAll(async () => {
  await prisma.etablissement.create({ data: { id: E, nom_fr: 'Inscrits', code: `IN${RUN.slice(0, 4)}` } });
  for (const [id, an] of [[n1, 2025], [n2, 2026]] as const) {
    await prisma.anneeScolaire.create({ data: { id, etablissement_id: E, libelle: `${an}`, date_debut: new Date(`${an}-10-01`), date_fin: new Date(`${an + 1}-07-31`) } });
  }
  for (const id of eleves) await prisma.eleve.create({ data: { id, etablissement_id: E, matricule: id, nom_fr: id, prenom_fr: 'X', sexe: 'F', date_naissance: new Date('2016-01-01') } });
  // a : inscrit deux fois la même année ; b : inscription annulée ; c : aucune inscription.
  for (const annee_scolaire_id of [n1, n2, n2]) await prisma.inscription.create({ data: { eleve_id: eleves[0], annee_scolaire_id } });
  await prisma.inscription.create({ data: { eleve_id: eleves[1], annee_scolaire_id: n2, statut: 'annule' } });
});

afterAll(async () => {
  await prisma.inscription.deleteMany({ where: { eleve: { etablissement_id: E } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: E } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: E } });
  await prisma.etablissement.deleteMany({ where: { id: E } });
  await prisma.$disconnect();
});

describe('élèves inscrits par année', () => {
  it('compte chaque élève une fois, sans les inscriptions inactives', async () => {
    expect((await listerAnneesScolaires(E)).map(a => a.nb_eleves)).toEqual([1, 1]);
    const inscrits = await listerEleves(E, 1, 20, undefined, undefined, undefined, undefined, undefined, undefined, null, n2);
    expect(inscrits.total).toBe(1);
    expect((await listerEleves(E)).total).toBe(3);
  });
});
