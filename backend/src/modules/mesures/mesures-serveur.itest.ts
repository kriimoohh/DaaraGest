import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma from '../../config/database';
import { env } from '../../config/env';
import { collecteur, jourUtc } from '../../utils/mesures';
import { observerRequete } from './observer';
import { mesuresRoutes } from './mesures.routes';
import { viderMesures, releverServeur, releverTailles } from './horloge';
import { SEUIL_RACCOURCIS } from './mesures.routes';
import { brancherContexteTenant } from '../../config/database';

// Mesures (phase 1.2) : pages envoyées par le front (identification par jeton, modèles seulement),
// relevé du processus, tailles de la base et volume par école.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `msv-a-${RUN}`;
const JOUR = '2026-06-15';
let app: FastifyInstance;

async function nettoyer() {
  await prisma.usagePage.deleteMany({ where: { OR: [{ etablissement_id: A }, { etablissement_id: '', page: { startsWith: '/test-' } }] } });
  await prisma.usageApi.deleteMany({ where: { route: '/api/v1/mesures/pages' } });
  await prisma.tailleEcole.deleteMany({ where: { etablissement_id: A } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: A } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: A } });
  await prisma.etablissement.deleteMany({ where: { id: A } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.create({ data: { id: A, nom_fr: 'École mesures', code: `MS${RUN.slice(0, 4)}` } });
  await prisma.eleve.create({ data: { etablissement_id: A, matricule: `MS-${RUN}`, nom_fr: 'Test', prenom_fr: 'Élève', sexe: 'M', date_naissance: new Date('2015-01-01') } });
  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  app.addHook('onResponse', (req, reply, done) => { observerRequete(req, reply); done(); });
  await app.register(async (api) => { await api.register(mesuresRoutes, { prefix: '/mesures' }); }, { prefix: '/api/v1' });
  await app.ready();
  collecteur.vider();
});

afterAll(async () => {
  await nettoyer();
  await app.close();
  await prisma.$disconnect();
});

const envoyer = (pages: unknown, cookies?: Record<string, string>, texte = true) => app.inject({
  method: 'POST', url: '/api/v1/mesures/pages', cookies,
  headers: { 'content-type': texte ? 'text/plain' : 'application/json' },
  payload: JSON.stringify({ pages }),
});

describe('pages ouvertes', () => {
  it('compte les pages par école et profil (jeton du personnel ou de la famille), sous leur modèle', async () => {
    const perso = app.jwt.sign({ id: 'u', role: 'enseignant', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 });
    const famille = app.jwt.sign({ typ: 'famille', cf: 'cf', etab: A, tel: '+221770000000', sid: 's' });
    expect((await envoyer([{ page: '/notes', nb: 2 }, { page: '/eleves/3f2504e0-4f89-11d3-9a0c-0305e82c3301', nb: 1 }], { daaragest_token: perso })).statusCode).toBe(204);
    expect((await envoyer([{ page: '/notes', nb: 1 }], { daaragest_token: perso }, false)).statusCode).toBe(204);
    expect((await envoyer([{ page: '/famille', nb: 4 }], { daaragest_famille: famille })).statusCode).toBe(204);
    expect((await envoyer([{ page: '/test-anonyme', nb: 1 }])).statusCode).toBe(204);
    // Jeton falsifié : compte comme anonyme, sans école.
    expect((await envoyer([{ page: '/test-faux', nb: 1 }], { daaragest_token: perso.slice(0, -3) + 'abc' })).statusCode).toBe(204);
    await viderMesures();

    const lignes = await prisma.usagePage.findMany({ where: { etablissement_id: A }, orderBy: { page: 'asc' } });
    expect(lignes.map(l => [l.profil, l.page, l.nb])).toEqual([
      ['enseignant', '/eleves/:id', 1],
      ['famille', '/famille', 4],
      ['enseignant', '/notes', 3],
    ]);
    const anonymes = await prisma.usagePage.findMany({ where: { etablissement_id: '', page: { startsWith: '/test-' } } });
    expect(anonymes.map(l => [l.profil, l.page]).sort()).toEqual([['anonyme', '/test-anonyme'], ['anonyme', '/test-faux']]);
    // La route de mesure ne se compte pas elle-même dans l'usage de l'API.
    expect(await prisma.usageApi.count({ where: { route: '/api/v1/mesures/pages' } })).toBe(0);
  });

  it('les envois des minutes suivantes s\'ajoutent au compteur du jour', async () => {
    const famille = app.jwt.sign({ typ: 'famille', cf: 'cf', etab: A, tel: '+221770000000', sid: 's' });
    await envoyer([{ page: '/famille', nb: 2 }], { daaragest_famille: famille });
    await viderMesures();
    const l = await prisma.usagePage.findFirstOrThrow({ where: { etablissement_id: A, profil: 'famille', page: '/famille' } });
    expect(l.nb).toBe(6);
  });

  it('refuse un corps invalide ou trop gros, ignore les pages invalides', async () => {
    expect((await envoyer('pas une liste')).statusCode).toBe(400);
    expect((await envoyer(Array.from({ length: 51 }, (_, i) => ({ page: `/p${i}`, nb: 1 })))).statusCode).toBe(400);
    expect((await envoyer([{ page: '/notes', nb: 100000 }])).statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url: '/api/v1/mesures/pages', headers: { 'content-type': 'text/plain' }, payload: '{pas du json' });
    expect(r.statusCode).toBe(400);
    expect((await envoyer([{ page: '<script>', nb: 1 }])).statusCode).toBe(204);
    collecteur.vider();
  });
});

describe('relevés du serveur et de la base', () => {
  it('releverServeur écrit mémoire, requêtes et PDF de la période, puis repart de zéro', async () => {
    const avant = new Date();
    collecteur.noterPdf(1500, true);
    collecteur.noterPdf(500, false);
    await releverServeur();
    const m = await prisma.mesureServeur.findFirstOrThrow({ where: { horodatage: { gte: avant } }, orderBy: { horodatage: 'desc' } });
    expect(m).toMatchObject({ pdf_nb: 2, pdf_echecs: 1, pdf_duree_ms: 2000 });
    expect(m.rss_mo).toBeGreaterThan(0);
    expect(collecteur.releverProcessus().pdf_nb).toBe(0);
    await prisma.mesureServeur.delete({ where: { id: m.id } });
  });

  it('releverTailles relève chaque table, la base entière et le volume de chaque école (idempotent)', async () => {
    await releverTailles(JOUR);
    await releverTailles(JOUR);
    const jour = new Date(`${JOUR}T00:00:00Z`);
    const base = await prisma.tailleBase.findUniqueOrThrow({ where: { jour_table_nom: { jour, table_nom: '(base)' } } });
    expect(Number(base.octets)).toBeGreaterThan(0);
    expect(await prisma.tailleBase.count({ where: { jour, table_nom: 'Eleve' } })).toBe(1);
    const e = await prisma.tailleEcole.findUniqueOrThrow({ where: { etablissement_id_jour: { etablissement_id: A, jour } } });
    expect(e).toMatchObject({ nb_eleves: 1, nb_notes: 0, nb_absences: 0 });
    expect(jourUtc(e.jour)).toBe(JOUR);
    await prisma.tailleBase.deleteMany({ where: { jour } });
  });
});

describe('raccourcis du menu', () => {
  it('pages les plus ouvertes par le rôle dans l\'école, seulement au-delà du seuil d\'usage', async () => {
    const role = await prisma.role.upsert({ where: { libelle_fr: 'professeur' }, update: {}, create: { libelle_fr: 'professeur' } });
    const uid = `msv-prof-${RUN}`;
    await prisma.utilisateur.create({ data: { id: uid, etablissement_id: A, role_id: role.id, nom_fr: 'P', identifiant: `p-${RUN}`, mot_de_passe: 'x' } });
    const jeton = app.jwt.sign({ id: uid, role: 'professeur', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 });
    const lire = async () => (await app.inject({ url: '/api/v1/mesures/raccourcis', cookies: { daaragest_token: jeton } })).json().pages;

    const jour = new Date(); jour.setUTCHours(0, 0, 0, 0);
    const ligne = (page: string, nb: number, profil = 'professeur') => ({ etablissement_id: A, jour, profil, page, nb });
    await prisma.usagePage.createMany({ data: [ligne('/notes', 10), ligne('/cahier-texte', 5)] });
    expect(await lire()).toEqual([]); // 15 < seuil

    await prisma.usagePage.createMany({ data: [ligne('/absences', SEUIL_RACCOURCIS), ligne('/dashboard', 500), ligne('/finances', 900, 'admin')] });
    expect(await lire()).toEqual(['/absences', '/notes', '/cahier-texte']); // ni le tableau de bord, ni l'usage d'un autre rôle
    expect((await app.inject({ url: '/api/v1/mesures/raccourcis' })).statusCode).toBe(401);
  });
});

