import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { accesFamillesRoutes } from './acces-familles.routes';
import { portailParentRoutes } from '../portail-parent/portail-parent.routes';
import { preparerFiches } from './fiches';
import { familleRoutes } from '../famille/famille.routes';
import { creerCodesFiches } from '../famille/famille.service';

// Lot A3 : interrupteur des anciens liens par enfant, numéro WhatsApp de l'école (jeton chiffré,
// jamais renvoyé, message de test), fiches de connexion, compteur de la console plateforme.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `a3-a-${RUN}`, B = `a3-b-${RUN}`;
const anneeA = `a3-an-a-${RUN}`, anneeB = `a3-an-b-${RUN}`;
const filA = `a3-fil-${RUN}`, cm1 = `a3-cm1-${RUN}`, ce2 = `a3-ce2-${RUN}`, classeB = `a3-clb-${RUN}`, filB = `a3-filb-${RUN}`;
const staffId = `a3-staff-${RUN}`;
const CODE = `A3${RUN.slice(0, 4)}`;
const TOKEN_LIEN = randomUUID();
const TOKEN_EXPIRE = randomUUID();
const TOKEN_REVOQUE = randomUUID();

let app: FastifyInstance;

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.auditLog.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.sessionFamille.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.codeConnexionFamille.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.compteFamille.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.portailParentToken.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.configNotes.deleteMany({ where: { etablissement_id: etabs } });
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

async function eleve(id: string, etab: string, annee: string, fil: string, classe: string, prenom: string, tels: string[]) {
  await prisma.eleve.create({ data: { id, etablissement_id: etab, matricule: id, nom_fr: 'Diop', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'Parent', lien: 'mere', telephone: t, telephone_norm: t || null } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [
    { id: A, nom_fr: 'École A3', code: CODE },
    { id: B, nom_fr: 'École B3', code: `B3${RUN.slice(0, 4)}` },
  ] });
  const dates = { date_debut: new Date(Date.now() - 90 * 86_400_000), date_fin: new Date(Date.now() + 200 * 86_400_000) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: '2025-2026', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: '2025-2026', active: true, ...dates } });
  await prisma.filiere.create({ data: { id: filA, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.filiere.create({ data: { id: filB, etablissement_id: B, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.classe.create({ data: { id: cm1, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: filA } });
  await prisma.classe.create({ data: { id: ce2, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CE2', filiere_id: filA } });
  await prisma.classe.create({ data: { id: classeB, etablissement_id: B, annee_scolaire_id: anneeB, nom_fr: 'CM1', filiere_id: filB } });
  await eleve(`a3-awa-${RUN}`, A, anneeA, filA, cm1, 'Awa', ['+221771112233', '+221781112233']);
  await eleve(`a3-mou-${RUN}`, A, anneeA, filA, ce2, 'Moussa', ['+221771112233']);
  await eleve(`a3-sans-${RUN}`, A, anneeA, filA, cm1, 'Sans', ['']);
  await eleve(`a3-autre-${RUN}`, B, anneeB, filB, classeB, 'Autre', ['+221771112233']);
  await prisma.portailParentToken.create({ data: { etablissement_id: A, eleve_id: `a3-awa-${RUN}`, token: TOKEN_LIEN } });
  await prisma.portailParentToken.create({ data: { etablissement_id: A, eleve_id: `a3-mou-${RUN}`, token: TOKEN_EXPIRE, expires_at: new Date(Date.now() - 86_400_000) } });
  await prisma.portailParentToken.create({ data: { etablissement_id: A, eleve_id: `a3-sans-${RUN}`, token: TOKEN_REVOQUE, actif: false } });
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Staff', identifiant: `a3-staff-${RUN}`, mot_de_passe: 'x' } });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(portailParentRoutes, { prefix: '/portail-parent' });
  }, { prefix: '/api/v1' });
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });


const jeton = (role: string) => ({ daaragest_token: app.jwt.sign({ id: staffId, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });
const admin = () => jeton('admin');

describe('anciens liens par enfant (interrupteur)', () => {
  it('actifs par défaut ; désactivés → 410 LIENS_DESACTIVES sur la page ET le PDF ; réactivés → de nouveau servis', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/acces-familles/reglages', cookies: admin() })).json()).toEqual({ portail_liens_eleve_actifs: true });
    expect((await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${TOKEN_LIEN}` })).statusCode).toBe(200);

    const off = await app.inject({ method: 'PUT', url: '/api/v1/acces-familles/reglages', payload: { portail_liens_eleve_actifs: false }, cookies: jeton('gestionnaire') });
    expect(off.statusCode).toBe(200);
    const page = await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${TOKEN_LIEN}` });
    expect(page.statusCode).toBe(410);
    expect(page.json()).toMatchObject({ code: 'LIENS_DESACTIVES' });
    const pdf = await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${TOKEN_LIEN}/bulletin/${randomUUID()}/pdf` });
    expect(pdf.statusCode).toBe(410);
    // Même un lien expiré ou révoqué renvoie vers l'espace famille (rien n'est montré dans les deux cas).
    for (const tok of [TOKEN_EXPIRE, TOKEN_REVOQUE]) {
      expect((await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${tok}` })).statusCode).toBe(410);
      expect((await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${tok}/bulletin/${randomUUID()}/pdf` })).statusCode).toBe(410);
    }
    // Lien inconnu : toujours 404.
    expect((await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${randomUUID()}` })).statusCode).toBe(404);

    await app.inject({ method: 'PUT', url: '/api/v1/acces-familles/reglages', payload: { portail_liens_eleve_actifs: true }, cookies: admin() });
    expect((await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${TOKEN_LIEN}` })).statusCode).toBe(200);
    // Liens rouverts : un lien expiré ou révoqué redevient refusé comme avant (404).
    expect((await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${TOKEN_EXPIRE}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${TOKEN_REVOQUE}` })).statusCode).toBe(404);
    // Lien rouvert mais bulletin étranger à l'élève : 404 (pas 410).
    expect((await app.inject({ method: 'GET', url: `/api/v1/portail-parent/acces/${TOKEN_LIEN}/bulletin/${randomUUID()}/pdf` })).statusCode).toBe(404);

    const journal = await prisma.auditLog.findMany({ where: { etablissement_id: A, action: 'FAMILLE_REGLAGES' }, orderBy: { created_at: 'asc' } });
    expect(journal.map(j => (j.details as { code?: string }).code)).toEqual(['liens_inactifs', 'liens_actifs']);
  });

  it('un professeur ne peut ni lire ni changer le réglage', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/acces-familles/reglages', cookies: jeton('professeur') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/acces-familles/reglages', payload: { portail_liens_eleve_actifs: false }, cookies: jeton('professeur') })).statusCode).toBe(403);
  });
});

describe('fiches de connexion', () => {
  it('toute l\'école : une fiche par numéro, fratrie regroupée, élève sans numéro à part, autre école exclue', async () => {
    const r = await preparerFiches(A);
    // Même premier enfant (Awa, CM1) sur les deux fiches : départagées par le numéro.
    expect(r.fiches.map(f => [f.telephone, f.enfants.map(e => e.prenom_fr)])).toEqual([
      ['+221771112233', ['Awa', 'Moussa']],
      ['+221781112233', ['Awa']],
    ]);
    expect(r.fiches).toHaveLength(2);
    expect(r.sans_numero.map(e => e.prenom_fr)).toEqual(['Sans']);
    expect(r.fiches.flatMap(f => f.enfants.map(e => e.prenom_fr))).not.toContain('Autre');
  });

  it('une classe : ses élèves, et sur chaque fiche les frères et sœurs des autres classes (après)', async () => {
    const r = await preparerFiches(A, ce2);
    // Moussa (CE2) partage le 771 avec Awa (CM1) ; le 781 (autre parent d'Awa seulement) n'a pas de fiche.
    expect(r.fiches.map(f => [f.telephone, f.enfants.map(e => `${e.prenom_fr} ${e.classe}`)])).toEqual([['+221771112233', ['Moussa CE2', 'Awa CM1']]]);
    expect(r.sans_numero).toHaveLength(0);
    // L'élève d'une autre école au même numéro n'apparaît jamais.
    expect(r.fiches.flatMap(f => f.enfants.map(e => e.prenom_fr))).not.toContain('Autre');
  });

  it('classe d\'une autre école → 404 ; professeur → 403', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/acces-familles/fiches', payload: { classe_id: classeB }, cookies: admin() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/acces-familles/fiches', payload: {}, cookies: jeton('professeur') })).statusCode).toBe(403);
  });
});

describe('code personnel des fiches QR', () => {
  const verifier = (code: string) => app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE, telephone: '+221771112233', code } });

  it('valable 30 jours, une seule fois ; un code du secrétariat donné ensuite ne l\'annule pas', async () => {
    const codes = await creerCodesFiches(A, ['+221771112233'], staffId);
    const code = codes.get('+221771112233')!;
    expect(code).toMatch(/^\d{6}$/);
    const ligne = await prisma.codeConnexionFamille.findFirstOrThrow({ where: { etablissement_id: A, telephone: '+221771112233', origine: 'fiche' }, orderBy: { created_at: 'desc' } });
    expect(Math.abs(ligne.expires_at.getTime() - Date.now() - 30 * 86_400_000)).toBeLessThan(60_000); // 30 jours
    expect(ligne.code_hash).not.toContain(code);

    const secretariat = await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: '+221771112233' }, cookies: admin() });
    expect(secretariat.statusCode).toBe(201);
    expect((await verifier(code)).statusCode).toBe(200);           // le code de la fiche marche toujours
    expect((await verifier(code)).statusCode).toBe(401);           // une seule fois
    expect((await verifier(secretariat.json().code)).statusCode).toBe(200);
  });

  it('réimprimer annule les codes de fiche encore inutilisés', async () => {
    const ancien = (await creerCodesFiches(A, ['+221771112233'], staffId)).get('+221771112233')!;
    const nouveau = (await creerCodesFiches(A, ['+221771112233'], staffId)).get('+221771112233')!;
    expect((await verifier(ancien)).statusCode).toBe(401);
    expect((await verifier(nouveau)).statusCode).toBe(200);
  });

  it('imprimer une AUTRE classe n\'annule pas la fiche déjà remise ; la même classe ou toute l\'école, si', async () => {
    const code = async (portee?: 'ecole' | `classe:${string}`) => (await creerCodesFiches(A, ['+221771112233'], staffId, portee)).get('+221771112233')!;
    const ficheCm1 = await code(`classe:${cm1}`);
    const ficheCe2 = await code(`classe:${ce2}`);           // la mère d'Awa (CM1) et de Moussa (CE2)
    expect((await verifier(ficheCm1)).statusCode).toBe(200); // toujours valable

    const ficheCe2bis = await code(`classe:${ce2}`);        // réimpression du CE2 : l'ancienne fiche CE2 tombe
    expect((await verifier(ficheCe2)).statusCode).toBe(401);
    const ficheCm1bis = await code(`classe:${cm1}`);
    await code('ecole');                                     // toute l'école : toutes les fiches précédentes tombent
    expect((await verifier(ficheCe2bis)).statusCode).toBe(401);
    expect((await verifier(ficheCm1bis)).statusCode).toBe(401);
  });

  it('mauvais codes : 5 essais au plus, au total, pour un numéro qui a plusieurs codes valides', async () => {
    const codes = [...(await creerCodesFiches(A, ['+221781112233'], staffId)).values()];
    await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: '+221781112233' }, cookies: admin() });
    const essai = (code: string) => app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE, telephone: '+221781112233', code } });
    for (let i = 0; i < 5; i++) expect((await essai('000000')).statusCode).toBe(401);
    expect((await essai(codes[0])).statusCode).toBe(401); // bloqué : plus aucun essai
  });
});
