import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { apercu, fonctionnalites } from './mesures.service';
import { plateformeRoutes } from './plateforme.routes';

// Tableau de bord de la plateforme (phase 2.1) : personnes actives distinctes par catégorie et
// tendance, séries, adoption des modules par école ; l'établissement technique de la plateforme et
// les requêtes sans école sont exclus ; routes réservées au super-admin.
// Date figée dans le passé : seules les données de ce test tombent dans les fenêtres.

const RUN = randomUUID().slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
const EA = `ml-a-${RUN}`, EB = `ml-b-${RUN}`, EP = `ml-p-${RUN}`;
const SA = `ml-sa-${RUN}`, ADM = `ml-adm-${RUN}`;
const MAINTENANT = new Date('2025-03-15T12:00:00Z');
const J = (iso: string) => new Date(`${iso}T00:00:00Z`);
let app: FastifyInstance;

async function nettoyer() {
  const where = { etablissement_id: { in: [EA, EB, EP] } };
  await prisma.activiteJour.deleteMany({ where });
  await prisma.usageApiJour.deleteMany({ where });
  await prisma.usagePage.deleteMany({ where });
  await prisma.utilisateur.deleteMany({ where });
  await prisma.etablissement.deleteMany({ where: { id: { in: [EA, EB, EP] } } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [
    { id: EA, nom_fr: 'Alpha', code: `MA${RUN.slice(0, 4)}` },
    { id: EB, nom_fr: 'Beta', code: `MB${RUN.slice(0, 4)}` },
    { id: EP, nom_fr: 'Plateforme', code: `MP${RUN.slice(0, 4)}`, est_plateforme: true },
  ] });

  // Personnes actives : p1 tous les jours de la semaine, p2 la semaine d'avant seulement, une famille
  // aujourd'hui ; un compte de la plateforme (exclu).
  const presences = [
    ...['2025-03-15', '2025-03-14', '2025-03-10'].map(jour => ({ etablissement_id: EA, profil: 'enseignant', acteur: 'p1', jour: J(jour) })),
    { etablissement_id: EA, profil: 'admin', acteur: 'p2', jour: J('2025-03-05') },
    { etablissement_id: EB, profil: 'famille', acteur: 'f1', jour: J('2025-03-15') },
    { etablissement_id: EP, profil: 'admin', acteur: 'sa', jour: J('2025-03-15') },
  ];
  await prisma.activiteJour.createMany({ data: presences });

  const u = (etablissement_id: string, jour: string, module: string, nb: number, profil = 'enseignant') => ({
    etablissement_id, jour: J(jour), profil, methode: 'GET', route: `/api/v1/${module}`, module, nb,
  });
  await prisma.usageApiJour.createMany({ data: [
    u(EA, '2025-03-14', 'notes', 300), u(EA, '2025-03-13', 'notes', 10), u(EB, '2025-03-14', 'notes', 5),
    u(EA, '2025-03-14', 'cahier', 900),
    u(EB, '2025-03-15', 'famille', 40, 'famille'),
    u(EA, '2025-03-14', 'auth', 5000),              // technique : hors classement
    u(EP, '2025-03-14', 'plateforme', 50, 'admin'),  // plateforme : exclue
    u(EA, '2024-11-01', 'bibliotheque', 7),          // hors période
  ] });
  await prisma.usagePage.createMany({ data: [
    { etablissement_id: EA, jour: J('2025-03-14'), profil: 'enseignant', page: '/notes', nb: 12 },
    { etablissement_id: EB, jour: J('2025-03-14'), profil: 'admin', page: '/notes', nb: 3 },
    { etablissement_id: EB, jour: J('2025-03-15'), profil: 'famille', page: '/famille', nb: 8 },
  ] });

  const roleAdmin = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, update: {}, create: { libelle_fr: 'admin' } });
  await prisma.utilisateur.createMany({ data: [
    { id: SA, etablissement_id: EP, role_id: roleAdmin.id, nom_fr: 'SA', identifiant: `sa-${RUN}`, mot_de_passe: 'x', super_admin: true },
    { id: ADM, etablissement_id: EA, role_id: roleAdmin.id, nom_fr: 'Adm', identifiant: `adm-${RUN}`, mot_de_passe: 'x' },
  ] });
  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => { await api.register(plateformeRoutes, { prefix: '/plateforme' }); }, { prefix: '/api/v1' });
  await app.ready();
});

afterAll(async () => {
  await nettoyer();
  await app.close();
  await prisma.$disconnect();
});

describe('aperçu de la plateforme', () => {
  it('compte les personnes DISTINCTES par catégorie, avec la période précédente, sans la plateforme', async () => {
    const a = await apercu(30, MAINTENANT);
    const perso = a.actifs.find(x => x.categorie === 'personnel')!;
    expect(perso).toMatchObject({ jour: 1, j7: 1, j7_prec: 1, j30: 2 });
    expect(a.actifs.find(x => x.categorie === 'famille')).toMatchObject({ jour: 1, j7: 1, j30: 1 });
    expect(a.actifs.find(x => x.categorie === 'eleve')).toMatchObject({ jour: 0, j30: 0 });
    expect(a.ecoles.actives_7j).toBe(2);
    expect(a.famille.actives_30j).toBe(1);

    const jour15 = a.serie_actifs.filter(s => s.jour === '2025-03-15');
    expect(jour15.map(s => [s.categorie, s.actifs]).sort()).toEqual([['famille', 1], ['personnel', 1]]);
    // La série de requêtes reprend tout l'usage de l'API de la période (y compris technique).
    expect(a.serie_requetes.find(r => r.jour === '2025-03-14')?.nb).toBeGreaterThanOrEqual(300 + 5 + 900 + 5000);
  });

  it('la période limite la série', async () => {
    const a = await apercu(7, MAINTENANT);
    expect(a.serie_actifs.some(s => s.jour === '2025-03-05')).toBe(false);
  });
});

describe('usage des fonctionnalités', () => {
  it('classe les modules par jours-école d\'usage, sans modules techniques ni plateforme ni hors période', async () => {
    const f = await fonctionnalites(30, undefined, MAINTENANT);
    const mods = f.modules.map(m => m.module);
    expect(mods).not.toContain('auth');
    expect(mods).not.toContain('plateforme');
    expect(mods).not.toContain('bibliotheque');
    // notes : 3 jours-école (EA×2 + EB×1) devant cahier (1 jour-école malgré 900 appels).
    expect(mods.indexOf('notes')).toBeLessThan(mods.indexOf('cahier'));
    expect(f.modules.find(m => m.module === 'notes')).toMatchObject({ nb: 315, ecoles: 2, jours_ecole: 3 });
    expect(f.matrice.find(c => c.etablissement_id === EB && c.module === 'cahier')).toBeUndefined();
    expect(f.matrice.find(c => c.etablissement_id === EA && c.module === 'notes')).toMatchObject({ nb: 310, jours: 2 });
    expect(f.ecoles.map(e => e.id)).not.toContain(EP);
    expect(f.pages.find(p => p.page === '/notes')).toMatchObject({ nb: 15, ecoles: 2 });
  });

  it('filtre par catégorie de profil', async () => {
    const f = await fonctionnalites(30, 'famille', MAINTENANT);
    expect(f.modules.map(m => m.module)).toEqual(['famille']);
    expect(f.pages.map(p => p.page)).toEqual(['/famille']);
  });
});

describe('accès', () => {
  const jeton = (id: string, etab: string) => app.jwt.sign({ id, role: 'admin', etablissement_id: etab, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 });

  it('réservé au super-admin ; période validée', async () => {
    const refuse = await app.inject({ url: '/api/v1/plateforme/mesures/apercu', cookies: { daaragest_token: jeton(ADM, EA) } });
    expect(refuse.statusCode).toBe(403);
    const ok = await app.inject({ url: '/api/v1/plateforme/mesures/fonctionnalites?jours=7&categorie=famille', cookies: { daaragest_token: jeton(SA, EP) } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ periode: 7, categorie: 'famille' });
    const mauvais = await app.inject({ url: '/api/v1/plateforme/mesures/apercu?jours=12', cookies: { daaragest_token: jeton(SA, EP) } });
    expect(mauvais.statusCode).toBe(400);
  });
});
