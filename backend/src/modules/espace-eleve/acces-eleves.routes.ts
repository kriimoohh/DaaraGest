import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import { logAction } from '../../utils/audit';
import { EspaceEleveError, activer, elevesDeLaClasse, genererComptesClasse, niveaux, ouvrirNiveaux, reinitialiser } from './espace-eleve.service';
import { pdfFichesEleves } from './fiches-eleves';

// Espace élève, côté école : niveaux ouverts (direction / gestion), comptes et fiches (vie scolaire).
const scolarite = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.SCOLARITE)] };
const gestion = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.GESTION)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;
const erreur = (e: unknown, reply: FastifyReply) => {
  if (e instanceof EspaceEleveError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
};
const pdf = (reply: FastifyReply, buffer: Buffer, nom: string) =>
  reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `attachment; filename="${nom}"`).header('Cache-Control', 'no-store').send(buffer);

export async function accesElevesRoutes(fastify: FastifyInstance) {
  fastify.get('/niveaux', scolarite, async (request) => niveaux(u(request).etablissement_id));

  fastify.put('/niveaux', gestion, async (request, reply) => {
    const p = z.object({ niveau_ids: z.array(z.string().min(1).max(64)).max(100) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Liste de niveaux invalide.' });
    const r = await ouvrirNiveaux(u(request).etablissement_id, p.data.niveau_ids);
    await logAction(u(request).etablissement_id, u(request).id, 'ESPACE_ELEVE', 'Etablissement', u(request).etablissement_id, { count: r.filter(n => n.espace_eleve).length });
    return r;
  });

  fastify.get('/classes/:classe_id', scolarite, async (request, reply) => {
    try { return await elevesDeLaClasse(u(request).etablissement_id, (request.params as { classe_id: string }).classe_id); }
    catch (e) { return erreur(e, reply); }
  });

  // Fiches d'une classe : comptes manquants (défaut) ou toute la classe (`tous`, réinitialise).
  fastify.post('/fiches', { ...scolarite, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ classe_id: z.string().min(1).max(64), tous: z.boolean().default(false) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Classe requise.' });
    const etab = u(request).etablissement_id;
    try {
      const { classe, identifiants } = await genererComptesClasse(etab, p.data.classe_id, p.data.tous);
      if (identifiants.length === 0) return reply.status(409).send({ error: 'Tous les élèves de cette classe ont déjà un compte. Cochez « toute la classe » pour réimprimer.' });
      await logAction(etab, u(request).id, 'ESPACE_ELEVE', 'Classe', p.data.classe_id, { classe_id: p.data.classe_id, count: identifiants.length, tous: p.data.tous });
      return pdf(reply.header('X-Fiches', String(identifiants.length)), await pdfFichesEleves(etab, identifiants, request.headers.origin), `fiches-eleves-${classe.replace(/[^\w-]+/g, '_')}.pdf`);
    } catch (e) { return erreur(e, reply); }
  });

  fastify.post('/eleves/:eleve_id/reinitialiser', { ...scolarite, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const etab = u(request).etablissement_id;
    try {
      const id = await reinitialiser(etab, (request.params as { eleve_id: string }).eleve_id);
      await logAction(etab, u(request).id, 'ESPACE_ELEVE', 'CompteEleve', id.eleve_id, { code: 'reinitialise', nom: `${id.prenom_fr} ${id.nom_fr}`, matricule: id.matricule });
      return pdf(reply, await pdfFichesEleves(etab, [id], request.headers.origin), `fiche-eleve-${id.matricule.replace(/[^\w-]+/g, '_')}.pdf`);
    } catch (e) { return erreur(e, reply); }
  });

  fastify.patch('/eleves/:eleve_id', scolarite, async (request, reply) => {
    const p = z.object({ actif: z.boolean() }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Valeur invalide.' });
    const etab = u(request).etablissement_id;
    const eleve_id = (request.params as { eleve_id: string }).eleve_id;
    try {
      const e = await activer(etab, eleve_id, p.data.actif);
      await logAction(etab, u(request).id, 'ESPACE_ELEVE', 'CompteEleve', eleve_id, { code: p.data.actif ? 'reactive' : 'desactive', nom: `${e.prenom_fr} ${e.nom_fr}`, matricule: e.matricule });
      return { ok: true };
    } catch (e) { return erreur(e, reply); }
  });
}
