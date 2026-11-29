import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { justificationsRoutes } from './justifications.routes';
import { compterEnAttente } from './justifications.service';
import { bulkUpsertAbsences } from '../absences/absences.service';
import { DEMANDES_PAR_JOUR } from './regles';

// Lot B2 : justification d'absence par les familles, validation par la vie scolaire.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `jus-a-${RUN}`, B = `jus-b-${RUN}`;
const CODE_A = `JU${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID();
const filFR = randomUUID(), filAR = randomUUID(), cm1 = randomUUID(), cm1ar = randomUUID(), cm2 = randomUUID();
const staffId = `jus-staff-${RUN}`;
const T1 = '+221771234831', T2 = '+221781234832';
const ids = { awa: `jus-awa-${RUN}`, voisin: `jus-voi-${RUN}` };
const JOUR = 86_400_000;
const aujourdhui = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
const jour = (decalage: number) => new Date(aujourdhui.getTime() + decalage * JOUR);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const PHOTO = `data:image/jpeg;base64,${Buffer.from('certificat-medical').toString('base64')}`;

let app: FastifyInstance;
let famille: Record<string, string>;

async function nettoyer() {
  const etabs = { in: [A, B] };
  await prisma.justificationAbsence.deleteMany({ where: { etablissement_id: etabs } }); // cascade : pièces
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'auditLog', 'notification', 'notificationFamille', 'abonnementPush', 'sessionFamille', 'codeConnexionFamille', 'compteFamille', 'absenceEleve', 'evenementCalendrier'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [anneeA, anneeB] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.configNotes.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

async function absence(eleve_id: string, classe_id: string, d: Date, statut: string) {
  return prisma.absenceEleve.upsert({
    where: { eleve_id_classe_id_date: { eleve_id, classe_id, date: d } },
    create: { eleve_id, classe_id, annee_scolaire_id: anneeA, etablissement_id: A, date: d, statut },
    update: { statut },
  });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École Justif', code: CODE_A }, { id: B, nom_fr: 'École B', code: `JV${RUN.slice(0, 4)}` }] });
  const dates = { date_debut: jour(-200), date_fin: jour(200) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: 'A', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: 'B', active: true, ...dates } });
  // Tous les jours sont des jours de cours : le calcul des week-ends est testé à part (regles.test.ts).
  await prisma.configNotes.create({ data: { etablissement_id: A, jours_cours: ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] } });
  await prisma.filiere.createMany({ data: [
    { id: filFR, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' },
    { id: filAR, etablissement_id: A, code: 'AR', nom_fr: 'AR', langue: 'ar', sens_ecriture: 'RTL' },
  ] });
  await prisma.classe.createMany({ data: [
    { id: cm1, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: filFR },
    { id: cm1ar, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1 AR', filiere_id: filAR },
    { id: cm2, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM2', filiere_id: filFR },
  ] });
  for (const [id, prenom, classes, tel] of [[ids.awa, 'Awa', [[filFR, cm1], [filAR, cm1ar]], T1], [ids.voisin, 'Voisin', [[filFR, cm2]], T2]] as const) {
    await prisma.eleve.create({ data: { id, etablissement_id: A, matricule: id, nom_fr: 'Ba', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
    await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: tel, telephone_norm: tel } });
    const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: anneeA, statut: 'actif' } });
    for (const [fil, classe] of classes) await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
  }
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Staff', identifiant: `jus-staff-${RUN}`, mot_de_passe: 'x' } });

  app = Fastify({ bodyLimit: 1_048_576 });
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    await api.register(justificationsRoutes, { prefix: '/justifications' });
  }, { prefix: '/api/v1' });

  const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: T1 }, cookies: perso() })).json().code;
  const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: T1, code } });
  famille = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });

function perso(role = 'admin') {
  return { daaragest_token: app.jwt.sign({ id: staffId, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) };
}
const envoyer = (eleve: string, payload: object) => app.inject({ method: 'POST', url: `/api/v1/famille/enfants/${eleve}/justifications`, payload, cookies: famille });

describe('justification d\'une absence relevée', () => {
  let demandeId: string;
  let absenceId: string;

  it('le parent justifie (photo jointe) ; doublon, absence trop ancienne ou d\'un autre enfant refusés ; la vie scolaire est notifiée', async () => {
    absenceId = (await absence(ids.awa, cm1, jour(-2), 'absent')).id;
    const ancienne = await absence(ids.awa, cm1, jour(-40), 'absent');
    const autre = await absence(ids.voisin, cm2, jour(-2), 'absent');

    const r = await envoyer(ids.awa, { type: 'justification', absence_id: absenceId, motif: 'maladie', commentaire: 'Fièvre', photo: PHOTO });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ statut: 'en_attente', photo: true, date_debut: iso(jour(-2)) });
    demandeId = r.json().id;

    expect((await envoyer(ids.awa, { type: 'justification', absence_id: absenceId, motif: 'autre' })).statusCode).toBe(409);
    expect((await envoyer(ids.awa, { type: 'justification', absence_id: ancienne.id, motif: 'autre' })).statusCode).toBe(400);
    expect((await envoyer(ids.awa, { type: 'justification', absence_id: autre.id, motif: 'autre' })).statusCode).toBe(404);
    expect((await envoyer(ids.voisin, { type: 'justification', absence_id: autre.id, motif: 'autre' })).statusCode).toBe(404);
    expect((await envoyer(ids.awa, { type: 'justification', absence_id: absenceId, motif: 'autre', photo: 'data:application/pdf;base64,QUJD' })).statusCode).toBe(400);
    expect(await prisma.notification.count({ where: { etablissement_id: A, type: 'justification_absence', entite_id: demandeId } })).toBeGreaterThan(0);
  });

  it('vie scolaire : file, photo, acceptation → absence justifiée ; professeur refusé ; pas de double traitement', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/justifications', cookies: perso('professeur') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/api/v1/justifications/${demandeId}/accepter`, cookies: perso('professeur') })).statusCode).toBe(403);
    const file = (await app.inject({ method: 'GET', url: '/api/v1/justifications', cookies: perso('gestionnaire') })).json();
    expect(file.map((d: { id: string }) => d.id)).toEqual([demandeId]);
    expect(file[0]).toMatchObject({ motif: 'maladie', photo: true, eleve: { prenom_fr: 'Awa', classes: expect.arrayContaining(['CM1', 'CM1 AR']) } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/justifications/compteur', cookies: perso() })).json()).toEqual({ en_attente: 1 });

    const photo = await app.inject({ method: 'GET', url: `/api/v1/justifications/${demandeId}/photo`, cookies: perso() });
    expect(photo.headers['content-type']).toBe('image/jpeg');
    expect(photo.rawPayload.toString()).toBe('certificat-medical');

    const ok = await app.inject({ method: 'POST', url: `/api/v1/justifications/${demandeId}/accepter`, cookies: perso('agent de scolarité') });
    expect(ok.statusCode).toBe(200);
    expect(await prisma.absenceEleve.findUniqueOrThrow({ where: { id: absenceId } })).toMatchObject({ justifiee: true, motif: 'Maladie — Fièvre' });
    expect((await app.inject({ method: 'POST', url: `/api/v1/justifications/${demandeId}/accepter`, cookies: perso() })).statusCode).toBe(409);
    expect(await prisma.auditLog.count({ where: { etablissement_id: A, action: 'JUSTIFICATION_ABSENCE', entite_id: demandeId } })).toBe(1);
    // La famille est notifiée de la décision (en arrière-plan ; mode journal en test).
    let notif = null;
    for (let i = 0; i < 40 && !notif; i++) {
      notif = await prisma.notificationFamille.findFirst({ where: { etablissement_id: A, telephone: T1, type: 'absences' } });
      if (!notif) await new Promise(r => setTimeout(r, 50));
    }
    expect(notif).toMatchObject({ titre: 'École Justif · Justification d\'absence' });
    expect(notif!.corps).toMatch(/^Awa, .* : justification d'absence acceptée$/);
  });

  it('absence corrigée entre-temps : acceptation impossible (409) ; refus avec motif obligatoire, visible par la famille', async () => {
    const retard = await absence(ids.awa, cm1, jour(-1), 'retard');
    const r = await envoyer(ids.awa, { type: 'justification', absence_id: retard.id, motif: 'transport' });
    const id = r.json().id;
    await absence(ids.awa, cm1, jour(-1), 'present');
    expect((await app.inject({ method: 'POST', url: `/api/v1/justifications/${id}/accepter`, cookies: perso() })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/api/v1/justifications/${id}/refuser`, payload: { motif_refus: ' ' }, cookies: perso() })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/v1/justifications/${id}/refuser`, payload: { motif_refus: 'Élève présent' }, cookies: perso() })).statusCode).toBe(200);
    const vues = (await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.awa}/justifications`, cookies: famille })).json();
    expect(vues.find((d: { id: string }) => d.id === id)).toMatchObject({ statut: 'refusee', motif_refus: 'Élève présent' });
  });
});

describe('absence prévue', () => {
  it('acceptée : une fiche par jour de cours et par classe ; vacances exclues ; présence déjà constatée conservée', async () => {
    await prisma.evenementCalendrier.create({ data: { etablissement_id: A, titre_fr: 'Congé', date_debut: jour(4), date_fin: jour(4), type: 'vacances', createur_id: staffId } });
    await absence(ids.awa, cm1ar, jour(3), 'present');
    const r = await envoyer(ids.awa, { type: 'prevision', date_debut: iso(jour(3)), date_fin: iso(jour(5)), motif: 'famille', commentaire: 'Baptême' });
    expect(r.statusCode).toBe(201);
    const ok = await app.inject({ method: 'POST', url: `/api/v1/justifications/${r.json().id}/accepter`, cookies: perso() });
    // 3 jours − 1 jour de congé = 2 jours × 2 classes = 4, moins la présence déjà constatée = 3.
    expect(ok.json()).toEqual({ fiches: 3 });
    const fiches = await prisma.absenceEleve.findMany({ where: { eleve_id: ids.awa, date: { gte: jour(3), lte: jour(5) } }, orderBy: [{ date: 'asc' }, { classe_id: 'asc' }] });
    expect(fiches.filter(f => f.statut === 'absent').every(f => f.justifiee && f.motif === 'Raison familiale — Baptême')).toBe(true);
    expect(fiches.filter(f => f.statut === 'absent').map(f => iso(f.date))).toEqual([iso(jour(3)), iso(jour(5)), iso(jour(5))]);
    expect(fiches.find(f => f.classe_id === cm1ar && iso(f.date) === iso(jour(3)))).toMatchObject({ statut: 'present', justifiee: false });
    expect(fiches.some(f => iso(f.date) === iso(jour(4)))).toBe(false);
  });

  it('feuille d\'appel : un élève absent reste justifié ; « présent » fait foi', async () => {
    const feuille = (statut: 'absent' | 'present') => ({ classe_id: cm1, annee_scolaire_id: anneeA, date: iso(jour(5)), absences: [{ eleve_id: ids.awa, statut, justifiee: false }] });
    await bulkUpsertAbsences(A, feuille('absent'), staffId);
    expect(await prisma.absenceEleve.findUniqueOrThrow({ where: { eleve_id_classe_id_date: { eleve_id: ids.awa, classe_id: cm1, date: jour(5) } } }))
      .toMatchObject({ statut: 'absent', justifiee: true, motif: 'Raison familiale — Baptême' });
    await bulkUpsertAbsences(A, feuille('present'), staffId);
    expect(await prisma.absenceEleve.findUniqueOrThrow({ where: { eleve_id_classe_id_date: { eleve_id: ids.awa, classe_id: cm1, date: jour(5) } } }))
      .toMatchObject({ statut: 'present', justifiee: false });
  });

  it('dates hors limites refusées', async () => {
    expect((await envoyer(ids.awa, { type: 'prevision', date_debut: iso(jour(-1)), date_fin: iso(jour(1)), motif: 'autre' })).statusCode).toBe(400);
    expect((await envoyer(ids.awa, { type: 'prevision', date_debut: iso(jour(70)), date_fin: iso(jour(71)), motif: 'autre' })).statusCode).toBe(400);
    expect((await envoyer(ids.awa, { type: 'prevision', motif: 'autre' })).statusCode).toBe(400);
  });
});

describe('limites et cloisonnement', () => {
  it('20 demandes par jour et par numéro ; l\'autre école ne voit rien ; sans session → 401', async () => {
    const deja = await prisma.justificationAbsence.count({ where: { etablissement_id: A, telephone: T1, created_at: { gte: aujourdhui } } });
    await prisma.justificationAbsence.createMany({ data: Array.from({ length: DEMANDES_PAR_JOUR - deja }, () => ({
      etablissement_id: A, eleve_id: ids.awa, telephone: T1, type: 'prevision', date_debut: jour(10), date_fin: jour(10), motif: 'autre', statut: 'refusee',
    })) });
    expect((await envoyer(ids.awa, { type: 'prevision', date_debut: iso(jour(12)), date_fin: iso(jour(12)), motif: 'autre' })).statusCode).toBe(429);
    expect(await compterEnAttente(B)).toBe(0);
    expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.awa}/justifications` })).statusCode).toBe(401);
  });
});
