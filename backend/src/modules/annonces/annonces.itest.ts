import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { annoncesRoutes } from './annonces.routes';
import { publierAnnonce } from './annonces.service';

// Lot C1 : annonces (école, niveau, classe), professeurs limités à leurs classes, accusés de
// lecture, sondages (une réponse par numéro, résultats côté école).

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `an-a-${RUN}`, B = `an-b-${RUN}`;
const CODE_A = `AN${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID();
const fil = randomUUID(), filB = randomUUID(), niveau = randomUUID(), cm1 = randomUUID(), cm2 = randomUUID(), classeB = randomUUID(), matiere = randomUUID();
const adminId = `an-admin-${RUN}`, profId = `an-prof-${RUN}`, persId = randomUUID();
const T1 = '+221771235161', T2 = '+221781235162', T3 = '+221701235163';
const ids = { awa: `an-awa-${RUN}`, voisin: `an-voi-${RUN}`, autre: `an-aut-${RUN}` };

let app: FastifyInstance;
const fam: Record<string, Record<string, string>> = {};

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.annonce.deleteMany({ where: { etablissement_id: etabs } });
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'notificationFamille', 'abonnementPush', 'auditLog', 'notification', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.personnelMatiereClasse.deleteMany({ where: { personnel_id: persId } });
  await prisma.personnel.deleteMany({ where: { id: persId } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [anneeA, anneeB] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.niveau.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

async function eleve(id: string, etab: string, annee: string, filiere: string, classe: string, prenom: string, tels: string[]) {
  await prisma.eleve.create({ data: { id, etablissement_id: etab, matricule: id, nom_fr: 'Fall', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: filiere, classe_id: classe } });
}

const jeton = (id: string, role: string) => ({ daaragest_token: app.jwt.sign({ id, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });
const admin = () => jeton(adminId, 'admin');
const prof = () => jeton(profId, 'professeur');
const publier = (cookies: Record<string, string>, payload: object) => app.inject({ method: 'POST', url: '/api/v1/annonces', payload, cookies });
const vues = async (tel: string) => (await app.inject({ method: 'GET', url: '/api/v1/famille/annonces', cookies: fam[tel] })).json() as { id: string; titre: string; lu: boolean; ma_reponse: number[] | null }[];

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École Annonces', code: CODE_A }, { id: B, nom_fr: 'École B', code: `AO${RUN.slice(0, 4)}` }] });
  const dates = { date_debut: new Date(Date.now() - 1e10), date_fin: new Date(Date.now() + 1e10) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: 'A', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: 'B', active: true, ...dates } });
  await prisma.niveau.create({ data: { id: niveau, etablissement_id: A, libelle: 'CM' } });
  await prisma.filiere.createMany({ data: [
    { id: fil, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
    { id: filB, etablissement_id: B, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
  ] });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: fil, niveau_id: niveau },
    { id: cm2, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM2', filiere_id: fil },
    { id: classeB, etablissement_id: B, annee_scolaire_id: anneeB, nom_fr: 'CM1', filiere_id: filB },
  ] });
  await prisma.matiere.create({ data: { id: matiere, etablissement_id: A, nom_fr: 'Maths', filiere_id: fil } });
  await eleve(ids.awa, A, anneeA, fil, cm1, 'Awa', [T1, T2]);
  await eleve(ids.voisin, A, anneeA, fil, cm2, 'Voisin', [T3]);
  await eleve(ids.autre, B, anneeB, filB, classeB, 'Autre', [T1]);
  const roleAdmin = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  const roleProf = await prisma.role.upsert({ where: { libelle_fr: 'professeur' }, create: { libelle_fr: 'professeur' }, update: {} });
  await prisma.utilisateur.create({ data: { id: adminId, etablissement_id: A, role_id: roleAdmin.id, nom_fr: 'Admin', identifiant: `an-admin-${RUN}`, mot_de_passe: 'x' } });
  await prisma.utilisateur.create({ data: { id: profId, etablissement_id: A, role_id: roleProf.id, nom_fr: 'Prof', identifiant: `an-prof-${RUN}`, mot_de_passe: 'x' } });
  await prisma.personnel.create({ data: { id: persId, utilisateur_id: profId } });
  await prisma.personnelMatiereClasse.create({ data: { personnel_id: persId, classe_id: cm2, matiere_id: matiere, annee_scolaire_id: anneeA } });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    await api.register(annoncesRoutes, { prefix: '/annonces' });
  }, { prefix: '/api/v1' });
  for (const tel of [T1, T3]) {
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: tel }, cookies: admin() })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: tel, code } });
    fam[tel] = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
  }
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

let idEcole: string, idCm1: string, idProf: string;

describe('publication et ciblage', () => {
  it('toute l\'école (avec sondage), une classe, un niveau : les bonnes familles ; notifications aux numéros visés', async () => {
    const r = await publier(admin(), { titre: 'Journée portes ouvertes', texte: 'Samedi 9 h.', cible: 'ecole', sondage: { question: 'Serez-vous présent ?', choix: ['Oui', 'Non', 'Peut-être'], multiple: false } });
    expect(r.statusCode).toBe(201);
    idEcole = r.json().id;
    idCm1 = (await publier(admin(), { titre: 'Sortie CM1', texte: 'Musée.', cible: 'classe', cible_id: cm1 })).json().id;
    await publier(admin(), { titre: 'Niveau CM', texte: 'Réunion.', cible: 'niveau', cible_id: niveau });

    const liste = (await app.inject({ method: 'GET', url: '/api/v1/annonces', cookies: admin() })).json() as { id: string; familles: number }[];
    expect(liste.find(a => a.id === idEcole)!.familles).toBe(3);   // T1, T2, T3 (pas l'école B)
    expect(liste.find(a => a.id === idCm1)!.familles).toBe(2);     // T1, T2
    for (let i = 0; i < 60 && (await prisma.notificationFamille.count({ where: { etablissement_id: A, type: 'annonces' } })) < 7; i++) await new Promise(res => setTimeout(res, 50));
    expect(await prisma.notificationFamille.count({ where: { etablissement_id: A, type: 'annonces' } })).toBe(7); // 3 + 2 + 2
    expect(await prisma.notificationFamille.count({ where: { etablissement_id: B } })).toBe(0);

    expect((await publier(admin(), { titre: 't', texte: 't', cible: 'classe' })).statusCode).toBe(400);
    expect((await publier(admin(), { titre: 't', texte: 't', cible: 'classe', cible_id: classeB })).statusCode).toBe(404);
    expect((await publier(admin(), { titre: 't', texte: 't', cible: 'ecole', sondage: { question: 'q', choix: ['seul'] } })).statusCode).toBe(400);
  });

  it('professeur : seulement ses classes, ne voit que ses annonces ; agent de scolarité refusé', async () => {
    expect((await publier(prof(), { titre: 'Devoir', texte: 'x', cible: 'classe', cible_id: cm1 })).statusCode).toBe(403);
    expect((await publier(prof(), { titre: 'Devoir', texte: 'x', cible: 'ecole' })).statusCode).toBe(403);
    const r = await publier(prof(), { titre: 'Contrôle de maths', texte: 'Lundi.', cible: 'classe', cible_id: cm2 });
    expect(r.statusCode).toBe(201);
    idProf = r.json().id;
    const siennes = (await app.inject({ method: 'GET', url: '/api/v1/annonces', cookies: prof() })).json() as { id: string }[];
    expect(siennes.map(a => a.id)).toEqual([idProf]);
    expect((await app.inject({ method: 'GET', url: `/api/v1/annonces/${idEcole}`, cookies: prof() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/annonces', cookies: jeton(adminId, 'agent de scolarité') })).statusCode).toBe(403);
  });
});

describe('côté famille', () => {
  it('chaque numéro voit les annonces de ses enfants seulement ; autre école jamais', async () => {
    await publierAnnonce(B, { id: adminId, role: 'admin' }, { titre: 'École B', texte: 'x', cible: 'ecole' });
    const t1 = (await vues(T1)).map(a => a.titre);
    expect(t1).toEqual(expect.arrayContaining(['Journée portes ouvertes', 'Sortie CM1', 'Niveau CM']));
    expect(t1).not.toContain('Contrôle de maths');
    expect(t1).not.toContain('École B');
    expect((await vues(T3)).map(a => a.titre).sort()).toEqual(['Contrôle de maths', 'Journée portes ouvertes']);
  });

  it('accusé de lecture visible par l\'école ; pas sur une annonce qui ne le concerne pas', async () => {
    expect((await vues(T1)).find(a => a.id === idCm1)!.lu).toBe(false);
    expect((await app.inject({ method: 'POST', url: `/api/v1/famille/annonces/${idCm1}/lu`, cookies: fam[T1] })).statusCode).toBe(200);
    expect((await vues(T1)).find(a => a.id === idCm1)!.lu).toBe(true);
    const detail = (await app.inject({ method: 'GET', url: `/api/v1/annonces/${idCm1}`, cookies: admin() })).json();
    expect(detail.familles.find((f: { telephone: string }) => f.telephone === T1).lu_le).toBeTruthy();
    expect(detail.familles.find((f: { telephone: string }) => f.telephone === T2).lu_le).toBeNull();
    expect((await app.inject({ method: 'POST', url: `/api/v1/famille/annonces/${idCm1}/lu`, cookies: fam[T3] })).statusCode).toBe(404);
  });

  it('sondage : une réponse par numéro, définitive ; choix contrôlés ; résultats côté école', async () => {
    const repondre = (tel: string, choix: number[]) => app.inject({ method: 'POST', url: `/api/v1/famille/annonces/${idEcole}/reponse`, payload: { choix }, cookies: fam[tel] });
    expect((await repondre(T1, [0, 1])).statusCode).toBe(400);  // choix unique
    expect((await repondre(T1, [5])).statusCode).toBe(400);     // hors liste
    expect((await repondre(T1, [1])).statusCode).toBe(200);
    expect((await repondre(T1, [0])).statusCode).toBe(409);     // définitive
    expect((await repondre(T3, [0])).statusCode).toBe(200);
    expect((await vues(T1)).find(a => a.id === idEcole)!.ma_reponse).toEqual([1]);
    const r = (await app.inject({ method: 'GET', url: `/api/v1/annonces`, cookies: admin() })).json().find((a: { id: string }) => a.id === idEcole);
    expect(r.resultats).toEqual([1, 1, 0]);
    expect(r.reponses).toBe(2);
    // Sondage sur une annonce sans sondage → 400.
    expect((await app.inject({ method: 'POST', url: `/api/v1/famille/annonces/${idCm1}/reponse`, payload: { choix: [0] }, cookies: fam[T1] })).statusCode).toBe(400);
  });

  it('suppression : le professeur ne peut pas supprimer celle de la direction ; supprimée → disparaît', async () => {
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/annonces/${idCm1}`, cookies: prof() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/annonces/${idCm1}`, cookies: admin() })).statusCode).toBe(200);
    expect((await vues(T1)).map(a => a.id)).not.toContain(idCm1);
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/annonces' })).statusCode).toBe(401);
  });
});
