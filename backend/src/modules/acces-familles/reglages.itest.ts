import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { dechiffrer } from '../../utils/chiffrement';
import { accesFamillesRoutes } from './acces-familles.routes';
import { portailParentRoutes } from '../portail-parent/portail-parent.routes';
import { preparerFiches } from './fiches';
import { listerEtablissements } from '../plateforme/plateforme.service';
import { ConfigWhatsAppPlateforme } from '../whatsapp/whatsapp.service';
import { IdentifiantsMeta, MessageModele, ResultatEnvoi } from '../whatsapp/meta';

// Lot A3 : interrupteur des anciens liens par enfant, numéro WhatsApp de l'école (jeton chiffré,
// jamais renvoyé, message de test), fiches de connexion, compteur de la console plateforme.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `a3-a-${RUN}`, B = `a3-b-${RUN}`;
const anneeA = `a3-an-a-${RUN}`, anneeB = `a3-an-b-${RUN}`;
const filA = `a3-fil-${RUN}`, cm1 = `a3-cm1-${RUN}`, ce2 = `a3-ce2-${RUN}`, classeB = `a3-clb-${RUN}`, filB = `a3-filb-${RUN}`;
const staffId = `a3-staff-${RUN}`;
const CLE = 'cle-de-test-chiffrement-whatsapp-0123456789';
const JETON = `EAAG-jeton-secret-${RUN}`;
const SECRET_APP = `secret-app-${RUN}`;
const TOKEN_LIEN = randomUUID();
const TOKEN_EXPIRE = randomUUID();
const TOKEN_REVOQUE = randomUUID();

let app: FastifyInstance;
let envois: { id: IdentifiantsMeta; m: MessageModele }[] = [];
let reponseMeta: ResultatEnvoi = { ok: true, message_id: 'wamid.test' };
let cfg: ConfigWhatsAppPlateforme;

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.auditLog.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.messageWhatsApp.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.configWhatsApp.deleteMany({ where: { etablissement_id: etabs } });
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
    { id: A, nom_fr: 'École A3', code: `A3${RUN.slice(0, 4)}` },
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
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles', whatsapp: () => cfg });
    await api.register(portailParentRoutes, { prefix: '/portail-parent' });
  }, { prefix: '/api/v1' });
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

beforeEach(() => {
  envois = [];
  reponseMeta = { ok: true, message_id: `wamid.${randomUUID()}` };
  cfg = {
    mode: 'meta', version: 'v23.0', plateforme: {}, cle_chiffrement: CLE,
    envoyer: async (id, m) => { envois.push({ id, m }); return reponseMeta; },
  };
});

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

describe('WhatsApp de l\'école', () => {
  const url = '/api/v1/acces-familles/whatsapp';

  it('réservé à l\'administrateur', async () => {
    for (const role of ['gestionnaire', 'directeur', 'professeur']) {
      expect((await app.inject({ method: 'GET', url, cookies: jeton(role) })).statusCode).toBe(403);
      expect((await app.inject({ method: 'PUT', url, payload: { phone_number_id: '123456', token: JETON, actif: true }, cookies: jeton(role) })).statusCode).toBe(403);
    }
  });

  it('sans clé de chiffrement sur le serveur : enregistrement refusé (503)', async () => {
    cfg.cle_chiffrement = undefined;
    const r = await app.inject({ method: 'PUT', url, payload: { phone_number_id: '123456', token: JETON, actif: true }, cookies: admin() });
    expect(r.statusCode).toBe(503);
    expect(await prisma.configWhatsApp.count({ where: { etablissement_id: A } })).toBe(0);
  });

  it('première saisie sans jeton refusée ; identifiant non numérique refusé', async () => {
    expect((await app.inject({ method: 'PUT', url, payload: { phone_number_id: '123456', actif: true }, cookies: admin() })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url, payload: { phone_number_id: 'abc', token: JETON, actif: true }, cookies: admin() })).statusCode).toBe(400);
  });

  it('jeton et secret chiffrés en base, JAMAIS renvoyés ; mise à jour sans jeton = jeton conservé', async () => {
    const r = await app.inject({ method: 'PUT', url, payload: { phone_number_id: '111222333', token: JETON, app_secret: SECRET_APP, actif: false }, cookies: admin() });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain(JETON);
    expect(r.body).not.toContain(SECRET_APP);
    expect(r.json().ecole).toMatchObject({ phone_number_id: '111222333', actif: false, jeton_configure: true, app_secret_configure: true });

    const ligne = await prisma.configWhatsApp.findUniqueOrThrow({ where: { etablissement_id: A } });
    expect(ligne.token_chiffre).not.toContain(JETON);
    expect(dechiffrer(ligne.token_chiffre, CLE)).toBe(JETON);
    expect(dechiffrer(ligne.app_secret_chiffre!, CLE)).toBe(SECRET_APP);

    const lu = await app.inject({ method: 'GET', url, cookies: admin() });
    expect(lu.body).not.toContain(JETON);
    expect(lu.body).not.toContain(ligne.token_chiffre);

    await app.inject({ method: 'PUT', url, payload: { phone_number_id: '444555666', token: '', actif: true }, cookies: admin() });
    const apres = await prisma.configWhatsApp.findUniqueOrThrow({ where: { etablissement_id: A } });
    expect(apres.phone_number_id).toBe('444555666');
    expect(apres.actif).toBe(true);
    expect(dechiffrer(apres.token_chiffre, CLE)).toBe(JETON);
  });

  it('message de test envoyé AVEC les identifiants de l\'école, tracé dans l\'historique', async () => {
    const r = await app.inject({ method: 'POST', url: `${url}/test`, payload: { telephone: '77 111 22 33' }, cookies: admin() });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ statut: 'envoye' });
    expect(r.json().telephone).not.toBe('+221771112233'); // masqué
    expect(envois).toHaveLength(1);
    expect(envois[0].id).toEqual({ phone_number_id: '444555666', token: JETON });
    expect(envois[0].m).toMatchObject({ telephone: '+221771112233', modele: 'hello_world', langue: 'en_US' });
    const msg = await prisma.messageWhatsApp.findFirstOrThrow({ where: { etablissement_id: A, modele: 'hello_world' }, orderBy: { created_at: 'desc' } });
    expect(msg).toMatchObject({ expediteur: 'ecole', statut: 'envoye' });
  });

  it('échec Meta → statut « echec » avec l\'erreur ; mode journal → rien envoyé', async () => {
    reponseMeta = { ok: false, erreur: 'Meta 401 (190) : jeton expiré', reessayable: false };
    const r = await app.inject({ method: 'POST', url: `${url}/test`, payload: { telephone: '771112233' }, cookies: admin() });
    expect(r.json()).toMatchObject({ statut: 'echec', erreur: 'Meta 401 (190) : jeton expiré' });

    cfg.mode = 'journal';
    const j = await app.inject({ method: 'POST', url: `${url}/test`, payload: { telephone: '771112233' }, cookies: admin() });
    expect(j.json()).toMatchObject({ statut: 'journal' });
    expect(envois).toHaveLength(1); // seulement l'appel en échec
  });

  it('suppression, puis test impossible (404)', async () => {
    expect((await app.inject({ method: 'DELETE', url, cookies: admin() })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url, cookies: admin() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `${url}/test`, payload: { telephone: '771112233' }, cookies: admin() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url, cookies: admin() })).json().ecole).toBeNull();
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

  it('une classe : seulement ses élèves', async () => {
    const r = await preparerFiches(A, ce2);
    expect(r.fiches.map(f => [f.telephone, f.enfants.map(e => e.prenom_fr)])).toEqual([['+221771112233', ['Moussa']]]);
    expect(r.sans_numero).toHaveLength(0);
  });

  it('classe d\'une autre école → 404 ; professeur → 403', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/acces-familles/fiches', payload: { classe_id: classeB }, cookies: admin() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/acces-familles/fiches', payload: {}, cookies: jeton('professeur') })).statusCode).toBe(403);
  });
});

describe('console plateforme : messages WhatsApp du mois', () => {
  it('compte par expéditeur les messages acceptés ce mois-ci (ni échecs, ni mode journal, ni mois précédent)', async () => {
    await prisma.messageWhatsApp.deleteMany({ where: { etablissement_id: { in: [A, B] } } });
    const base = { etablissement_id: A, telephone: '+221771112233', modele: 'code_connexion', langue: 'fr' };
    const moisDernier = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1) - 86_400_000);
    await prisma.messageWhatsApp.createMany({ data: [
      { ...base, expediteur: 'plateforme', statut: 'envoye', meta_message_id: `wamid.1-${RUN}` },
      { ...base, expediteur: 'plateforme', statut: 'lu', meta_message_id: `wamid.2-${RUN}` },
      { ...base, expediteur: 'ecole', statut: 'remis', meta_message_id: `wamid.3-${RUN}` },
      { ...base, expediteur: 'plateforme', statut: 'echec' },
      // Accepté par Meta puis échoué (statut renvoyé par le webhook) : non facturé, non compté.
      { ...base, expediteur: 'plateforme', statut: 'echec', meta_message_id: `wamid.5-${RUN}` },
      { ...base, expediteur: 'plateforme', statut: 'envoye', meta_message_id: `journal-${RUN}` },
      { ...base, expediteur: 'plateforme', statut: 'envoye', meta_message_id: `wamid.4-${RUN}`, created_at: moisDernier },
    ] });
    const ecoles = await listerEtablissements();
    expect(ecoles.find(e => e.id === A)?.whatsapp_mois).toEqual({ plateforme: 2, ecole: 1 });
    expect(ecoles.find(e => e.id === B)?.whatsapp_mois).toEqual({ plateforme: 0, ecole: 0 });
  });
});
