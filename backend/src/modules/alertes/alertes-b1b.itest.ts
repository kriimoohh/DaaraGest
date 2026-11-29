import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { alertesRoutes } from './alertes.routes';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { envoyerNotes, debutFenetreNotes, FENETRE_NOTES_MS } from './alertes-notes';
import { envoyerBulletins } from './alertes-bulletins';
import { tourHorloge } from './horloge';
import { ConfigWhatsAppPlateforme } from '../whatsapp/whatsapp.service';
import { MessageModele } from '../whatsapp/meta';

// Lot B1b : récapitulatif hebdomadaire des notes, « bulletin disponible », reçu PDF côté famille.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `b1b-a-${RUN}`, B = `b1b-b-${RUN}`;
const CODE_A = `BB${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID(), anneeAncienne = randomUUID();
const filA = randomUUID(), filB = randomUUID(), classeA = randomUUID(), classeA2 = randomUUID(), classeB = randomUUID();
const maths = randomUUID(), arabe = randomUUID(), mathsB = randomUUID();
const staffId = `b1b-staff-${RUN}`;
const T1 = '+221771234611', T2 = '+221781234612', T3 = '+221701234613';
const ids = { awa: `b1b-awa-${RUN}`, moussa: `b1b-mou-${RUN}`, voisin: `b1b-voi-${RUN}`, autre: `b1b-aut-${RUN}` };

let app: FastifyInstance;
let envois: MessageModele[] = [];
const o = () => ({
  pauseMs: 0,
  whatsapp: {
    mode: 'meta', version: 'v23.0', plateforme: { phone_number_id: '999', token: 't' },
    envoyer: async (_id: unknown, m: MessageModele) => { envois.push(m); return { ok: true as const, message_id: `wamid.${randomUUID()}` }; },
  } as ConfigWhatsAppPlateforme,
});

async function nettoyer() {
  const etabs = { in: [A, B] };
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'configAlertes', 'messageWhatsApp', 'auditLog', 'notification', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.noteEvaluation.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.evaluation.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.note.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.bulletin.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.paiementEleve.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.classeMatiere.deleteMany({ where: { classe: { etablissement_id: etabs } } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.inscriptionClasse.deleteMany({ where: { inscription: { annee_scolaire_id: { in: [anneeA, anneeB] } } } });
  await prisma.inscription.deleteMany({ where: { annee_scolaire_id: { in: [anneeA, anneeB, anneeAncienne] } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.configNotes.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

async function eleve(id: string, etab: string, annee: string, fil: string, classe: string, prenom: string, tels: string[]) {
  await prisma.eleve.create({ data: { id, etablissement_id: etab, matricule: id, nom_fr: 'Diop', prenom_fr: prenom, sexe: 'F', date_naissance: new Date('2016-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'Parent', lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [{ id: A, nom_fr: 'École Notes', code: CODE_A }, { id: B, nom_fr: 'École B', code: `BC${RUN.slice(0, 4)}` }] });
  const dates = { date_debut: new Date(Date.now() - 120 * 86_400_000), date_fin: new Date(Date.now() + 200 * 86_400_000) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: '2026-2027', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: '2026-2027', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeAncienne, etablissement_id: A, libelle: '2025-2026', active: false, date_debut: new Date('2025-09-01'), date_fin: new Date('2026-07-31') } });
  await prisma.configNotes.create({ data: { etablissement_id: A, note_max: 20, nb_periodes: 3 } });
  await prisma.filiere.create({ data: { id: filA, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.filiere.create({ data: { id: filB, etablissement_id: B, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.classe.create({ data: { id: classeA, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: filA } });
  await prisma.classe.create({ data: { id: classeA2, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM2', filiere_id: filA } });
  await prisma.classe.create({ data: { id: classeB, etablissement_id: B, annee_scolaire_id: anneeB, nom_fr: 'CM1', filiere_id: filB } });
  await prisma.matiere.create({ data: { id: maths, etablissement_id: A, nom_fr: 'Maths', filiere_id: filA } });
  await prisma.matiere.create({ data: { id: arabe, etablissement_id: A, nom_fr: 'Lecture', nom_ar: 'القراءة', filiere_id: filA } });
  await prisma.matiere.create({ data: { id: mathsB, etablissement_id: B, nom_fr: 'Maths', filiere_id: filB } });
  // Barème de classe : Lecture notée sur 10 en CM1.
  await prisma.classeMatiere.create({ data: { classe_id: classeA, matiere_id: arabe, note_max_override: 10 } });
  await prisma.classeMatiere.create({ data: { classe_id: classeA, matiere_id: maths } });
  await eleve(ids.awa, A, anneeA, filA, classeA, 'Awa', [T1, T2]);
  await eleve(ids.moussa, A, anneeA, filA, classeA2, 'Moussa', [T1]);
  await eleve(ids.voisin, A, anneeA, filA, classeA, 'Voisin', [T3]);
  await eleve(ids.autre, B, anneeB, filB, classeB, 'Autre', [T1]);
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Staff', identifiant: `b1b-staff-${RUN}`, mot_de_passe: 'x' } });
  await prisma.configAlertes.create({ data: { etablissement_id: A, actif: true, accord_atteste_le: new Date(), accord_atteste_par: staffId } });

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(alertesRoutes, { prefix: '/alertes' });
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
  }, { prefix: '/api/v1' });
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });
beforeEach(() => { envois = []; });

const perso = (role = 'admin') => ({ daaragest_token: app.jwt.sign({ id: staffId, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });

describe('notes de la semaine', () => {
  it('notes d\'évaluation et de période, chacune sur son barème ; fratrie regroupée ; autre école exclue', async () => {
    const maintenant = new Date('2026-11-27T18:00:00Z'); // vendredi
    const jour = new Date('2026-11-25T10:00:00Z');
    const ev = await prisma.evaluation.create({ data: { etablissement_id: A, classe_id: classeA2, matiere_id: maths, annee_scolaire_id: anneeA, periode: 1, titre: 'DS1', type: 'DS', date: jour, note_max: 20, created_by: staffId } });
    await prisma.noteEvaluation.create({ data: { evaluation_id: ev.id, eleve_id: ids.moussa, valeur: 14.5, updated_at: jour, created_at: jour } });
    await prisma.note.create({ data: { eleve_id: ids.awa, matiere_id: arabe, periode: 1, annee_scolaire_id: anneeA, valeur: 8, updated_at: jour, created_at: jour } });
    await prisma.note.create({ data: { eleve_id: ids.awa, matiere_id: maths, periode: 1, annee_scolaire_id: anneeA, valeur: 15, updated_at: jour, created_at: jour } });
    // Trop ancienne (hors fenêtre de 7 jours) : non annoncée.
    const vieux = new Date('2026-11-10T10:00:00Z');
    await prisma.note.create({ data: { eleve_id: ids.voisin, matiere_id: maths, periode: 1, annee_scolaire_id: anneeA, valeur: 9, updated_at: vieux, created_at: vieux } });
    // Autre école.
    await prisma.note.create({ data: { eleve_id: ids.autre, matiere_id: mathsB, periode: 1, annee_scolaire_id: anneeB, valeur: 12, updated_at: jour, created_at: jour } });
    // Année précédente (corrigée cette semaine) : pas une note de l'année en cours.
    await prisma.note.create({ data: { eleve_id: ids.voisin, matiere_id: maths, periode: 3, annee_scolaire_id: anneeAncienne, valeur: 17, updated_at: jour, created_at: jour } });

    const b = await envoyerNotes(A, maintenant, o());
    expect(b).toMatchObject({ envoyes: 2, echecs: 0 });
    expect(envois.map(m => m.telephone).sort()).toEqual([T1, T2]);
    const t1 = envois.find(m => m.telephone === T1)!;
    expect(t1.modele).toBe('alerte_notes');
    expect(t1.corps).toEqual(['École Notes', 'Awa : Lecture 8/10, Maths 15/20 — Moussa : Maths 14,5/20']);
    expect(envois.find(m => m.telephone === T2)!.corps![1]).toBe('Awa : Lecture 8/10, Maths 15/20');
    expect(await prisma.envoiAlerte.count({ where: { etablissement_id: B } })).toBe(0);

    envois = [];
    expect(await envoyerNotes(A, maintenant, o())).toMatchObject({ envoyes: 0 }); // même semaine : rien de neuf à envoyer
  });

  it('fenêtre : depuis le dernier récapitulatif, jamais plus de 7 jours', async () => {
    const maintenant = new Date('2026-12-04T18:00:00Z');
    // Dernier récapitulatif trop ancien : on ne remonte pas au-delà de 7 jours.
    await prisma.envoiAlerte.updateMany({ where: { etablissement_id: A, type: 'notes' }, data: { created_at: new Date('2026-11-20T18:00:00Z') } });
    expect((await debutFenetreNotes(A, maintenant)).getTime()).toBe(maintenant.getTime() - FENETRE_NOTES_MS);
    const plusTard = new Date('2026-11-29T12:00:00Z');
    await prisma.envoiAlerte.updateMany({ where: { etablissement_id: A, type: 'notes' }, data: { created_at: plusTard } });
    expect((await debutFenetreNotes(A, maintenant)).toISOString()).toBe(plusTard.toISOString());
  });

  it('horloge : le vendredi à l\'heure réglée ; « simple avis » donne des comptes', async () => {
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { contenu: 'avis' } });
    const jour = new Date('2026-12-02T10:00:00Z');
    await prisma.note.update({ where: { eleve_id_matiere_id_periode_annee_scolaire_id: { eleve_id: ids.voisin, matiere_id: maths, periode: 1, annee_scolaire_id: anneeA } }, data: { valeur: 11, updated_at: jour } });
    const pourA = (r: Awaited<ReturnType<typeof tourHorloge>>) => r.filter(x => x.etablissement_id === A && x.type === 'notes');
    expect(pourA(await tourHorloge(new Date('2026-12-03T18:30:00Z'), o()))).toEqual([]); // jeudi
    const r = pourA(await tourHorloge(new Date('2026-12-04T18:05:00Z'), o()));
    expect(r).toEqual([expect.objectContaining({ cle: '2026-W49', bilan: expect.objectContaining({ envoyes: 1 }) })]);
    expect(envois.filter(m => m.modele === 'alerte_notes')).toEqual([expect.objectContaining({ telephone: T3, corps: ['École Notes', 'Voisin : 1 nouvelle note'] })]);
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { contenu: 'detail' } });
  });
});

describe('bulletin disponible', () => {
  it('route : direction/gestion seulement ; parents des élèves de la classe ayant le bulletin ; pas de second envoi', async () => {
    await prisma.bulletin.createMany({ data: [
      { eleve_id: ids.awa, annee_scolaire_id: anneeA, filiere: 'FR', periode: 1, generated_at: new Date() },
      { eleve_id: ids.voisin, annee_scolaire_id: anneeA, filiere: 'FR', periode: 1, generated_at: new Date() },
      { eleve_id: ids.moussa, annee_scolaire_id: anneeA, filiere: 'FR', periode: 1, generated_at: new Date() }, // autre classe
    ] });
    const cible = { classe_id: classeA, filiere: 'FR', periode: 1 };
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/bulletins', payload: cible, cookies: perso('professeur') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/v1/alertes/bulletins?classe_id=${classeA}&filiere=FR&periode=1`, cookies: perso('directeur') })).json())
      .toEqual({ disponible: true, dernier_envoi: null });

    const r = await app.inject({ method: 'POST', url: '/api/v1/alertes/bulletins', payload: cible, cookies: perso('directeur') });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ envoyes: 3, sans_numero: 0 }); // Awa : T1 + T2 ; Voisin : T3

    const lu = (await app.inject({ method: 'GET', url: `/api/v1/alertes/bulletins?classe_id=${classeA}&filiere=FR&periode=1`, cookies: perso('directeur') })).json();
    expect(lu.dernier_envoi).toBeTruthy();
    const encore = await app.inject({ method: 'POST', url: '/api/v1/alertes/bulletins', payload: cible, cookies: perso('directeur') });
    expect(encore.json()).toMatchObject({ envoyes: 0, deja_envoyes: 3 });
    const msgs = await prisma.messageWhatsApp.findMany({ where: { etablissement_id: A, modele: 'bulletin_disponible' } });
    expect(msgs.map(m => m.type_alerte)).toEqual(['bulletins', 'bulletins', 'bulletins']);
  });

  it('seuls les élèves de la classe : le frère d\'une autre classe n\'apparaît pas dans le message du parent commun', async () => {
    await prisma.bulletin.createMany({ data: [
      { eleve_id: ids.awa, annee_scolaire_id: anneeA, filiere: 'FR', periode: 2, generated_at: new Date() },
      { eleve_id: ids.moussa, annee_scolaire_id: anneeA, filiere: 'FR', periode: 2, generated_at: new Date() }, // CM2
    ] });
    await envoyerBulletins(A, { classe_id: classeA, filiere: 'FR', periode: 2 }, o());
    expect(envois.find(m => m.telephone === T1)!.corps).toEqual(['École Notes', 'le bulletin du 2ème Trimestre est disponible pour Awa']);
  });

  it('texte (période et annuel) et numéros manquants', async () => {
    await prisma.bulletin.create({ data: { eleve_id: ids.awa, annee_scolaire_id: anneeA, filiere: 'FR', periode: 0, generated_at: new Date() } });
    const b = await envoyerBulletins(A, { classe_id: classeA, filiere: 'FR', periode: 0 }, o());
    expect(b.envoyes).toBe(2);
    expect(envois[0].corps).toEqual(['École Notes', 'le bulletin annuel est disponible pour Awa']);
  });

  it('classe d\'une autre école → 404 ; aucun bulletin → 400 ; désactivé → 409', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/bulletins', payload: { classe_id: classeB, filiere: 'FR', periode: 1 }, cookies: perso() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/bulletins', payload: { classe_id: classeA, filiere: 'FR', periode: 3 }, cookies: perso() })).statusCode).toBe(400);
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { bulletin_actif: false } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/bulletins', payload: { classe_id: classeA, filiere: 'FR', periode: 1 }, cookies: perso() })).statusCode).toBe(409);
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { bulletin_actif: true } });
  });
});

describe('espace famille : reçu PDF et catégories', () => {
  it('reçu d\'un paiement d\'un autre enfant ou d\'un autre numéro → 404 ; notes et bulletins proposés au parent', async () => {
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: T2 }, cookies: perso() })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: T2, code } });
    expect(v.statusCode).toBe(200);
    const c = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));
    const pAwa = await prisma.paiementEleve.create({ data: { eleve_id: ids.awa, type: 'mensualite', montant: 7500, mois: 11, annee: 2026, recu_numero: `B1B-${RUN}` } });
    const pMoussa = await prisma.paiementEleve.create({ data: { eleve_id: ids.moussa, type: 'mensualite', montant: 7500, mois: 11, annee: 2026 } });
    // T2 n'est parent que d'Awa : l'enfant Moussa et ses paiements lui sont inaccessibles.
    expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.moussa}/paiements/${pMoussa.id}/recu`, cookies: c })).statusCode).toBe(404);
    // Paiement de Moussa demandé via l'enfant Awa : refusé aussi.
    expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.awa}/paiements/${pMoussa.id}/recu`, cookies: c })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/famille/enfants/${ids.awa}/paiements/${pAwa.id}/recu` })).statusCode).toBe(401);

    const prefs = (await app.inject({ method: 'GET', url: '/api/v1/famille/alertes', cookies: c })).json();
    expect(prefs.ecole).toEqual({ absences: true, notes: true, paiements: true, bulletins: true });
  });

  it('envoi manuel des notes : 202, ou 409 si désactivé', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/envoyer', payload: { type: 'notes' }, cookies: perso() })).statusCode).toBe(202);
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { notes_actif: false } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/envoyer', payload: { type: 'notes' }, cookies: perso() })).statusCode).toBe(409);
  });
});
