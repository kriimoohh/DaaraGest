import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from './famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { demanderCode, verifierCode, invaliderEtatSessionFamille, CODES_PAR_HEURE_MAX } from './famille.service';
import { ConfigWhatsAppPlateforme } from '../whatsapp/whatsapp.service';

// Parcours complet de l'espace famille par HTTP (cookies, jetons), et cloisonnement :
// - un parent ne voit que les enfants rattachés à SON numéro dans SON école ;
// - un jeton famille est refusé sur les routes du personnel, et inversement.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `fam-a-${RUN}`, B = `fam-b-${RUN}`;
const CODE_A = `FA${RUN.slice(0, 4)}`, CODE_B = `FB${RUN.slice(0, 4)}`;
const anneeA = `fam-an-a-${RUN}`, anneeB = `fam-an-b-${RUN}`;
const TEL = '+221771112233';
const TEL_AUTRE = '+221781112233';
const staffId = `fam-staff-${RUN}`;
const ids = { awa: `fam-awa-${RUN}`, moussa: `fam-moussa-${RUN}`, voisin: `fam-voisin-${RUN}`, ancien: `fam-ancien-${RUN}`, autreEcole: `fam-autre-${RUN}` };

let app: FastifyInstance;

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.auditLog.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.messageWhatsApp.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.sessionFamille.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.codeConnexionFamille.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.compteFamille.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

async function eleve(id: string, etab: string, annee: string, prenom: string, tel: string, inscrit = true) {
  await prisma.eleve.create({ data: { id, etablissement_id: etab, matricule: id, nom_fr: 'Diop', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
  await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'Parent', lien: 'mere', telephone: tel, telephone_norm: tel } });
  await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: inscrit ? 'actif' : 'abandonne' } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [
    { id: A, nom_fr: 'École A', code: CODE_A },
    { id: B, nom_fr: 'École B', code: CODE_B },
  ] });
  const dates = { date_debut: new Date(Date.now() - 90 * 86_400_000), date_fin: new Date(Date.now() + 200 * 86_400_000) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: '2025-2026', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: '2025-2026', active: true, ...dates } });
  await eleve(ids.awa, A, anneeA, 'Awa', TEL);
  await eleve(ids.moussa, A, anneeA, 'Moussa', TEL);
  await eleve(ids.voisin, A, anneeA, 'Voisin', TEL_AUTRE);
  await eleve(ids.ancien, A, anneeA, 'Ancien', TEL, false);    // plus inscrit
  await eleve(ids.autreEcole, B, anneeB, 'AutreÉcole', TEL);   // même numéro, autre école
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Staff', identifiant: `staff-${RUN}`, mot_de_passe: 'x' } });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    api.get('/perso/test', { preHandler: [authMiddleware] }, async () => ({ ok: true }));
  }, { prefix: '/api/v1' });
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

const jetonPersonnel = () => app.jwt.sign({ id: staffId, role: 'admin', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 });
const cookies = (r: { cookies: { name: string; value: string }[] }) => Object.fromEntries(r.cookies.map(c => [c.name, c.value]));

// Code obtenu par le secrétariat (le WhatsApp est en mode journal : le code n'y figure pas).
async function codeSecretariat(tel = TEL): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: tel }, cookies: { daaragest_token: jetonPersonnel() } });
  expect(r.statusCode).toBe(201);
  return r.json().code;
}

async function connecter(tel = TEL, ecole = CODE_A) {
  const code = await codeSecretariat(tel);
  const r = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole, telephone: tel, code } });
  expect(r.statusCode).toBe(200);
  return { reponse: r, c: cookies(r) };
}

describe('Demande de code', () => {
  it('réponse identique pour un numéro connu, inconnu, mal formé ou une école inconnue', async () => {
    const corps = async (payload: object) => (await app.inject({ method: 'POST', url: '/api/v1/famille/code', payload })).body;
    const connu = await corps({ ecole: CODE_A, telephone: '77 111 22 33' });
    expect(await corps({ ecole: CODE_A, telephone: '70 000 00 00' })).toBe(connu);
    expect(await corps({ ecole: CODE_A, telephone: 'abcdefgh' })).toBe(connu);
    expect(await corps({ ecole: 'INCONNUE', telephone: '77 111 22 33' })).toBe(connu);
  });

  it('numéro connu : code envoyé par WhatsApp (variables = le code), au plus 3 par heure', async () => {
    await prisma.codeConnexionFamille.deleteMany({ where: { etablissement_id: A, origine: 'whatsapp' } });
    const envoyer = vi.fn().mockResolvedValue({ ok: true, message_id: `wamid.${RUN}` });
    const cfg: ConfigWhatsAppPlateforme = { mode: 'meta', version: 'v23.0', plateforme: { phone_number_id: 'PN', token: 't' }, envoyer };
    for (let i = 0; i < CODES_PAR_HEURE_MAX; i++) {
      const r = await demanderCode(CODE_A, '771112233', cfg);
      expect(r.envoye).toBe(true);
      await r.envoi;
    }
    expect(envoyer).toHaveBeenCalledTimes(CODES_PAR_HEURE_MAX);
    const [, message] = envoyer.mock.calls[0];
    expect(message).toMatchObject({ telephone: TEL, modele: 'code_connexion' });
    expect(message.corps[0]).toMatch(/^\d{6}$/);
    expect((await demanderCode(CODE_A, '771112233', cfg)).raison).toBe('quota');
  });

  it('un numéro sans élève inscrit dans l\'école ne reçoit rien', async () => {
    expect((await demanderCode(CODE_A, '700000000')).raison).toBe('inconnu');
  });
});

describe('Vérification du code', () => {
  it('bon code → session, cookies limités à /api/v1/famille, enfants de l\'école seulement', async () => {
    const { reponse } = await connecter();
    const jetons = reponse.cookies;
    expect(jetons.map(c => c.name).sort()).toEqual(['daaragest_famille', 'daaragest_famille_refresh']);
    for (const c of jetons) { expect(c.path).toBe('/api/v1/famille'); expect(c.httpOnly).toBe(true); }
    const corps = reponse.json();
    expect(corps.etablissement.nom_fr).toBe('École A');
    // Awa et Moussa (même numéro, inscrits) ; ni Voisin (autre numéro), ni Ancien (plus inscrit), ni l'autre école.
    expect(corps.enfants.map((e: { id: string }) => e.id).sort()).toEqual([ids.awa, ids.moussa].sort());
  });

  it('le code est à usage unique', async () => {
    const code = await codeSecretariat();
    expect((await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: TEL, code } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: TEL, code } })).statusCode).toBe(401);
  });

  it('5 essais au plus : même le bon code est refusé ensuite', async () => {
    const code = await codeSecretariat();
    const faux = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await expect(verifierCode(CODE_A, TEL, faux)).rejects.toThrow(/Code incorrect/);
    await expect(verifierCode(CODE_A, TEL, code)).rejects.toThrow(/Code incorrect/);
  });

  it('code expiré refusé', async () => {
    const code = await codeSecretariat();
    await prisma.codeConnexionFamille.updateMany({ where: { etablissement_id: A, telephone: TEL, utilise_at: null }, data: { expires_at: new Date(Date.now() - 1000) } });
    await expect(verifierCode(CODE_A, TEL, code)).rejects.toThrow(/Code incorrect/);
  });

  it('le code d\'une école ne sert pas dans une autre', async () => {
    const code = await codeSecretariat();
    await expect(verifierCode(CODE_B, TEL, code)).rejects.toThrow(/Code incorrect/);
  });
});

describe('Espace connecté', () => {
  it('fiche d\'un enfant rattaché : données du portail ; enfant d\'une autre famille ou école : 404', async () => {
    const { c } = await connecter();
    const ok = await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.awa}`, cookies: c });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().eleve.id).toBe(ids.awa);
    for (const id of [ids.voisin, ids.ancien, ids.autreEcole]) {
      expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${id}`, cookies: c })).statusCode).toBe(404);
    }
  });

  it('un enfant dont l\'école retire le numéro disparaît aussitôt', async () => {
    const { c } = await connecter();
    await prisma.parent.updateMany({ where: { eleve_id: ids.moussa }, data: { telephone_norm: TEL_AUTRE } });
    const moi = await app.inject({ method: 'GET', url: '/api/v1/famille/moi', cookies: c });
    expect(moi.json().enfants.map((e: { id: string }) => e.id)).toEqual([ids.awa]);
    expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.moussa}`, cookies: c })).statusCode).toBe(404);
    await prisma.parent.updateMany({ where: { eleve_id: ids.moussa }, data: { telephone_norm: TEL } });
  });

  it('renouvellement : nouveau jeton, l\'ancien jeton de renouvellement ne sert plus', async () => {
    const { c } = await connecter();
    const r1 = await app.inject({ method: 'POST', url: '/api/v1/famille/renouveler', cookies: { daaragest_famille_refresh: c.daaragest_famille_refresh } });
    expect(r1.statusCode).toBe(200);
    expect(cookies(r1).daaragest_famille_refresh).not.toBe(c.daaragest_famille_refresh);
    expect((await app.inject({ method: 'POST', url: '/api/v1/famille/renouveler', cookies: { daaragest_famille_refresh: c.daaragest_famille_refresh } })).statusCode).toBe(401);
  });

  it('renouvellement refusé après révocation de l\'appareil ou coupure de l\'accès', async () => {
    const { c } = await connecter();
    const sid = app.jwt.decode<{ sid: string }>(c.daaragest_famille)!.sid;
    await prisma.sessionFamille.update({ where: { id: sid }, data: { revoked_at: new Date() } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/famille/renouveler', cookies: { daaragest_famille_refresh: c.daaragest_famille_refresh } })).statusCode).toBe(401);

    const { c: c2 } = await connecter();
    await prisma.compteFamille.updateMany({ where: { etablissement_id: A, telephone: TEL }, data: { actif: false } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/famille/renouveler', cookies: { daaragest_famille_refresh: c2.daaragest_famille_refresh } })).statusCode).toBe(401);
    await prisma.compteFamille.updateMany({ where: { etablissement_id: A, telephone: TEL }, data: { actif: true } });
  });

  it('déconnexion d\'un appareil par le parent : l\'accès est coupé', async () => {
    const { c } = await connecter();
    const sessions = (await app.inject({ method: 'GET', url: '/api/v1/famille/sessions', cookies: c })).json();
    const courante = sessions.find((s: { courante: boolean }) => s.courante);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/famille/sessions/${courante.id}`, cookies: c })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/moi', cookies: c })).statusCode).toBe(401);
  });

  it('accès coupé par l\'école : sessions fermées, reconnexion refusée ; rétabli : reconnexion possible', async () => {
    const { c } = await connecter();
    const compte = await prisma.compteFamille.findUniqueOrThrow({ where: { etablissement_id_telephone: { etablissement_id: A, telephone: TEL } } });
    const perso = { daaragest_token: jetonPersonnel() };
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/acces-familles/comptes/${compte.id}`, payload: { actif: false }, cookies: perso })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/moi', cookies: c })).statusCode).toBe(401);
    const code = await codeSecretariat();
    await expect(verifierCode(CODE_A, TEL, code)).rejects.toThrow(/désactivé/);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/acces-familles/comptes/${compte.id}`, payload: { actif: true }, cookies: perso })).statusCode).toBe(200);
    invaliderEtatSessionFamille();
    await connecter();
    const journal = await prisma.auditLog.findMany({ where: { etablissement_id: A, action: 'FAMILLE_ACCES' } });
    expect(journal.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Cloisonnement famille ↔ personnel', () => {
  it('jeton famille refusé sur une route du personnel (cookie ou en-tête)', async () => {
    const { c } = await connecter();
    expect((await app.inject({ method: 'GET', url: '/api/v1/perso/test', cookies: { daaragest_token: c.daaragest_famille } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/perso/test', headers: { authorization: `Bearer ${c.daaragest_famille}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/acces-familles/comptes', headers: { authorization: `Bearer ${c.daaragest_famille}` } })).statusCode).toBe(401);
  });

  it('jeton du personnel refusé sur l\'espace famille (cookie ou en-tête)', async () => {
    const perso = jetonPersonnel();
    expect((await app.inject({ method: 'GET', url: '/api/v1/perso/test', cookies: { daaragest_token: perso } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/moi', cookies: { daaragest_famille: perso } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/moi', headers: { authorization: `Bearer ${perso}` } })).statusCode).toBe(401);
  });

  it('jeton marqué « famille » refusé côté personnel même s\'il porte tous les champs d\'un jeton du personnel', async () => {
    const hybride = app.jwt.sign({ typ: 'famille', id: staffId, role: 'admin', etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 });
    expect((await app.inject({ method: 'GET', url: '/api/v1/perso/test', cookies: { daaragest_token: hybride } })).statusCode).toBe(401);
  });

  it('jeton sans « typ: famille » refusé côté famille même s\'il désigne une vraie session', async () => {
    const { c } = await connecter();
    const vrai = app.jwt.decode<Record<string, unknown>>(c.daaragest_famille)!;
    const { typ: _typ, iat: _iat, exp: _exp, ...sansTyp } = vrai;
    const forge = app.jwt.sign(sansTyp);
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/moi', cookies: { daaragest_famille: forge } })).statusCode).toBe(401);
  });

  it('jeton famille falsifié (autre secret) refusé', async () => {
    const f = Fastify();
    await f.register(jwt, { secret: 'un-autre-secret-de-plus-de-trente-deux-caracteres' });
    const faux = f.jwt.sign({ typ: 'famille', cf: 'x', etab: A, tel: TEL, sid: 'x' });
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/moi', cookies: { daaragest_famille: faux } })).statusCode).toBe(401);
    await f.close();
  });
});

describe('Code donné par le secrétariat', () => {
  it('numéro sans élève inscrit → 404 ; numéro valide → code à 6 chiffres + trace d\'audit masquée', async () => {
    const perso = { daaragest_token: jetonPersonnel() };
    expect((await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: '700000000' }, cookies: perso })).statusCode).toBe(404);
    const r = await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: '77 111 22 33' }, cookies: perso });
    expect(r.statusCode).toBe(201);
    expect(r.json().code).toMatch(/^\d{6}$/);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { etablissement_id: A, action: 'FAMILLE_CODE' }, orderBy: { created_at: 'desc' } });
    expect(JSON.stringify(log)).not.toContain(TEL);
    expect(JSON.stringify(log)).not.toContain(r.json().code);
  });
});
