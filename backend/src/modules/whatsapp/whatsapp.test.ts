import { describe, it, expect, vi } from 'vitest';
import crypto from 'crypto';
import { corpsRequete, envoyerViaMeta } from './meta';
import { langueDuModele } from './modeles';
import { signatureValide, reponseVerification } from './webhook';
import { statutSuivant, extraireStatuts } from './whatsapp.service';

vi.mock('../../config/database', () => ({ default: {}, horsIsolation: (f: () => unknown) => f(), definirTenant: () => {} }));

const ID = { phone_number_id: '123456', token: 'jeton' };
const MSG = { telephone: '+221771234567', modele: 'code_connexion', langue: 'fr', corps: ['482913'], bouton_url: '482913' };

const reponse = (status: number, json: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => json }) as unknown as Response;

describe('Meta — corps de la requête', () => {
  it('numéro sans « + », modèle, langue, variables du corps et du bouton', () => {
    expect(corpsRequete(MSG)).toEqual({
      messaging_product: 'whatsapp',
      to: '221771234567',
      type: 'template',
      template: {
        name: 'code_connexion',
        language: { code: 'fr' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: '482913' }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '482913' }] },
        ],
      },
    });
  });

  it('sans variables : pas de components', () => {
    expect(corpsRequete({ telephone: '+221771234567', modele: 'x', langue: 'ar' }).template).toEqual({ name: 'x', language: { code: 'ar' } });
  });
});

describe('Meta — envoi et nouvelle tentative', () => {
  it('succès : renvoie l\'identifiant du message, URL et jeton corrects', async () => {
    const f = vi.fn().mockResolvedValue(reponse(200, { messages: [{ id: 'wamid.A' }] }));
    expect(await envoyerViaMeta(ID, MSG, { version: 'v23.0', fetchImpl: f })).toEqual({ ok: true, message_id: 'wamid.A' });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v23.0/123456/messages');
    expect(init.headers.Authorization).toBe('Bearer jeton');
  });

  it('erreur définitive (400) : pas de nouvelle tentative', async () => {
    const f = vi.fn().mockResolvedValue(reponse(400, { error: { message: 'Template not found', code: 132001 } }));
    const r = await envoyerViaMeta(ID, MSG, { version: 'v23.0', fetchImpl: f });
    expect(r).toEqual({ ok: false, erreur: 'Meta 400 (132001) : Template not found', reessayable: false });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('panne passagère (503 puis 200) : une seule nouvelle tentative, réussie', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(reponse(503, {}))
      .mockResolvedValueOnce(reponse(200, { messages: [{ id: 'wamid.B' }] }));
    expect(await envoyerViaMeta(ID, MSG, { version: 'v23.0', fetchImpl: f })).toEqual({ ok: true, message_id: 'wamid.B' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('réseau en panne deux fois : échec après 2 tentatives, pas plus', async () => {
    const f = vi.fn().mockRejectedValue(new Error('ECONNRESET'));
    const r = await envoyerViaMeta(ID, MSG, { version: 'v23.0', fetchImpl: f });
    expect(r.ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('Langue du modèle', () => {
  it('langue approuvée conservée, sinon la première', () => {
    expect(langueDuModele('code_connexion', 'ar')).toBe('ar');
    expect(langueDuModele('code_connexion', 'en')).toBe('fr');
    expect(langueDuModele('code_connexion', null)).toBe('fr');
  });
});

describe('Webhook — signature', () => {
  const corps = Buffer.from('{"entry":[]}');
  const signer = (secret: string) => `sha256=${crypto.createHmac('sha256', secret).update(corps).digest('hex')}`;

  it('signature du bon secret acceptée (parmi plusieurs candidats)', () => {
    expect(signatureValide(corps, signer('secret-ecole'), ['secret-plateforme', 'secret-ecole'])).toBe(true);
  });
  it('mauvais secret, en-tête absent ou mal formé, aucun secret → refus', () => {
    expect(signatureValide(corps, signer('autre'), ['secret-plateforme'])).toBe(false);
    expect(signatureValide(corps, undefined, ['secret-plateforme'])).toBe(false);
    expect(signatureValide(corps, 'md5=abc', ['secret-plateforme'])).toBe(false);
    expect(signatureValide(corps, signer('secret-plateforme'), [])).toBe(false);
  });
  it('corps modifié → refus', () => {
    expect(signatureValide(Buffer.from('{"entry":[1]}'), signer('s'), ['s'])).toBe(false);
  });
});

describe('Webhook — vérification initiale', () => {
  it('bon jeton → renvoie le défi', () => {
    expect(reponseVerification({ 'hub.mode': 'subscribe', 'hub.verify_token': 'tok', 'hub.challenge': '42' }, 'tok')).toEqual({ ok: true, challenge: '42' });
  });
  it('mauvais jeton, jeton non configuré, mode inattendu → refus', () => {
    expect(reponseVerification({ 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': '42' }, 'tok').ok).toBe(false);
    expect(reponseVerification({ 'hub.mode': 'subscribe', 'hub.verify_token': 'tok', 'hub.challenge': '42' }, undefined).ok).toBe(false);
    expect(reponseVerification({ 'hub.mode': 'unsubscribe', 'hub.verify_token': 'tok', 'hub.challenge': '42' }, 'tok').ok).toBe(false);
  });
});

describe('Statuts — ordre et extraction', () => {
  it('un statut ne fait jamais reculer un message', () => {
    expect(statutSuivant('envoye', 'remis')).toBe('remis');
    expect(statutSuivant('lu', 'remis')).toBe('lu');
    expect(statutSuivant('lu', 'envoye')).toBe('lu');
    expect(statutSuivant('remis', 'lu')).toBe('lu');
  });
  it('un échec n\'écrase pas un message remis ou lu, mais remplace « envoyé »', () => {
    expect(statutSuivant('envoye', 'echec')).toBe('echec');
    expect(statutSuivant('remis', 'echec')).toBe('remis');
    expect(statutSuivant('echec', 'remis')).toBe('remis');
  });
  it('extrait identifiants de numéro et statuts connus, ignore le reste', () => {
    const r = extraireStatuts({ entry: [{ changes: [{ value: {
      metadata: { phone_number_id: '123456' },
      statuses: [
        { id: 'wamid.A', status: 'delivered' },
        { id: 'wamid.B', status: 'failed', errors: [{ code: 131026, title: 'Message undeliverable' }] },
        { id: 'wamid.C', status: 'deleted' },
        { status: 'read' },
      ],
    } }] }] });
    expect(r).toEqual({
      phone_number_ids: ['123456'],
      statuts: [
        { meta_message_id: 'wamid.A', statut: 'remis' },
        { meta_message_id: 'wamid.B', statut: 'echec', erreur: '131026 Message undeliverable' },
      ],
    });
  });
  it('charge inattendue → rien', () => {
    expect(extraireStatuts(null)).toEqual({ phone_number_ids: [], statuts: [] });
    expect(extraireStatuts({ entry: 'x' })).toEqual({ phone_number_ids: [], statuts: [] });
  });
});
