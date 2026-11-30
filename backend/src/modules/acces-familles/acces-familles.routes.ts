import { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import prisma from '../../config/database';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { ROLE_GROUPS } from '../../config/roles';
import { JwtPayload } from '../../utils/jwt';
import { logAction } from '../../utils/audit';
import { masquerTelephone } from '../../utils/telephone';
import { listerElevesInjoignables, listerComptesFamille, historiqueNotifications } from './acces-familles.service';
import { AccesFamilleError, creerCodeSecretariat, revoquerSession, invaliderEtatSessionFamille } from '../famille/famille.service';
import { FichesError, genererFichesPdf } from './fiches';

// Même groupe de droits que la gestion du portail parent.
const gestion = requireRole(...ROLE_GROUPS.GESTION);
const pre = { preHandler: [authMiddleware, gestion] };
const u = (r: FastifyRequest) => r.user as JwtPayload;

export async function accesFamillesRoutes(fastify: FastifyInstance) {
  fastify.get('/eleves-injoignables', pre, async (request) => listerElevesInjoignables(u(request).etablissement_id));

  fastify.get('/comptes', pre, async (request) => listerComptesFamille(u(request).etablissement_id));

  fastify.get('/notifications', pre, async (request) => {
    const { limite } = request.query as { limite?: string };
    return historiqueNotifications(u(request).etablissement_id, limite ? Number(limite) || 100 : 100);
  });

  // Code de connexion donné de vive voix (parent sans WhatsApp, panne). Affiché une seule fois.
  fastify.post('/code', { ...pre, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ telephone: z.string().trim().min(6).max(30) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Numéro de téléphone requis' });
    const { etablissement_id, id } = u(request);
    try {
      const r = await creerCodeSecretariat(etablissement_id, p.data.telephone, id);
      // Jamais le numéro complet dans le journal (ni le code).
      await logAction(etablissement_id, id, 'FAMILLE_CODE', 'CompteFamille', masquerTelephone(r.telephone), { telephone: masquerTelephone(r.telephone), count: r.enfants.length });
      return reply.status(201).send(r);
    } catch (e) {
      if (e instanceof AccesFamilleError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });

  // Couper / rétablir l'accès d'un numéro (couper ferme aussi tous ses appareils).
  fastify.patch('/comptes/:id', pre, async (request, reply) => {
    const p = z.object({ actif: z.boolean() }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Champ « actif » requis' });
    const { etablissement_id, id: acteur } = u(request);
    const compteId = (request.params as { id: string }).id;
    const compte = await prisma.compteFamille.findFirst({ where: { id: compteId, etablissement_id } });
    if (!compte) return reply.status(404).send({ error: 'Compte introuvable' });
    await prisma.compteFamille.update({ where: { id: compte.id }, data: { actif: p.data.actif } });
    if (!p.data.actif) {
      await prisma.sessionFamille.updateMany({ where: { compte_famille_id: compte.id, revoked_at: null }, data: { revoked_at: new Date() } });
    }
    invaliderEtatSessionFamille();
    await logAction(etablissement_id, acteur, 'FAMILLE_ACCES', 'CompteFamille', compte.id, { telephone: masquerTelephone(compte.telephone), code: p.data.actif ? 'reactive' : 'desactive' });
    return reply.send({ ok: true });
  });

  fastify.delete('/sessions/:id', pre, async (request, reply) => {
    const { etablissement_id, id: acteur } = u(request);
    const sessionId = (request.params as { id: string }).id;
    const s = await prisma.sessionFamille.findFirst({ where: { id: sessionId, etablissement_id }, select: { compte: { select: { telephone: true } } } });
    if (!s || !(await revoquerSession(etablissement_id, sessionId))) return reply.status(404).send({ error: 'Appareil introuvable' });
    await logAction(etablissement_id, acteur, 'FAMILLE_ACCES', 'CompteFamille', sessionId, { telephone: masquerTelephone(s.compte.telephone), code: 'appareil' });
    return reply.send({ ok: true });
  });

  // ─── Réglages : anciens liens par enfant ──────────────────────────────────
  fastify.get('/reglages', pre, async (request) => {
    const c = await prisma.configNotes.findUnique({ where: { etablissement_id: u(request).etablissement_id }, select: { portail_liens_eleve_actifs: true } });
    return { portail_liens_eleve_actifs: c?.portail_liens_eleve_actifs ?? true };
  });

  fastify.put('/reglages', pre, async (request, reply) => {
    const p = z.object({ portail_liens_eleve_actifs: z.boolean() }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Champ « portail_liens_eleve_actifs » requis' });
    const { etablissement_id, id: acteur } = u(request);
    const actifs = p.data.portail_liens_eleve_actifs;
    await prisma.configNotes.upsert({
      where: { etablissement_id },
      create: { etablissement_id, portail_liens_eleve_actifs: actifs },
      update: { portail_liens_eleve_actifs: actifs },
    });
    await logAction(etablissement_id, acteur, 'FAMILLE_REGLAGES', 'Etablissement', etablissement_id, { code: actifs ? 'liens_actifs' : 'liens_inactifs' });
    return { portail_liens_eleve_actifs: actifs };
  });

  // ─── Fiches de connexion avec QR code (PDF) ───────────────────────────────
  fastify.post('/fiches', { ...pre, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ classe_id: z.string().trim().min(1).max(64).optional() }).safeParse(request.body ?? {});
    if (!p.success) return reply.status(400).send({ error: 'Classe invalide' });
    try {
      const { etablissement_id, id: acteur } = u(request);
      const r = await genererFichesPdf(etablissement_id, p.data.classe_id, acteur, request.headers.origin);
      await logAction(etablissement_id, acteur, 'FAMILLE_CODE', 'CompteFamille', 'fiches', { count: r.nb_fiches, code: 'fiches' });
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', 'attachment; filename="fiches_espace_famille.pdf"')
        .header('X-Fiches', String(r.nb_fiches))
        .header('X-Sans-Numero', String(r.nb_sans_numero))
        .send(r.pdf);
    } catch (e) {
      if (e instanceof FichesError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });
}
