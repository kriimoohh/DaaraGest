import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { ajouterAffectation, listerAffectations, modifierMatieresAffectation } from './personnel.service';
import { assertProfPeutSaisirNotes } from '../../utils/teachingPolicy';

// Rapport de test du 30/11/2026 : l'affectation ne se faisait que par classe entière (toutes les
// matières). Un professeur de Dictée pouvait donc saisir les notes de Calcul. On peut désormais
// choisir ses matières, et la politique stricte de saisie l'applique.
const RUN = randomUUID().slice(0, 8);
const E = `af-etab-${RUN}`, AN = randomUUID(), FIL = `af-fil-${RUN}`, CL = randomUUID(), CL_AUTRE = randomUUID();
const CALCUL = randomUUID(), DICTEE = randomUUID(), HORS = randomUUID();
const U = `af-u-${RUN}`, P = `af-p-${RUN}`;

async function nettoyer() {
  await prisma.personnelMatiereClasse.deleteMany({ where: { classe: { etablissement_id: E } } });
  await prisma.classeMatiere.deleteMany({ where: { classe: { etablissement_id: E } } });
  await prisma.classe.deleteMany({ where: { etablissement_id: E } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: E } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: E } });
  await prisma.personnel.deleteMany({ where: { utilisateur: { etablissement_id: E } } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: E } });
  await prisma.configNotes.deleteMany({ where: { etablissement_id: E } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: E } });
  await prisma.etablissement.deleteMany({ where: { id: E } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.create({ data: { id: E, nom_fr: 'Affectations', code: `AF${RUN.slice(0, 4).toUpperCase()}` } });
  await prisma.anneeScolaire.create({ data: { id: AN, etablissement_id: E, libelle: 'N', active: true, date_debut: new Date(Date.now() - 30 * 86_400_000), date_fin: new Date(Date.now() + 250 * 86_400_000) } });
  await prisma.filiere.create({ data: { id: FIL, etablissement_id: E, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  for (const [id, nom] of [[CALCUL, 'Calcul'], [DICTEE, 'Dictée'], [HORS, 'Hors programme']] as const)
    await prisma.matiere.create({ data: { id, etablissement_id: E, nom_fr: nom, filiere_id: FIL } });
  for (const id of [CL, CL_AUTRE])
    await prisma.classe.create({ data: { id, etablissement_id: E, annee_scolaire_id: AN, nom_fr: id === CL ? 'CM1' : 'CM2', filiere_id: FIL } });
  await prisma.classeMatiere.createMany({ data: [{ classe_id: CL, matiere_id: CALCUL }, { classe_id: CL, matiere_id: DICTEE }, { classe_id: CL_AUTRE, matiere_id: CALCUL }] });
  const role = await prisma.role.upsert({ where: { libelle_fr: 'professeur' }, update: {}, create: { libelle_fr: 'professeur' } });
  await prisma.utilisateur.create({ data: { id: U, etablissement_id: E, role_id: role.id, nom_fr: 'Prof', identifiant: U, mot_de_passe: 'x' } });
  await prisma.personnel.create({ data: { id: P, utilisateur_id: U } });
});

afterAll(async () => { await nettoyer(); await prisma.$disconnect(); });

const peutSaisir = (matiere: string) =>
  assertProfPeutSaisirNotes('professeur', U, CL, [matiere], E).then(() => true, () => false);

describe('Affectations par matière', () => {
  it('sans liste : toute la classe (comportement historique), avec le programme renvoyé', async () => {
    const [a] = await ajouterAffectation(P, E, { classe_id: CL_AUTRE });
    expect(a.matiere_ids).toEqual([CALCUL]);
    expect(a.programme.map(m => m.nom_fr)).toEqual(['Calcul']);
  });

  it('une seule matière : le professeur ne saisit que celle-là', async () => {
    const liste = await ajouterAffectation(P, E, { classe_id: CL, matiere_ids: [DICTEE] });
    const cm1 = liste.find(a => a.classe.id === CL)!;
    expect(cm1.matiere_ids).toEqual([DICTEE]);
    expect(cm1.programme.map(m => m.nom_fr)).toEqual(['Calcul', 'Dictée']);
    expect(await peutSaisir(DICTEE)).toBe(true);
    expect(await peutSaisir(CALCUL)).toBe(false);
  });

  it('modifier les matières remplace l\'ensemble', async () => {
    await modifierMatieresAffectation(P, CL, E, [CALCUL]);
    expect(await peutSaisir(CALCUL)).toBe(true);
    expect(await peutSaisir(DICTEE)).toBe(false);
    const cm1 = (await listerAffectations(P, E, AN)).find(a => a.classe.id === CL)!;
    expect(cm1.matiere_ids).toEqual([CALCUL]);
  });

  it('matière hors programme refusée ; classe non affectée → introuvable', async () => {
    await expect(ajouterAffectation(P, E, { classe_id: CL, matiere_ids: [HORS] })).rejects.toThrow(/programme/);
    await expect(modifierMatieresAffectation(P, CL, E, [HORS])).rejects.toThrow(/programme/);
    await prisma.personnelMatiereClasse.deleteMany({ where: { personnel_id: P, classe_id: CL_AUTRE } });
    await expect(modifierMatieresAffectation(P, CL_AUTRE, E, [CALCUL])).rejects.toThrow(/introuvable/);
  });
});
