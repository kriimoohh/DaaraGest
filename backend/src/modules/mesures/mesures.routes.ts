import { FastifyInstance, FastifyRequest } from 'fastify';
import prisma from '../../config/database';
import { authMiddleware } from '../../middlewares/auth.middleware';
import type { JwtPayload } from '../../utils/jwt';
import { z } from 'zod';
import { jwtPayloadSchema } from '../../utils/jwt';
import { collecteur, normaliserPage, PAGES_MAX, NB_PAGE_MAX } from '../../utils/mesures';
import { COOKIE_ACCES_FAMILLE, jetonFamilleSchema } from '../famille/famille.middleware';
import { COOKIE_ACCES_ELEVE, jetonEleveSchema } from '../espace-eleve/eleve.middleware';

// Pages ouvertes dans l'interface, cumulées par le front et envoyées par lots (toutes les 60 s et à la
// fermeture de l'onglet). Le corps arrive en text/plain (pas de requête préalable CORS, envoi possible
// pendant la fermeture de la page) ou en JSON.
//
// Identification : signature du jeton seulement (pas de vérification de session en base). Une page
// comptée pendant les quelques minutes de validité d'un jeton révoqué est sans conséquence ; un appel
// sans jeton valide compte comme `anonyme`, sans école. Réponse 204 dans tous les cas utiles.

const corpsSchema = z.object({
  pages: z.array(z.object({ page: z.string().max(200), nb: z.number().int().min(1).max(NB_PAGE_MAX) })).max(PAGES_MAX),
});

function qui(request: FastifyRequest): { etablissement_id: string; profil: string } {
  const verifier = (jeton: string | undefined): unknown => {
    if (!jeton) return null;
    try { return request.server.jwt.verify(jeton); } catch { return null; }
  };
  const famille = jetonFamilleSchema.safeParse(verifier(request.cookies?.[COOKIE_ACCES_FAMILLE]));
  if (famille.success) return { etablissement_id: famille.data.etab, profil: 'famille' };
  const eleve = jetonEleveSchema.safeParse(verifier(request.cookies?.[COOKIE_ACCES_ELEVE]));
  if (eleve.success) return { etablissement_id: eleve.data.etab, profil: 'eleve' };
  const brut = verifier(request.cookies?.daaragest_token) as { typ?: unknown } | null;
  const perso = jwtPayloadSchema.safeParse(brut);
  if (perso.success && !brut?.typ) return { etablissement_id: perso.data.etablissement_id, profil: perso.data.role };
  return { etablissement_id: '', profil: 'anonyme' };
}

export async function mesuresRoutes(fastify: FastifyInstance) {
  fastify.post('/pages', async (request, reply) => {
    let corps: unknown = request.body;
    if (typeof corps === 'string') {
      try { corps = JSON.parse(corps); } catch { return reply.status(400).send({ error: 'Corps invalide' }); }
    }
    const parsed = corpsSchema.safeParse(corps);
    if (!parsed.success) return reply.status(400).send({ error: 'Corps invalide' });
    const pages: { page: string; nb: number }[] = [];
    for (const p of parsed.data.pages) {
      const page = normaliserPage(p.page);
      if (page) pages.push({ page, nb: p.nb });
    }
    if (pages.length) {
      const { etablissement_id, profil } = qui(request);
      collecteur.enregistrerPages(etablissement_id, profil, pages);
    }
    return reply.status(204).send();
  });

  // Raccourcis du menu (phase 4) : pages les plus ouvertes par le RÔLE de l'utilisateur dans SON école
  // sur 30 jours (UsagePage, agrégé : jamais par personne). Rien tant que l'usage est trop faible.
  fastify.get('/raccourcis', { preHandler: [authMiddleware] }, async (request) => {
    const { etablissement_id, role } = request.user as JwtPayload;
    const lignes = await prisma.$queryRaw<{ page: string; nb: number }[]>`
      SELECT "page", SUM("nb")::int AS nb FROM "UsagePage"
      WHERE "etablissement_id" = ${etablissement_id} AND "profil" = ${role}
        AND "jour" > CURRENT_DATE - 30 AND "page" NOT IN ('/', '/dashboard', '/login')
      GROUP BY 1 ORDER BY 2 DESC LIMIT 12`;
    const total = lignes.reduce((a, l) => a + l.nb, 0);
    return { pages: total >= SEUIL_RACCOURCIS ? lignes.map(l => l.page) : [] };
  });
}

/** Ouvertures cumulées (rôle × école, 30 jours) en dessous desquelles on ne propose pas de raccourcis. */
export const SEUIL_RACCOURCIS = 30;

