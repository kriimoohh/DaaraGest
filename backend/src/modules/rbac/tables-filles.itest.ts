import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma, { contexteTenant } from '../../config/database';
import { bulkUpsertPresences, inscrireEleve as inscrireActivite, listerPresences } from '../activites/activites.service';
import { bulkUpsertNotesEvaluation } from '../evaluations/evaluations.service';
import { bulkInscrireEleves, inscrireEleve } from '../eleves/eleves.service';
import { bulkCreerPaiementEleve, creerPaiementEleve } from '../finances/finances.service';

// Tables « filles » (sans etablissement_id, donc SANS politique RLS) : seul le code les protège.
// PostgreSQL vérifie les clés étrangères sans appliquer la RLS : un identifiant d'une autre école est
// donc accepté si le service ne le contrôle pas. Chaque test s'exécute, comme en production, dans le
// contexte de l'école A et vise des lignes de l'école B.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const ecole = (l: 'A' | 'B') => ({
  etab: `tf-${l}-${RUN}`, annee: `tf-an-${l}-${RUN}`, filiere: `tf-fi-${l}-${RUN}`, classe: `tf-cl-${l}-${RUN}`,
  matiere: `tf-ma-${l}-${RUN}`, eleve: `tf-el-${l}-${RUN}`, inscription: `tf-in-${l}-${RUN}`,
  eval: `tf-ev-${l}-${RUN}`, activite: `tf-ac-${l}-${RUN}`, seance: `tf-se-${l}-${RUN}`, code: `T${l}${RUN.slice(0, 4)}`,
});
const A = ecole('A'), B = ecole('B');
const etabs = { in: [A.etab, B.etab] };
const chezA = <T>(fn: () => Promise<T>) => contexteTenant.run({ etablissement_id: A.etab }, async () => await fn());

beforeAll(async () => {
  for (const e of [A, B]) {
    await prisma.etablissement.create({ data: { id: e.etab, nom_fr: e.etab, code: e.code } });
    await prisma.anneeScolaire.create({ data: { id: e.annee, etablissement_id: e.etab, libelle: '2026-2027', active: true, date_debut: new Date('2026-10-01'), date_fin: new Date('2027-07-31') } });
    await prisma.filiere.create({ data: { id: e.filiere, etablissement_id: e.etab, code: 'FR', nom_fr: 'FR' } });
    await prisma.classe.create({ data: { id: e.classe, etablissement_id: e.etab, annee_scolaire_id: e.annee, nom_fr: 'CM1', filiere_id: e.filiere } });
    await prisma.matiere.create({ data: { id: e.matiere, etablissement_id: e.etab, nom_fr: 'Calcul', filiere_id: e.filiere } });
    await prisma.eleve.create({ data: { id: e.eleve, etablissement_id: e.etab, matricule: e.eleve, nom_fr: 'Test', prenom_fr: 'T', date_naissance: new Date('2016-01-01'), sexe: 'M' } });
    await prisma.evaluation.create({ data: { id: e.eval, etablissement_id: e.etab, classe_id: e.classe, matiere_id: e.matiere, annee_scolaire_id: e.annee, periode: 1, titre: 'Dictée', type: 'devoir', date: new Date('2026-11-01'), coefficient: 1, note_max: 10, created_by: 'x' } });
    await prisma.activite.create({ data: { id: e.activite, etablissement_id: e.etab, nom_fr: 'Foot' } });
    await prisma.seanceActivite.create({ data: { id: e.seance, activite_id: e.activite, date: new Date('2026-11-02') } });
  }
  await prisma.inscription.create({ data: { id: B.inscription, eleve_id: B.eleve, annee_scolaire_id: B.annee } });
  await prisma.presenceActivite.create({ data: { seance_id: B.seance, eleve_id: B.eleve, statut: 'present' } });
});

afterAll(async () => {
  const eleve = { etablissement_id: etabs };
  await prisma.presenceActivite.deleteMany({ where: { eleve } });
  await prisma.inscriptionActivite.deleteMany({ where: { eleve } });
  await prisma.noteEvaluation.deleteMany({ where: { eleve } });
  await prisma.paiementEleve.deleteMany({ where: { eleve } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { eleve } } });
  await prisma.inscription.deleteMany({ where: { eleve } });
  await prisma.seanceActivite.deleteMany({ where: { activite: { etablissement_id: etabs } } });
  await prisma.activite.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.evaluation.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.eleve.deleteMany({ where: eleve });
  await prisma.matiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.auditLog.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
  await prisma.$disconnect();
});

describe('Tables filles — un identifiant d\'une autre école est refusé', () => {
  it('note d\'évaluation pour un élève de B', async () => {
    await expect(chezA(() => bulkUpsertNotesEvaluation(A.eval, A.etab, [{ eleve_id: B.eleve, valeur: 1, absent: false }]))).rejects.toThrow('Élève introuvable');
    expect(await prisma.noteEvaluation.count({ where: { eleve_id: B.eleve } })).toBe(0);
  });

  it('présences d\'une séance d\'activité de B : lecture', async () => {
    await expect(chezA(() => listerPresences(B.seance, A.activite, A.etab))).rejects.toThrow('Séance introuvable');
  });

  it('présence d\'un élève de B dans une séance de A', async () => {
    await expect(chezA(() => bulkUpsertPresences(A.seance, A.activite, A.etab, [{ eleve_id: B.eleve, statut: 'absent' }]))).rejects.toThrow('Élève introuvable');
    expect(await prisma.presenceActivite.count({ where: { seance_id: A.seance, eleve_id: B.eleve } })).toBe(0);
  });

  it('inscription à une activité : élève ou année de B', async () => {
    await expect(chezA(() => inscrireActivite(A.activite, A.etab, { eleve_id: B.eleve, annee_scolaire_id: A.annee }))).rejects.toThrow('Élève introuvable');
    await expect(chezA(() => inscrireActivite(A.activite, A.etab, { eleve_id: A.eleve, annee_scolaire_id: B.annee }))).rejects.toThrow('Année scolaire introuvable');
    expect(await prisma.inscriptionActivite.count({ where: { activite_id: A.activite } })).toBe(0);
  });

  it('inscription scolaire : année ou classe de B', async () => {
    await expect(chezA(() => inscrireEleve(A.eleve, A.etab, { annee_scolaire_id: B.annee }))).rejects.toThrow('Année scolaire introuvable');
    await expect(chezA(() => inscrireEleve(A.eleve, A.etab, { annee_scolaire_id: A.annee, classe_fr_id: B.classe }))).rejects.toThrow('Classe introuvable');
    await expect(chezA(() => bulkInscrireEleves([A.eleve], A.etab, { annee_scolaire_id: B.annee }))).rejects.toThrow('Année scolaire introuvable');
    await expect(chezA(() => bulkInscrireEleves([A.eleve], A.etab, { annee_scolaire_id: A.annee, classe_fr_id: B.classe }))).rejects.toThrow('Classe introuvable');
    expect(await prisma.inscription.count({ where: { eleve_id: A.eleve } })).toBe(0);
  });

  it('paiement rattaché à une inscription de B', async () => {
    const p = { inscription_id: B.inscription, type: 'mensualite' as const, montant: 1000, mois: 11, annee: 2026 };
    await expect(chezA(() => creerPaiementEleve(A.etab, { ...p, eleve_id: A.eleve }, 'x'))).rejects.toThrow('Inscription introuvable');
    await expect(chezA(() => bulkCreerPaiementEleve(A.etab, { ...p, eleve_ids: [A.eleve] }, 'x'))).rejects.toThrow('Inscription introuvable');
    expect(await prisma.paiementEleve.count({ where: { eleve_id: A.eleve } })).toBe(0);
  });
});

describe('Tables filles — l\'usage normal reste permis', () => {
  it('mêmes opérations avec les identifiants de A', async () => {
    await chezA(async () => {
      const insc = await inscrireEleve(A.eleve, A.etab, { annee_scolaire_id: A.annee, classe_fr_id: A.classe });
      expect(insc.classes).toHaveLength(1);
      await inscrireActivite(A.activite, A.etab, { eleve_id: A.eleve, annee_scolaire_id: A.annee });
      await bulkUpsertPresences(A.seance, A.activite, A.etab, [{ eleve_id: A.eleve, statut: 'present' }]);
      expect(await listerPresences(A.seance, A.activite, A.etab)).toHaveLength(1);
      expect((await bulkUpsertNotesEvaluation(A.eval, A.etab, [{ eleve_id: A.eleve, valeur: 8, absent: false }])).enregistrees).toHaveLength(1);
      const paiement = await creerPaiementEleve(A.etab, { eleve_id: A.eleve, inscription_id: insc.id, type: 'mensualite', montant: 1000, mois: 11, annee: 2026 }, 'x');
      expect(paiement.inscription_id).toBe(insc.id);
    });
  });
});
