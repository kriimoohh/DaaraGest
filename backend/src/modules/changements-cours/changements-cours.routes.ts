import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import { ChangementCoursError, changementSchema, changementsAVenir, coursDuJour, enregistrerChangement, retablir } from './changements-cours.service';

// Changements de cours : saisis par la vie scolaire et la direction (groupe SCOLARITE).
const pre = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.SCOLARITE)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;
const erreur = (e: unknown, reply: FastifyReply) => {
  if (e instanceof ChangementCoursError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
};

export async function changementsCoursRoutes(fastify: FastifyInstance) {
  // ?classe_id=…&date=AAAA-MM-JJ : les cours de ce jour, avec leur changement éventuel.
  fastify.get('/jour', pre, async (request, reply) => {
    const { classe_id, date } = request.query as { classe_id?: string; date?: string };
    if (!classe_id || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return reply.status(400).send({ error: 'Classe et date requises.' });
    try { return await coursDuJour(u(request).etablissement_id, classe_id, date); } catch (e) { return erreur(e, reply); }
  });

  fastify.get('/', pre, async (request) => {
    const { classe_id } = request.query as { classe_id?: string };
    return changementsAVenir(u(request).etablissement_id, classe_id || undefined);
  });

  fastify.post('/', { ...pre, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = changementSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Cours, date et type de changement requis.' });
    try { return reply.status(201).send(await enregistrerChangement(u(request).etablissement_id, u(request).id, p.data)); } catch (e) { return erreur(e, reply); }
  });

  fastify.delete('/:id', pre, async (request, reply) => {
    try { return await retablir(u(request).etablissement_id, (request.params as { id: string }).id); } catch (e) { return erreur(e, reply); }
  });
}
