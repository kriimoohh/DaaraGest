import { FastifyInstance } from 'fastify';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { tableauDeBordHandler } from './stats.controller';
import { demarrageEcole } from './demarrage';
import type { JwtPayload } from '../../utils/jwt';

export async function statsRoutes(fastify: FastifyInstance) {
  const direction = requireRole(...ROLE_GROUPS.DIRECTION);
  fastify.get('/tableau-de-bord', { preHandler: [authMiddleware, direction] }, tableauDeBordHandler);
  // Démarrage guidé d'une nouvelle école (étapes cochées d'après les données).
  fastify.get('/demarrage', { preHandler: [authMiddleware, direction] }, async (request) =>
    demarrageEcole((request.user as JwtPayload).etablissement_id));
}
