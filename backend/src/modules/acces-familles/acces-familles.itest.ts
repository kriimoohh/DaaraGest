import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { listerElevesInjoignables, raisonInjoignable } from './acces-familles.service';

const RUN = randomUUID().slice(0, 8);
const etab = `inj-etab-${RUN}`;
const autre = `inj-autre-${RUN}`;
const annee = `inj-annee-${RUN}`;
const anneeAutre = `inj-annee-autre-${RUN}`;
const fil = `inj-fil-${RUN}`;
const classe = `inj-classe-${RUN}`;

async function nettoyer() {
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [annee, anneeAutre] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [annee, anneeAutre] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: { in: [etab, autre] } } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: { in: [etab, autre] } } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etab } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etab } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: { in: [etab, autre] } } });
  await prisma.etablissement.deleteMany({ where: { id: { in: [etab, autre] } } });
}

async function eleve(etablissement_id: string, annee_id: string, nom: string, parents: { telephone: string; telephone_norm: string | null }[], opts: { actif?: boolean; statut?: string } = {}) {
  const id = `inj-${nom}-${RUN}`;
  await prisma.eleve.create({ data: { id, etablissement_id, matricule: id, nom_fr: nom, prenom_fr: 'P', sexe: 'M', date_naissance: new Date('2016-01-01'), actif: opts.actif ?? true } });
  for (const p of parents) await prisma.parent.create({ data: { eleve_id: id, nom_fr: `Parent ${nom}`, lien: 'pere', ...p } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee_id, statut: opts.statut ?? 'actif' } });
  if (etablissement_id === etab) await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
  return id;
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [
    { id: etab, nom_fr: 'Inj', code: `INJ${RUN.slice(0, 3).toUpperCase()}` },
    { id: autre, nom_fr: 'Inj autre', code: `INK${RUN.slice(0, 3).toUpperCase()}` },
  ] });
  const dates = { date_debut: new Date(Date.now() - 90 * 86_400_000), date_fin: new Date(Date.now() + 200 * 86_400_000) };
  await prisma.anneeScolaire.create({ data: { id: annee, etablissement_id: etab, libelle: '2025-2026', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeAutre, etablissement_id: autre, libelle: '2025-2026', active: true, ...dates } });
  await prisma.filiere.create({ data: { id: fil, etablissement_id: etab, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.classe.create({ data: { id: classe, etablissement_id: etab, annee_scolaire_id: annee, nom_fr: 'CM1', filiere_id: fil } });

  await eleve(etab, annee, 'Joignable', [{ telephone: '771234567', telephone_norm: '+221771234567' }, { telephone: 'néant', telephone_norm: null }]);
  await eleve(etab, annee, 'SansParent', []);
  await eleve(etab, annee, 'Vide', [{ telephone: '', telephone_norm: null }]);
  await eleve(etab, annee, 'Illisible', [{ telephone: '77 12', telephone_norm: null }]);
  await eleve(etab, annee, 'Desactive', [], { actif: false });
  await eleve(etab, annee, 'Abandon', [], { statut: 'abandonne' });
  await eleve(autre, anneeAutre, 'AutreEcole', []);
});

afterAll(async () => { await nettoyer(); await prisma.$disconnect(); });

describe('raisonInjoignable', () => {
  it('au moins un numéro lisible → joignable', () => {
    expect(raisonInjoignable([{ telephone: 'x', telephone_norm: null }, { telephone: '77', telephone_norm: '+221771234567' }])).toBeNull();
  });
  it('aucun parent / numéros vides / numéros illisibles', () => {
    expect(raisonInjoignable([])).toBe('aucun_parent');
    expect(raisonInjoignable([{ telephone: '  ', telephone_norm: null }])).toBe('numero_absent');
    expect(raisonInjoignable([{ telephone: '', telephone_norm: null }, { telephone: '77 12', telephone_norm: null }])).toBe('numero_illisible');
  });
});

describe('listerElevesInjoignables', () => {
  it('liste les inscrits actifs de l\'école sans numéro lisible, avec la raison et la classe', async () => {
    const r = await listerElevesInjoignables(etab);
    // Joignable, SansParent, Vide, Illisible ; exclus : Desactive (élève inactif) et Abandon (inscription non active).
    expect(r.total_inscrits).toBe(4);
    expect(r.eleves.map(e => [e.nom_fr, e.raison, e.classes])).toEqual([
      ['Illisible', 'numero_illisible', ['CM1']],
      ['SansParent', 'aucun_parent', ['CM1']],
      ['Vide', 'numero_absent', ['CM1']],
    ]);
  });

  it('n\'inclut jamais les élèves d\'une autre école', async () => {
    const r = await listerElevesInjoignables(etab);
    expect(r.eleves.some(e => e.nom_fr === 'AutreEcole')).toBe(false);
  });
});
