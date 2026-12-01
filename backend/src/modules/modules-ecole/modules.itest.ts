import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { autoriserModule, listerModulesEcole, modulesPourInterface, refuserSiModuleInactif, viderCacheModules } from './modules.service';
import { getMe } from '../auth/auth.service';

// Modules par école (phase 3.1) : une route d'un module coupé par la plateforme répond 403
// MODULE_INACTIF, le socle reste ouvert, un sous-module suit son parent, l'autre école n'est pas
// touchée, la réactivation est immédiate (cache vidé) ; la console liste l'état et journalise.

const RUN = randomUUID().slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
const A = `mod-a-${RUN}`, B = `mod-b-${RUN}`, P = `mod-p-${RUN}`;
const UA = `mod-ua-${RUN}`, UB = `mod-ub-${RUN}`, SA = `mod-sa-${RUN}`;
const acteur = { id: SA, etablissement_id: P };
let app: FastifyInstance;

async function nettoyer() {
  const ids = [A, B, P];
  await prisma.moduleEtablissement.deleteMany({ where: { etablissement_id: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { etablissement_id: { in: ids } } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: { in: ids } } });
  await prisma.etablissement.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [
    { id: A, nom_fr: 'Alpha', code: `OA${RUN.slice(0, 4)}` },
    { id: B, nom_fr: 'Beta', code: `OB${RUN.slice(0, 4)}` },
    { id: P, nom_fr: 'Plateforme', code: `OP${RUN.slice(0, 4)}`, est_plateforme: true },
  ] });
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, update: {}, create: { libelle_fr: 'admin' } });
  await prisma.utilisateur.createMany({ data: [
    { id: UA, etablissement_id: A, role_id: role.id, nom_fr: 'A', identifiant: `ua-${RUN}`, mot_de_passe: 'x' },
    { id: UB, etablissement_id: B, role_id: role.id, nom_fr: 'B', identifiant: `ub-${RUN}`, mot_de_passe: 'x' },
    { id: SA, etablissement_id: P, role_id: role.id, nom_fr: 'SA', identifiant: `sa-${RUN}`, mot_de_passe: 'x', super_admin: true },
  ] });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  const ok = async () => ({ ok: true });
  app.get('/api/v1/finances/paiements-eleves', { preHandler: authMiddleware }, ok);
  app.get('/api/v1/eleves', { preHandler: authMiddleware }, ok);
  app.get('/api/v1/carnet/mots', { preHandler: authMiddleware }, ok);
  await app.ready();
  viderCacheModules();
});

afterAll(async () => {
  await nettoyer();
  await app.close();
  await prisma.$disconnect();
});

const jeton = (id: string, etab: string) => app.jwt.sign({ id, role: 'admin', etablissement_id: etab, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 });
const get = (url: string, id = UA, etab = A) => app.inject({ url, cookies: { daaragest_token: jeton(id, etab) } });

describe('garde serveur', () => {
  it('par défaut tout est ouvert ; un module coupé répond 403 MODULE_INACTIF, le socle reste ouvert', async () => {
    expect((await get('/api/v1/finances/paiements-eleves')).statusCode).toBe(200);

    await autoriserModule(A, 'finances', false, acteur);
    const r = await get('/api/v1/finances/paiements-eleves');
    expect(r.statusCode).toBe(403);
    expect(r.json()).toMatchObject({ code: 'MODULE_INACTIF', module: 'finances' });
    expect((await get('/api/v1/eleves')).statusCode).toBe(200);
    // L'autre école n'est pas touchée.
    expect((await get('/api/v1/finances/paiements-eleves', UB, B)).statusCode).toBe(200);

    // Réactivation : effet immédiat (cache vidé).
    await autoriserModule(A, 'finances', true, acteur);
    expect((await get('/api/v1/finances/paiements-eleves')).statusCode).toBe(200);
  });

  it('couper l\'espace famille coupe ses sous-modules (personnel et routes de la famille)', async () => {
    await autoriserModule(A, 'espace_famille', false, acteur);
    expect((await get('/api/v1/carnet/mots')).statusCode).toBe(403);

    // Route de la famille (sous-module carnet) : même garde, appelée par le middleware famille.
    let statut = 0;
    const reply = { status: (s: number) => { statut = s; return { send: async () => undefined }; } } as unknown as FastifyReply;
    const req = (url: string) => ({ routeOptions: { url } }) as unknown as FastifyRequest;
    expect(await refuserSiModuleInactif(req('/api/v1/famille/enfants/:eleve_id/carnet'), reply, A)).toBe(true);
    expect(statut).toBe(403);
    expect(await refuserSiModuleInactif(req('/api/v1/famille/enfants/:eleve_id/carnet'), reply, B)).toBe(false);
    expect(await refuserSiModuleInactif(req('/api/v1/eleves/:id'), reply, A)).toBe(false);
    await autoriserModule(A, 'espace_famille', true, acteur);
  });
});

describe('console plateforme et interface', () => {
  it('liste l\'état calculé (parent, dépendances) et journalise chaque changement', async () => {
    await autoriserModule(A, 'absences', false, acteur);
    const l = await listerModulesEcole(A);
    expect(l.find(m => m.cle === 'absences')).toMatchObject({ autorise: false, actif: false });
    expect(l.find(m => m.cle === 'famille_justifications')).toMatchObject({ autorise: true, actif: false, parent: 'espace_famille', dependances: ['absences'] });
    expect(l.find(m => m.cle === 'finances')).toMatchObject({ autorise: true, actif: true });
    const journal = await prisma.auditLog.findMany({ where: { etablissement_id: P, entite: 'ModuleEtablissement' } });
    expect(journal.length).toBeGreaterThanOrEqual(5);
    expect(journal.some(j => (j.details as { module?: string; autorise?: boolean }).module === 'absences' && (j.details as { autorise?: boolean }).autorise === false)).toBe(true);
  });

  it('refuse un module inconnu et l\'établissement de la plateforme', async () => {
    await expect(autoriserModule(A, 'inconnu', false, acteur)).rejects.toThrow('Module inconnu');
    await expect(autoriserModule(P, 'finances', false, acteur)).rejects.toThrow('introuvable');
    await expect(listerModulesEcole('nexiste-pas')).rejects.toThrow('introuvable');
  });

  it('/auth/me indique au front les modules inactifs et les pages à masquer', async () => {
    const me = await getMe(UA);
    expect(me.modules_inactifs).toEqual(expect.arrayContaining(['absences', 'famille_justifications']));
    expect(me.pages_inactives).toContain('/absences');
    // Lecture fraîche hors contexte de requête (sans RLS) : seules les lignes de l'école comptent.
    viderCacheModules();
    expect((await getMe(UB)).modules_inactifs).toEqual([]);
    expect((await modulesPourInterface(B)).pages_inactives).toEqual([]);
  });
});
