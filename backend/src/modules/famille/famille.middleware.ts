import { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { definirTenant } from '../../config/database';
import { etatSessionFamille } from './famille.service';
import { refuserSiModuleInactif } from '../modules-ecole/modules.service';

export const COOKIE_ACCES_FAMILLE = 'daaragest_famille';
export const COOKIE_REFRESH_FAMILLE = 'daaragest_famille_refresh';

// Jeton d'accès de l'espace famille. `typ: 'famille'` le distingue d'un jeton du personnel : chacun
// est refusé par le middleware de l'autre (voir authMiddleware).
export const jetonFamilleSchema = z.object({
  typ: z.literal('famille'),
  cf: z.string().min(1),    // CompteFamille.id
  etab: z.string().min(1),  // établissement
  tel: z.string().min(1),   // numéro E.164 du compte
  sid: z.string().min(1),   // SessionFamille.id (révocable)
});
export type JetonFamille = z.infer<typeof jetonFamilleSchema>;

declare module 'fastify' {
  interface FastifyRequest { famille?: JetonFamille }
}

export async function familleMiddleware(request: FastifyRequest, reply: FastifyReply) {
  const entete = request.headers.authorization ?? '';
  const jeton = request.cookies?.[COOKIE_ACCES_FAMILLE] || (entete.startsWith('Bearer ') ? entete.slice(7) : '');
  if (!jeton) return reply.status(401).send({ error: 'Non connecté' });
  let brut: unknown;
  try {
    brut = request.server.jwt.verify(jeton);
  } catch {
    return reply.status(401).send({ error: 'Session expirée' });
  }
  const parsed = jetonFamilleSchema.safeParse(brut);
  if (!parsed.success) return reply.status(401).send({ error: 'Non connecté' });
  const etat = await etatSessionFamille(parsed.data.sid);
  if (!etat.valide) return reply.status(401).send({ error: 'Session expirée' });
  definirTenant(parsed.data.etab);
  request.famille = parsed.data;
  // Espace famille ou sous-module coupé pour cette école : 403 MODULE_INACTIF.
  if (await refuserSiModuleInactif(request, reply, parsed.data.etab)) return reply;
}
