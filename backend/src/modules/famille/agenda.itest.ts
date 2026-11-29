import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from './famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { agendaEleve, lundiDe } from './agenda';
import { creerEvenement } from '../calendrier/calendrier.service';

// Lot Agenda : semaine d'un élève (cours de ses classes, devoirs à rendre, événements visibles par
// les familles), jours de vacances sans cours, cloisonnement.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `ag-a-${RUN}`, B = `ag-b-${RUN}`;
const CODE_A = `AG${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID();
const filFR = randomUUID(), filAR = randomUUID(), filB = randomUUID();
const cm1 = randomUUID(), cm1ar = randomUUID(), cm2 = randomUUID(), classeB = randomUUID();
const maths = randomUUID(), coran = randomUUID(), mathsB = randomUUID();
const staffId = `ag-staff-${RUN}`, persId = randomUUID();
const TEL = '+221771234721';
const ids = { awa: `ag-awa-${RUN}`, voisin: `ag-voi-${RUN}` };
// Semaine du lundi 2026-11-30 au dimanche 2026-12-06.
const LUNDI = '2026-11-30';

let app: FastifyInstance;

async function nettoyer() {
  const etabs = { in: [A, B] };
  for (const t of ['auditLog', 'notificationFamille', 'abonnementPush', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.evenementCalendrier.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.devoir.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.creneau.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [anneeA, anneeB] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.personnel.deleteMany({ where: { id: persId } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.configNotes.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École Agenda', code: CODE_A }, { id: B, nom_fr: 'École B', code: `AH${RUN.slice(0, 4)}` }] });
  const dates = { date_debut: new Date('2026-09-01'), date_fin: new Date('2027-07-31') };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: '2026-2027', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: '2026-2027', active: true, ...dates } });
  await prisma.configNotes.create({ data: { etablissement_id: A, jours_cours: ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'] } });
  await prisma.filiere.createMany({ data: [
    { id: filFR, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
    { id: filAR, etablissement_id: A, code: 'AR', nom_fr: 'AR', langue: 'ar', sens_ecriture: 'RTL' },
    { id: filB, etablissement_id: B, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
  ] });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: filFR },
    { id: cm1ar, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1 AR', filiere_id: filAR },
    { id: cm2, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM2', filiere_id: filFR },
    { id: classeB, etablissement_id: B, annee_scolaire_id: anneeB, nom_fr: 'CM1', filiere_id: filB },
  ] });
  await prisma.matiere.createMany({ data: [
    { id: maths, etablissement_id: A, nom_fr: 'Maths', filiere_id: filFR },
    { id: coran, etablissement_id: A, nom_fr: 'Coran', nom_ar: 'القرآن', filiere_id: filAR },
    { id: mathsB, etablissement_id: B, nom_fr: 'Maths', filiere_id: filB },
  ] });
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Diop', prenom_fr: 'Fatou', identifiant: `ag-staff-${RUN}`, mot_de_passe: 'x' } });
  await prisma.personnel.create({ data: { id: persId, utilisateur_id: staffId, matricule: `P-${RUN}` } });

  for (const [id, prenom, classes, tel] of [[ids.awa, 'Awa', [[filFR, cm1], [filAR, cm1ar]], TEL], [ids.voisin, 'Voisin', [[filFR, cm2]], '+221781234722']] as const) {
    await prisma.eleve.create({ data: { id, etablissement_id: A, matricule: id, nom_fr: 'Sow', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
    await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: tel, telephone_norm: tel } });
    const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: anneeA, statut: 'actif' } });
    for (const [fil, classe] of classes) await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
  }
  const creneau = (classe_id: string, matiere_id: string, jour: string, h1: string, h2: string, etab = A, annee = anneeA) =>
    ({ etablissement_id: etab, annee_scolaire_id: annee, classe_id, matiere_id, personnel_id: persId, jour, heure_debut: h1, heure_fin: h2, salle: 'S1' });
  await prisma.creneau.createMany({ data: [
    creneau(cm1, maths, 'lundi', '08:00', '10:00'),
    creneau(cm1ar, coran, 'lundi', '10:00', '12:00'),
    creneau(cm1, maths, 'mercredi', '08:00', '10:00'),
    creneau(cm2, maths, 'lundi', '14:00', '16:00'),             // autre classe
  ] });
  await prisma.devoir.createMany({ data: [
    { etablissement_id: A, annee_scolaire_id: anneeA, classe_id: cm1, matiere_id: maths, personnel_id: persId, donne_le: new Date('2026-11-27'), pour_le: new Date('2026-12-01'), consigne: 'Exercices p. 12', type: 'EXERCICE' },
    { etablissement_id: A, annee_scolaire_id: anneeA, classe_id: cm1ar, matiere_id: coran, personnel_id: persId, donne_le: new Date('2026-11-27'), pour_le: new Date('2026-12-08'), consigne: 'Hors semaine', type: 'RECITATION' },
    { etablissement_id: A, annee_scolaire_id: anneeA, classe_id: cm2, matiere_id: maths, personnel_id: persId, donne_le: new Date('2026-11-27'), pour_le: new Date('2026-12-01'), consigne: 'Autre classe', type: 'EXERCICE' },
  ] });
  // Événements : vacances le mercredi (visible), réunion interne (masquée par défaut), autre école.
  await creerEvenement(A, staffId, { titre_fr: 'Congé', date_debut: '2026-12-02', date_fin: '2026-12-02', type: 'vacances' });
  await creerEvenement(A, staffId, { titre_fr: 'Réunion du personnel', date_debut: '2026-12-03', date_fin: '2026-12-03', type: 'reunion' });
  await creerEvenement(A, staffId, { titre_fr: 'Réunion parents-professeurs', date_debut: '2026-12-04', date_fin: '2026-12-04', type: 'reunion', visible_familles: true });
  await creerEvenement(B, staffId, { titre_fr: 'Autre école', date_debut: '2026-12-01', date_fin: '2026-12-01', type: 'examen' });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
  }, { prefix: '/api/v1' });
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

describe('semaine de référence', () => {
  it('le lundi de la semaine, quel que soit le jour donné (dimanche compris)', () => {
    expect(lundiDe(new Date('2026-12-02T15:00:00Z')).toISOString().slice(0, 10)).toBe(LUNDI);
    expect(lundiDe(new Date('2026-12-06T23:00:00Z')).toISOString().slice(0, 10)).toBe(LUNDI);
    expect(lundiDe(new Date('2026-11-30T00:00:00Z')).toISOString().slice(0, 10)).toBe(LUNDI);
  });
});

describe('agenda d\'un élève', () => {
  it('cours de ses deux classes, devoirs de la semaine, vacances sans cours, réunion interne masquée', async () => {
    const a = await agendaEleve(A, ids.awa, new Date('2026-12-03T12:00:00Z'));
    expect([a.debut, a.fin, a.precedente, a.suivante]).toEqual([LUNDI, '2026-12-06', '2026-11-23', '2026-12-07']);
    const jour = (d: string) => a.jours.find(j => j.date === d)!;

    expect(jour(LUNDI).cours.map(c => [c.heure_debut, c.matiere, c.professeur, c.salle])).toEqual([
      ['08:00', 'Maths', 'Fatou Diop', 'S1'],
      ['10:00', 'Coran', 'Fatou Diop', 'S1'],
    ]);
    expect(jour(LUNDI).cours[1].matiere_ar).toBe('القرآن');
    expect(jour('2026-12-01').devoirs.map(d => d.consigne)).toEqual(['Exercices p. 12']);
    expect(a.jours.flatMap(j => j.devoirs).map(d => d.consigne)).not.toContain('Hors semaine');

    const mercredi = jour('2026-12-02');
    expect(mercredi.cours_annules).toBe(true);
    expect(mercredi.cours).toEqual([]);
    expect(mercredi.evenements.map(e => e.titre)).toEqual(['Congé']);

    const titres = a.jours.flatMap(j => j.evenements.map(e => e.titre));
    expect(titres).toContain('Réunion parents-professeurs');
    expect(titres).not.toContain('Réunion du personnel');
    expect(titres).not.toContain('Autre école');
    // Dimanche : pas un jour de cours.
    expect(jour('2026-12-06').cours).toEqual([]);
  });

  it('élève d\'une autre classe : ses cours et devoirs seulement', async () => {
    const a = await agendaEleve(A, ids.voisin, new Date(`${LUNDI}T00:00:00Z`));
    expect(a.jours[0].cours.map(c => c.heure_debut)).toEqual(['14:00']);
    expect(a.jours.flatMap(j => j.devoirs).map(d => d.consigne)).toEqual(['Autre classe']);
  });

  it('route famille : l\'enfant du numéro seulement ; semaine choisie', async () => {
    const perso = { daaragest_token: app.jwt.sign({ id: staffId, role: 'admin', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) };
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: TEL }, cookies: perso })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: TEL, code } });
    const c = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
    const r = await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.awa}/agenda?semaine=2026-12-02`, cookies: c });
    expect(r.statusCode).toBe(200);
    expect(r.json().debut).toBe(LUNDI);
    expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.voisin}/agenda`, cookies: c })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.awa}/agenda` })).statusCode).toBe(401);
  });
});
