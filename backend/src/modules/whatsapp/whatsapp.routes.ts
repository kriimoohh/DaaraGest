import { FastifyInstance, FastifyRequest } from 'fastify';
import { env } from '../../config/env';
import { captureError } from '../../config/sentry';
import { signatureValide, reponseVerification } from './webhook';
import { ConfigWhatsAppPlateforme, configDepuisEnv, extraireStatuts, appliquerStatuts, secretsWebhook } from './whatsapp.service';
import { appliquerStops, extraireStops } from '../alertes/alertes.service';

type RequeteBrute = FastifyRequest & { corpsBrut?: Buffer };

export interface OptionsRoutesWhatsApp { config?: () => ConfigWhatsAppPlateforme; verifyToken?: () => string | undefined }

// Webhook Meta (public, sans session). Monté sous /api/v1/whatsapp.
export async function whatsappRoutes(fastify: FastifyInstance, opts: OptionsRoutesWhatsApp = {}) {
  const config = opts.config ?? configDepuisEnv;
  const verifyToken = opts.verifyToken ?? (() => env.WHATSAPP_VERIFY_TOKEN);

  // La signature porte sur le corps BRUT : dans ce plugin seulement, on garde les octets reçus.
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    (req as RequeteBrute).corpsBrut = body as Buffer;
    try {
      done(null, JSON.parse((body as Buffer).toString('utf8') || '{}'));
    } catch {
      const err = new Error('JSON invalide') as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  fastify.get('/webhook', async (request, reply) => {
    const r = reponseVerification(request.query as Record<string, string | undefined>, verifyToken());
    if (!r.ok) return reply.status(403).send({ error: 'Vérification refusée' });
    return reply.type('text/plain').send(r.challenge);
  });

  fastify.post('/webhook', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (request, reply) => {
    const brut = (request as RequeteBrute).corpsBrut;
    if (!brut) return reply.status(400).send({ error: 'Corps attendu' });
    const cfg = config();
    const { phone_number_ids, statuts } = extraireStatuts(request.body);
    const secrets = await secretsWebhook(phone_number_ids, cfg);
    const entete = request.headers['x-hub-signature-256'];
    if (!signatureValide(brut, typeof entete === 'string' ? entete : undefined, secrets)) {
      return reply.status(401).send({ error: 'Signature invalide' });
    }
    try {
      await appliquerStatuts(statuts);
      // Réponse « STOP » d'un parent : toutes ses alertes sont coupées (lot B1).
      await appliquerStops(extraireStops(request.body));
    } catch (e) {
      captureError(e);
      // 500 : Meta réessaiera plus tard.
      return reply.status(500).send({ error: 'Traitement impossible' });
    }
    return reply.send({ ok: true });
  });
}
