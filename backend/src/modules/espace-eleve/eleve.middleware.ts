import { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { definirTenant } from '../../config/database';
import { etatSessionEleve } from './espace-eleve.service';
import { refuserSiModuleInactif } from '../modules-ecole/modules.service';

export const COOKIE_ACCES_ELEVE = 'daaragest_eleve';
export const COOKIE_REFRESH_ELEVE = 'daaragest_eleve_refresh';

// Jeton de l'espace élève. `typ: 'eleve'` : refusé par les routes du personnel (authMiddleware) et
// par celles de la famille (le schéma famille exige `typ: 'famille'`).
export const jetonEleveSchema = z.object({
  typ: z.literal('eleve'),
  ce: z.string().min(1),     // CompteEleve.id
  eleve: z.string().min(1),  // Eleve.id
  etab: z.string().min(1),
  sid: z.string().min(1),    // SessionEleve.id
});
export type JetonEleve = z.infer<typeof jetonEleveSchema>;

declare module 'fastify' {
  interface FastifyRequest { eleveConnecte?: JetonEleve }
}

// `permettreMdpProvisoire` : routes accessibles avant d'avoir choisi son mot de passe (profil, changement).
export function eleveMiddleware(permettreMdpProvisoire = false) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const jeton = request.cookies?.[COOKIE_ACCES_ELEVE] ?? '';
    if (!jeton) return reply.status(401).send({ error: 'Non connecté' });
    let brut: unknown;
    try { brut = request.server.jwt.verify(jeton); } catch { return reply.status(401).send({ error: 'Session expirée' }); }
    const parsed = jetonEleveSchema.safeParse(brut);
    if (!parsed.success) return reply.status(401).send({ error: 'Non connecté' });
    const etat = await etatSessionEleve(parsed.data.sid);
    if (!etat.valide) return reply.status(401).send({ error: 'Session expirée' });
    if (etat.doit_changer && !permettreMdpProvisoire) return reply.status(403).send({ error: 'Choisissez d\'abord votre mot de passe.', code: 'MDP_A_CHANGER' });
    definirTenant(parsed.data.etab);
    request.eleveConnecte = parsed.data;
    // Espace élève ou module partagé coupé pour cette école : 403 MODULE_INACTIF.
    if (await refuserSiModuleInactif(request, reply, parsed.data.etab)) return reply;
  };
}
