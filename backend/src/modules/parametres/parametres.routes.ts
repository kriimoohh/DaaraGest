import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { JwtPayload } from '../../utils/jwt';
import { HttpError } from '../../utils/errors';
import { listerModulesPourEcole, masquerModule } from '../modules-ecole/modules.service';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { getParametresHandler, updateEtablissementHandler, getConfigNotesHandler, updateConfigNotesHandler, getConfigNotificationsHandler, updateConfigNotificationsHandler, getPolitiqueSaisieNotesHandler } from './parametres.controller';

const adminOnly = requireRole(...ROLE_GROUPS.ADMIN_ONLY);

export async function parametresRoutes(fastify: FastifyInstance) {
  fastify.get('/',              { preHandler: [authMiddleware, adminOnly] }, getParametresHandler);
  fastify.put('/',              { preHandler: [authMiddleware, adminOnly] }, updateEtablissementHandler);
  fastify.get('/notes',         { preHandler: [authMiddleware, adminOnly] }, getConfigNotesHandler);
  fastify.put('/notes',         { preHandler: [authMiddleware, adminOnly] }, updateConfigNotesHandler);
  // Lecture seule de la politique de saisie : utilisée par les écrans Notes
  // pour adapter l'UI (verrouillage des cellules) sans exiger le rôle admin.
  fastify.get('/notes/politique', { preHandler: [authMiddleware] }, getPolitiqueSaisieNotesHandler);
  fastify.get('/notifications', { preHandler: [authMiddleware, adminOnly] }, getConfigNotificationsHandler);
  fastify.put('/notifications', { preHandler: [authMiddleware, adminOnly] }, updateConfigNotificationsHandler);

  // Modules : l'école masque ce qu'elle n'utilise pas (affichage seulement ; la plateforme décide de
  // ce qui est autorisé). Arbitrage 1 = B de l'administration plateforme.
  fastify.get('/modules', { preHandler: [authMiddleware, adminOnly] }, async (request: FastifyRequest) => {
    return listerModulesPourEcole((request.user as JwtPayload).etablissement_id);
  });

  fastify.put('/modules/:module', { preHandler: [authMiddleware, adminOnly] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const corps = z.object({ masque: z.boolean() }).safeParse(request.body);
    if (!corps.success) return reply.status(400).send({ error: 'Corps invalide' });
    const { id, etablissement_id } = request.user as JwtPayload;
    try {
      return reply.send(await masquerModule(etablissement_id, (request.params as { module: string }).module, corps.data.masque, id));
    } catch (err) {
      if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.message });
      throw err;
    }
  });
}
