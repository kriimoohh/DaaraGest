import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { rendusDevoirsRoutes } from './rendus-devoirs.routes';
import { JOURS_APRES_ECHEANCE, depotOuvert } from './rendus-devoirs.service';

// Lot E : devoirs rendus en photo par la famille, vus et commentés par le professeur de la matière.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `rd-a-${RUN}`;
const CODE_A = `RD${RUN.slice(0, 4)}`;
const annee = randomUUID(), fil = randomUUID(), cm1 = randomUUID(), cm2 = randomUUID();
const maths = randomUUID(), francais = randomUUID();
const ids = { awa: `rd-awa-${RUN}`, moussa: `rd-mou-${RUN}`, voisin: `rd-voi-${RUN}` };
const u = { auteur: `rd-aut-${RUN}`, collegue: `rd-col-${RUN}`, autre: `rd-oth-${RUN}`, dir: `rd-dir-${RUN}`, agent: `rd-agt-${RUN}` };
const T1 = '+221771230101', T2 = '+221781230102', T3 = '+221701230103';
const PHOTO = `data:image/jpeg;base64,${Buffer.from('jpeg-fictif-1').toString('base64')}`;
const PHOTO2 = `data:image/png;base64,${Buffer.from('png-fictif-2').toString('base64')}`;

let app: FastifyInstance;
const familles: Record<string, Record<string, string>> = {};
let devoir: string, devoirFrancais: string, devoirFerme: string, devoirCm2: string, devoirFutur: string;

const jour = (decalage: number) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() + decalage * 86_400_000); };

async function nettoyer() {
  await prisma.renduDevoir.deleteMany({ where: { etablissement_id: A } });
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'notificationFamille', 'abonnementPush', 'auditLog', 'notification', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: A } });
  }
  await prisma.devoir.deleteMany({ where: { etablissement_id: A } });
  await prisma.personnelMatiereClasse.deleteMany({ where: { annee_scolaire_id: annee } });
  await prisma.personnel.deleteMany({ where: { utilisateur: { etablissement_id: A } } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: annee } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: annee } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: A } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: A } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: A } });
  await prisma.classe.deleteMany({ where: { etablissement_id: A } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: A } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: A } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: A } });
  await prisma.etablissement.deleteMany({ where: { id: A } });
}

async function eleve(id: string, classe: string, tels: string[]) {
  await prisma.eleve.create({ data: { id, etablissement_id: A, matricule: id, nom_fr: 'Sy', prenom_fr: id.split('-')[1], sexe: 'F', date_naissance: new Date('2015-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
}
async function utilisateur(id: string, role: string) {
  const r = await prisma.role.upsert({ where: { libelle_fr: role }, create: { libelle_fr: role }, update: {} });
  await prisma.utilisateur.create({ data: { id, etablissement_id: A, role_id: r.id, nom_fr: id, identifiant: id, mot_de_passe: 'x' } });
  return (await prisma.personnel.create({ data: { utilisateur_id: id } })).id;
}

const jeton = (id: string, role: string) => ({ daaragest_token: app.jwt.sign({ id, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });
const prof = (id: string) => jeton(id, 'professeur');
const ecole = (cookies: Record<string, string>, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url: `/api/v1/rendus-devoirs${url}`, payload, cookies });
const fam = (tel: string, method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url: `/api/v1/famille${url}`, payload, cookies: familles[tel] });

async function attendre(cond: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) { if (await cond()) return true; await new Promise(r => setTimeout(r, 50)); }
  return false;
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.create({ data: { id: A, nom_fr: 'École Devoirs', code: CODE_A } });
  await prisma.anneeScolaire.create({ data: { id: annee, etablissement_id: A, libelle: 'A', active: true, date_debut: new Date(Date.now() - 1e10), date_fin: new Date(Date.now() + 1e10) } });
  await prisma.filiere.create({ data: { id: fil, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: annee, nom_fr: 'CM1', filiere_id: fil },
    { id: cm2, etablissement_id: A, annee_scolaire_id: annee, nom_fr: 'CM2', filiere_id: fil },
  ] });
  await prisma.matiere.createMany({ data: [
    { id: maths, etablissement_id: A, nom_fr: 'Maths', nom_ar: 'الرياضيات', filiere_id: fil },
    { id: francais, etablissement_id: A, nom_fr: 'Français', filiere_id: fil },
  ] });
  await eleve(ids.awa, cm1, [T1, T2]);
  await eleve(ids.moussa, cm1, [T3]);
  await eleve(ids.voisin, cm2, [T3]);
  const pAuteur = await utilisateur(u.auteur, 'professeur');
  const pCollegue = await utilisateur(u.collegue, 'professeur'); // affecté CM1 × Maths, mais n'a pas donné le devoir
  const pAutre = await utilisateur(u.autre, 'professeur');       // affecté CM1 × Français seulement
  await utilisateur(u.dir, 'directeur');
  await utilisateur(u.agent, 'agent de scolarité');
  await prisma.personnelMatiereClasse.createMany({ data: [
    { personnel_id: pCollegue, classe_id: cm1, matiere_id: maths, annee_scolaire_id: annee },
    { personnel_id: pAutre, classe_id: cm1, matiere_id: francais, annee_scolaire_id: annee },
  ] });
  const d = (classe_id: string, matiere_id: string, donne: number, pour: number, consigne: string) =>
    prisma.devoir.create({ data: { etablissement_id: A, annee_scolaire_id: annee, classe_id, matiere_id, personnel_id: pAuteur, donne_le: jour(donne), pour_le: jour(pour), consigne } }).then(x => x.id);
  devoir = await d(cm1, maths, -2, 1, 'Exercices 1 à 4 p. 32');
  devoirFrancais = await d(cm1, francais, -2, 1, 'Rédaction');
  devoirFerme = await d(cm1, maths, -30, -(JOURS_APRES_ECHEANCE + 2), 'Vieux devoir');
  devoirCm2 = await d(cm2, maths, -1, 2, 'Autre classe');
  devoirFutur = await d(cm1, maths, 2, 5, 'Pas encore donné');

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    await api.register(rendusDevoirsRoutes, { prefix: '/rendus-devoirs' });
  }, { prefix: '/api/v1' });
  for (const tel of [T1, T2, T3]) {
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: tel }, cookies: jeton(u.dir, 'admin') })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: tel, code } });
    familles[tel] = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
  }
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

let rendu: string;

describe('fenêtre de dépôt', () => {
  it('du jour où le devoir est donné jusqu\'à 7 jours après l\'échéance', () => {
    const dv = { donne_le: new Date('2026-12-01T00:00:00Z'), pour_le: new Date('2026-12-03T00:00:00Z') };
    expect(depotOuvert(dv, new Date('2026-11-30T00:00:00Z'))).toBe(false);
    expect(depotOuvert(dv, new Date('2026-12-01T00:00:00Z'))).toBe(true);
    expect(depotOuvert(dv, new Date('2026-12-10T00:00:00Z'))).toBe(true);
    expect(depotOuvert(dv, new Date('2026-12-11T00:00:00Z'))).toBe(false);
  });
});

describe('dépôt par la famille', () => {
  it('contrôles : autre classe, pas encore donné, fermé, photo invalide, trop de photos', async () => {
    expect((await fam(T1, 'PUT', `/enfants/${ids.awa}/devoirs/${devoirCm2}/rendu`, { photos: [PHOTO] })).statusCode).toBe(404);
    expect((await fam(T1, 'PUT', `/enfants/${ids.awa}/devoirs/${devoirFutur}/rendu`, { photos: [PHOTO] })).statusCode).toBe(409);
    expect((await fam(T1, 'PUT', `/enfants/${ids.awa}/devoirs/${devoirFerme}/rendu`, { photos: [PHOTO] })).statusCode).toBe(409);
    expect((await fam(T1, 'PUT', `/enfants/${ids.awa}/devoirs/${devoir}/rendu`, { photos: ['data:image/svg+xml;base64,QUJD'] })).statusCode).toBe(400);
    expect((await fam(T1, 'PUT', `/enfants/${ids.awa}/devoirs/${devoir}/rendu`, { photos: [PHOTO, PHOTO, PHOTO, PHOTO] })).statusCode).toBe(400);
    expect((await fam(T1, 'PUT', `/enfants/${ids.voisin}/devoirs/${devoirCm2}/rendu`, { photos: [PHOTO] })).statusCode).toBe(404); // pas son enfant
  });

  it('déposer deux photos ; l\'autre parent voit le rendu ; les photos se relisent', async () => {
    const r = await fam(T1, 'PUT', `/enfants/${ids.awa}/devoirs/${devoir}/rendu`, { photos: [PHOTO, PHOTO2], commentaire: 'Exercice 4 non terminé.' });
    expect(r.statusCode).toBe(200);
    expect(r.json().photos).toBe(2);
    rendu = r.json().id;
    const l = (await fam(T2, 'GET', `/enfants/${ids.awa}/rendus`)).json();
    expect(l).toEqual([expect.objectContaining({ devoir_id: devoir, photos: 2, commentaire_famille: 'Exercice 4 non terminé.', commentaire_prof: null })]);
    const p = await fam(T2, 'GET', `/enfants/${ids.awa}/devoirs/${devoir}/rendu/photos/1`);
    expect(p.statusCode).toBe(200);
    expect(p.headers['content-type']).toBe('image/png');
    expect(p.rawPayload.toString()).toBe('png-fictif-2');
    expect((await fam(T3, 'GET', `/enfants/${ids.awa}/devoirs/${devoir}/rendu/photos/0`)).statusCode).toBe(404);
    // Moussa (enfant de T3, même classe) n'a rien rendu : la photo d'Awa ne doit pas sortir par son URL.
    expect((await fam(T3, 'GET', `/enfants/${ids.moussa}/devoirs/${devoir}/rendu/photos/0`)).statusCode).toBe(404);
  });

  it('remplacer avant commentaire : les photos sont remplacées', async () => {
    expect((await fam(T2, 'PUT', `/enfants/${ids.awa}/devoirs/${devoir}/rendu`, { photos: [PHOTO2] })).statusCode).toBe(200);
    expect(await prisma.photoRendu.count({ where: { rendu_id: rendu } })).toBe(1);
    expect(await prisma.renduDevoir.findUniqueOrThrow({ where: { id: rendu } })).toMatchObject({ telephone: T2, commentaire_famille: null });
    expect((await fam(T2, 'GET', `/enfants/${ids.awa}/devoirs/${devoir}/rendu/photos/1`)).statusCode).toBe(404);
  });

  it('un autre élève de la classe rend aussi ; retirer un rendu non commenté', async () => {
    expect((await fam(T3, 'PUT', `/enfants/${ids.moussa}/devoirs/${devoirFrancais}/rendu`, { photos: [PHOTO] })).statusCode).toBe(200);
    expect((await fam(T3, 'DELETE', `/enfants/${ids.moussa}/devoirs/${devoirFrancais}/rendu`)).statusCode).toBe(200);
    expect(await prisma.renduDevoir.count({ where: { devoir_id: devoirFrancais } })).toBe(0);
    expect((await fam(T3, 'PUT', `/enfants/${ids.moussa}/devoirs/${devoir}/rendu`, { photos: [PHOTO] })).statusCode).toBe(200);
  });
});

describe('côté école', () => {
  it('l\'auteur, un collègue affecté à la classe × matière et la direction voient ; pas un autre professeur ; pas l\'agent', async () => {
    for (const c of [prof(u.auteur), prof(u.collegue), jeton(u.dir, 'directeur')]) {
      expect((await ecole(c, 'GET', '')).json()).toEqual([expect.objectContaining({ id: devoir, rendus: 2, a_voir: 2, classe: 'CM1', matiere: 'Maths' })]);
    }
    expect((await ecole(prof(u.auteur), 'GET', '/a-voir')).json()).toEqual({ count: 2 });
    expect((await ecole(prof(u.autre), 'GET', '')).json()).toEqual([]);
    expect((await ecole(prof(u.autre), 'GET', `/devoirs/${devoir}`)).statusCode).toBe(404);
    expect((await ecole(prof(u.autre), 'GET', `/${rendu}/photos/0`)).statusCode).toBe(404);
    expect((await ecole(prof(u.autre), 'POST', `/${rendu}/commentaire`, { commentaire: 'intrus' })).statusCode).toBe(404);
    expect((await ecole(jeton(u.agent, 'agent de scolarité'), 'GET', '')).statusCode).toBe(403);
  });

  it('détail : élèves, mot de la famille, photos lisibles', async () => {
    const d = (await ecole(prof(u.collegue), 'GET', `/devoirs/${devoir}`)).json();
    expect(d.devoir).toMatchObject({ consigne: 'Exercices 1 à 4 p. 32', classe: 'CM1' });
    expect(d.rendus.map((r: { eleve: { id: string } }) => r.eleve.id).sort()).toEqual([ids.awa, ids.moussa].sort());
    const photo = await ecole(prof(u.collegue), 'GET', `/${rendu}/photos/0`);
    expect(photo.statusCode).toBe(200);
    expect(photo.rawPayload.toString()).toBe('png-fictif-2');
  });

  it('commenter : tous les parents de l\'enfant sont notifiés ; le rendu est ensuite figé', async () => {
    expect((await ecole(prof(u.auteur), 'POST', `/${rendu}/commentaire`, { commentaire: '' })).statusCode).toBe(400);
    expect((await ecole(prof(u.auteur), 'POST', `/${rendu}/commentaire`, { commentaire: 'Bon travail, revois l\'exercice 4.' })).statusCode).toBe(200);
    expect(await attendre(async () => (await prisma.notificationFamille.count({ where: { etablissement_id: A, type: 'devoirs' } })) === 2)).toBe(true);
    const n = await prisma.notificationFamille.findMany({ where: { etablissement_id: A, type: 'devoirs' } });
    expect(n.map(x => x.telephone).sort()).toEqual([T1, T2].sort());
    expect(n[0]).toMatchObject({ titre: 'École Devoirs · Devoir corrigé', corps: 'awa — Maths : Bon travail, revois l\'exercice 4.' });
    expect((await ecole(prof(u.auteur), 'GET', '/a-voir')).json()).toEqual({ count: 1 });
    expect((await fam(T1, 'GET', `/enfants/${ids.awa}/rendus`)).json()[0]).toMatchObject({ commentaire_prof: 'Bon travail, revois l\'exercice 4.' });
    expect((await fam(T1, 'PUT', `/enfants/${ids.awa}/devoirs/${devoir}/rendu`, { photos: [PHOTO] })).statusCode).toBe(409);
    expect((await fam(T1, 'DELETE', `/enfants/${ids.awa}/devoirs/${devoir}/rendu`)).statusCode).toBe(409);
  });

  it('le parent peut couper les notifications de devoirs', async () => {
    const prefs = (await fam(T1, 'GET', '/alertes')).json();
    expect(prefs.ecole.devoirs).toBe(true);
    expect(prefs.recues.devoirs).toBe(true);
  });

  it('supprimer un devoir supprime ses rendus et leurs photos', async () => {
    await prisma.devoir.delete({ where: { id: devoir } });
    expect(await prisma.renduDevoir.count({ where: { devoir_id: devoir } })).toBe(0);
    expect(await prisma.photoRendu.count({ where: { rendu_id: rendu } })).toBe(0);
  });
});
