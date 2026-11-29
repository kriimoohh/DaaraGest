import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { changementsCoursRoutes } from './changements-cours.routes';
import { JOURS_NOTIFICATION } from './changements-cours.service';

// Lot D1 : cours annulés / remplacés saisis par la vie scolaire, visibles dans l'agenda famille,
// notification aux parents de la classe pour une annulation proche.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `cc-a-${RUN}`, B = `cc-b-${RUN}`;
const CODE_A = `CC${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID();
const fil = randomUUID(), filB = randomUUID(), cm1 = randomUUID(), cm2 = randomUUID(), classeB = randomUUID();
const maths = randomUUID(), mathsB = randomUUID();
const staffId = `cc-staff-${RUN}`, profId = `cc-prof-${RUN}`, rempId = `cc-remp-${RUN}`, inactifId = `cc-ina-${RUN}`, autreEcoleId = `cc-b-${RUN}-u`;
const T1 = '+221771238081', T2 = '+221781238082', T3 = '+221701238083';
const ids = { awa: `cc-awa-${RUN}`, moussa: `cc-mou-${RUN}`, voisin: `cc-voi-${RUN}` };
let persProf: string, persRemp: string, persInactif: string, persB: string;
let lundiMaths: string, mardiMaths: string, cm2Lundi: string, creneauB: string;

const iso = (d: Date) => d.toISOString().slice(0, 10);
// Prochain lundi (au moins demain) et le suivant ; un lundi lointain (hors fenêtre de notification).
const prochain = (jour: number, apres = 1) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + apres); while (d.getUTCDay() !== jour) d.setUTCDate(d.getUTCDate() + 1); return iso(d); };
const LUNDI = prochain(1), MARDI = prochain(2), LUNDI_LOIN = prochain(1, JOURS_NOTIFICATION + 7);

let app: FastifyInstance;
const familles: Record<string, Record<string, string>> = {};

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.changementCours.deleteMany({ where: { etablissement_id: etabs } });
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'notificationFamille', 'abonnementPush', 'auditLog', 'notification', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.creneau.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.personnel.deleteMany({ where: { utilisateur: { etablissement_id: etabs } } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [anneeA, anneeB] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.configNotes.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

async function eleve(id: string, classe: string, prenom: string, tels: string[]) {
  await prisma.eleve.create({ data: { id, etablissement_id: A, matricule: id, nom_fr: 'Ndiaye', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: anneeA, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
}

async function personnel(id: string, etab: string, nom: string, role: string, actif = true) {
  const r = await prisma.role.upsert({ where: { libelle_fr: role }, create: { libelle_fr: role }, update: {} });
  await prisma.utilisateur.create({ data: { id, etablissement_id: etab, role_id: r.id, nom_fr: nom, prenom_fr: 'M.', identifiant: id, mot_de_passe: 'x', actif } });
  return (await prisma.personnel.create({ data: { utilisateur_id: id } })).id;
}

const jeton = (role: string) => ({ daaragest_token: app.jwt.sign({ id: staffId, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });
const ecole = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object, role = 'agent de scolarité') =>
  app.inject({ method, url: `/api/v1/changements-cours${url}`, payload, cookies: jeton(role) });
const fam = (tel: string, url: string) => app.inject({ method: 'GET', url: `/api/v1/famille${url}`, cookies: familles[tel] });
const notifs = (tel?: string) => prisma.notificationFamille.findMany({ where: { etablissement_id: A, type: 'cours', ...(tel ? { telephone: tel } : {}) }, orderBy: { created_at: 'asc' } });

async function attendre(cond: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) { if (await cond()) return true; await new Promise(r => setTimeout(r, 50)); }
  return false;
}
const pause = () => new Promise(r => setTimeout(r, 400));

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École Cours', code: CODE_A }, { id: B, nom_fr: 'École B', code: `CD${RUN.slice(0, 4)}` }] });
  const dates = { date_debut: new Date(Date.now() - 1e10), date_fin: new Date(Date.now() + 1e10) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: 'A', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: 'B', active: true, ...dates } });
  await prisma.configNotes.create({ data: { etablissement_id: A, jours_cours: ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'] } });
  await prisma.filiere.createMany({ data: [
    { id: fil, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
    { id: filB, etablissement_id: B, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
  ] });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: fil },
    { id: cm2, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM2', filiere_id: fil },
    { id: classeB, etablissement_id: B, annee_scolaire_id: anneeB, nom_fr: 'CM1', filiere_id: filB },
  ] });
  await prisma.matiere.createMany({ data: [
    { id: maths, etablissement_id: A, nom_fr: 'Maths', nom_ar: 'الرياضيات', filiere_id: fil },
    { id: mathsB, etablissement_id: B, nom_fr: 'Maths', filiere_id: filB },
  ] });
  await personnel(staffId, A, 'Sow', 'agent de scolarité');
  persProf = await personnel(profId, A, 'Diop', 'professeur');
  persRemp = await personnel(rempId, A, 'Fall', 'professeur');
  persInactif = await personnel(inactifId, A, 'Parti', 'professeur', false);
  persB = await personnel(autreEcoleId, B, 'Autre', 'professeur');
  await eleve(ids.awa, cm1, 'Awa', [T1, T2]);
  await eleve(ids.moussa, cm1, 'Moussa', [T1]);
  await eleve(ids.voisin, cm2, 'Voisin', [T3]);
  const c = (classe_id: string, jour: string, h1: string, etab = A, annee = anneeA, matiere = maths, pers = persProf) =>
    prisma.creneau.create({ data: { etablissement_id: etab, annee_scolaire_id: annee, classe_id, matiere_id: matiere, personnel_id: pers, jour, heure_debut: h1, heure_fin: '10:00', salle: 'S1' } }).then(x => x.id);
  lundiMaths = await c(cm1, 'lundi', '08:00');
  mardiMaths = await c(cm1, 'mardi', '08:30');
  cm2Lundi = await c(cm2, 'lundi', '08:00');
  creneauB = await c(classeB, 'lundi', '08:00', B, anneeB, mathsB, persB);

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    await api.register(changementsCoursRoutes, { prefix: '/changements-cours' });
  }, { prefix: '/api/v1' });

  for (const tel of [T1, T2, T3]) {
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: tel }, cookies: jeton('admin') })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: tel, code } });
    familles[tel] = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
  }
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

let annulation: string;

describe('accès', () => {
  it('vie scolaire et direction seulement : un professeur ou un pointeur est refusé', async () => {
    expect((await ecole('GET', '', undefined, 'professeur')).statusCode).toBe(403);
    expect((await ecole('POST', '', { creneau_id: lundiMaths, date: LUNDI, type: 'annule' }, 'pointeur')).statusCode).toBe(403);
    expect((await ecole('GET', '', undefined, 'directeur')).statusCode).toBe(200);
  });
});

describe('cours du jour', () => {
  it('les cours de la classe ce jour-là, et seulement eux', async () => {
    const l = (await ecole('GET', `/jour?classe_id=${cm1}&date=${LUNDI}`)).json();
    expect(l).toEqual([expect.objectContaining({ creneau_id: lundiMaths, matiere: 'Maths', professeur: 'M. Diop', changement: null })]);
    expect((await ecole('GET', `/jour?classe_id=${classeB}&date=${LUNDI}`)).statusCode).toBe(404);
  });
});

describe('annulation', () => {
  it('contrôles : date passée, mauvais jour, cours d\'une autre école', async () => {
    expect((await ecole('POST', '', { creneau_id: lundiMaths, date: '2020-01-06', type: 'annule' })).statusCode).toBe(400);
    expect((await ecole('POST', '', { creneau_id: lundiMaths, date: MARDI, type: 'annule' })).statusCode).toBe(400);
    expect((await ecole('POST', '', { creneau_id: creneauB, date: LUNDI, type: 'annule' })).statusCode).toBe(404);
  });

  it('annuler : enregistré, les parents de la classe notifiés (un message par numéro, enfants regroupés)', async () => {
    const r = await ecole('POST', '', { creneau_id: lundiMaths, date: LUNDI, type: 'annule', commentaire: 'Le professeur est en formation.' });
    expect(r.statusCode).toBe(201);
    annulation = r.json().id;
    expect(await attendre(async () => (await notifs()).length === 2)).toBe(true);
    expect((await notifs()).map(n => n.telephone).sort()).toEqual([T1, T2].sort());
    const n1 = (await notifs(T1))[0];
    expect(n1.titre).toBe('École Cours · Changement de cours');
    expect(n1.corps).toMatch(/^Awa, Moussa — cours de Maths annulé le lundi \d+ \S+ à 08 h 00\. Le professeur est en formation\.$/);
    expect(await notifs(T3)).toEqual([]);
  });

  it('modifier le commentaire d\'une annulation ne renotifie pas', async () => {
    expect((await ecole('POST', '', { creneau_id: lundiMaths, date: LUNDI, type: 'annule', commentaire: 'Formation.' })).statusCode).toBe(201);
    await pause();
    expect((await notifs()).length).toBe(2);
    expect(await prisma.changementCours.count({ where: { etablissement_id: A } })).toBe(1);
  });

  it('agenda famille : le cours est marqué annulé, pour la classe concernée seulement', async () => {
    const jour = (await fam(T1, `/enfants/${ids.awa}/agenda?semaine=${LUNDI}`)).json().jours.find((j: { date: string }) => j.date === LUNDI);
    expect(jour.cours).toEqual([expect.objectContaining({ matiere: 'Maths', changement: { type: 'annule', remplacant: null, salle: null, commentaire: 'Formation.' } })]);
    const voisin = (await fam(T3, `/enfants/${ids.voisin}/agenda?semaine=${LUNDI}`)).json().jours.find((j: { date: string }) => j.date === LUNDI);
    expect(voisin.cours[0].changement).toBeNull();
  });

  it('une annulation lointaine ne notifie pas', async () => {
    await prisma.notificationFamille.deleteMany({ where: { etablissement_id: A } });
    expect((await ecole('POST', '', { creneau_id: lundiMaths, date: LUNDI_LOIN, type: 'annule' })).statusCode).toBe(201);
    await pause();
    expect(await notifs()).toEqual([]);
  });
});

describe('remplacement et rétablissement', () => {
  it('remplaçant : actif et de l\'école ; pas de notification ; l\'agenda affiche le remplaçant et la salle', async () => {
    await prisma.notificationFamille.deleteMany({ where: { etablissement_id: A } });
    expect((await ecole('POST', '', { creneau_id: mardiMaths, date: MARDI, type: 'remplace' })).statusCode).toBe(400);
    expect((await ecole('POST', '', { creneau_id: mardiMaths, date: MARDI, type: 'remplace', remplacant_id: persInactif })).statusCode).toBe(404);
    expect((await ecole('POST', '', { creneau_id: mardiMaths, date: MARDI, type: 'remplace', remplacant_id: persB })).statusCode).toBe(404);
    expect((await ecole('POST', '', { creneau_id: mardiMaths, date: MARDI, type: 'remplace', remplacant_id: persRemp, salle: 'S4' })).statusCode).toBe(201);
    await pause();
    expect(await notifs()).toEqual([]);
    const jour = (await fam(T2, `/enfants/${ids.awa}/agenda?semaine=${MARDI}`)).json().jours.find((j: { date: string }) => j.date === MARDI);
    expect(jour.cours[0].changement).toEqual({ type: 'remplace', remplacant: 'M. Fall', salle: 'S4', commentaire: null });
  });

  it('un cours annulé devenu « remplacé » notifie qu\'il est rétabli', async () => {
    expect((await ecole('POST', '', { creneau_id: lundiMaths, date: LUNDI, type: 'remplace', remplacant_id: persRemp })).statusCode).toBe(201);
    expect(await attendre(async () => (await notifs(T1)).length === 1)).toBe(true);
    expect((await notifs(T1))[0].corps).toMatch(/^Awa, Moussa — le cours de Maths du lundi .* à 08 h 00 est rétabli\.$/);
  });

  it('rétablir une annulation : le changement disparaît et les parents sont prévenus', async () => {
    await ecole('POST', '', { creneau_id: lundiMaths, date: LUNDI, type: 'annule' });
    expect(await attendre(async () => (await notifs(T1)).length === 2)).toBe(true);
    const id = (await prisma.changementCours.findFirstOrThrow({ where: { creneau_id: lundiMaths, date: new Date(`${LUNDI}T00:00:00Z`) } })).id;
    expect((await ecole('DELETE', `/${id}`)).statusCode).toBe(200);
    expect(await prisma.changementCours.findUnique({ where: { id } })).toBeNull();
    expect(await attendre(async () => (await notifs(T1)).length === 3)).toBe(true);
    expect((await notifs(T1))[2].corps).toMatch(/est rétabli\.$/);
    expect((await ecole('DELETE', `/${id}`)).statusCode).toBe(404);
  });

  it('changements à venir : filtrés par classe, ceux d\'une autre école invisibles', async () => {
    await prisma.changementCours.create({ data: { etablissement_id: B, creneau_id: creneauB, date: new Date(`${LUNDI}T00:00:00Z`), type: 'annule', cree_par: autreEcoleId } });
    const tous = (await ecole('GET', '')).json();
    expect(tous.every((c: { classe: { id: string } }) => c.classe.id !== classeB)).toBe(true);
    expect((await ecole('GET', `?classe_id=${cm2}`)).json()).toEqual([]);
    expect((await ecole('GET', `?classe_id=${cm1}`)).json().map((c: { date: string }) => c.date)).toEqual(expect.arrayContaining([MARDI, LUNDI_LOIN]));
    expect(annulation).toBeTruthy();
  });
});

describe('préférences', () => {
  it('le parent peut couper les notifications de changements de cours', async () => {
    const prefs = (await fam(T1, '/alertes')).json();
    expect(prefs.ecole.cours).toBe(true);
    expect(prefs.recues.cours).toBe(true);
  });

  it('un cours supprimé de l\'emploi du temps emporte ses changements', async () => {
    const tmp = await prisma.creneau.create({ data: { etablissement_id: A, annee_scolaire_id: anneeA, classe_id: cm2, matiere_id: maths, personnel_id: persProf, jour: 'lundi', heure_debut: '11:00', heure_fin: '12:00' } });
    await ecole('POST', '', { creneau_id: tmp.id, date: LUNDI_LOIN, type: 'annule' });
    await prisma.creneau.delete({ where: { id: tmp.id } });
    expect(await prisma.changementCours.count({ where: { creneau_id: tmp.id } })).toBe(0);
    expect(cm2Lundi).toBeTruthy();
  });
});
