import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import prisma from '../../config/database';
import { CollecteurMesures } from '../../utils/mesures';
import { observerRequete } from './observer';
import { viderMesures, consoliderActivite, purgerMesures, CONSERVATION_JOURS } from './horloge';

// Mesures d'usage (phase 1) : une vraie requête est comptée sous son MODÈLE de route, les vidages
// successifs s'additionnent, la consolidation compte les personnes distinctes, la purge ne touche que
// ce qui dépasse la durée de conservation.

const RUN = randomUUID().slice(0, 6);
const A = `ms-a-${RUN}`, B = `ms-b-${RUN}`;
const c = new CollecteurMesures();
let app: FastifyInstance;

async function nettoyer() {
  const where = { etablissement_id: { in: [A, B] } };
  await prisma.usageApi.deleteMany({ where });
  await prisma.usageApiJour.deleteMany({ where });
  await prisma.activiteJour.deleteMany({ where });
  await prisma.activiteResume.deleteMany({ where });
  await prisma.usageApi.deleteMany({ where: { etablissement_id: '', route: '(inconnue)' } });
  await prisma.usageApiJour.deleteMany({ where: { etablissement_id: '', route: '(inconnue)' } });
}

beforeAll(async () => {
  await nettoyer();
  app = Fastify();
  app.addHook('onResponse', (req, reply, done) => { observerRequete(req, reply, c); done(); });
  // Identités simulées comme les posent authMiddleware (personnel) et familleMiddleware.
  app.get('/api/v1/eleves/:id', {
    preHandler: async (req) => { req.user = { id: `u1-${RUN}`, role: 'enseignant', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false }; },
  }, async () => ({ ok: true }));
  app.get('/api/v1/famille/moi', {
    preHandler: async (req) => { req.famille = { typ: 'famille', cf: `cf-${RUN}`, etab: B, tel: '+221770000000', sid: 's' }; },
  }, async (_req, reply) => reply.status(500).send({ error: 'x' }));
  app.get('/health', async () => ({ ok: true }));
  await app.ready();
});

afterAll(async () => {
  await nettoyer();
  await app.close();
  await prisma.$disconnect();
});

describe('mesures d\'usage', () => {
  it('compte une requête sous son modèle de route, par école et profil, sans adresse réelle', async () => {
    await app.inject({ url: '/api/v1/eleves/eleve-secret-123' });
    await app.inject({ url: '/api/v1/eleves/autre-456' });
    await app.inject({ url: '/api/v1/famille/moi' });
    await app.inject({ url: '/health' });
    await app.inject({ url: '/api/v1/nexiste/pas' });
    await viderMesures(c);

    const lignes = await prisma.usageApi.findMany({ where: { etablissement_id: { in: [A, B] } } });
    expect(lignes).toHaveLength(2);
    const prof = lignes.find(l => l.etablissement_id === A)!;
    expect(prof).toMatchObject({ profil: 'enseignant', methode: 'GET', route: '/api/v1/eleves/:id', module: 'eleves', nb: 2, nb_5xx: 0 });
    const fam = lignes.find(l => l.etablissement_id === B)!;
    expect(fam).toMatchObject({ profil: 'famille', module: 'famille', nb: 1, nb_5xx: 1 });

    // Rien ne contient d'identifiant réel (ni adresse, ni compte).
    const tout = JSON.stringify(await prisma.$queryRaw`SELECT * FROM "UsageApi" WHERE "etablissement_id" IN (${A}, ${B})`, (_k, v) => typeof v === 'bigint' ? Number(v) : v)
      + JSON.stringify(await prisma.activiteJour.findMany({ where: { etablissement_id: { in: [A, B] } } }));
    expect(tout).not.toContain('eleve-secret-123');
    expect(tout).not.toContain(`u1-${RUN}`);
    expect(tout).not.toContain(`cf-${RUN}`);

    // /health n'est pas compté ; la route inconnue (sans école) l'est, à part.
    const anonymes = await prisma.usageApi.findMany({ where: { etablissement_id: '', route: '(inconnue)' } });
    expect(anonymes.length).toBeGreaterThan(0);
    expect(await prisma.usageApi.count({ where: { route: '/health' } })).toBe(0);

    // Une présence par personne et par jour.
    expect(await prisma.activiteJour.count({ where: { etablissement_id: A } })).toBe(1);
    expect(await prisma.activiteJour.count({ where: { etablissement_id: B, profil: 'famille' } })).toBe(1);
  });

  it('deux vidages successifs (ou deux conteneurs) s\'additionnent, heure et jour', async () => {
    await app.inject({ url: '/api/v1/eleves/x' });
    await viderMesures(c);
    const autre = new CollecteurMesures();      // second processus pendant un déploiement
    autre.enregistrer({ etablissement_id: A, profil: 'enseignant', methode: 'GET', route: '/api/v1/eleves/:id', statut: 200, duree_ms: 4000 });
    await viderMesures(autre);

    const h = await prisma.usageApi.findFirstOrThrow({ where: { etablissement_id: A, route: '/api/v1/eleves/:id' } });
    expect(h.nb).toBe(4);
    expect(h.duree_max_ms).toBeGreaterThanOrEqual(4000);
    expect(h.d_plus).toBe(1);
    const j = await prisma.usageApiJour.findFirstOrThrow({ where: { etablissement_id: A, route: '/api/v1/eleves/:id' } });
    expect(j.nb).toBe(4);
  });

  it('la consolidation compte les personnes distinctes du jour, des 7 et des 30 jours', async () => {
    const jour = '2026-06-30';
    const lignes = [
      { jour: '2026-06-30', acteur: 'p1' }, { jour: '2026-06-30', acteur: 'p2' },
      { jour: '2026-06-28', acteur: 'p1' }, { jour: '2026-06-26', acteur: 'p3' },
      { jour: '2026-06-10', acteur: 'p4' }, { jour: '2026-05-20', acteur: 'p5' }, // p5 : hors des 30 jours
      { jour: '2026-07-01', acteur: 'p6' },                                         // lendemain : ignoré
    ];
    await prisma.activiteJour.createMany({ data: lignes.map(l => ({ etablissement_id: A, profil: 'admin', jour: new Date(`${l.jour}T00:00:00Z`), acteur: l.acteur })) });
    await consoliderActivite(jour);
    await consoliderActivite(jour); // idempotent
    const r = await prisma.activiteResume.findMany({ where: { etablissement_id: A, profil: 'admin' } });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ actifs_jour: 2, actifs_7j: 3, actifs_30j: 4 });
  });

  it(`la purge supprime le détail de plus de ${CONSERVATION_JOURS} jours et garde les cumuls par jour`, async () => {
    const vieux = new Date(Date.now() - (CONSERVATION_JOURS + 5) * 86_400_000);
    const recent = new Date(Date.now() - 10 * 86_400_000);
    vieux.setUTCHours(0, 0, 0, 0); recent.setUTCHours(0, 0, 0, 0);
    const ligne = { etablissement_id: B, profil: 'admin', methode: 'GET', route: '/api/v1/purge', module: 'purge', nb: 1 };
    await prisma.usageApi.createMany({ data: [{ ...ligne, heure: vieux }, { ...ligne, heure: recent }] });
    await prisma.usageApiJour.create({ data: { ...ligne, jour: vieux } });
    await prisma.activiteJour.createMany({ data: [{ etablissement_id: B, profil: 'admin', jour: vieux, acteur: 'v' }, { etablissement_id: B, profil: 'admin', jour: recent, acteur: 'r' }] });

    await purgerMesures();

    expect((await prisma.usageApi.findMany({ where: { etablissement_id: B, route: '/api/v1/purge' } })).map(l => l.heure.getTime())).toEqual([recent.getTime()]);
    expect(await prisma.usageApiJour.count({ where: { etablissement_id: B, route: '/api/v1/purge' } })).toBe(1);
    expect((await prisma.activiteJour.findMany({ where: { etablissement_id: B, profil: 'admin' } })).map(a => a.acteur)).toEqual(['r']);
  });
});
