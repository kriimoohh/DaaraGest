import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from './famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { MIN_NOTES_CLASSE, statistiques } from './graphiques';

// Lot D2 : graphiques de notes de l'espace famille — l'enfant comparé à sa classe, sur l'échelle
// du niveau, notes normalisées par leur barème, statistiques de classe seulement.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `gr-a-${RUN}`;
const CODE_A = `GR${RUN.slice(0, 4)}`;
const annee = randomUUID(), anneePassee = randomUUID(), niveau = randomUUID();
const fil = randomUUID(), cm1 = randomUUID(), cm2 = randomUUID();
const maths = randomUUID(), dessin = randomUUID(), anglais = randomUUID();
const staffId = `gr-staff-${RUN}`;
const T1 = '+221771239091', T2 = '+221781239092';
const ids = { awa: `gr-awa-${RUN}`, b: `gr-b-${RUN}`, c: `gr-c-${RUN}`, d: `gr-d-${RUN}`, parti: `gr-par-${RUN}`, voisin: `gr-voi-${RUN}` };

let app: FastifyInstance;
let cookies: Record<string, string>;

async function nettoyer() {
  for (const t of ['auditLog', 'notificationFamille', 'abonnementPush', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: A } });
  }
  await prisma.bulletin.deleteMany({ where: { annee_scolaire_id: { in: [annee, anneePassee] } } });
  await prisma.note.deleteMany({ where: { annee_scolaire_id: { in: [annee, anneePassee] } } });
  await prisma.classeMatiere.deleteMany({ where: { classe_id: { in: [cm1, cm2] } } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [annee, anneePassee] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [annee, anneePassee] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: A } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: A } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: A } });
  await prisma.classe.deleteMany({ where: { etablissement_id: A } });
  await prisma.niveau.deleteMany({ where: { etablissement_id: A } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: A } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: A } });
  await prisma.configNotes.deleteMany({ where: { etablissement_id: A } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: A } });
  await prisma.etablissement.deleteMany({ where: { id: A } });
}

async function eleve(id: string, classe: string, tels: string[] = [], statut = 'actif', an = annee) {
  await prisma.eleve.create({ data: { id, etablissement_id: A, matricule: id, nom_fr: 'Ba', prenom_fr: id.split('-')[1], sexe: 'F', date_naissance: new Date('2015-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: an, statut } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
}
const note = (eleve_id: string, matiere_id: string, periode: number, valeur: number, an = annee) =>
  prisma.note.create({ data: { eleve_id, matiere_id, periode, valeur, annee_scolaire_id: an } });
const bulletin = (eleve_id: string, periode: number, moyenne: number) =>
  prisma.bulletin.create({ data: { eleve_id, annee_scolaire_id: annee, filiere: 'FR', periode, moyenne } });

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.create({ data: { id: A, nom_fr: 'École Graphiques', code: CODE_A } });
  const dates = { date_debut: new Date(Date.now() - 1e10), date_fin: new Date(Date.now() + 1e10) };
  await prisma.anneeScolaire.create({ data: { id: annee, etablissement_id: A, libelle: 'A', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneePassee, etablissement_id: A, libelle: 'P', active: false, ...dates } });
  // Base de calcul /10, échelle d'affichage du niveau /20.
  await prisma.configNotes.create({ data: { etablissement_id: A, note_max: 10, nb_periodes: 3 } });
  await prisma.niveau.create({ data: { id: niveau, etablissement_id: A, libelle: 'CM', note_max: 20 } });
  await prisma.filiere.create({ data: { id: fil, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: annee, nom_fr: 'CM1', filiere_id: fil, niveau_id: niveau },
    { id: cm2, etablissement_id: A, annee_scolaire_id: annee, nom_fr: 'CM2', filiere_id: fil, niveau_id: niveau },
  ] });
  await prisma.matiere.createMany({ data: [
    { id: maths, etablissement_id: A, nom_fr: 'Maths', filiere_id: fil, ordre_bulletin: 1 },
    { id: dessin, etablissement_id: A, nom_fr: 'Dessin', nom_ar: 'الرسم', filiere_id: fil, ordre_bulletin: 2 },
    { id: anglais, etablissement_id: A, nom_fr: 'Anglais', filiere_id: fil, ordre_bulletin: 3 },
  ] });
  // Maths notées /40 en CM1 ; dessin sur l'échelle établissement (/10).
  await prisma.classeMatiere.createMany({ data: [
    { classe_id: cm1, matiere_id: maths, note_max_override: 40 },
    { classe_id: cm1, matiere_id: dessin },
  ] });
  await eleve(ids.awa, cm1, [T1]);
  await eleve(ids.b, cm1);
  await eleve(ids.c, cm1);
  await eleve(ids.d, cm1);
  await eleve(ids.parti, cm1, [], 'abandon'); // n'est plus dans la classe
  await eleve(ids.voisin, cm2, [T2]);

  // Période 1 — maths /40 : 30, 20, 10, 40 → /20 : 15, 10, 5, 20 (moyenne 12.5).
  await note(ids.awa, maths, 1, 30); await note(ids.b, maths, 1, 20); await note(ids.c, maths, 1, 10); await note(ids.d, maths, 1, 40);
  await note(ids.parti, maths, 1, 0);      // élève parti : exclu
  await note(ids.voisin, maths, 1, 0);     // autre classe : exclue
  // Période 2 — maths : seulement Awa et B (moins de 3 notes → pas de stats de classe).
  await note(ids.awa, maths, 2, 36); await note(ids.b, maths, 2, 8);
  // Dessin /10 : Awa seulement (P1).
  await note(ids.awa, dessin, 1, 9);
  // Anglais : notes des camarades seulement → la matière n'apparaît pas pour Awa.
  await note(ids.b, anglais, 1, 5); await note(ids.c, anglais, 1, 6); await note(ids.d, anglais, 1, 7);
  // Notes d'une autre année : ignorées.
  await note(ids.awa, maths, 3, 4, anneePassee);
  // Bulletins (moyennes canoniques /10) P1 : 7.5, 5, 6, 8 → /20 : 15, 10, 12, 16 (moyenne 13.25).
  await bulletin(ids.awa, 1, 7.5); await bulletin(ids.b, 1, 5); await bulletin(ids.c, 1, 6); await bulletin(ids.d, 1, 8);

  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Sow', identifiant: staffId, mot_de_passe: 'x' } });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
  }, { prefix: '/api/v1' });
  const perso = { daaragest_token: app.jwt.sign({ id: staffId, role: 'admin', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) };
  const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: T1 }, cookies: perso })).json().code;
  const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: T1, code } });
  cookies = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

const graphiques = async (eleve_id = ids.awa) => app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${eleve_id}/graphiques`, cookies });

describe('statistiques', () => {
  it(`rien sous ${MIN_NOTES_CLASSE} notes ; moyenne, min, max arrondis sinon`, () => {
    expect(statistiques([12, 14])).toBeNull();
    expect(statistiques([10, 11, 12.333])).toEqual({ moyenne: 11.11, min: 10, max: 12.33, n: 3 });
  });
});

describe('graphiques de l\'enfant', () => {
  it('échelle du niveau et périodes', async () => {
    const g = (await graphiques()).json();
    expect(g.echelle).toBe(20);
    expect(g.periodes).toEqual([1, 2, 3]);
    expect(g.filieres).toHaveLength(1);
    expect(g.filieres[0]).toMatchObject({ code: 'FR', classe: 'CM1' });
  });

  it('par matière : note normalisée par le barème, stats de la classe (sans les élèves partis ni l\'autre classe)', async () => {
    const m = (await graphiques()).json().filieres[0].matieres;
    expect(m.map((x: { nom_fr: string }) => x.nom_fr)).toEqual(['Maths', 'Dessin']);
    const [p1, p2, p3] = m[0].points;
    expect(p1).toEqual({ periode: 1, eleve: 15, classe: { moyenne: 12.5, min: 5, max: 20, n: 4 } });
    expect(p2).toEqual({ periode: 2, eleve: 18, classe: null }); // 2 notes seulement
    expect(p3).toEqual({ periode: 3, eleve: null, classe: null }); // l'autre année ne compte pas
    expect(m[1].points[0]).toEqual({ periode: 1, eleve: 18, classe: null }); // dessin 9/10 → 18/20
  });

  it('moyenne générale : bulletin re-scalé à l\'échelle du niveau, comparé à la classe', async () => {
    const gen = (await graphiques()).json().filieres[0].generale;
    expect(gen[0]).toEqual({ periode: 1, eleve: 15, classe: { moyenne: 13.25, min: 10, max: 16, n: 4 } });
    expect(gen[1]).toEqual({ periode: 2, eleve: null, classe: null });
  });

  it('aucune note individuelle d\'un camarade dans la réponse', async () => {
    const brut = (await graphiques()).body;
    for (const id of [ids.b, ids.c, ids.d, ids.parti, ids.voisin]) expect(brut).not.toContain(id);
  });

  it('pas pour l\'enfant d\'un autre numéro', async () => {
    expect((await graphiques(ids.voisin)).statusCode).toBe(404);
  });
});
