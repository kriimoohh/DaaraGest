import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import crypto from 'crypto';
import Fastify from 'fastify';
import prisma, { contexteTenant } from '../../config/database';
import { chiffrer } from '../../utils/chiffrement';
import { envoyerModele, choisirExpediteur, ConfigWhatsAppPlateforme } from './whatsapp.service';
import { whatsappRoutes } from './whatsapp.routes';

const RUN = randomUUID().slice(0, 6).toUpperCase();
const A = `wa-a-${RUN}`, B = `wa-b-${RUN}`;
const CLE = 'cle-de-chiffrement-de-test-0123456789-abcdef';
const TEL = '+221771234567';

const cfg = (p: Partial<ConfigWhatsAppPlateforme> = {}): ConfigWhatsAppPlateforme => ({
  mode: 'meta', version: 'v23.0',
  plateforme: { phone_number_id: 'PN-PLATEFORME', token: 'jeton-plateforme', app_secret: 'secret-plateforme' },
  cle_chiffrement: CLE,
  ...p,
});

async function nettoyer() {
  await prisma.messageWhatsApp.deleteMany({ where: { etablissement_id: { in: [A, B] } } });
  await prisma.configWhatsApp.deleteMany({ where: { etablissement_id: { in: [A, B] } } });
  await prisma.etablissement.deleteMany({ where: { id: { in: [A, B] } } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [
    { id: A, nom_fr: 'WA A', code: `WA${RUN.slice(0, 4)}` },
    { id: B, nom_fr: 'WA B', code: `WB${RUN.slice(0, 4)}` },
  ] });
});
beforeEach(async () => {
  await prisma.messageWhatsApp.deleteMany({ where: { etablissement_id: { in: [A, B] } } });
  await prisma.configWhatsApp.deleteMany({ where: { etablissement_id: { in: [A, B] } } });
});
afterAll(async () => { await nettoyer(); await prisma.$disconnect(); });

describe('envoyerModele', () => {
  it('mode journal : rien n\'est envoyé, le message est tracé « envoyé » sans le code', async () => {
    const envoyer = vi.fn();
    const r = await envoyerModele({ etablissement_id: A, telephone: TEL, modele: 'code_connexion', langue: 'en', corps: ['482913'], bouton_url: '482913' }, cfg({ mode: 'journal', envoyer }));
    expect(r.statut).toBe('envoye');
    expect(envoyer).not.toHaveBeenCalled();
    const m = await prisma.messageWhatsApp.findUniqueOrThrow({ where: { id: r.id } });
    expect(m).toMatchObject({ statut: 'envoye', modele: 'code_connexion', langue: 'fr', expediteur: 'plateforme', telephone: TEL });
    expect(m.meta_message_id).toBe(`journal-${m.id}`);
    expect(JSON.stringify(m)).not.toContain('482913');
  });

  it('mode meta, numéro de la plateforme : envoi avec ses identifiants, identifiant Meta conservé', async () => {
    const envoyer = vi.fn().mockResolvedValue({ ok: true, message_id: `wamid.${RUN}.1` });
    const r = await envoyerModele({ etablissement_id: A, telephone: TEL, modele: 'code_connexion', langue: 'ar', corps: ['111111'] }, cfg({ envoyer }));
    expect(r.statut).toBe('envoye');
    expect(envoyer).toHaveBeenCalledWith({ phone_number_id: 'PN-PLATEFORME', token: 'jeton-plateforme' }, expect.objectContaining({ telephone: TEL, langue: 'ar', corps: ['111111'] }));
    expect(await prisma.messageWhatsApp.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ meta_message_id: `wamid.${RUN}.1`, expediteur: 'plateforme' });
  });

  it('mode meta, échec Meta : statut « échec » avec la raison', async () => {
    const envoyer = vi.fn().mockResolvedValue({ ok: false, erreur: 'Meta 400 : Template not found', reessayable: false });
    const r = await envoyerModele({ etablissement_id: A, telephone: TEL, modele: 'code_connexion' }, cfg({ envoyer }));
    expect(r).toMatchObject({ statut: 'echec', erreur: 'Meta 400 : Template not found' });
    expect((await prisma.messageWhatsApp.findUniqueOrThrow({ where: { id: r.id } })).erreur).toBe('Meta 400 : Template not found');
  });

  it('mode meta sans aucune configuration : échec explicite, aucun appel', async () => {
    const envoyer = vi.fn();
    const r = await envoyerModele({ etablissement_id: A, telephone: TEL, modele: 'code_connexion' }, cfg({ plateforme: {}, envoyer }));
    expect(r).toMatchObject({ statut: 'echec', erreur: 'WhatsApp non configuré' });
    expect(envoyer).not.toHaveBeenCalled();
  });
});

describe('choisirExpediteur', () => {
  it('numéro de l\'école actif → l\'école (jeton déchiffré) ; inactif → la plateforme', async () => {
    await prisma.configWhatsApp.create({ data: { etablissement_id: A, phone_number_id: 'PN-ECOLE-A', token_chiffre: chiffrer('jeton-ecole-a', CLE), actif: true } });
    await prisma.configWhatsApp.create({ data: { etablissement_id: B, phone_number_id: 'PN-ECOLE-B', token_chiffre: chiffrer('jeton-ecole-b', CLE), actif: false } });
    expect(await choisirExpediteur(A, cfg())).toEqual({ type: 'ecole', identifiants: { phone_number_id: 'PN-ECOLE-A', token: 'jeton-ecole-a' } });
    expect(await choisirExpediteur(B, cfg())).toEqual({ type: 'plateforme', identifiants: { phone_number_id: 'PN-PLATEFORME', token: 'jeton-plateforme' } });
  });

  it('jeton d\'école illisible (clé changée) → aucun expéditeur, pas de repli silencieux', async () => {
    await prisma.configWhatsApp.create({ data: { etablissement_id: A, phone_number_id: 'PN-ECOLE-A', token_chiffre: chiffrer('x', `${CLE}-ancienne`), actif: true } });
    expect((await choisirExpediteur(A, cfg())).type).toBe('aucun');
  });

  it('dans le contexte d\'une école, la configuration d\'une autre école est invisible (RLS)', async () => {
    await prisma.configWhatsApp.create({ data: { etablissement_id: B, phone_number_id: 'PN-ECOLE-B', token_chiffre: chiffrer('jeton-ecole-b', CLE), actif: true } });
    const vu = await contexteTenant.run({ etablissement_id: A }, async () => await prisma.configWhatsApp.findMany({ where: { etablissement_id: B } }));
    expect(vu).toEqual([]);
  });
});

describe('webhook Meta (HTTP)', () => {
  async function app(config: ConfigWhatsAppPlateforme) {
    const f = Fastify();
    await f.register(whatsappRoutes, { prefix: '/api/v1/whatsapp', config: () => config, verifyToken: () => 'jeton-verif' });
    return f;
  }
  const charge = (id: string, status: string, pn = 'PN-PLATEFORME') =>
    JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: pn }, statuses: [{ id, status }] } }] }] });
  const signe = (corps: string, secret: string) => `sha256=${crypto.createHmac('sha256', secret).update(corps).digest('hex')}`;

  it('vérification initiale : bon jeton → défi renvoyé ; mauvais → 403', async () => {
    const f = await app(cfg());
    const ok = await f.inject({ method: 'GET', url: '/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=jeton-verif&hub.challenge=987' });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('987');
    expect((await f.inject({ method: 'GET', url: '/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=faux&hub.challenge=987' })).statusCode).toBe(403);
    await f.close();
  });

  it('appel signé : le statut du message est mis à jour', async () => {
    const m = await prisma.messageWhatsApp.create({ data: { etablissement_id: A, telephone: TEL, modele: 'code_connexion', langue: 'fr', expediteur: 'plateforme', statut: 'envoye', meta_message_id: `wamid.${RUN}.lu` } });
    const f = await app(cfg());
    const corps = charge(`wamid.${RUN}.lu`, 'read');
    const r = await f.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', payload: corps, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signe(corps, 'secret-plateforme') } });
    expect(r.statusCode).toBe(200);
    expect((await prisma.messageWhatsApp.findUniqueOrThrow({ where: { id: m.id } })).statut).toBe('lu');
    await f.close();
  });

  it('appel signé avec le secret d\'une école à numéro propre : accepté', async () => {
    await prisma.configWhatsApp.create({ data: { etablissement_id: A, phone_number_id: 'PN-ECOLE-A', token_chiffre: chiffrer('t', CLE), app_secret_chiffre: chiffrer('secret-ecole-a', CLE), actif: true } });
    const m = await prisma.messageWhatsApp.create({ data: { etablissement_id: A, telephone: TEL, modele: 'code_connexion', langue: 'fr', expediteur: 'ecole', statut: 'envoye', meta_message_id: `wamid.${RUN}.ecole` } });
    const f = await app(cfg());
    const corps = charge(`wamid.${RUN}.ecole`, 'delivered', 'PN-ECOLE-A');
    const r = await f.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', payload: corps, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signe(corps, 'secret-ecole-a') } });
    expect(r.statusCode).toBe(200);
    expect((await prisma.messageWhatsApp.findUniqueOrThrow({ where: { id: m.id } })).statut).toBe('remis');
    await f.close();
  });

  it('signature absente ou fausse : 401 et rien n\'est modifié', async () => {
    const m = await prisma.messageWhatsApp.create({ data: { etablissement_id: A, telephone: TEL, modele: 'code_connexion', langue: 'fr', expediteur: 'plateforme', statut: 'envoye', meta_message_id: `wamid.${RUN}.faux` } });
    const f = await app(cfg());
    const corps = charge(`wamid.${RUN}.faux`, 'failed');
    expect((await f.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', payload: corps, headers: { 'content-type': 'application/json' } })).statusCode).toBe(401);
    expect((await f.inject({ method: 'POST', url: '/api/v1/whatsapp/webhook', payload: corps, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signe(corps, 'pirate') } })).statusCode).toBe(401);
    expect((await prisma.messageWhatsApp.findUniqueOrThrow({ where: { id: m.id } })).statut).toBe('envoye');
    await f.close();
  });
});
