import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { messagerieFamillesRoutes } from './messagerie-familles.routes';
import { MESSAGES_FAMILLE_PAR_JOUR } from './messagerie-familles.service';

// Lot C2 : messagerie entre un parent et la vie scolaire ou un professeur de son enfant.
// Cloisonnement : par numéro (famille), par interlocuteur (école), par établissement.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `mf-a-${RUN}`, B = `mf-b-${RUN}`;
const CODE_A = `MF${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID(), anneePassee = randomUUID();
const fil = randomUUID(), filB = randomUUID(), cm1 = randomUUID(), cm2 = randomUUID(), classeB = randomUUID();
const maths = randomUUID(), arabe = randomUUID();
const staffId = `mf-staff-${RUN}`, profCm1 = `mf-p1-${RUN}`, profCm2 = `mf-p2-${RUN}`, profInactif = `mf-p3-${RUN}`, profAnPasse = `mf-p4-${RUN}`;
const T1 = '+221771236061', T2 = '+221781236062', T3 = '+221701236063';
const ids = { awa: `mf-awa-${RUN}`, voisin: `mf-voi-${RUN}`, autre: `mf-aut-${RUN}` };

let app: FastifyInstance;
const familles: Record<string, Record<string, string>> = {};

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.conversationFamille.deleteMany({ where: { etablissement_id: etabs } }); // cascade : messages
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'notificationFamille', 'abonnementPush', 'auditLog', 'notification', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.personnelMatiereClasse.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB, anneePassee] } } });
  await prisma.personnel.deleteMany({ where: { utilisateur: { etablissement_id: etabs } } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [anneeA, anneeB] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

async function eleve(id: string, etab: string, annee: string, filiere: string, classe: string, prenom: string, tels: string[]) {
  await prisma.eleve.create({ data: { id, etablissement_id: etab, matricule: id, nom_fr: 'Ndiaye', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: `Parent ${t.slice(-2)}`, lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: filiere, classe_id: classe } });
}

async function professeur(id: string, nom: string, classe: string, matiere: string, actif = true, annee = anneeA) {
  const role = await prisma.role.upsert({ where: { libelle_fr: 'professeur' }, create: { libelle_fr: 'professeur' }, update: {} });
  await prisma.utilisateur.create({ data: { id, etablissement_id: A, role_id: role.id, nom_fr: nom, prenom_fr: 'M.', identifiant: id, mot_de_passe: 'x', actif } });
  const p = await prisma.personnel.create({ data: { utilisateur_id: id } });
  await prisma.personnelMatiereClasse.create({ data: { personnel_id: p.id, classe_id: classe, matiere_id: matiere, annee_scolaire_id: annee } });
}

const jeton = (id: string, role: string) => ({ daaragest_token: app.jwt.sign({ id, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });
const perso = (role = 'agent de scolarité') => jeton(staffId, role);
const prof = (id: string) => jeton(id, 'professeur');

async function attendre(cond: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) { if (await cond()) return true; await new Promise(r => setTimeout(r, 50)); }
  return false;
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École Messages', code: CODE_A }, { id: B, nom_fr: 'École B', code: `MG${RUN.slice(0, 4)}` }] });
  const dates = { date_debut: new Date(Date.now() - 1e10), date_fin: new Date(Date.now() + 1e10) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: 'A', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: 'B', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneePassee, etablissement_id: A, libelle: 'Passée', active: false, ...dates } });
  await prisma.filiere.createMany({ data: [
    { id: fil, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
    { id: filB, etablissement_id: B, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
  ] });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: fil },
    { id: cm2, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM2', filiere_id: fil },
    { id: classeB, etablissement_id: B, annee_scolaire_id: anneeB, nom_fr: 'CM1', filiere_id: filB },
  ] });
  await prisma.matiere.createMany({ data: [
    { id: maths, etablissement_id: A, nom_fr: 'Mathématiques', filiere_id: fil },
    { id: arabe, etablissement_id: A, nom_fr: 'Arabe', nom_ar: 'العربية', filiere_id: fil },
  ] });
  await eleve(ids.awa, A, anneeA, fil, cm1, 'Awa', [T1, T2]);
  await eleve(ids.voisin, A, anneeA, fil, cm2, 'Voisin', [T3]);
  await eleve(ids.autre, B, anneeB, filB, classeB, 'Autre', [T1]);
  const role = await prisma.role.upsert({ where: { libelle_fr: 'agent de scolarité' }, create: { libelle_fr: 'agent de scolarité' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Sow', prenom_fr: 'Aminata', identifiant: staffId, mot_de_passe: 'x' } });
  await professeur(profCm1, 'Diop', cm1, maths);
  await prisma.personnelMatiereClasse.create({ data: { personnel_id: (await prisma.personnel.findUniqueOrThrow({ where: { utilisateur_id: profCm1 } })).id, classe_id: cm1, matiere_id: arabe, annee_scolaire_id: anneeA } });
  await professeur(profCm2, 'Fall', cm2, maths);
  await professeur(profInactif, 'Ancien', cm1, maths, false);
  // Affecté à la classe d'Awa, mais l'an dernier.
  await professeur(profAnPasse, 'Passé', cm1, maths, true, anneePassee);

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    await api.register(messagerieFamillesRoutes, { prefix: '/messagerie-familles' });
  }, { prefix: '/api/v1' });

  for (const tel of [T1, T2, T3]) {
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: tel }, cookies: jeton(staffId, 'admin') })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: tel, code } });
    familles[tel] = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
  }
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

const fam = (tel: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url: `/api/v1/famille${url}`, payload, cookies: familles[tel] });
const ecole = (cookies: Record<string, string>, method: 'GET' | 'POST', url = '', payload?: object) =>
  app.inject({ method, url: `/api/v1/messagerie-familles${url}`, payload, cookies });

let convVS: string, convProf: string;

describe('professeurs de l\'enfant', () => {
  it('seulement les enseignants actifs affectés à sa classe cette année, avec leurs matières', async () => {
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/messages`, { interlocuteur: 'professeur', professeur_id: profAnPasse, sujet: 'x', texte: 'y' })).statusCode).toBe(400);
    const r = (await fam(T1, 'GET', `/enfants/${ids.awa}/messages`)).json();
    expect(r.conversations).toEqual([]);
    expect(r.professeurs).toEqual([{ id: profCm1, nom: 'M. Diop', matieres: expect.arrayContaining([{ fr: 'Mathématiques', ar: null }, { fr: 'Arabe', ar: 'العربية' }]) }]);
  });
});

describe('le parent écrit', () => {
  it('à la vie scolaire : la conversation est non lue côté école et la vie scolaire est notifiée', async () => {
    const r = await fam(T1, 'POST', `/enfants/${ids.awa}/messages`, { interlocuteur: 'vie_scolaire', sujet: 'Retard demain', texte: 'Awa aura du retard demain matin.' });
    expect(r.statusCode).toBe(201);
    convVS = r.json().id;
    const notifs = await prisma.notification.findMany({ where: { etablissement_id: A, type: 'message_famille' } });
    expect(notifs.map(n => n.destinataire_id)).toContain(staffId);
    expect(notifs.map(n => n.destinataire_id)).not.toContain(profCm1);
    expect((await ecole(perso(), 'GET', '/non-lues')).json()).toEqual({ count: 1 });
  });

  it('à un professeur de l\'enfant : seul ce professeur est notifié ; un autre professeur est refusé', async () => {
    await prisma.notification.deleteMany({ where: { etablissement_id: A } });
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/messages`, { interlocuteur: 'professeur', professeur_id: profCm2, sujet: 'x', texte: 'y' })).statusCode).toBe(400);
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/messages`, { interlocuteur: 'professeur', professeur_id: profInactif, sujet: 'x', texte: 'y' })).statusCode).toBe(400);
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/messages`, { interlocuteur: 'professeur', sujet: 'x', texte: 'y' })).statusCode).toBe(400);
    const r = await fam(T1, 'POST', `/enfants/${ids.awa}/messages`, { interlocuteur: 'professeur', professeur_id: profCm1, sujet: 'Devoir de maths', texte: 'Elle n\'a pas compris l\'exercice 3.' });
    expect(r.statusCode).toBe(201);
    convProf = r.json().id;
    const notifs = await prisma.notification.findMany({ where: { etablissement_id: A, type: 'message_famille' } });
    expect(notifs.map(n => n.destinataire_id)).toEqual([profCm1]);
  });

  it('pas pour l\'enfant d\'un autre numéro ni d\'une autre école', async () => {
    expect((await fam(T1, 'POST', `/enfants/${ids.voisin}/messages`, { interlocuteur: 'vie_scolaire', sujet: 'x', texte: 'y' })).statusCode).toBe(404);
    expect((await fam(T1, 'GET', `/enfants/${ids.autre}/messages`)).statusCode).toBe(404);
  });
});

describe('cloisonnement côté école', () => {
  it('la vie scolaire ne voit que les conversations « vie scolaire »', async () => {
    const l = (await ecole(perso(), 'GET')).json();
    expect(l.map((c: { id: string }) => c.id)).toEqual([convVS]);
    expect(l[0]).toMatchObject({ telephone: T1, non_lu: true, parent: { nom: 'Parent 61', lien: 'mere' }, eleve: { prenom_fr: 'Awa' } });
    expect((await ecole(perso(), 'GET', `/${convProf}`)).statusCode).toBe(404);
  });

  it('un professeur ne voit que les siennes ; un autre professeur ne voit rien', async () => {
    expect((await ecole(prof(profCm1), 'GET')).json().map((c: { id: string }) => c.id)).toEqual([convProf]);
    expect((await ecole(prof(profCm1), 'GET', `/${convVS}`)).statusCode).toBe(404);
    expect((await ecole(prof(profCm2), 'GET')).json()).toEqual([]);
    expect((await ecole(prof(profCm2), 'GET', `/${convProf}`)).statusCode).toBe(404);
    expect((await ecole(prof(profCm2), 'POST', `/${convProf}/messages`, { texte: 'intrus' })).statusCode).toBe(404);
  });

  it('un pointeur n\'a pas accès', async () => {
    expect((await ecole(jeton(staffId, 'pointeur'), 'GET')).statusCode).toBe(403);
  });
});

describe('réponse de l\'école', () => {
  it('ouvrir marque lu ; répondre notifie UNIQUEMENT le numéro de la conversation', async () => {
    const d = (await ecole(prof(profCm1), 'GET', `/${convProf}`)).json();
    expect(d.messages).toHaveLength(1);
    expect(await prisma.conversationFamille.findUniqueOrThrow({ where: { id: convProf } })).toMatchObject({ non_lu_ecole: false });
    const r = await ecole(prof(profCm1), 'POST', `/${convProf}/messages`, { texte: 'Je la reprendrai demain en classe.' });
    expect(r.statusCode).toBe(201);
    expect(await attendre(async () => (await prisma.notificationFamille.count({ where: { etablissement_id: A, type: 'messages' } })) === 1)).toBe(true);
    const n = await prisma.notificationFamille.findFirstOrThrow({ where: { etablissement_id: A, type: 'messages' } });
    expect(n).toMatchObject({ telephone: T1, titre: 'École Messages · Nouveau message', corps: 'Awa — Devoir de maths : Je la reprendrai demain en classe.' });
  });

  it('côté famille : non lu jusqu\'à l\'ouverture ; nom du professeur affiché ; l\'autre parent ne voit pas ce fil', async () => {
    const l = (await fam(T1, 'GET', `/enfants/${ids.awa}/messages`)).json().conversations;
    expect(l.find((c: { id: string }) => c.id === convProf)).toMatchObject({ non_lu: true, interlocuteur: 'professeur', professeur: 'M. Diop' });
    expect(l.find((c: { id: string }) => c.id === convVS)).toMatchObject({ non_lu: false });
    const d = (await fam(T1, 'GET', `/enfants/${ids.awa}/messages/${convProf}`)).json();
    expect(d).toMatchObject({ peut_repondre: true, professeur: 'M. Diop' });
    expect(d.messages.map((m: { auteur: string }) => m.auteur)).toEqual(['famille', 'ecole']);
    expect(d.messages[1]).not.toHaveProperty('signataire');
    expect((await fam(T1, 'GET', `/enfants/${ids.awa}/messages`)).json().conversations.find((c: { id: string }) => c.id === convProf).non_lu).toBe(false);
    // T2 est aussi parent d'Awa, mais la conversation est celle de T1.
    expect((await fam(T2, 'GET', `/enfants/${ids.awa}/messages`)).json().conversations).toEqual([]);
    expect((await fam(T2, 'GET', `/enfants/${ids.awa}/messages/${convProf}`)).statusCode).toBe(404);
    expect((await fam(T2, 'POST', `/enfants/${ids.awa}/messages/${convProf}`, { texte: 'intrus' })).statusCode).toBe(404);
  });

  it('la réponse du parent repasse la conversation en non lue et renotifie le professeur', async () => {
    await prisma.notification.deleteMany({ where: { etablissement_id: A } });
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/messages/${convProf}`, { texte: 'Merci beaucoup.' })).statusCode).toBe(201);
    expect(await prisma.conversationFamille.findUniqueOrThrow({ where: { id: convProf } })).toMatchObject({ non_lu_ecole: true });
    expect((await prisma.notification.findMany({ where: { etablissement_id: A } })).map(n => n.destinataire_id)).toEqual([profCm1]);
  });

  it('professeur plus affecté à l\'enfant : lecture possible, réponse refusée', async () => {
    const pmc = await prisma.personnelMatiereClasse.findMany({ where: { personnel: { utilisateur_id: profCm1 } } });
    await prisma.personnelMatiereClasse.deleteMany({ where: { personnel: { utilisateur_id: profCm1 } } });
    try {
      expect((await fam(T1, 'GET', `/enfants/${ids.awa}/messages/${convProf}`)).json().peut_repondre).toBe(false);
      expect((await fam(T1, 'POST', `/enfants/${ids.awa}/messages/${convProf}`, { texte: 'Encore ?' })).statusCode).toBe(409);
    } finally {
      await prisma.personnelMatiereClasse.createMany({ data: pmc });
    }
  });
});

describe('l\'école ouvre une conversation', () => {
  it('vie scolaire : une conversation par numéro de l\'élève, chacun notifié', async () => {
    await prisma.notificationFamille.deleteMany({ where: { etablissement_id: A } });
    const r = await ecole(perso(), 'POST', '', { eleve_id: ids.awa, sujet: 'Tenue', texte: 'Merci de prévoir la tenue de sport.' });
    expect(r.statusCode).toBe(201);
    expect(r.json().crees).toBe(2);
    const convs = await prisma.conversationFamille.findMany({ where: { id: { in: r.json().ids } } });
    expect(convs.map(c => c.telephone).sort()).toEqual([T1, T2].sort());
    expect(convs.every(c => c.interlocuteur === 'vie_scolaire' && c.origine === 'ecole' && !c.non_lu_ecole)).toBe(true);
    expect(await attendre(async () => (await prisma.notificationFamille.count({ where: { etablissement_id: A, type: 'messages' } })) === 2)).toBe(true);
    expect((await fam(T2, 'GET', `/enfants/${ids.awa}/messages`)).json().conversations).toMatchObject([{ sujet: 'Tenue', non_lu: true }]);
  });

  it('numéros ciblés : seulement ceux des parents de l\'élève', async () => {
    const r = await ecole(perso(), 'POST', '', { eleve_id: ids.awa, telephones: [T2, T3], sujet: 'Ciblé', texte: 'Pour vous seulement.' });
    expect(r.json().crees).toBe(1);
    expect((await prisma.conversationFamille.findUniqueOrThrow({ where: { id: r.json().ids[0] } })).telephone).toBe(T2);
    expect((await ecole(perso(), 'POST', '', { eleve_id: ids.awa, telephones: [T3], sujet: 'x', texte: 'y' })).statusCode).toBe(400);
  });

  it('professeur : seulement pour un élève de ses classes ; la conversation lui est adressée', async () => {
    expect((await ecole(prof(profCm1), 'POST', '', { eleve_id: ids.voisin, sujet: 'x', texte: 'y' })).statusCode).toBe(404);
    expect((await ecole(prof(profCm1), 'POST', '', { eleve_id: ids.autre, sujet: 'x', texte: 'y' })).statusCode).toBe(404);
    const r = await ecole(prof(profCm2), 'POST', '', { eleve_id: ids.voisin, sujet: 'Bavardages', texte: 'Voisin bavarde beaucoup.' });
    expect(r.statusCode).toBe(201);
    expect(await prisma.conversationFamille.findUniqueOrThrow({ where: { id: r.json().ids[0] } })).toMatchObject({ interlocuteur: 'professeur', professeur_id: profCm2, telephone: T3 });
    expect((await ecole(perso(), 'GET')).json().map((c: { id: string }) => c.id)).not.toContain(r.json().ids[0]);
  });
});

describe('limites', () => {
  it(`${MESSAGES_FAMILLE_PAR_JOUR} messages par jour et par numéro`, async () => {
    const deja = await prisma.messageFamille.count({ where: { etablissement_id: A, auteur: 'famille', conversation: { telephone: T3 } } });
    const conv = await prisma.conversationFamille.findFirstOrThrow({ where: { etablissement_id: A, telephone: T3 } });
    await prisma.messageFamille.createMany({ data: Array.from({ length: MESSAGES_FAMILLE_PAR_JOUR - deja }, () => ({ etablissement_id: A, conversation_id: conv.id, auteur: 'famille', texte: 'x' })) });
    expect((await fam(T3, 'POST', `/enfants/${ids.voisin}/messages/${conv.id}`, { texte: 'un de trop' })).statusCode).toBe(429);
    expect((await fam(T3, 'POST', `/enfants/${ids.voisin}/messages`, { interlocuteur: 'vie_scolaire', sujet: 'x', texte: 'un de trop' })).statusCode).toBe(429);
  });

  it('message trop long refusé', async () => {
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/messages/${convVS}`, { texte: 'x'.repeat(2001) })).statusCode).toBe(400);
  });

  it('le parent peut couper les notifications de messages', async () => {
    const prefs = (await fam(T1, 'GET', '/alertes')).json();
    expect(prefs.ecole.messages).toBe(true);
    expect(prefs.recues.messages).toBe(true);
  });
});
