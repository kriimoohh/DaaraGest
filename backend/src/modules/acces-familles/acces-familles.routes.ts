import { FastifyInstance, FastifyRequest } from 'fastify';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import { listerElevesInjoignables } from './acces-familles.service';

// Même groupe de droits que la gestion du portail parent.
const gestion = requireRole(...ROLE_GROUPS.GESTION);

export async function accesFamillesRoutes(fastify: FastifyInstance) {
  fastify.get('/eleves-injoignables', { preHandler: [authMiddleware, gestion] }, async (request: FastifyRequest) => {
    const { etablissement_id } = request.user as JwtPayload;
    return listerElevesInjoignables(etablissement_id);
  });
}
