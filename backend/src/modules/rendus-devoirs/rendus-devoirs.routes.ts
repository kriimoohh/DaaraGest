import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import { RenduError, commentaireSchema, commenter, compterAVoir, devoirsAvecRendus, photoEcole, rendusDuDevoir } from './rendus-devoirs.service';

// Devoirs rendus, côté école (cahier de texte) : direction et professeurs (périmètre vérifié dans le service).
const pre = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.ACADEMIQUE)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;
const erreur = (e: unknown, reply: FastifyReply) => {
  if (e instanceof RenduError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
};

export async function rendusDevoirsRoutes(fastify: FastifyInstance) {
  fastify.get('/', pre, async (request) => devoirsAvecRendus(u(request).etablissement_id, u(request)));

  fastify.get('/a-voir', pre, async (request) => ({ count: await compterAVoir(u(request).etablissement_id, u(request)) }));

  fastify.get('/devoirs/:devoir_id', pre, async (request, reply) => {
    try { return await rendusDuDevoir(u(request).etablissement_id, u(request), (request.params as { devoir_id: string }).devoir_id); }
    catch (e) { return erreur(e, reply); }
  });

  fastify.get('/:rendu_id/photos/:ordre', { ...pre, config: { rateLimit: { max: 300, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { rendu_id, ordre } = request.params as { rendu_id: string; ordre: string };
    try {
      const p = await photoEcole(u(request).etablissement_id, u(request), rendu_id, Number(ordre) || 0);
      return reply.header('Content-Type', p.mime).header('Cache-Control', 'private, no-store').send(Buffer.from(p.donnees));
    } catch (e) { return erreur(e, reply); }
  });

  fastify.post('/:rendu_id/commentaire', { ...pre, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = commentaireSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Écrivez un commentaire (1000 caractères au plus).' });
    try { return await commenter(u(request).etablissement_id, u(request), (request.params as { rendu_id: string }).rendu_id, p.data.commentaire); }
    catch (e) { return erreur(e, reply); }
  });
}
