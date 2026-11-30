import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { listerEleves } from './eleves.service';

// Rapport de test du 30/11/2026 : « ZZTEST Awa » (nom puis prénom) ne trouvait rien.
const RUN = randomUUID().slice(0, 8);
const etab = `rech-etab-${RUN}`;

async function nettoyer() {
  await prisma.eleve.deleteMany({ where: { etablissement_id: etab } });
  await prisma.etablissement.deleteMany({ where: { id: etab } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.create({ data: { id: etab, nom_fr: 'Recherche', code: `RE${RUN.slice(0, 4).toUpperCase()}` } });
  const naissance = new Date('2016-01-01');
  await prisma.eleve.createMany({ data: [
    { etablissement_id: etab, matricule: `RE-${RUN}-1`, nom_fr: 'Diop', prenom_fr: 'Awa', sexe: 'F', date_naissance: naissance },
    { etablissement_id: etab, matricule: `RE-${RUN}-2`, nom_fr: 'Diop', prenom_fr: 'Moussa', sexe: 'M', date_naissance: naissance },
    { etablissement_id: etab, matricule: `RE-${RUN}-3`, nom_fr: 'Fall', prenom_fr: 'Awa', sexe: 'F', date_naissance: naissance },
  ] });
});

afterAll(async () => { await nettoyer(); await prisma.$disconnect(); });

const prenoms = async (q: string) => (await listerEleves(etab, 1, 20, q)).data.map(e => `${e.prenom_fr} ${e.nom_fr}`).sort();

describe('Recherche d\'élèves', () => {
  it('« Nom Prénom » et « Prénom Nom » trouvent l\'élève, quelle que soit la casse', async () => {
    expect(await prenoms('Diop Awa')).toEqual(['Awa Diop']);
    expect(await prenoms('awa  DIOP ')).toEqual(['Awa Diop']);
  });
  it('un seul mot cherche toujours dans le nom, le prénom et le matricule', async () => {
    expect(await prenoms('Awa')).toEqual(['Awa Diop', 'Awa Fall']);
    expect(await prenoms('diop')).toEqual(['Awa Diop', 'Moussa Diop']);
    expect(await prenoms(`RE-${RUN}-3`)).toEqual(['Awa Fall']);
  });
  it('chaque mot doit correspondre', async () => {
    expect(await prenoms('Diop Fall')).toEqual([]);
  });
});
