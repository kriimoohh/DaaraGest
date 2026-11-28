import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID, createHmac } from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import prisma, { brancherContexteTenant } from '../../config/database';
import { env } from '../../config/env';
import { alertesRoutes } from './alertes.routes';
import { familleRoutes } from '../famille/famille.routes';
import { accesFamillesRoutes } from '../acces-familles/acces-familles.routes';
import { whatsappRoutes } from '../whatsapp/whatsapp.routes';
import { AlertesError, enregistrerReglages, SaisieReglages } from './alertes.service';
import { envoyerAbsences } from './alertes-absences';
import { envoyerPaiementsRecus, envoyerRappels } from './alertes-paiements';
import { tourHorloge } from './horloge';
import { bulkUpsertAbsences } from '../absences/absences.service';
import { creerPaiementEleve, bulkCreerPaiementEleve, getReliquats } from '../finances/finances.service';
import { ConfigWhatsAppPlateforme } from '../whatsapp/whatsapp.service';
import { MessageModele } from '../whatsapp/meta';
import { montant } from './textes';
import { elevesAvecNumeros } from './envoi';
import { appliquerStops } from './alertes.service';

// Lot B1a : alertes WhatsApp (absences, paiement reçu, rappel), journal anti-doublon, coupures
// des parents, STOP, horloge, cloisonnement entre écoles.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `al-a-${RUN}`, B = `al-b-${RUN}`;
const CODE_A = `AL${RUN.slice(0, 4)}`;
const anneeA = randomUUID(), anneeB = randomUUID();
const filA = `al-fil-${RUN}`, classeA = randomUUID(), filB = `al-filb-${RUN}`, classeB = randomUUID();
const staffId = `al-staff-${RUN}`;
const T1 = '+221771234501', T2 = '+221781234502', T3 = '+221701234503';
const ids = { awa: `al-awa-${RUN}`, moussa: `al-mou-${RUN}`, voisin: `al-voi-${RUN}`, autre: `al-aut-${RUN}` };
const SECRET_APP = 'secret-app-plateforme-test';

let app: FastifyInstance;
let envois: MessageModele[] = [];
const cfg = (): ConfigWhatsAppPlateforme => ({
  mode: 'meta', version: 'v23.0', plateforme: { phone_number_id: '999', token: 't', app_secret: SECRET_APP },
  envoyer: async (_id, m) => { envois.push(m); return { ok: true, message_id: `wamid.${randomUUID()}` }; },
});
const o = () => ({ whatsapp: cfg(), pauseMs: 0 });

async function nettoyer() {
  const etabs = { in: [A, B] };
  for (const t of ['envoiAlerte', 'preferenceAlerte', 'configAlertes', 'messageWhatsApp', 'auditLog', 'notification', 'configWhatsApp', 'sessionFamille', 'codeConnexionFamille', 'compteFamille'] as const) {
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
  actif: true, attester: true, absences_mode: 'soir', absences_heure: '17:00', notes_actif: true, notes_jour: 5, notes_heure: '18:00',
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

  app = Fastify();
  brancherContexteTenant(app);
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET, cookie: { cookieName: 'daaragest_token', signed: false } });
  await app.register(async (api) => {
    await api.register(alertesRoutes, { prefix: '/alertes' });
    await api.register(familleRoutes, { prefix: '/famille' });
    await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
    await api.register(whatsappRoutes, { prefix: '/whatsapp', config: cfg });
  }, { prefix: '/api/v1' });
});

afterAll(async () => { await app?.close(); await nettoyer(); await prisma.$disconnect(); });
beforeEach(() => { envois = []; });

const perso = (role = 'admin') => ({ daaragest_token: app.jwt.sign({ id: staffId, role, etablissement_id: A, langue: 'fr', theme: 'light', doit_changer_mdp: false, tv: 0 }) });
const destinataires = () => envois.map(m => m.telephone).sort();

describe('réglages : attestation obligatoire', () => {
  it('activer sans attester est refusé (service et route) ; professeur et directeur refusés', async () => {
    await expect(enregistrerReglages(A, { ...REGLAGES, attester: undefined }, staffId)).rejects.toBeInstanceOf(AlertesError);
    const r = await app.inject({ method: 'PUT', url: '/api/v1/alertes/reglages', payload: { ...REGLAGES, attester: false }, cookies: perso() });
    expect(r.statusCode).toBe(400);
    for (const role of ['professeur', 'directeur']) {
      expect((await app.inject({ method: 'GET', url: '/api/v1/alertes/reglages', cookies: perso(role) })).statusCode).toBe(403);
    }
    expect((await app.inject({ method: 'POST', url: '/api/v1/alertes/envoyer', payload: { type: 'absences' }, cookies: perso() })).statusCode).toBe(409);
  });

  it('avec l\'attestation : activé, attestation datée et journalisée', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/v1/alertes/reglages', payload: REGLAGES, cookies: perso('gestionnaire') });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ actif: true, accord_atteste_par: staffId });
    expect(r.json().accord_atteste_le).toBeTruthy();
    const codes = (await prisma.auditLog.findMany({ where: { etablissement_id: A, action: 'FAMILLE_REGLAGES' } })).map(l => (l.details as { code: string }).code);
    expect(codes).toEqual(expect.arrayContaining(['alertes_attestation', 'alertes']));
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
    expect(pourT1.modele).toBe('alerte_absences');
    expect(pourT1.corps).toEqual(['École Alertes', '16/11', 'Awa absente ; Moussa en retard']);
    expect(envois.find(m => m.telephone === T2)!.corps![2]).toBe('Awa absente');

    envois = [];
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
    expect(envois[0].corps![2]).toBe('Awa : 1 absence');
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
    envois = [];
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
    const msgs = await prisma.messageWhatsApp.findMany({ where: { etablissement_id: A, modele: 'paiement_recu' } });
    expect(msgs.map(m => m.type_alerte)).toEqual(['paiements', 'paiements']);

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
    expect(envois).toEqual([expect.objectContaining({ telephone: T1, modele: 'paiement_recu', corps: ['École Alertes', `7 500 FCFA, mensualité décembre 2026, reçu n° R-${RUN}, pour Moussa`] })]);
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
      expect(msg.modele).toBe('rappel_paiement');
      expect(msg.corps![1]).toContain(`${r.eleve.prenom_fr} : ${r.nb_mois_dus} mois impayé`);
      expect(msg.corps![1]).toContain(montant(r.montant_du, 'FCFA'));
    }
    envois = [];
    expect(await envoyerRappels(A, maintenant, o())).toMatchObject({ envoyes: 0 });
  });
});

describe('cloisonnement des destinataires', () => {
  it('un élève d\'une autre école n\'est jamais destinataire, même si on le demande', async () => {
    expect([...(await elevesAvecNumeros(A, [ids.autre, ids.awa])).keys()]).toEqual([ids.awa]);
  });
});

describe('STOP selon le numéro qui le reçoit', () => {
  it('numéro propre d\'une école : seulement cette école ; numéro plateforme : pas les écoles à numéro propre', async () => {
    const T4 = '+221761234504';
    await prisma.parent.create({ data: { eleve_id: ids.autre, nom_fr: 'P', lien: 'pere', telephone: T4, telephone_norm: T4 } });
    await prisma.parent.create({ data: { eleve_id: ids.voisin, nom_fr: 'P', lien: 'pere', telephone: T4, telephone_norm: T4 } });
    await prisma.configWhatsApp.create({ data: { etablissement_id: B, phone_number_id: '555', token_chiffre: 'x', actif: true } });
    try {
      // STOP sur le numéro de la plateforme : B envoie depuis son propre numéro → seule A est coupée.
      await appliquerStops([{ telephone: T4, phone_number_id: '999' }]);
      expect((await prisma.preferenceAlerte.findMany({ where: { telephone: T4 } })).map(l => l.etablissement_id)).toEqual([A]);
      await prisma.preferenceAlerte.deleteMany({ where: { telephone: T4 } });
      // STOP sur le numéro de B → seule B.
      await appliquerStops([{ telephone: T4, phone_number_id: '555' }]);
      expect((await prisma.preferenceAlerte.findMany({ where: { telephone: T4 } })).map(l => l.etablissement_id)).toEqual([B]);
    } finally {
      await prisma.preferenceAlerte.deleteMany({ where: { telephone: T4 } });
      await prisma.configWhatsApp.deleteMany({ where: { etablissement_id: B } });
      await prisma.parent.deleteMany({ where: { telephone_norm: T4 } });
    }
  });
});

describe('STOP et préférences du parent', () => {
  const signer = (corps: string) => `sha256=${createHmac('sha256', SECRET_APP).update(corps).digest('hex')}`;
  const stop = (from: string) => JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '999' }, messages: [{ from: from.slice(1), type: 'text', text: { body: 'Stop' } }] } }] }] });

  it('STOP sur le numéro de la plateforme : coupe tout pour ce numéro, dans chaque école où il figure', async () => {
    const corps = stop(T1);
    const r = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', payload: corps, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signer(corps) } });
    expect(r.statusCode).toBe(200);
    const lignes = await prisma.preferenceAlerte.findMany({ where: { telephone: T1, etablissement_id: { in: [A, B] } } });
    expect(lignes.map(l => [l.etablissement_id, l.type, l.source]).sort()).toEqual([[A, 'tout', 'stop'], [B, 'tout', 'stop']]);

    await absence(ids.moussa, '2026-11-23', 'absent');
    expect(await envoyerAbsences(A, new Date('2026-11-23'), o())).toMatchObject({ envoyes: 0, coupes: 1 });
  });

  it('STOP avec une signature invalide : refusé, rien n\'est coupé', async () => {
    const corps = stop(T3);
    const r = await app.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', payload: corps, headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=00' } });
    expect(r.statusCode).toBe(401);
    expect(await prisma.preferenceAlerte.count({ where: { telephone: T3 } })).toBe(0);
  });

  it('espace famille : le parent voit le STOP, choisit type par type ; son choix ne touche que son école', async () => {
    const code = (await app.inject({ method: 'POST', url: '/api/v1/acces-familles/code', payload: { telephone: T1 }, cookies: perso() })).json().code;
    const v = await app.inject({ method: 'POST', url: '/api/v1/famille/verifier', payload: { ecole: CODE_A, telephone: T1, code } });
    expect(v.statusCode).toBe(200);
    const c = Object.fromEntries(v.cookies.map(k => [k.name, k.value]));

    const lu = (await app.inject({ method: 'GET', url: '/api/v1/famille/alertes', cookies: c })).json();
    expect(lu).toMatchObject({ stop: true, recues: { absences: false, notes: false, paiements: false, bulletins: false }, ecole: { absences: true, paiements: true } });

    const maj = await app.inject({ method: 'PUT', url: '/api/v1/famille/alertes', payload: { absences: true, notes: false, paiements: true, bulletins: true }, cookies: c });
    expect(maj.statusCode).toBe(200);
    expect(maj.json()).toMatchObject({ stop: false, recues: { absences: true, notes: false, paiements: true, bulletins: true } });
    expect((await prisma.preferenceAlerte.findMany({ where: { telephone: T1, etablissement_id: A } })).map(l => l.type)).toEqual(['notes']);
    // Le STOP reste en place dans l'autre école.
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
