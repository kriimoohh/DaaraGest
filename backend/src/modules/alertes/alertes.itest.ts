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
import { SaisieReglages } from './alertes.service';
import { envoyerAbsences } from './alertes-absences';
import { envoyerPaiementsRecus, envoyerRappels } from './alertes-paiements';
import { tourHorloge } from './horloge';
import { bulkUpsertAbsences } from '../absences/absences.service';
import { creerPaiementEleve, bulkCreerPaiementEleve, getReliquats } from '../finances/finances.service';
import { abonnerAppareil, NotificationCapturee, pushFactice } from '../notifications-famille/push-test-utils';
import { montant } from './textes';
import { elevesAvecNumeros } from './envoi';

// Lot B1a : alertes WhatsApp (absences, paiement reçu, rappel), journal anti-doublon, coupures
// des parents, horloge, cloisonnement entre écoles. Envoi en notifications de l'appli (factice).

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `al-a-${RUN}`, B = `al-b-${RUN}`;
const CODE_A = `AL${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID();
const filA = `al-fil-${RUN}`, classeA = randomUUID(), filB = `al-filb-${RUN}`, classeB = randomUUID();
const staffId = `al-staff-${RUN}`;
const T1 = '+221771234501', T2 = '+221781234502', T3 = '+221701234503';
const ids = { awa: `al-awa-${RUN}`, moussa: `al-mou-${RUN}`, voisin: `al-voi-${RUN}`, autre: `al-aut-${RUN}` };

let app: FastifyInstance;
let fake = pushFactice();
let envois: NotificationCapturee[] = fake.envois;
const o = () => ({ push: fake.cfg, pauseMs: 0 });

async function nettoyer() {
  const etabs = { in: [A, B] };
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'configAlertes', 'notificationFamille', 'abonnementPush', 'auditLog', 'notification', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
    await (prisma[t] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { etablissement_id: etabs } });
  }
  await prisma.absenceEleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.paiementEleve.deleteMany({ where: { eleve: { etablissement_id: etabs } } });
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

async function eleve(id: string, etab: string, annee: string, fil: string, classe: string, prenom: string, sexe: string, tels: string[]) {
  await prisma.eleve.create({ data: { id, etablissement_id: etab, matricule: id, nom_fr: 'Diop', prenom_fr: prenom, sexe, date_naissance: new Date('2016-01-01') } });
  for (const t of tels) await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'Parent', lien: 'mere', telephone: t, telephone_norm: t } });
  const insc = await prisma.inscription.create({ data: { eleve_id: id, annee_scolaire_id: annee, statut: 'actif' } });
  await prisma.inscriptionClasse.create({ data: { inscription_id: insc.id, filiere_id: fil, classe_id: classe } });
}

const REGLAGES: SaisieReglages = {
  actif: true, absences_mode: 'soir', absences_heure: '17:00', notes_actif: true, notes_jour: 5, notes_heure: '18:00',
  paiement_recu_actif: true, rappel_actif: true, rappel_jour: 10, rappel_heure: '09:00', bulletin_actif: true, contenu: 'detail',
};

async function absence(eleve_id: string, jour: string, statut: string, etab = A, classe = classeA, annee = anneeA) {
  const date = new Date(jour);
  await prisma.absenceEleve.upsert({
    where: { eleve_id_classe_id_date: { eleve_id, classe_id: classe, date } },
    create: { eleve_id, classe_id: classe, annee_scolaire_id: annee, etablissement_id: etab, date, statut },
    update: { statut },
  });
}

async function attendre(cond: () => Promise<boolean>, ms = 4000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (await cond()) return true; await new Promise(r => setTimeout(r, 50)); }
  return false;
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [
    { id: A, nom_fr: 'École Alertes', code: CODE_A },
    { id: B, nom_fr: 'École B', code: `AM${RUN.slice(0, 4)}` },
  ] });
  const dates = { date_debut: new Date(Date.now() - 120 * 86_400_000), date_fin: new Date(Date.now() + 200 * 86_400_000) };
  await prisma.anneeScolaire.create({ data: { id: anneeA, etablissement_id: A, libelle: '2026-2027', active: true, ...dates } });
  await prisma.anneeScolaire.create({ data: { id: anneeB, etablissement_id: B, libelle: '2026-2027', active: true, ...dates } });
  await prisma.filiere.create({ data: { id: filA, etablissement_id: A, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.filiere.create({ data: { id: filB, etablissement_id: B, code: 'FR', nom_fr: 'FR', langue: 'fr', sens_ecriture: 'LTR' } });
  await prisma.classe.create({ data: { id: classeA, etablissement_id: A, annee_scolaire_id: anneeA, nom_fr: 'CM1', filiere_id: filA } });
  await prisma.classe.create({ data: { id: classeB, etablissement_id: B, annee_scolaire_id: anneeB, nom_fr: 'CM1', filiere_id: filB } });
  await eleve(ids.awa, A, anneeA, filA, classeA, 'Awa', 'F', [T1, T2]);
  await eleve(ids.moussa, A, anneeA, filA, classeA, 'Moussa', 'M', [T1]);
  await eleve(ids.voisin, A, anneeA, filA, classeA, 'Voisin', 'M', [T3]);
  await eleve(ids.autre, B, anneeB, filB, classeB, 'Autre', 'F', [T1]);
  const role = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, create: { libelle_fr: 'admin' }, update: {} });
  await prisma.utilisateur.create({ data: { id: staffId, etablissement_id: A, role_id: role.id, nom_fr: 'Staff', identifiant: `al-staff-${RUN}`, mot_de_passe: 'x' } });

  // Un appareil abonné aux notifications pour chaque numéro (sauf indication contraire dans un test).
  for (const [etab, tel] of [[A, T1], [A, T2], [A, T3], [B, T1]] as const) await abonnerAppareil(etab, tel);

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
beforeEach(() => { fake = pushFactice(); envois = fake.envois; });

const perso = (role = 'admin') => ({ daaragest_token: app.jwt.sign({ id: staffId, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });
const destinataires = () => envois.map(m => m.telephone).sort();

describe('réglages : droits et activation', () => {
  it('professeur et directeur refusés ; envoi manuel refusé tant que les alertes sont coupées', async () => {
    for (const role of ['professeur', 'directeur']) {
      expect((await app.inject({ method: 'GET', url: '/api/v1/alertes/reglages', cookies: perso(role) })).statusCode).toBe(403);
    }
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/envoyer', payload: { type: 'absences' }, cookies: perso() })).statusCode).toBe(409);
  });

  it('activation par le gestionnaire, sans attestation, journalisée', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/v1/alertes/reglages', payload: REGLAGES, cookies: perso('gestionnaire') });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ actif: true, notifications_actives: false }); // pas de clés VAPID en test
    const codes = (await prisma.auditLog.findMany({ where: { etablissement_id: A, action: 'FAMILLE_REGLAGES' } })).map(l => (l.details as { code: string }).code);
    expect(codes).toContain('alertes');
  });
});

describe('absences : récapitulatif', () => {
  it('un message par numéro (fratrie regroupée), absence corrigée jamais annoncée, autre école exclue, pas de doublon', async () => {
    const jour = '2026-11-16';
    await absence(ids.awa, jour, 'absent');
    await absence(ids.moussa, jour, 'retard');
    await absence(ids.voisin, jour, 'absent');
    await absence(ids.voisin, jour, 'present');            // corrigée avant l'envoi
    await absence(ids.autre, jour, 'absent', B, classeB, anneeB);

    const b = await envoyerAbsences(A, new Date(jour), o());
    expect(b).toMatchObject({ envoyes: 2, echecs: 0 });
    expect(destinataires()).toEqual([T1, T2]);
    const pourT1 = envois.find(m => m.telephone === T1)!;
    expect(pourT1).toMatchObject({ type: 'absences', titre: 'École Alertes · Absences et retards du 16/11', corps: 'Awa absente ; Moussa en retard', url: '/famille' });
    expect(envois.find(m => m.telephone === T2)!.corps).toBe('Awa absente');

    envois.length = 0;
    expect(await envoyerAbsences(A, new Date(jour), o())).toMatchObject({ envoyes: 0, deja_envoyes: 2 });
    expect(envois).toHaveLength(0);
    // L'école B n'a rien envoyé.
    expect(await prisma.envoiAlerte.count({ where: { etablissement_id: B } })).toBe(0);
  });

  it('le parent qui a coupé les absences ne reçoit rien ; « simple avis » donne des comptes', async () => {
    const jour = '2026-11-17';
    await absence(ids.awa, jour, 'absent');
    await prisma.preferenceAlerte.create({ data: { etablissement_id: A, telephone: T2, type: 'absences' } });
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { contenu: 'avis' } });
    const b = await envoyerAbsences(A, new Date(jour), o());
    expect(b).toMatchObject({ envoyes: 1, coupes: 1 });
    expect(envois[0]).toMatchObject({ telephone: T1 });
    expect(envois[0].corps).toBe('Awa : 1 absence');
    await prisma.preferenceAlerte.deleteMany({ where: { etablissement_id: A } });
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { contenu: 'detail' } });
  });

  it('horloge : rien avant 17 h, envoi à 17 h 05, rien au second tour', async () => {
    const jour = '2026-11-18';
    await absence(ids.voisin, jour, 'absent');
    const pourA = (r: Awaited<ReturnType<typeof tourHorloge>>) => r.filter(x => x.etablissement_id === A);
    expect(pourA(await tourHorloge(new Date(`${jour}T16:59:00Z`), o()))).toEqual([]);
    const t1 = pourA(await tourHorloge(new Date(`${jour}T17:05:00Z`), o()));
    expect(t1).toEqual([expect.objectContaining({ type: 'absences', cle: jour, bilan: expect.objectContaining({ envoyes: 1 }) })]);
    expect(destinataires()).toEqual([T3]);
    envois.length = 0;
    const t2 = pourA(await tourHorloge(new Date(`${jour}T17:06:00Z`), o()));
    expect(t2[0].bilan).toMatchObject({ envoyes: 0, deja_envoyes: 1 });
    expect(envois).toHaveLength(0);
  });

  it('mode immédiat : la feuille d\'appel déclenche l\'alerte une seule fois ; mode soir : rien', async () => {
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { absences_mode: 'immediat' } });
    const date = '2026-11-19';
    const feuille = { classe_id: classeA, annee_scolaire_id: anneeA, date, absences: [{ eleve_id: ids.voisin, statut: 'absent' as const, justifiee: false }, { eleve_id: ids.moussa, statut: 'present' as const, justifiee: false }] };
    await bulkUpsertAbsences(A, feuille, staffId);
    const cle = { etablissement_id: A, type: 'absences', cle: date };
    expect(await attendre(async () => (await prisma.envoiAlerte.count({ where: cle })) === 1)).toBe(true);
    expect((await prisma.envoiAlerte.findFirstOrThrow({ where: cle })).telephone).toBe(T3);
    await bulkUpsertAbsences(A, feuille, staffId);           // feuille réenregistrée
    await new Promise(r => setTimeout(r, 300));
    expect(await prisma.envoiAlerte.count({ where: cle })).toBe(1);

    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { absences_mode: 'soir' } });
    await bulkUpsertAbsences(A, { ...feuille, date: '2026-11-20' }, staffId);
    await new Promise(r => setTimeout(r, 300));
    expect(await prisma.envoiAlerte.count({ where: { ...cle, cle: '2026-11-20' } })).toBe(0);
  });
});

describe('paiements', () => {
  it('paiement reçu : un message par paiement à chaque parent, en lot aussi ; désactivé → rien', async () => {
    const p = await creerPaiementEleve(A, { eleve_id: ids.awa, type: 'mensualite', montant: 7500, mois: 11, annee: 2026 }, staffId);
    expect(await attendre(async () => (await prisma.envoiAlerte.count({ where: { cle: `paiement:${p.id}` } })) === 2)).toBe(true);
    // L'envoi est en tâche de fond : la 2e notification suit de peu le 2e enregistrement d'envoi
    // (instable en CI si on lit tout de suite) → attendre les notifications elles-mêmes.
    expect(await attendre(async () => (await prisma.notificationFamille.count({ where: { etablissement_id: A, type: 'paiements' } })) === 2)).toBe(true);
    // Sans clés VAPID (test) : mode journal, tracé dans l'historique.
    const notifs = await prisma.notificationFamille.findMany({ where: { etablissement_id: A, type: 'paiements' } });
    expect(notifs.map(n => [n.statut, n.titre])).toEqual([['journal', 'École Alertes · Paiement reçu'], ['journal', 'École Alertes · Paiement reçu']]);

    const lot = await bulkCreerPaiementEleve(A, { eleve_ids: [ids.awa, ids.moussa], type: 'inscription', montant: 10000 }, staffId);
    const cles = lot.paiements.map(x => `paiement:${x.id}`);
    // Awa : 2 parents, Moussa : 1 parent → 3 messages.
    expect(await attendre(async () => (await prisma.envoiAlerte.count({ where: { cle: { in: cles } } })) === 3)).toBe(true);

    // Renvoyer les mêmes paiements ne renvoie rien.
    expect(await envoyerPaiementsRecus(A, [p.id], o())).toMatchObject({ envoyes: 0, deja_envoyes: 2 });

    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { paiement_recu_actif: false } });
    const p2 = await creerPaiementEleve(A, { eleve_id: ids.voisin, type: 'mensualite', montant: 7500, mois: 10, annee: 2026 }, staffId);
    await new Promise(r => setTimeout(r, 300));
    expect(await prisma.envoiAlerte.count({ where: { cle: `paiement:${p2.id}` } })).toBe(0);
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { paiement_recu_actif: true } });
  });

  it('texte du paiement reçu', async () => {
    const p = await prisma.paiementEleve.create({ data: { eleve_id: ids.moussa, type: 'mensualite', montant: 7500, mois: 12, annee: 2026, recu_numero: `R-${RUN}` } });
    await envoyerPaiementsRecus(A, [p.id], o());
    expect(envois).toEqual([expect.objectContaining({ telephone: T1, type: 'paiements', corps: `7 500 FCFA, mensualité décembre 2026, reçu n° R-${RUN}, pour Moussa` })]);
  });

  it('rappel : reprend exactement les reliquats, un message par numéro, une fois par mois', async () => {
    const maintenant = new Date();
    const reliquats = await getReliquats(A, anneeA);
    const b = await envoyerRappels(A, maintenant, o());
    const numeros = new Set(reliquats.flatMap(r => r.eleve.id === ids.voisin ? [T3] : r.eleve.id === ids.awa ? [T1, T2] : [T1]));
    expect(b.envoyes).toBe(numeros.size);
    for (const r of reliquats) {
      const tel = r.eleve.id === ids.voisin ? T3 : T1;
      const msg = envois.find(m => m.telephone === tel)!;
      expect(msg.titre).toBe('École Alertes · Rappel de paiement');
      expect(msg.corps).toContain(`${r.eleve.prenom_fr} : ${r.nb_mois_dus} mois impayé`);
      expect(msg.corps).toContain(montant(r.montant_du, 'FCFA'));
    }
    envois.length = 0;
    expect(await envoyerRappels(A, maintenant, o())).toMatchObject({ envoyes: 0 });
  });
});

describe('cloisonnement des destinataires', () => {
  it('un élève d\'une autre école n\'est jamais destinataire, même si on le demande', async () => {
    expect([...(await elevesAvecNumeros(A, [ids.autre, ids.awa])).keys()]).toEqual([ids.awa]);
  });
});

describe('parent sans appareil abonné', () => {
  it('rien n\'est envoyé, mais c\'est tracé « aucun appareil »', async () => {
    await prisma.abonnementPush.deleteMany({ where: { etablissement_id: A, telephone: T3 } });
    await absence(ids.voisin, '2026-11-24', 'absent');
    const b = await envoyerAbsences(A, new Date('2026-11-24'), o());
    expect(b).toMatchObject({ envoyes: 0, sans_appareil: 1 });
    expect(envois).toHaveLength(0);
    expect(await prisma.notificationFamille.findFirst({ where: { etablissement_id: A, telephone: T3, type: 'absences' }, orderBy: { created_at: 'desc' } }))
      .toMatchObject({ statut: 'aucun_appareil', appareils: 0 });
    await abonnerAppareil(A, T3);
  });
});

describe('préférences du parent (espace famille)', () => {
  it('choix type par type, limité à son école ; un ancien STOP est levé par le choix du parent', async () => {
    await prisma.preferenceAlerte.createMany({ data: [
      { etablissement_id: A, telephone: T1, type: 'tout', source: 'stop' },
      { etablissement_id: B, telephone: T1, type: 'tout', source: 'stop' },
    ] });
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: T1 }, cookies: perso() })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: T1, code } });
    expect(v.statusCode).toBe(200);
    const c = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));

    const lu = (await app.inject({ method: 'GET', url: '/api/v1/famille/alertes', cookies: c })).json();
    expect(lu).toMatchObject({ recues: { absences: false, notes: false, paiements: false, bulletins: false }, ecole: { absences: true, paiements: true } });

    const maj = await app.inject({ method: 'PUT', url: '/api/v1/famille/alertes', payload: { absences: true, notes: false, paiements: true, bulletins: true, carnet: true, annonces: true, messages: true, rendez_vous: true, cours: true, devoirs: true }, cookies: c });
    expect(maj.statusCode).toBe(200);
    expect(maj.json()).toMatchObject({ recues: { absences: true, notes: false, paiements: true, bulletins: true } });
    expect((await prisma.preferenceAlerte.findMany({ where: { telephone: T1, etablissement_id: A } })).map(l => l.type)).toEqual(['notes']);
    expect(await prisma.preferenceAlerte.count({ where: { telephone: T1, etablissement_id: B, type: 'tout' } })).toBe(1);

    expect((await app.inject({ method: 'PUT', url: '/api/v1/famille/alertes', payload: { absences: 'oui' }, cookies: c })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/famille/alertes' })).statusCode).toBe(401);
  });
});

describe('envoi manuel', () => {
  it('202 quand les alertes sont ouvertes ; 409 si le type est désactivé', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/envoyer', payload: { type: 'absences' }, cookies: perso() })).statusCode).toBe(202);
    await prisma.configAlertes.update({ where: { etablissement_id: A }, data: { rappel_actif: false } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/envoyer', payload: { type: 'rappel' }, cookies: perso() })).statusCode).toBe(409);
  });
});
