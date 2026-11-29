import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import { CarnetError, OBJET_MAX, TEXTE_MAX, compterNonLus, creerMotsEcole, lireMotEcole, listerMots, repondreEcole } from './carnet.service';

// Carnet de correspondance, côté école : la vie scolaire seulement (groupe SCOLARITE).
const pre = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.SCOLARITE)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;

export function erreurCarnet(e: unknown, reply: FastifyReply) {
  if (e instanceof CarnetError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
}

export async function carnetRoutes(fastify: FastifyInstance) {
  fastify.get('/', pre, async (request) => {
    const q = request.query as { filtre?: string; classe_id?: string };
    const filtre = q.filtre === 'non_lus' || q.filtre === 'a_signer' ? q.filtre : 'tous';
    return listerMots(u(request).etablissement_id, { filtre, classe_id: q.classe_id || undefined });
  });

  fastify.get('/compteur', pre, async (request) => ({ non_lus: await compterNonLus(u(request).etablissement_id) }));

  fastify.get('/:id', pre, async (request, reply) => {
    try { return await lireMotEcole(u(request).etablissement_id, (request.params as { id: string }).id); }
    catch (e) { return erreurCarnet(e, reply); }
  });

  fastify.post('/', { ...pre, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({
      eleve_ids: z.array(z.string().min(1).max(64)).max(500).optional(),
      classe_id: z.string().min(1).max(64).optional(),
      objet: z.string().trim().min(1).max(OBJET_MAX),
      texte: z.string().trim().min(1).max(TEXTE_MAX),
      signature_requise: z.boolean().default(false),
    }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Choisissez un élève ou une classe, un objet et un message.' });
    const { etablissement_id, id: acteur } = u(request);
    try { return reply.status(201).send(await creerMotsEcole(etablissement_id, acteur, p.data)); }
    catch (e) { return erreurCarnet(e, reply); }
  });

  fastify.post('/:id/messages', { ...pre, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ texte: z.string().trim().min(1).max(TEXTE_MAX) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Le message est vide.' });
    const { etablissement_id, id: acteur } = u(request);
    try { return reply.status(201).send(await repondreEcole(etablissement_id, acteur, (request.params as { id: string }).id, p.data.texte)); }
    catch (e) { return erreurCarnet(e, reply); }
  });
}
