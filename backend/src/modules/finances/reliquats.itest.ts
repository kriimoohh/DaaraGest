import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { getReliquats, moisEcoules } from './finances.service';

const RUN = randomUUID().slice(0, 8);
const E = `rel-etab-${RUN}`, passee = `rel-n1-${RUN}`, active = `rel-n-${RUN}`;
const awa = `rel-awa-${RUN}`, ali = `rel-ali-${RUN}`;
const DECEMBRE = new Date('2026-12-26T10:00:00Z');
const cles = (m: { mois: number; annee: number }[]) => m.map(x => `${x.mois}-${x.annee}`);

async function nettoyer() {
  await prisma.paiementEleve.deleteMany({ where: { eleve: { etablissement_id: E } } });
  await prisma.inscription.deleteMany({ where: { eleve: { etablissement_id: E } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: E } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: E } });
  await prisma.tarif.deleteMany({ where: { etablissement_id: E } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: E } });
  await prisma.etablissement.deleteMany({ where: { id: E } });
}

beforeAll(async () => {
  await prisma.etablissement.create({ data: { id: E, nom_fr: 'Reliquats', code: `RE${RUN.slice(0, 4)}` } });
  await prisma.anneeScolaire.create({ data: { id: passee, etablissement_id: E, libelle: '2025-2026', date_debut: new Date('2025-10-01'), date_fin: new Date('2026-07-31') } });
  await prisma.anneeScolaire.create({ data: { id: active, etablissement_id: E, libelle: '2026-2027', active: true, date_debut: new Date('2026-10-01'), date_fin: new Date('2027-07-31') } });
  for (const id of [awa, ali]) await prisma.eleve.create({ data: { id, etablissement_id: E, matricule: id, nom_fr: id, prenom_fr: 'X', sexe: 'F', date_naissance: new Date('2016-01-01') } });
  await prisma.parent.create({ data: { eleve_id: awa, nom_fr: 'P', lien: 'mere', telephone: '771234567' } });
  // Awa : inscrite les deux années, et deux fois cette année.
  for (const a of [passee, active, active]) await prisma.inscription.create({ data: { eleve_id: awa, annee_scolaire_id: a } });
  await prisma.inscription.create({ data: { eleve_id: ali, annee_scolaire_id: active } });
  const mensualite = { type: 'mensualite', montant: 7500, annee: 2026 };
  await prisma.paiementEleve.create({ data: { ...mensualite, eleve_id: ali, mois: 10 } });
  await prisma.paiementEleve.create({ data: { ...mensualite, eleve_id: ali, mois: 11, statut: 'impaye' } });
});

afterAll(async () => { await nettoyer(); await prisma.$disconnect(); });

describe('mois dus', () => {
  const debut = new Date('2025-10-01'), fin = new Date('2026-07-31');
  it('en décembre : d\'octobre à décembre, sans doublon', () => {
    expect(cles(moisEcoules(debut, fin, new Date('2025-12-26')))).toEqual(['10-2025', '11-2025', '12-2025']);
  });
  it('en mars : passe le changement d\'année', () => {
    expect(cles(moisEcoules(debut, fin, new Date('2026-03-01')))).toEqual(['10-2025', '11-2025', '12-2025', '1-2026', '2-2026', '3-2026']);
  });
  it('année terminée : s\'arrête à son dernier mois ; année à venir : rien', () => {
    expect(cles(moisEcoules(debut, fin, DECEMBRE))).toHaveLength(10);
    expect(moisEcoules(debut, fin, new Date('2025-09-15'))).toEqual([]);
  });
});

describe('reliquats', () => {
  it('une ligne par élève, sur la seule année active, avec le téléphone du parent', async () => {
    const r = await getReliquats(E, undefined, undefined, undefined, DECEMBRE);
    expect(r.map(x => x.eleve.id)).toEqual([awa, ali]);
    expect(cles(r[0].mois_manquants)).toEqual(['10-2026', '11-2026', '12-2026']);
    expect(r[0]).toMatchObject({ nb_mois_dus: 3, montant_du: 22500, parent_telephone: '771234567' });
  });
  it('un mois payé est soldé, un mois marqué « non payé » reste dû', async () => {
    const r = (await getReliquats(E, active, undefined, undefined, DECEMBRE)).find(x => x.eleve.id === ali)!;
    expect(cles(r.mois_manquants)).toEqual(['11-2026', '12-2026']);
  });
  it('un mois précis : les inscrits de l\'année qui le contient ; hors année, personne', async () => {
    expect((await getReliquats(E, undefined, 3, 2026)).map(x => x.eleve.id)).toEqual([awa]);
    expect((await getReliquats(E, undefined, 10, 2026)).map(x => x.eleve.id)).toEqual([awa]);
    expect(await getReliquats(E, undefined, 8, 2026)).toEqual([]);
  });
  it('montant : le tarif MENSUALITE de l\'école s\'il est actif, sinon la valeur par défaut', async () => {
    const du = async () => (await getReliquats(E, undefined, 10, 2026))[0].montant_du;
    await prisma.tarif.create({ data: { etablissement_id: E, code: 'MENSUALITE', libelle_fr: 'Mensualité', montant_defaut: 10000 } });
    expect(await du()).toBe(10000);
    await prisma.tarif.updateMany({ where: { etablissement_id: E }, data: { actif: false } });
    expect(await du()).toBe(7500);
  });
});
