import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { demarrageEcole, JOURS_ECOLE_RECENTE } from './demarrage';
import { masquerModule, viderCacheModules } from '../modules-ecole/modules.service';

// Démarrage guidé : chaque étape se coche d'après les données de l'école ; l'étape « fiches famille »
// disparaît si l'espace famille est caché ; plus rien n'est proposé à une école ancienne ou prête.

const RUN = randomUUID().slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
const E = `dg-${RUN}`;
const annee = randomUUID(), fil = randomUUID(), c1 = randomUUID(), c2 = randomUUID(), mat = randomUUID();
const user = `dg-u-${RUN}`, pers = `dg-p-${RUN}`, eleve = `dg-e-${RUN}`;

async function nettoyer() {
  await prisma.personnelMatiereClasse.deleteMany({ where: { annee_scolaire_id: annee } });
  await prisma.personnel.deleteMany({ where: { id: pers } });
  await prisma.auditLog.deleteMany({ where: { etablissement_id: E } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: E } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: annee } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: E } });
  await prisma.classeMatiere.deleteMany({ where: { classe_id: { in: [c1, c2] } } });
  await prisma.classe.deleteMany({ where: { etablissement_id: E } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: E } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: E } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: E } });
  await prisma.codeConnexionFamille.deleteMany({ where: { etablissement_id: E } });
  await prisma.moduleEtablissement.deleteMany({ where: { etablissement_id: E } });
  await prisma.etablissement.deleteMany({ where: { id: E } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.create({ data: { id: E, nom_fr: 'École neuve', code: `DG${RUN.slice(0, 4)}` } });
  viderCacheModules();
});
afterAll(async () => { await nettoyer(); await prisma.$disconnect(); });

const etat = async (maintenant?: Date) => {
  const d = await demarrageEcole(E, maintenant);
  return { afficher: d.afficher, faits: d.etapes.filter(e => e.fait).map(e => e.cle), cles: d.etapes.map(e => e.cle) };
};

describe('démarrage guidé', () => {
  it('les étapes se cochent au fil de la mise en route', async () => {
    expect(await etat()).toEqual({ afficher: true, faits: [], cles: ['annee', 'classes', 'programme', 'eleves', 'professeurs', 'fiches_famille'] });

    const dates = { date_debut: new Date(), date_fin: new Date(Date.now() + 200 * 86_400_000) };
    await prisma.anneeScolaire.create({ data: { id: annee, etablissement_id: E, libelle: '2026-2027', active: true, ...dates } });
    await prisma.filiere.create({ data: { id: fil, etablissement_id: E, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
    await prisma.classe.createMany({ data: [
      { id: c1, etablissement_id: E, annee_scolaire_id: annee, nom_fr: 'CI', filiere_id: fil },
      { id: c2, etablissement_id: E, annee_scolaire_id: annee, nom_fr: 'CP', filiere_id: fil },
    ] });
    await prisma.matiere.create({ data: { id: mat, etablissement_id: E, nom_fr: 'Lecture', filiere_id: fil } });
    await prisma.classeMatiere.create({ data: { classe_id: c1, matiere_id: mat } });
    // Programme d'une seule des deux classes : étape pas encore faite.
    expect((await etat()).faits).toEqual(['annee', 'classes']);

    await prisma.classeMatiere.create({ data: { classe_id: c2, matiere_id: mat } });
    await prisma.eleve.create({ data: { id: eleve, etablissement_id: E, matricule: eleve, nom_fr: 'Ba', prenom_fr: 'Awa', sexe: 'F', date_naissance: new Date('2019-01-01') } });
    await prisma.inscription.create({ data: { eleve_id: eleve, annee_scolaire_id: annee, statut: 'actif' } });
    const role = await prisma.role.upsert({ where: { libelle_fr: 'professeur' }, update: {}, create: { libelle_fr: 'professeur' } });
    await prisma.utilisateur.create({ data: { id: user, etablissement_id: E, role_id: role.id, nom_fr: 'Prof', identifiant: `p-${RUN}`, mot_de_passe: 'x' } });
    await prisma.personnel.create({ data: { id: pers, utilisateur_id: user } });
    await prisma.personnelMatiereClasse.create({ data: { personnel_id: pers, classe_id: c1, matiere_id: mat, annee_scolaire_id: annee } });
    expect((await etat()).faits).toEqual(['annee', 'classes', 'programme', 'eleves', 'professeurs']);

    await prisma.codeConnexionFamille.create({ data: { etablissement_id: E, telephone: '+221770000000', code_hash: 'x', origine: 'fiche', expires_at: new Date(Date.now() + 86_400_000) } });
    // Tout est fait : plus rien à proposer.
    expect(await etat()).toMatchObject({ afficher: false, faits: ['annee', 'classes', 'programme', 'eleves', 'professeurs', 'fiches_famille'] });
  });

  it('sans espace famille (masqué), pas d\'étape « fiches famille »', async () => {
    await masquerModule(E, 'espace_famille', true, user);
    expect((await etat()).cles).not.toContain('fiches_famille');
    await masquerModule(E, 'espace_famille', false, user);
  });

  it('rien n\'est proposé à une école ancienne, même incomplète', async () => {
    await prisma.codeConnexionFamille.deleteMany({ where: { etablissement_id: E } });
    expect((await etat()).afficher).toBe(true);
    const plusTard = new Date(Date.now() + (JOURS_ECOLE_RECENTE + 1) * 86_400_000);
    expect((await etat(plusTard)).afficher).toBe(false);
  });
});
