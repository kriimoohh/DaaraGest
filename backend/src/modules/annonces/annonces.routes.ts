import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import { AnnonceError, annonceSchema, detailAnnonce, listerAnnonces, publierAnnonce, supprimerAnnonce } from './annonces.service';

// Annonces aux familles, côté école : direction / vie scolaire (toute l'école) et professeurs
// (leurs classes seulement, vérifié dans le service).
const pre = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.ACADEMIQUE)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;
const erreur = (e: unknown, reply: FastifyReply) => {
  if (e instanceof AnnonceError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
};

export async function annoncesRoutes(fastify: FastifyInstance) {
  fastify.get('/', pre, async (request) => listerAnnonces(u(request).etablissement_id, u(request)));

  fastify.post('/', { ...pre, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = annonceSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Titre, texte et destinataires requis (sondage : une question et au moins deux choix).' });
    try { return reply.status(201).send(await publierAnnonce(u(request).etablissement_id, u(request), p.data)); }
    catch (e) { return erreur(e, reply); }
  });

  fastify.get('/:id', pre, async (request, reply) => {
    try { return await detailAnnonce(u(request).etablissement_id, u(request), (request.params as { id: string }).id); }
    catch (e) { return erreur(e, reply); }
  });

  fastify.delete('/:id', pre, async (request, reply) => {
    try { await supprimerAnnonce(u(request).etablissement_id, u(request), (request.params as { id: string }).id); return { ok: true }; }
    catch (e) { return erreur(e, reply); }
  });
}
