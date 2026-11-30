import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { carnetRoutes } from './carnet.routes';
import { compterNonLus, creerMotFamille, MESSAGES_FAMILLE_PAR_JOUR } from './carnet.service';

// Lot B3 : carnet de correspondance (école ↔ famille), « vu et signé », non lus, cloisonnement.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `ca-a-${RUN}`, B = `ca-b-${RUN}`;
const CODE_A = `CA${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID();
const fil = randomUUID(), filB = randomUUID(), cm1 = randomUUID(), cm2 = randomUUID(), classeB = randomUUID();
const staffId = `ca-staff-${RUN}`;
const T1 = '+221771235051', T2 = '+221781235052', T3 = '+221701235053';
const ids = { awa: `ca-awa-${RUN}`, moussa: `ca-mou-${RUN}`, voisin: `ca-voi-${RUN}`, autre: `ca-aut-${RUN}` };

let app: FastifyInstance;
const familles: Record<string, Record<string, string>> = {};

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.motCarnet.deleteMany({ where: { etablissement_id: etabs } }); // cascade : messages, signatures, lectures
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'notificationFamille', 'abonnementPush', 'auditLog', 'notification', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [anneeA, anneeB] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

async function eleve(id: string, etab: string, annee: string, filiere: string, classe: string, prenom: string, tels: string[]) {
  await prisma.eleve.create({ data: { id, etablissement_id: etab, matricule: id, nom_fr: 'Ndiaye', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: filiere, classe_id: classe } });
}

const perso = (role = 'admin') => ({ daaragest_token: app.jwt.sign({ id: staffId, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });

async function attendre(cond: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) { if (await cond()) return true; await new Promise(r => setTimeout(r, 50)); }
  return false;
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École Carnet', code: CODE_A }, { id: B, nom_fr: 'École B', code: `CB${RUN.slice(0, 4)}` }] });
  const dates = { date_debut: new Date(Date.now() - 1e10), date_fin: new Date(Date.now() + 1e10) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: 'A', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: 'B', active: true, ...dates } });
  await prisma.filiere.createMany({ data: [
    { id: fil, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
    { id: filB, etablissement_id: B, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
  ] });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: fil },
    { id: cm2, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM2', filiere_id: fil },
    { id: classeB, etablissement_id: B, annee_scolaire_id: anneeB, nom_fr: 'CM1', filiere_id: filB },
  ] });
  await eleve(ids.awa, A, anneeA, fil, cm1, 'Awa', [T1, T2]);
  await eleve(ids.moussa, A, anneeA, fil, cm1, 'Moussa', [T1]);
  await eleve(ids.voisin, A, anneeA, fil, cm2, 'Voisin', [T3]);
  await eleve(ids.autre, B, anneeB, filB, classeB, 'Autre', [T1]);
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Sow', prenom_fr: 'Aminata', identifiant: `ca-staff-${RUN}`, mot_de_passe: 'x' } });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    await api.register(carnetRoutes, { prefix: '/carnet' });
  }, { prefix: '/api/v1' });

  for (const tel of [T1, T2]) {
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: tel }, cookies: perso() })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: tel, code } });
    familles[tel] = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
  }
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

const fam = (tel: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url: `/api/v1/famille${url}`, payload, cookies: familles[tel] });

let motAwa: string;

describe('mot de l\'école à une classe', () => {
  it('un échange par élève de la classe ; les parents sont notifiés ; professeur refusé', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/carnet', cookies: perso('professeur') })).statusCode).toBe(403);
    const r = await app.inject({ method: 'POST', url: '/api/v1/carnet', payload: { classe_id: cm1, objet: 'Sortie au musée', texte: 'Sortie le 12 : autorisation à signer.', signature_requise: true }, cookies: perso('gestionnaire') });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toEqual({ crees: 2 });
    const mots = await prisma.motCarnet.findMany({ where: { etablissement_id: A }, include: { messages: true } });
    expect(mots.map(m => m.eleve_id).sort()).toEqual([ids.awa, ids.moussa].sort());
    expect(mots.every(m => m.origine === 'ecole' && m.signature_requise && m.messages.length === 1)).toBe(true);
    motAwa = mots.find(m => m.eleve_id === ids.awa)!.id;
    // Awa : T1 + T2 ; Moussa : T1 → 3 notifications (mode journal en test).
    expect(await attendre(async () => (await prisma.notificationFamille.count({ where: { etablissement_id: A, type: 'carnet' } })) === 3)).toBe(true);
    const n = await prisma.notificationFamille.findFirstOrThrow({ where: { etablissement_id: A, type: 'carnet', telephone: T2 } });
    expect(n).toMatchObject({ titre: 'École Carnet · Carnet de correspondance', corps: 'Awa — Sortie au musée : Sortie le 12 : autorisation à signer.' });
  });
});

describe('côté famille', () => {
  it('non lu → lu à l\'ouverture ; « vu et signé » une fois par numéro ; chaque parent signe pour lui', async () => {
    const liste = (await fam(T1, 'GET', `/enfants/${ids.awa}/carnet`)).json();
    expect(liste).toEqual([expect.objectContaining({ id: motAwa, objet: 'Sortie au musée', non_lu: true, a_signer: true, signe_le: null })]);
    const detail = (await fam(T1, 'GET', `/enfants/${ids.awa}/carnet/${motAwa}`)).json();
    expect(detail.messages).toEqual([expect.objectContaining({ auteur: 'ecole', texte: 'Sortie le 12 : autorisation à signer.', moi: false })]);
    expect(detail.messages[0].signataire).toBeUndefined(); // le nom du personnel n'est pas montré à la famille
    expect((await fam(T1, 'GET', `/enfants/${ids.awa}/carnet`)).json()[0].non_lu).toBe(false);

    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/carnet/${motAwa}/signer`)).statusCode).toBe(200);
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/carnet/${motAwa}/signer`)).statusCode).toBe(200); // idempotent
    expect(await prisma.signatureCarnet.count({ where: { mot_id: motAwa } })).toBe(1);
    expect((await fam(T1, 'GET', `/enfants/${ids.awa}/carnet`)).json()[0].a_signer).toBe(false);
    expect((await fam(T2, 'GET', `/enfants/${ids.awa}/carnet`)).json()[0].a_signer).toBe(true);

    // École : « à signer » tant que les deux parents n'ont pas signé.
    const aSigner = () => app.inject({ method: 'GET', url: '/api/v1/carnet?filtre=a_signer', cookies: perso() }).then(r => r.json().map((m: { id: string }) => m.id));
    expect(await aSigner()).toContain(motAwa);
    await fam(T2, 'POST', `/enfants/${ids.awa}/carnet/${motAwa}/signer`);
    expect(await aSigner()).not.toContain(motAwa);
  });

  it('réponse de la famille → non lu côté école + notification interne ; réponse de l\'école → non lu côté famille', async () => {
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/carnet/${motAwa}/messages`, { texte: 'Bien reçu, merci.' })).statusCode).toBe(201);
    expect(await compterNonLus(A)).toBe(1);
    expect(await prisma.notification.count({ where: { etablissement_id: A, type: 'carnet', entite_id: motAwa } })).toBeGreaterThan(0);

    const vu = (await app.inject({ method: 'GET', url: `/api/v1/carnet/${motAwa}`, cookies: perso() })).json();
    expect(vu.messages.map((m: { auteur: string; signataire: string | null }) => [m.auteur, m.signataire])).toEqual([['ecole', 'Aminata Sow'], ['famille', `P (${T1})`]]);
    // Le signataire est nommé d'après la fiche élève ; la liste des parents n'est pas renvoyée.
    expect(vu.signatures).toHaveLength(2);
    expect(vu.signatures.map((s: { nom: string | null }) => s.nom)).toEqual(['P', 'P']);
    expect(vu.eleve.parents).toBeUndefined();
    expect(await compterNonLus(A)).toBe(0);

    expect((await app.inject({ method: 'POST', url: `/api/v1/carnet/${motAwa}/messages`, payload: { texte: 'Merci à vous.' }, cookies: perso() })).statusCode).toBe(201);
    expect((await fam(T1, 'GET', `/enfants/${ids.awa}/carnet`)).json()[0].non_lu).toBe(true);
  });

  it('nouveau mot de la famille : non lu côté école ; il ne se signe pas', async () => {
    const r = await fam(T2, 'POST', `/enfants/${ids.awa}/carnet`, { objet: 'Rendez-vous médical', texte: 'Awa partira à 11 h jeudi.' });
    expect(r.statusCode).toBe(201);
    const id = r.json().id;
    expect(await prisma.motCarnet.findUniqueOrThrow({ where: { id } })).toMatchObject({ origine: 'famille', cree_par_telephone: T2, non_lu_ecole: true });
    expect((await fam(T2, 'POST', `/enfants/${ids.awa}/carnet/${id}/signer`)).statusCode).toBe(400);
    expect((await fam(T2, 'GET', `/enfants/${ids.awa}/carnet`)).json().find((m: { id: string }) => m.id === id).non_lu).toBe(false);
  });
});

describe('cloisonnement, validation, limites', () => {
  it('enfant d\'un autre numéro, mot d\'un autre enfant, autre école : refusés ou invisibles', async () => {
    expect((await fam(T1, 'GET', `/enfants/${ids.voisin}/carnet`)).statusCode).toBe(404);
    expect((await fam(T1, 'GET', `/enfants/${ids.moussa}/carnet/${motAwa}`)).statusCode).toBe(404);
    expect((await fam(T2, 'GET', `/enfants/${ids.moussa}/carnet`)).statusCode).toBe(404); // T2 n'est pas parent de Moussa
    const autre = await creerMotFamille(B, T1, ids.autre, 'École B', 'Message');
    expect((await app.inject({ method: 'GET', url: `/api/v1/carnet/${autre.id}`, cookies: perso() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/carnet', cookies: perso() })).json().map((m: { id: string }) => m.id)).not.toContain(autre.id);
    expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.awa}/carnet` })).statusCode).toBe(401);
  });

  it('message vide ou trop long refusé ; classe d\'une autre école refusée ; 30 messages par jour et par numéro', async () => {
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/carnet/${motAwa}/messages`, { texte: '   ' })).statusCode).toBe(400);
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/carnet`, { objet: 'x'.repeat(200), texte: 'ok' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/carnet', payload: { classe_id: classeB, objet: 'o', texte: 't' }, cookies: perso() })).statusCode).toBe(404);
    const deja = await prisma.messageCarnet.count({ where: { etablissement_id: A, telephone: T1 } });
    await prisma.messageCarnet.createMany({ data: Array.from({ length: MESSAGES_FAMILLE_PAR_JOUR - deja }, () => ({ etablissement_id: A, mot_id: motAwa, auteur: 'famille', telephone: T1, texte: 'x' })) });
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/carnet/${motAwa}/messages`, { texte: 'Un de trop' })).statusCode).toBe(429);
  });
});
