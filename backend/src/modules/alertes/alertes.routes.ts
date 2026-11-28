import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { captureError } from '../../config/sentry';
import { JwtPayload } from '../../utils/jwt';
import { logAction } from '../../utils/audit';
import { configDepuisEnv } from '../whatsapp/whatsapp.service';
import { AlertesError, enregistrerReglages, reglagesSchema } from './alertes.service';
import { alertesOuvertes, reglagesAlertes } from './envoi';
import { envoyerAbsences } from './alertes-absences';
import { envoyerRappels } from './alertes-paiements';

// Réglages des alertes WhatsApp de l'école (Accès des familles → Alertes). Administrateur et
// gestionnaire : les rappels de paiement relèvent de la gestion financière.
const pre = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.FINANCES_GESTION)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;

export async function alertesRoutes(fastify: FastifyInstance) {
  fastify.get('/reglages', pre, async (request) => ({
    ...(await reglagesAlertes(u(request).etablissement_id)),
    mode_whatsapp: configDepuisEnv().mode,
  }));

  fastify.put('/reglages', pre, async (request, reply) => {
    const p = reglagesSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: p.error.errors[0]?.message ?? 'Réglages invalides' });
    const { etablissement_id, id: acteur } = u(request);
    try {
      const { reglages, attestation } = await enregistrerReglages(etablissement_id, p.data, acteur);
      if (attestation) await logAction(etablissement_id, acteur, 'FAMILLE_REGLAGES', 'Etablissement', etablissement_id, { code: attestation === 'donnee' ? 'alertes_attestation' : 'alertes_attestation_retiree' });
      await logAction(etablissement_id, acteur, 'FAMILLE_REGLAGES', 'Etablissement', etablissement_id, { code: 'alertes', actif: reglages.actif });
      return { ...reglages, mode_whatsapp: configDepuisEnv().mode };
    } catch (e) {
      if (e instanceof AlertesError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });

  // « Envoyer maintenant » : même calcul et même journal que l'horloge (rien ne part deux fois).
  // L'envoi se poursuit en arrière-plan ; le suivi est dans l'onglet Messages WhatsApp.
  fastify.post('/envoyer', { ...pre, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ type: z.enum(['absences', 'rappel']) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Type d\'envoi invalide' });
    const { etablissement_id } = u(request);
    const r = await reglagesAlertes(etablissement_id);
    if (!alertesOuvertes(r)) return reply.status(409).send({ error: 'Les alertes ne sont pas activées pour l\'école.' });
    if (p.data.type === 'absences' && r.absences_mode === 'off') return reply.status(409).send({ error: 'Les alertes d\'absences sont désactivées.' });
    if (p.data.type === 'rappel' && !r.rappel_actif) return reply.status(409).send({ error: 'Les rappels de paiement sont désactivés.' });
    const maintenant = new Date();
    const envoi = p.data.type === 'absences' ? envoyerAbsences(etablissement_id, maintenant) : envoyerRappels(etablissement_id, maintenant);
    void envoi.catch(captureError);
    return reply.status(202).send({ lance: true });
  });
}
