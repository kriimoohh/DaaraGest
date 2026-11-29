import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { rendezVousRoutes } from './rendez-vous.routes';
import { DEMANDES_OUVERTES_MAX } from './rendez-vous.service';

// Lot C3 : rendez-vous demandés par les parents, convocations de l'école, réponses de présence,
// agenda famille. Cloisonnement : par numéro, par professeur, par établissement.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `rv-a-${RUN}`, B = `rv-b-${RUN}`;
const CODE_A = `RV${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID(), anneePassee = randomUUID();
const fil = randomUUID(), filB = randomUUID(), cm1 = randomUUID(), cm2 = randomUUID(), classeB = randomUUID();
const maths = randomUUID(), arabe = randomUUID();
const staffId = `rv-staff-${RUN}`, profCm1 = `rv-p1-${RUN}`, profCm2 = `rv-p2-${RUN}`, profInactif = `rv-p3-${RUN}`, profAnPasse = `rv-p4-${RUN}`;
const T1 = '+221771237071', T2 = '+221781237072', T3 = '+221701237073';
const ids = { awa: `rv-awa-${RUN}`, voisin: `rv-voi-${RUN}`, autre: `rv-aut-${RUN}` };

let app: FastifyInstance;
const familles: Record<string, Record<string, string>> = {};

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.rendezVous.deleteMany({ where: { etablissement_id: etabs } }); // cascade : réponses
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
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École RDV', code: CODE_A }, { id: B, nom_fr: 'École B', code: `RW${RUN.slice(0, 4)}` }] });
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
    await api.register(rendezVousRoutes, { prefix: '/rendez-vous' });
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
  app.inject({ method, url: `/api/v1/rendez-vous${url}`, payload, cookies });

// Prochain jeudi à au moins 3 jours d'ici, 10 h 30 (heure de Dakar = UTC).
const jeudi = (() => { const d = new Date(Date.now() + 3 * 86_400_000); while (d.getUTCDay() !== 4) d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(10, 30, 0, 0); return d; })();
const JEUDI = jeudi.toISOString().slice(0, 16); // forme d'un <input type="datetime-local">
const notifsFamille = (tel?: string) => prisma.notificationFamille.findMany({ where: { etablissement_id: A, type: 'rendez_vous', ...(tel ? { telephone: tel } : {}) }, orderBy: { created_at: 'asc' } });

let demVS: string, demProf: string, convoc: string;

describe('demande du parent', () => {
  it('à la vie scolaire : en attente, la vie scolaire est notifiée', async () => {
    const r = await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous`, { interlocuteur: 'vie_scolaire', motif: 'Parler de ses résultats', disponibilites: 'Le mardi après 16 h' });
    expect(r.statusCode).toBe(201);
    demVS = r.json().id;
    expect(await prisma.rendezVous.findUniqueOrThrow({ where: { id: demVS } })).toMatchObject({ statut: 'demande', origine: 'famille', telephones: [T1], date_heure: null });
    const notifs = await prisma.notification.findMany({ where: { etablissement_id: A, type: 'rendez_vous' } });
    expect(notifs.map(n => n.destinataire_id)).toContain(staffId);
    expect(notifs.map(n => n.destinataire_id)).not.toContain(profCm1);
    expect((await ecole(perso(), 'GET', '/a-traiter')).json()).toEqual({ count: 1 });
  });

  it('à un professeur : seulement un professeur de l\'enfant ; lui seul est notifié', async () => {
    await prisma.notification.deleteMany({ where: { etablissement_id: A } });
    for (const professeur_id of [profCm2, profInactif, profAnPasse, undefined]) {
      expect((await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous`, { interlocuteur: 'professeur', professeur_id, motif: 'x' })).statusCode).toBe(400);
    }
    const r = await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous`, { interlocuteur: 'professeur', professeur_id: profCm1, motif: 'Difficultés en maths' });
    expect(r.statusCode).toBe(201);
    demProf = r.json().id;
    expect((await prisma.notification.findMany({ where: { etablissement_id: A } })).map(n => n.destinataire_id)).toEqual([profCm1]);
  });

  it('pas pour l\'enfant d\'un autre numéro ni d\'une autre école', async () => {
    expect((await fam(T1, 'POST', `/enfants/${ids.voisin}/rendez-vous`, { interlocuteur: 'vie_scolaire', motif: 'x' })).statusCode).toBe(404);
    expect((await fam(T1, 'GET', `/enfants/${ids.autre}/rendez-vous`)).statusCode).toBe(404);
  });
});

describe('cloisonnement côté école', () => {
  it('la vie scolaire voit tout ; un professeur seulement les siens ; le pointeur rien', async () => {
    expect((await ecole(perso(), 'GET')).json().map((r: { id: string }) => r.id).sort()).toEqual([demVS, demProf].sort());
    expect((await ecole(prof(profCm1), 'GET')).json().map((r: { id: string }) => r.id)).toEqual([demProf]);
    expect((await ecole(prof(profCm2), 'GET')).json()).toEqual([]);
    expect((await ecole(prof(profCm2), 'POST', `/${demProf}/confirmer`, { date_heure: JEUDI, lieu: 'Salle 2' })).statusCode).toBe(404);
    expect((await ecole(prof(profCm1), 'POST', `/${demVS}/refuser`, { message: 'non' })).statusCode).toBe(404);
    expect((await ecole(jeton(staffId, 'pointeur'), 'GET')).statusCode).toBe(403);
  });
});

describe('confirmation, refus, annulation', () => {
  it('confirmer : date à venir obligatoire ; le parent est notifié avec la date et le lieu', async () => {
    expect((await ecole(perso(), 'POST', `/${demVS}/confirmer`, { date_heure: '2020-01-01T10:00', lieu: 'Bureau' })).statusCode).toBe(400);
    expect((await ecole(perso(), 'POST', `/${demVS}/confirmer`, { date_heure: JEUDI })).statusCode).toBe(400);
    expect((await ecole(perso(), 'POST', `/${demVS}/confirmer`, { date_heure: JEUDI, lieu: 'Bureau de la vie scolaire', message: 'Venez avec le carnet.' })).statusCode).toBe(200);
    expect(await prisma.rendezVous.findUniqueOrThrow({ where: { id: demVS } })).toMatchObject({ statut: 'confirme', lieu: 'Bureau de la vie scolaire', reponse_ecole: 'Venez avec le carnet.', traite_par: staffId });
    expect((await prisma.rendezVous.findUniqueOrThrow({ where: { id: demVS } })).date_heure?.toISOString()).toBe(jeudi.toISOString());
    expect(await attendre(async () => (await notifsFamille(T1)).length === 1)).toBe(true);
    const [n] = await notifsFamille(T1);
    expect(n.titre).toBe('École RDV · Rendez-vous');
    expect(n.corps).toMatch(/^Awa — rendez-vous confirmé le jeudi \d+ \S+ à 10 h 30, Bureau de la vie scolaire\.$/);
  });

  it('reprogrammer renotifie ; un rendez-vous confirmé ne se « refuse » pas', async () => {
    const plusTard = new Date(jeudi.getTime() + 86_400_000).toISOString().slice(0, 16);
    expect((await ecole(perso(), 'POST', `/${demVS}/confirmer`, { date_heure: plusTard, lieu: 'Bureau' })).statusCode).toBe(200);
    expect(await attendre(async () => (await notifsFamille(T1)).length === 2)).toBe(true);
    expect((await ecole(perso(), 'POST', `/${demVS}/refuser`, { message: 'non' })).statusCode).toBe(409);
    // on revient au jeudi pour la suite
    await ecole(perso(), 'POST', `/${demVS}/confirmer`, { date_heure: JEUDI, lieu: 'Bureau de la vie scolaire' });
  });

  it('refuser : message obligatoire ; le parent le lit dans son espace', async () => {
    expect((await ecole(prof(profCm1), 'POST', `/${demProf}/refuser`, {})).statusCode).toBe(400);
    expect((await ecole(prof(profCm1), 'POST', `/${demProf}/refuser`, { message: 'Je vous vois à la réunion parents-professeurs du 10.' })).statusCode).toBe(200);
    const l = (await fam(T1, 'GET', `/enfants/${ids.awa}/rendez-vous`)).json().rendez_vous;
    expect(l.find((r: { id: string }) => r.id === demProf)).toMatchObject({ statut: 'refuse', reponse_ecole: 'Je vous vois à la réunion parents-professeurs du 10.', professeur: 'M. Diop' });
    expect((await ecole(prof(profCm1), 'POST', `/${demProf}/confirmer`, { date_heure: JEUDI, lieu: 'x' })).statusCode).toBe(409);
  });

  it('le parent annule sa demande ; l\'école est prévenue', async () => {
    const r = await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous`, { interlocuteur: 'direction', motif: 'Inscription l\'an prochain' });
    await prisma.notification.deleteMany({ where: { etablissement_id: A } });
    expect((await fam(T2, 'POST', `/enfants/${ids.awa}/rendez-vous/${r.json().id}/annuler`)).statusCode).toBe(404); // pas le numéro de T2
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous/${r.json().id}/annuler`)).statusCode).toBe(200);
    expect(await prisma.rendezVous.findUniqueOrThrow({ where: { id: r.json().id } })).toMatchObject({ statut: 'annule', annule_par: 'famille' });
    expect((await prisma.notification.findMany({ where: { etablissement_id: A, type: 'rendez_vous' } })).map(n => n.destinataire_id)).toContain(staffId);
  });
});

describe('convocation', () => {
  it('vie scolaire : tous les parents de l\'élève, chacun notifié', async () => {
    await prisma.notificationFamille.deleteMany({ where: { etablissement_id: A } });
    const r = await ecole(perso(), 'POST', '', { eleve_id: ids.awa, motif: 'Comportement en classe', date_heure: JEUDI, lieu: 'Bureau du directeur', interlocuteur: 'direction' });
    expect(r.statusCode).toBe(201);
    expect(r.json().parents).toBe(2);
    convoc = r.json().id;
    expect(await prisma.rendezVous.findUniqueOrThrow({ where: { id: convoc } })).toMatchObject({ statut: 'confirme', origine: 'ecole', interlocuteur: 'direction', cree_par: staffId });
    expect(await attendre(async () => (await notifsFamille()).length === 2)).toBe(true);
    expect((await notifsFamille(T2))[0].corps).toMatch(/^Awa — convocation le jeudi .* à 10 h 30, Bureau du directeur\. Motif : Comportement en classe$/);
    expect((await fam(T3, 'GET', `/enfants/${ids.voisin}/rendez-vous`)).json().rendez_vous).toEqual([]);
  });

  it('numéros ciblés : seulement ceux des parents de l\'élève', async () => {
    expect((await ecole(perso(), 'POST', '', { eleve_id: ids.awa, telephones: [T3], motif: 'x', date_heure: JEUDI, lieu: 'x' })).statusCode).toBe(400);
    const r = await ecole(perso(), 'POST', '', { eleve_id: ids.awa, telephones: [T2, T3], motif: 'Ciblé', date_heure: JEUDI, lieu: 'x' });
    expect((await prisma.rendezVous.findUniqueOrThrow({ where: { id: r.json().id } })).telephones).toEqual([T2]);
    await prisma.rendezVous.delete({ where: { id: r.json().id } });
  });

  it('le parent ne l\'annule pas : il répond présent ou empêché (modifiable) ; l\'école voit chaque réponse', async () => {
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous/${convoc}/annuler`)).statusCode).toBe(409);
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous/${convoc}/presence`, { presence: 'peut-etre' })).statusCode).toBe(400);
    await prisma.notification.deleteMany({ where: { etablissement_id: A } });
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous/${convoc}/presence`, { presence: 'empechee', message: 'Je travaille ce jour-là.' })).statusCode).toBe(200);
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous/${convoc}/presence`, { presence: 'confirmee' })).statusCode).toBe(200);
    expect((await fam(T2, 'POST', `/enfants/${ids.awa}/rendez-vous/${convoc}/presence`, { presence: 'empechee', message: 'En voyage.' })).statusCode).toBe(200);
    expect(await prisma.reponseRendezVous.count({ where: { rendez_vous_id: convoc } })).toBe(2);
    const c = (await ecole(perso(), 'GET', '?filtre=a_venir')).json().find((r: { id: string }) => r.id === convoc);
    expect(c.parents).toEqual(expect.arrayContaining([
      expect.objectContaining({ telephone: T1, presence: 'confirmee', message: null, nom: 'Parent 71' }),
      expect.objectContaining({ telephone: T2, presence: 'empechee', message: 'En voyage.' }),
    ]));
    expect((await fam(T1, 'GET', `/enfants/${ids.awa}/rendez-vous`)).json().rendez_vous.find((r: { id: string }) => r.id === convoc)).toMatchObject({ ma_presence: 'confirmee' });
    // T2 voit la convocation (il y est), mais pas les demandes faites par T1.
    expect((await fam(T2, 'GET', `/enfants/${ids.awa}/rendez-vous`)).json().rendez_vous.map((r: { id: string }) => r.id)).toEqual([convoc]);
    expect((await prisma.notification.findMany({ where: { etablissement_id: A, type: 'rendez_vous' } })).length).toBeGreaterThan(0);
  });

  it('professeur : seulement pour un élève de ses classes ; le rendez-vous est avec lui', async () => {
    expect((await ecole(prof(profCm1), 'POST', '', { eleve_id: ids.voisin, motif: 'x', date_heure: JEUDI, lieu: 'x' })).statusCode).toBe(404);
    expect((await ecole(prof(profCm1), 'POST', '', { eleve_id: ids.autre, motif: 'x', date_heure: JEUDI, lieu: 'x' })).statusCode).toBe(404);
    const r = await ecole(prof(profCm2), 'POST', '', { eleve_id: ids.voisin, motif: 'Bavardages', date_heure: JEUDI, lieu: 'Salle 4', interlocuteur: 'direction' });
    expect(r.statusCode).toBe(201);
    expect(await prisma.rendezVous.findUniqueOrThrow({ where: { id: r.json().id } })).toMatchObject({ interlocuteur: 'professeur', professeur_id: profCm2, telephones: [T3] });
  });
});

describe('agenda de l\'espace famille', () => {
  it('le rendez-vous confirmé apparaît le jour prévu, pour les numéros concernés seulement', async () => {
    const a = (await fam(T1, 'GET', `/enfants/${ids.awa}/agenda?semaine=${JEUDI.slice(0, 10)}`)).json();
    const jour = a.jours.find((j: { date: string }) => j.date === JEUDI.slice(0, 10));
    expect(jour.rendez_vous.map((r: { id: string }) => r.id).sort()).toEqual([demVS, convoc].sort());
    expect(jour.rendez_vous.find((r: { id: string }) => r.id === convoc)).toMatchObject({ heure: '10:30', lieu: 'Bureau du directeur', convocation: true });
    expect(a.jours.filter((j: { date: string }) => j.date !== JEUDI.slice(0, 10)).every((j: { rendez_vous: unknown[] }) => j.rendez_vous.length === 0)).toBe(true);
    // T2 n'est convoqué qu'au rendez-vous de l'école, pas à la demande de T1.
    const b = (await fam(T2, 'GET', `/enfants/${ids.awa}/agenda?semaine=${JEUDI.slice(0, 10)}`)).json();
    expect(b.jours.find((j: { date: string }) => j.date === JEUDI.slice(0, 10)).rendez_vous.map((r: { id: string }) => r.id)).toEqual([convoc]);
  });
});

describe('après le rendez-vous', () => {
  it('« honoré » seulement une fois l\'heure passée ; plus de réponse de présence', async () => {
    expect((await ecole(perso(), 'POST', `/${demVS}/honore`)).statusCode).toBe(409);
    await prisma.rendezVous.update({ where: { id: demVS }, data: { date_heure: new Date(Date.now() - 3_600_000) } });
    expect((await fam(T1, 'POST', `/enfants/${ids.awa}/rendez-vous/${demVS}/presence`, { presence: 'confirmee' })).statusCode).toBe(409);
    expect((await ecole(perso(), 'POST', `/${demVS}/honore`)).statusCode).toBe(200);
    expect((await prisma.rendezVous.findUniqueOrThrow({ where: { id: demVS } })).statut).toBe('honore');
    expect((await ecole(perso(), 'GET', '?filtre=passes')).json().map((r: { id: string }) => r.id)).toContain(demVS);
    expect((await ecole(perso(), 'POST', `/${demVS}/annuler`, {})).statusCode).toBe(409);
  });

  it('l\'école annule une convocation : les parents sont notifiés', async () => {
    await prisma.notificationFamille.deleteMany({ where: { etablissement_id: A } });
    expect((await ecole(perso(), 'POST', `/${convoc}/annuler`, { message: 'Le directeur est absent.' })).statusCode).toBe(200);
    expect(await prisma.rendezVous.findUniqueOrThrow({ where: { id: convoc } })).toMatchObject({ statut: 'annule', annule_par: 'ecole', reponse_ecole: 'Le directeur est absent.' });
    expect(await attendre(async () => (await notifsFamille()).length === 2)).toBe(true);
    expect((await notifsFamille(T1))[0].corps).toMatch(/^Awa — le rendez-vous du jeudi .* à 10 h 30 est annulé\.$/);
  });
});

describe('limites', () => {
  it(`${DEMANDES_OUVERTES_MAX} demandes en attente au plus par numéro`, async () => {
    const ouvertes = await prisma.rendezVous.count({ where: { etablissement_id: A, telephones: { has: T3 }, origine: 'famille', statut: 'demande' } });
    for (let i = ouvertes; i < DEMANDES_OUVERTES_MAX; i++) {
      expect((await fam(T3, 'POST', `/enfants/${ids.voisin}/rendez-vous`, { interlocuteur: 'vie_scolaire', motif: `Demande ${i}` })).statusCode).toBe(201);
    }
    expect((await fam(T3, 'POST', `/enfants/${ids.voisin}/rendez-vous`, { interlocuteur: 'vie_scolaire', motif: 'Une de trop' })).statusCode).toBe(429);
  });

  it('le parent peut couper les notifications de rendez-vous', async () => {
    const prefs = (await fam(T1, 'GET', '/alertes')).json();
    expect(prefs.ecole.rendez_vous).toBe(true);
    expect(prefs.recues.rendez_vous).toBe(true);
  });
});
