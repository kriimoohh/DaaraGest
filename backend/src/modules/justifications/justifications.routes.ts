import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import { logAction } from '../../utils/audit';
import prisma from '../../config/database';
import { accepterDemande, compterEnAttente, declencherNotificationDecision, listerDemandes, photoDemande, refuserDemande } from './justifications.service';
import { JustificationError } from './regles';

// Vie scolaire : file des justifications d'absence envoyées par les familles (lot B2).
const pre = { preHandler: [authMiddleware, requireRole(...ROLE_GROUPS.SCOLARITE)] };
const u = (r: FastifyRequest) => r.user as JwtPayload;

function erreur(e: unknown, reply: FastifyReply) {
  if (e instanceof JustificationError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
}

async function journaliser(etablissement_id: string, acteur: string, id: string, code: 'acceptee' | 'refusee', fiches?: number) {
  const d = await prisma.justificationAbsence.findFirst({ where: { id, etablissement_id }, select: { eleve: { select: { prenom_fr: true, nom_fr: true, matricule: true } } } });
  await logAction(etablissement_id, acteur, 'JUSTIFICATION_ABSENCE', 'JustificationAbsence', id, {
    code, nom: d ? `${d.eleve.prenom_fr} ${d.eleve.nom_fr}` : undefined, matricule: d?.eleve.matricule, ...(fiches !== undefined ? { count: fiches } : {}),
  });
}

export async function justificationsRoutes(fastify: FastifyInstance) {
  fastify.get('/', pre, async (request) => {
    const { statut } = request.query as { statut?: string };
    return listerDemandes(u(request).etablissement_id, statut === 'traitees');
  });

  fastify.get('/compteur', pre, async (request) => ({ en_attente: await compterEnAttente(u(request).etablissement_id) }));

  fastify.get('/:id/photo', pre, async (request, reply) => {
    try {
      const p = await photoDemande(u(request).etablissement_id, (request.params as { id: string }).id);
      return reply.header('Content-Type', p.mime).header('Cache-Control', 'private, no-store').send(Buffer.from(p.donnees));
    } catch (e) { return erreur(e, reply); }
  });

  fastify.post('/:id/accepter', pre, async (request, reply) => {
    const { etablissement_id, id: acteur } = u(request);
    const id = (request.params as { id: string }).id;
    try {
      const r = await accepterDemande(etablissement_id, id, acteur);
      await journaliser(etablissement_id, acteur, id, 'acceptee', r.fiches);
      declencherNotificationDecision(etablissement_id, id);
      return r;
    } catch (e) { return erreur(e, reply); }
  });

  fastify.post('/:id/refuser', pre, async (request, reply) => {
    const p = z.object({ motif_refus: z.string().trim().min(1).max(500) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Indiquez le motif du refus : la famille le verra.' });
    const { etablissement_id, id: acteur } = u(request);
    const id = (request.params as { id: string }).id;
    try {
      await refuserDemande(etablissement_id, id, acteur, p.data.motif_refus);
      await journaliser(etablissement_id, acteur, id, 'refusee');
      declencherNotificationDecision(etablissement_id, id);
      return { ok: true };
    } catch (e) { return erreur(e, reply); }
  });
}
