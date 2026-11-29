import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS, ROLES } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import {
  MessagerieFamilleError, TEXTE_MAX, compterNonLuesEcole, lireConversationEcole, listerConversationsEcole,
  nouvelleConversationEcoleSchema, ouvrirConversationEcole, repondreEcole,
} from './messagerie-familles.service';

// Messagerie avec les familles, côté école : la vie scolaire (conversations « vie scolaire ») et
// les professeurs (leurs conversations seulement, vérifié dans le service).
const pre = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.SCOLARITE, ROLES.PROFESSEUR)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;
const erreur = (e: unknown, reply: FastifyReply) => {
  if (e instanceof MessagerieFamilleError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
};

export async function messagerieFamillesRoutes(fastify: FastifyInstance) {
  fastify.get('/', pre, async (request) => {
    const { filtre } = request.query as { filtre?: string };
    return listerConversationsEcole(u(request).etablissement_id, u(request), filtre === 'non_lues' ? 'non_lues' : 'toutes');
  });

  fastify.get('/non-lues', pre, async (request) => ({ count: await compterNonLuesEcole(u(request).etablissement_id, u(request)) }));

  fastify.post('/', { ...pre, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = nouvelleConversationEcoleSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Élève, sujet et message requis.' });
    try { return reply.status(201).send(await ouvrirConversationEcole(u(request).etablissement_id, u(request), p.data)); }
    catch (e) { return erreur(e, reply); }
  });

  fastify.get('/:id', pre, async (request, reply) => {
    try { return await lireConversationEcole(u(request).etablissement_id, u(request), (request.params as { id: string }).id); }
    catch (e) { return erreur(e, reply); }
  });

  fastify.post('/:id/messages', { ...pre, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ texte: z.string().trim().min(1).max(TEXTE_MAX) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Le message est vide.' });
    try { return reply.status(201).send(await repondreEcole(u(request).etablissement_id, u(request), (request.params as { id: string }).id, p.data.texte)); }
    catch (e) { return erreur(e, reply); }
  });
}
