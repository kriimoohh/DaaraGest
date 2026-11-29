import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS, ROLES } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import {
  FiltreRdv, RendezVousError, annulerEcole, compterATraiter, confirmationSchema, confirmer, convocationSchema, convoquer,
  listerRendezVous, marquerHonore, messageSchema, refusSchema, refuser,
} from './rendez-vous.service';

// Rendez-vous côté école : la vie scolaire (tous) et les professeurs (les leurs, vérifié dans le service).
const pre = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.SCOLARITE, ROLES.PROFESSEUR)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;
const id = (r: FastifyRequest) => (r.params as { id: string }).id;
const erreur = (e: unknown, reply: FastifyReply) => {
  if (e instanceof RendezVousError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
};
const FILTRES: FiltreRdv[] = ['a_traiter', 'a_venir', 'passes', 'tous'];

export async function rendezVousRoutes(fastify: FastifyInstance) {
  fastify.get('/', pre, async (request) => {
    const { filtre } = request.query as { filtre?: FiltreRdv };
    return listerRendezVous(u(request).etablissement_id, u(request), filtre && FILTRES.includes(filtre) ? filtre : 'a_traiter');
  });

  fastify.get('/a-traiter', pre, async (request) => ({ count: await compterATraiter(u(request).etablissement_id, u(request)) }));

  fastify.post('/', { ...pre, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = convocationSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Élève, motif, date, heure et lieu requis.' });
    try { return reply.status(201).send(await convoquer(u(request).etablissement_id, u(request), p.data)); } catch (e) { return erreur(e, reply); }
  });

  fastify.post('/:id/confirmer', pre, async (request, reply) => {
    const p = confirmationSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Date, heure et lieu requis.' });
    try { return await confirmer(u(request).etablissement_id, u(request), id(request), p.data); } catch (e) { return erreur(e, reply); }
  });

  fastify.post('/:id/refuser', pre, async (request, reply) => {
    const p = refusSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Indiquez un message pour la famille.' });
    try { return await refuser(u(request).etablissement_id, u(request), id(request), p.data.message); } catch (e) { return erreur(e, reply); }
  });

  fastify.post('/:id/annuler', pre, async (request, reply) => {
    const p = messageSchema.safeParse(request.body ?? {});
    if (!p.success) return reply.status(400).send({ error: 'Message trop long.' });
    try { return await annulerEcole(u(request).etablissement_id, u(request), id(request), p.data.message); } catch (e) { return erreur(e, reply); }
  });

  fastify.post('/:id/honore', pre, async (request, reply) => {
    try { return await marquerHonore(u(request).etablissement_id, u(request), id(request)); } catch (e) { return erreur(e, reply); }
  });
}
