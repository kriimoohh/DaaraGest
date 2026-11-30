import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { accesElevesRoutes } from './acces-eleves.routes';
import { espaceEleveRoutes } from './eleve.routes';
import { familleRoutes } from '../famille/famille.routes';
import { eleveRoutes as elevesPersonnelRoutes } from '../eleves/eleves.routes';
import { ECHECS_MAX, invaliderEtatSessionEleve, motDePasseAleatoire } from './espace-eleve.service';

// Le moteur PDF est remplacé par « le HTML tel quel » : la fiche imprimée se lit dans la réponse,
// ce qui permet d'y prendre le mot de passe donné par l'école et de se connecter avec.
vi.mock('../../utils/browserPool', () => ({ renderPdfHtml: async (html: string) => Buffer.from(html) }));

// Lot F : espace élève — niveaux ouverts, fiches, connexion par matricule + mot de passe, mot de
// passe à changer, verrouillage, cloisonnement des jetons, lecture seule sans paiements, rendus.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `ee-a-${RUN}`;
const CODE_A = `EE${RUN.slice(0, 4)}`;
const annee = randomUUID(), fil = randomUUID(), n1 = randomUUID(), n2 = randomUUID(), cm1 = randomUUID(), cm2 = randomUUID(), sansNiveau = randomUUID();
const maths = randomUUID();
const staff = `ee-staff-${RUN}`;
const ids = { awa: `ee-awa-${RUN}`, moussa: `ee-mou-${RUN}`, voisin: `ee-voi-${RUN}`, isole: `ee-iso-${RUN}` };
const mat = (id: string) => `MAT-${id.split('-')[1].toUpperCase()}-${RUN}`;

let app: FastifyInstance;
let devoir: string;

async function nettoyer() {
  await prisma.renduDevoir.deleteMany({ where: { etablissement_id: A } });
  await prisma.compteEleve.deleteMany({ where: { etablissement_id: A } }); // cascade : sessions
  for (const t of ['auditLog', 'notificationFamille', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: A } });
  }
  await prisma.devoir.deleteMany({ where: { etablissement_id: A } });
  await prisma.paiementEleve.deleteMany({ where: { eleve: { etablissement_id: A } } });
  await prisma.personnel.deleteMany({ where: { utilisateur: { etablissement_id: A } } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: annee } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: annee } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: A } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: A } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: A } });
  await prisma.classe.deleteMany({ where: { etablissement_id: A } });
  await prisma.niveau.deleteMany({ where: { etablissement_id: A } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: A } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: A } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: A } });
  await prisma.etablissement.deleteMany({ where: { id: A } });
}

async function eleve(id: string, classe: string, tels: string[] = []) {
  await prisma.eleve.create({ data: { id, etablissement_id: A, matricule: mat(id), nom_fr: 'Diallo', prenom_fr: id.split('-')[1], sexe: 'F', date_naissance: new Date('2012-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
}

const jeton = (role: string) => ({ daaragest_token: app.jwt.sign({ id: staff, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });
const ecole = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object, role = 'admin') =>
  app.inject({ method, url: `/api/v1/acces-eleves${url}`, payload, cookies: jeton(role) });
const motDePasseDeLaFiche = (html: string, matricule: string) => {
  const i = html.indexOf(`>${matricule}<`);
  return /class="valeur mdp" dir="ltr">([^<]+)</.exec(html.slice(i))![1];
};
const cookiesDe = (r: { cookies: { name: string; value: string }[] }) => Object.fromEntries(r.cookies.map(k => [k.name, k.value]));
const eleveApi = (cookies: Record<string, string>, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url: `/api/v1/eleve${url}`, payload, cookies });
const connexion = (matricule: string, mot_de_passe: string, ecoleCode = CODE_A) =>
  app.inject({ method: 'POST', url: '/api/v1/eleve/connexion', payload: { ecole: ecoleCode, matricule, mot_de_passe } });

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.create({ data: { id: A, nom_fr: 'Collège Élèves', code: CODE_A } });
  await prisma.anneeScolaire.create({ data: { id: annee, etablissement_id: A, libelle: 'A', active: true, date_debut: new Date(Date.now() - 1e10), date_fin: new Date(Date.now() + 1e10) } });
  await prisma.filiere.create({ data: { id: fil, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.niveau.createMany({ data: [{ id: n1, etablissement_id: A, libelle: '6e', ordre: 1 }, { id: n2, etablissement_id: A, libelle: 'CM2', ordre: 0 }] });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: annee, nom_fr: '6e A', filiere_id: fil, niveau_id: n1 },
    { id: cm2, etablissement_id: A, annee_scolaire_id: annee, nom_fr: 'CM2', filiere_id: fil, niveau_id: n2 },
    { id: sansNiveau, etablissement_id: A, annee_scolaire_id: annee, nom_fr: 'Sans niveau', filiere_id: fil },
  ] });
  await prisma.matiere.create({ data: { id: maths, etablissement_id: A, nom_fr: 'Maths', filiere_id: fil } });
  await eleve(ids.awa, cm1, ['+221771230111']);
  await eleve(ids.moussa, cm1);
  await eleve(ids.voisin, cm2);
  await eleve(ids.isole, sansNiveau);
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staff, etablissement_id: A, role_id: role.id, nom_fr: 'Sow', identifiant: staff, mot_de_passe: 'x' } });
  const pers = await prisma.personnel.create({ data: { utilisateur_id: staff } });
  const auj = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  devoir = (await prisma.devoir.create({ data: { etablissement_id: A, annee_scolaire_id: annee, classe_id: cm1, matiere_id: maths, personnel_id: pers.id, donne_le: auj, pour_le: new Date(auj.getTime() + 2 * 86_400_000), consigne: 'Exercice 5' } })).id;
  await prisma.paiementEleve.create({ data: { eleve_id: ids.awa, montant: 15000, type: 'mensualite', mois: 11, annee: 2026, statut: 'paye' } });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(accesElevesRoutes, { prefix: '/acces-eleves' });
    await api.register(espaceEleveRoutes, { prefix: '/eleve' });
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(elevesPersonnelRoutes, { prefix: '/eleves' });
  }, { prefix: '/api/v1' });
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

let mdpAwa: string, mdpMoussa: string, sessionAwa: Record<string, string>;

describe('mot de passe donné par l\'école', () => {
  it('lisible : quatre lettres, un tiret, quatre chiffres, sans caractère ambigu', () => {
    for (let i = 0; i < 50; i++) expect(motDePasseAleatoire()).toMatch(/^[bcdfghjkmnprstvz][aeiou][bcdfghjkmnprstvz][aeiou]-\d{4}$/);
  });
});

describe('côté école', () => {
  it('accès : vie scolaire pour les comptes, gestion pour les niveaux, pas le professeur', async () => {
    expect((await ecole('GET', '/niveaux', undefined, 'professeur')).statusCode).toBe(403);
    expect((await ecole('GET', '/niveaux', undefined, 'agent de scolarité')).statusCode).toBe(200);
    expect((await ecole('PUT', '/niveaux', { niveau_ids: [n1] }, 'agent de scolarité')).statusCode).toBe(403);
  });

  it('niveau fermé : pas de fiches ; tous les élèves « non éligibles »', async () => {
    const ferme = await ecole('POST', '/fiches', { classe_id: cm1 });
    expect(ferme.statusCode).toBe(409);
    expect(ferme.json().error).toMatch(/niveau/);
    expect((await ecole('GET', `/classes/${cm1}`)).json().eleves.every((e: { etat: string }) => e.etat === 'non_eligible')).toBe(true);
  });

  it('ouvrir le 6e ; imprimer les fiches de la classe : un compte par élève, mot de passe seulement sur la fiche', async () => {
    const r = await ecole('PUT', '/niveaux', { niveau_ids: [n1] });
    expect(r.json().find((n: { id: string }) => n.id === n1).espace_eleve).toBe(true);
    const f = await ecole('POST', '/fiches', { classe_id: cm1 });
    expect(f.statusCode).toBe(200);
    expect(f.headers['x-fiches']).toBe('2');
    const html = f.body;
    mdpAwa = motDePasseDeLaFiche(html, mat(ids.awa));
    mdpMoussa = motDePasseDeLaFiche(html, mat(ids.moussa));
    expect(mdpAwa).toMatch(/^[a-z]{4}-\d{4}$/);
    expect(html).toContain('/eleve/connexion</div>');
    expect(html).toContain(`>${CODE_A}<`);
    const compte = await prisma.compteEleve.findUniqueOrThrow({ where: { eleve_id: ids.awa } });
    expect(compte.mot_de_passe).not.toContain(mdpAwa);
    expect(compte.doit_changer).toBe(true);
    expect((await ecole('GET', `/classes/${cm1}`)).json().eleves.map((e: { etat: string }) => e.etat)).toEqual(['a_activer', 'a_activer']);
    expect(await prisma.auditLog.count({ where: { etablissement_id: A, action: 'ESPACE_ELEVE' } })).toBe(2);
  });

  it('réimprimer sans « toute la classe » : rien à faire (les comptes existent) ; les CM2 restent fermés', async () => {
    expect((await ecole('POST', '/fiches', { classe_id: cm1 })).statusCode).toBe(409);
    expect((await ecole('POST', '/fiches', { classe_id: cm2 })).statusCode).toBe(409);
    expect((await ecole('POST', `/eleves/${ids.voisin}/reinitialiser`)).statusCode).toBe(409);
  });
});

describe('connexion de l\'élève', () => {
  it('mauvais mot de passe, matricule inconnu, autre école : même réponse', async () => {
    const r1 = await connexion(mat(ids.awa), 'pas-le-bon');
    const r2 = await connexion('INCONNU-123', mdpAwa);
    const r3 = await connexion(mat(ids.awa), mdpAwa, 'XXXX');
    for (const r of [r1, r2, r3]) { expect(r.statusCode).toBe(401); expect(r.json().error).toBe('Matricule ou mot de passe incorrect.'); }
  });

  it('matricule sans tenir compte des majuscules ; mot de passe provisoire : tout est bloqué sauf le profil et le changement', async () => {
    const r = await connexion(mat(ids.awa).toLowerCase(), mdpAwa);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ doit_changer: true });
    sessionAwa = cookiesDe(r);
    expect((await eleveApi(sessionAwa, 'GET', '/moi')).json()).toMatchObject({ doit_changer: true, eleve: { prenom_fr: 'awa' } });
    const bloque = await eleveApi(sessionAwa, 'GET', '/donnees');
    expect(bloque.statusCode).toBe(403);
    expect(bloque.json().code).toBe('MDP_A_CHANGER');
  });

  it('choisir son mot de passe : 8 caractères, différent de la fiche ; ensuite l\'espace s\'ouvre', async () => {
    expect((await eleveApi(sessionAwa, 'POST', '/mot-de-passe', { actuel: mdpAwa, nouveau: 'court' })).statusCode).toBe(400);
    expect((await eleveApi(sessionAwa, 'POST', '/mot-de-passe', { actuel: 'faux-faux', nouveau: 'MonSecret2026' })).statusCode).toBe(400);
    expect((await eleveApi(sessionAwa, 'POST', '/mot-de-passe', { actuel: mdpAwa, nouveau: mdpAwa })).statusCode).toBe(400);
    expect((await eleveApi(sessionAwa, 'POST', '/mot-de-passe', { actuel: mdpAwa, nouveau: 'MonSecret2026' })).statusCode).toBe(200);
    invaliderEtatSessionEleve();
    expect((await eleveApi(sessionAwa, 'GET', '/donnees')).statusCode).toBe(200);
    expect((await connexion(mat(ids.awa), mdpAwa)).statusCode).toBe(401);
    expect((await connexion(mat(ids.awa), 'MonSecret2026')).statusCode).toBe(200);
  });

  it(`verrouillage après ${ECHECS_MAX} échecs, même avec le bon mot de passe ensuite`, async () => {
    for (let i = 0; i < ECHECS_MAX; i++) expect((await connexion(mat(ids.moussa), 'mauvais')).statusCode).toBe(401);
    const r = await connexion(mat(ids.moussa), mdpMoussa);
    expect(r.statusCode).toBe(429);
    await prisma.compteEleve.update({ where: { eleve_id: ids.moussa }, data: { bloque_jusqua: null } });
    expect((await connexion(mat(ids.moussa), mdpMoussa)).statusCode).toBe(200);
  });
});

describe('cloisonnement des jetons', () => {
  it('le jeton élève est refusé par les routes du personnel et de la famille', async () => {
    const acces = { daaragest_token: sessionAwa.daaragest_eleve };
    expect((await app.inject({ method: 'GET', url: '/api/v1/eleves', cookies: acces })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/moi', cookies: { daaragest_famille: sessionAwa.daaragest_eleve } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/acces-eleves/niveaux', cookies: acces })).statusCode).toBe(401);
  });

  it('un jeton du personnel n\'ouvre pas l\'espace élève', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/eleve/donnees', cookies: { daaragest_eleve: jeton('admin').daaragest_token } })).statusCode).toBe(401);
  });
});

describe('contenu de l\'espace élève', () => {
  it('ses données, sans paiements ; son agenda et ses graphiques', async () => {
    const d = (await eleveApi(sessionAwa, 'GET', '/donnees')).json();
    expect(d.eleve).toMatchObject({ id: ids.awa, matricule: mat(ids.awa) });
    expect(d.paiements).toEqual([]);
    expect(d.devoirs.map((x: { id: string }) => x.id)).toContain(devoir);
    expect((await eleveApi(sessionAwa, 'GET', '/agenda')).statusCode).toBe(200);
    expect((await eleveApi(sessionAwa, 'GET', '/graphiques')).statusCode).toBe(200);
  });

  it('rendre un devoir en photo : le même rendu que celui des parents, marqué « élève »', async () => {
    const photo = `data:image/jpeg;base64,${Buffer.from('photo-eleve').toString('base64')}`;
    expect((await eleveApi(sessionAwa, 'PUT', `/devoirs/${devoir}/rendu`, { photos: [photo] })).statusCode).toBe(200);
    const r = await prisma.renduDevoir.findUniqueOrThrow({ where: { devoir_id_eleve_id: { devoir_id: devoir, eleve_id: ids.awa } } });
    expect(r.telephone).toBe('eleve');
    expect((await eleveApi(sessionAwa, 'GET', '/rendus')).json()).toEqual([expect.objectContaining({ devoir_id: devoir, photos: 1 })]);
  });
});

describe('l\'école garde la main', () => {
  it('désactiver coupe la session tout de suite ; réactiver permet de revenir', async () => {
    expect((await ecole('PATCH', `/eleves/${ids.awa}`, { actif: false })).statusCode).toBe(200);
    expect((await eleveApi(sessionAwa, 'GET', '/donnees')).statusCode).toBe(401);
    // Bon mot de passe : l'élève apprend que l'accès est suspendu ; mauvais : réponse habituelle.
    const suspendu = await connexion(mat(ids.awa), 'MonSecret2026');
    expect(suspendu.statusCode).toBe(403);
    expect(suspendu.json().code).toBe('ACCES_SUSPENDU');
    expect(suspendu.headers['set-cookie']).toBeUndefined();
    const faux = await connexion(mat(ids.awa), 'pas-le-bon');
    expect(faux.statusCode).toBe(401);
    expect(faux.json()).toEqual({ error: 'Matricule ou mot de passe incorrect.' });
    expect((await ecole('PATCH', `/eleves/${ids.awa}`, { actif: true })).statusCode).toBe(200);
    // L'ancienne session ne revit pas à la réactivation : il faut se reconnecter.
    invaliderEtatSessionEleve();
    expect((await eleveApi(sessionAwa, 'GET', '/donnees')).statusCode).toBe(401);
    const r = await connexion(mat(ids.awa), 'MonSecret2026');
    expect(r.statusCode).toBe(200);
    sessionAwa = cookiesDe(r);
  });

  it('fermer le niveau coupe l\'espace (session et connexion)', async () => {
    await ecole('PUT', '/niveaux', { niveau_ids: [] });
    expect((await eleveApi(sessionAwa, 'GET', '/donnees')).statusCode).toBe(401);
    const ferme = await connexion(mat(ids.awa), 'MonSecret2026');
    expect(ferme.statusCode).toBe(403);
    expect(ferme.json().code).toBe('NON_OUVERT');
    expect((await connexion(mat(ids.awa), 'pas-le-bon')).statusCode).toBe(401);
    await ecole('PUT', '/niveaux', { niveau_ids: [n1] });
  });

  it('réinitialiser : nouvelle fiche, ancien mot de passe refusé, appareils déconnectés', async () => {
    const r = await ecole('POST', `/eleves/${ids.awa}/reinitialiser`);
    expect(r.statusCode).toBe(200);
    const nouveau = motDePasseDeLaFiche(r.body, mat(ids.awa));
    expect((await eleveApi(sessionAwa, 'GET', '/moi')).statusCode).toBe(401);
    expect((await connexion(mat(ids.awa), 'MonSecret2026')).statusCode).toBe(401);
    expect((await connexion(mat(ids.awa), nouveau)).json()).toEqual({ doit_changer: true });
  });

  it('un élève d\'une classe sans niveau n\'est jamais éligible', async () => {
    expect((await ecole('GET', `/classes/${sansNiveau}`)).json().eleves[0].etat).toBe('non_eligible');
  });

  it('le parent ne peut pas couper l\'espace de son enfant : aucune route famille pour cela', async () => {
    const routes = app.printRoutes({ commonPrefix: false });
    expect(routes).not.toMatch(/famille.*eleve.*(desactiver|actif)/i);
  });
});
