import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { envoyerNotificationFamille, ConfigPush } from './push';
import { abonnerAppareil } from './push-test-utils';

// Lot Notifications : abonnements (espace famille) et envoi aux appareils d'un numéro.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `pu-a-${RUN}`, B = `pu-b-${RUN}`;
const CODE_A = `PU${RUN.slice(0, 4)}`;
const annee = randomUUID();
const staffId = `pu-staff-${RUN}`;
const TEL = '+221771234941', TEL2 = '+221781234942';
const eleveId = `pu-el-${RUN}`;

let app: FastifyInstance;

async function nettoyer() {
  const etabs = { in: [A, B] };
  for (const t of ['notificationFamille', 'abonnementPush', 'auditLog', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: annee } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École Push', code: CODE_A }, { id: B, nom_fr: 'École B', code: `PV${RUN.slice(0, 4)}` }] });
  await prisma.anneeScolaire.create({ data: { id: annee, etablissement_id: A, libelle: 'A', active: true, date_debut: new Date(Date.now() - 1e10), date_fin: new Date(Date.now() + 1e10) } });
  await prisma.eleve.create({ data: { id: eleveId, etablissement_id: A, matricule: eleveId, nom_fr: 'Sy', prenom_fr: 'Awa', sexe: 'F', date_naissance: new Date('2016-01-01') } });
  await prisma.parent.create({ data: { eleve_id: eleveId, nom_fr: 'P', lien: 'mere', telephone: TEL, telephone_norm: TEL } });
  await prisma.inscription.create({ data: { eleve_id: eleveId, annee_scolaire_id: annee, statut: 'actif' } });
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Staff', identifiant: `pu-staff-${RUN}`, mot_de_passe: 'x' } });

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

async function connecter(): Promise<Record<string, string>> {
  const perso = { daaragest_token: app.jwt.sign({ id: staffId, role: 'admin', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) };
  const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: TEL }, cookies: perso })).json().code;
  const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: TEL, code } });
  return Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
}

describe('abonnements (espace famille)', () => {
  it('le parent abonne et désabonne son appareil ; sans session → 401 ; abonnement invalide → 400', async () => {
    const c = await connecter();
    const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
    const info = (await app.inject({ method: 'GET', url: '/api/v1/famille/notifications', cookies: c })).json();
    expect(info).toEqual({ cle_publique: null, appareils: 0 }); // pas de clés VAPID en test

    const r = await app.inject({ method: 'POST', url: '/api/v1/famille/notifications/abonnement', payload: { endpoint, keys: { p256dh: 'BPx-cle-publique-appareil', auth: 'secret-auth' } }, cookies: c });
    expect(r.statusCode).toBe(201);
    expect(await prisma.abonnementPush.findUnique({ where: { endpoint } })).toMatchObject({ etablissement_id: A, telephone: TEL });
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/notifications', cookies: c })).json().appareils).toBe(1);

    // Ré-abonnement du même appareil : pas de doublon.
    await app.inject({ method: 'POST', url: '/api/v1/famille/notifications/abonnement', payload: { endpoint, keys: { p256dh: 'BPx-cle-publique-appareil-2', auth: 'secret-auth' } }, cookies: c });
    expect(await prisma.abonnementPush.count({ where: { endpoint } })).toBe(1);

    expect((await app.inject({ method: 'DELETE', url: '/api/v1/famille/notifications/abonnement', payload: { endpoint }, cookies: c })).statusCode).toBe(200);
    expect(await prisma.abonnementPush.count({ where: { endpoint } })).toBe(0);
    expect((await app.inject({ method: 'POST', url: '/api/v1/famille/notifications/abonnement', payload: { endpoint: 'pas-une-url' }, cookies: c })).statusCode).toBe(400);
    // Un parent ne peut pas désabonner l'appareil d'un autre parent, même en connaissant son adresse.
    const autre = await abonnerAppareil(A, TEL2);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/famille/notifications/abonnement', payload: { endpoint: autre }, cookies: c })).statusCode).toBe(200);
    expect(await prisma.abonnementPush.count({ where: { endpoint: autre } })).toBe(1);
    await prisma.abonnementPush.deleteMany({ where: { endpoint: autre } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/famille/notifications/abonnement', payload: { endpoint, keys: { p256dh: 'BPx-cle-publique-appareil', auth: 'x1234' } } })).statusCode).toBe(401);
  });
});

describe('envoi', () => {
  const capture: { endpoint: string; charge: string }[] = [];
  const disparus = new Set<string>();
  const cfg: ConfigPush = {
    cle_publique: 'x',
    envoyer: async (a, charge) => {
      if (disparus.has(a.endpoint)) return { ok: false, disparu: true, erreur: 'Push 410 Gone' };
      capture.push({ endpoint: a.endpoint, charge });
      return { ok: true };
    },
  };

  it('tous les appareils du numéro reçoivent ; un appareil disparu (410) est supprimé ; historique tracé', async () => {
    const e1 = await abonnerAppareil(A, TEL);
    const e2 = await abonnerAppareil(A, TEL);
    const r = await envoyerNotificationFamille(A, TEL, { type: 'absences', titre: 'École Push · Absences', corps: 'Awa absente' }, cfg);
    expect(r.statut).toBe('envoyee');
    expect(capture.map(c => c.endpoint).sort()).toEqual([e1, e2].sort());
    expect(JSON.parse(capture[0].charge)).toEqual({ titre: 'École Push · Absences', corps: 'Awa absente', url: '/famille', type: 'absences' });
    expect(await prisma.notificationFamille.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ statut: 'envoyee', appareils: 2, telephone: TEL });

    disparus.add(e1);
    const r2 = await envoyerNotificationFamille(A, TEL, { type: 'absences', titre: 't', corps: 'c' }, cfg);
    expect(r2.statut).toBe('envoyee');
    expect(await prisma.abonnementPush.count({ where: { endpoint: e1 } })).toBe(0);
    disparus.add(e2);
    const r3 = await envoyerNotificationFamille(A, TEL, { type: 'absences', titre: 't', corps: 'c' }, cfg);
    expect(r3.statut).toBe('echec');
  });

  it('numéro sans appareil → « aucun_appareil » ; sans clés VAPID → « journal », rien n\'est envoyé ; autre école jamais touchée', async () => {
    expect((await envoyerNotificationFamille(A, TEL2, { type: 'notes', titre: 't', corps: 'c' }, cfg)).statut).toBe('aucun_appareil');
    await abonnerAppareil(A, TEL2);
    const avant = capture.length;
    expect((await envoyerNotificationFamille(A, TEL2, { type: 'notes', titre: 't', corps: 'c' }, { cle_publique: null, envoyer: null })).statut).toBe('journal');
    expect(capture.length).toBe(avant);
    await abonnerAppareil(B, TEL2);
    await abonnerAppareil(A, TEL); // un autre numéro de la même école ne doit rien recevoir
    capture.length = 0;
    await envoyerNotificationFamille(A, TEL2, { type: 'notes', titre: 't', corps: 'c' }, cfg);
    expect(capture.length).toBe(1);
    expect(capture.every(c => c.endpoint.includes(`/${A}/`) && c.endpoint.includes(encodeURIComponent(TEL2)))).toBe(true);
  });

  it('historique côté école (onglet Notifications envoyées)', async () => {
    const perso = { daaragest_token: app.jwt.sign({ id: staffId, role: 'admin', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) };
    const h = (await app.inject({ method: 'GET', url: '/api/v1/acces-familles/notifications', cookies: perso })).json();
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((n: { telephone: string }) => [TEL, TEL2].includes(n.telephone))).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/api/v1/acces-familles/messages', cookies: perso })).statusCode).toBe(404);
  });
});
