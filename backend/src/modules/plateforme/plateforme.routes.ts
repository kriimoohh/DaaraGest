import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireSuperAdmin } from '../../middlewares/superAdmin.middleware';
import { JwtPayload } from '../../utils/jwt';
import { HttpError } from '../../utils/errors';
import { creerEtablissementSchema, modifierEtablissementSchema } from './plateforme.schema';
import { listerEtablissements, creerEtablissement, modifierEtablissement, listerAdmins, reinitialiserAdmin, journalPlateforme } from './plateforme.service';
import { horsIsolation } from '../../config/database';
import { z } from 'zod';
import { listerModulesEcole, autoriserModule } from '../modules-ecole/modules.service';
import { apercu, fonctionnalites, performance, capacite, ficheEcole, PERIODES, CATEGORIES, type Periode } from './mesures.service';

// Période (jours) et catégorie de profil des tableaux de bord de mesures.
const filtresMesures = z.object({
  jours: z.coerce.number().refine((v): v is Periode => (PERIODES as readonly number[]).includes(v)).default(30),
  categorie: z.enum(CATEGORIES).optional(),
});

function envoyer(reply: FastifyReply, err: unknown) {
  if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.message });
  throw err;
}

// Administration de la PLATEFORME (multi-établissement) : réservée aux super-admins. Les services
// lisent et écrivent dans PLUSIEURS établissements : ils s'exécutent hors isolation RLS.
export async function plateformeRoutes(fastify: FastifyInstance) {
  const garde = { preHandler: [authMiddleware, requireSuperAdmin] };

  fastify.get('/etablissements', garde, async (_req, reply) => reply.send(await horsIsolation(() => listerEtablissements())));

  fastify.post('/etablissements', garde, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = creerEtablissementSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.errors[0].message });
    const { id, etablissement_id } = request.user as JwtPayload;
    try {
      return reply.status(201).send(await horsIsolation(() => creerEtablissement(parsed.data, { id, etablissement_id })));
    } catch (err) { return envoyer(reply, err); }
  });

  fastify.patch('/etablissements/:id', garde, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = modifierEtablissementSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.errors[0].message });
    const { id, etablissement_id } = request.user as JwtPayload;
    try {
      return reply.send(await horsIsolation(() => modifierEtablissement((request.params as { id: string }).id, parsed.data, { id, etablissement_id })));
    } catch (err) { return envoyer(reply, err); }
  });

  fastify.get('/etablissements/:id/admins', garde, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      return reply.send(await horsIsolation(() => listerAdmins((request.params as { id: string }).id)));
    } catch (err) { return envoyer(reply, err); }
  });

  fastify.post('/etablissements/:id/admins/:uid/reinitialiser', garde, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id: etab, uid } = request.params as { id: string; uid: string };
    const { id, etablissement_id } = request.user as JwtPayload;
    try {
      return reply.send(await horsIsolation(() => reinitialiserAdmin(etab, uid, { id, etablissement_id })));
    } catch (err) { return envoyer(reply, err); }
  });

  fastify.get('/journal', garde, async (request: FastifyRequest, reply: FastifyReply) => {
    const { etablissement_id } = request.user as JwtPayload;
    return reply.send(await horsIsolation(() => journalPlateforme(etablissement_id)));
  });

  // ─── Modules par école (phase 3) ───────────────────────────────────────────
  fastify.get('/etablissements/:id/modules', garde, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      return reply.send(await horsIsolation(() => listerModulesEcole((request.params as { id: string }).id)));
    } catch (err) { return envoyer(reply, err); }
  });

  fastify.put('/etablissements/:id/modules/:module', garde, async (request: FastifyRequest, reply: FastifyReply) => {
    const corps = z.object({ autorise: z.boolean() }).safeParse(request.body);
    if (!corps.success) return reply.status(400).send({ error: 'Corps invalide' });
    const { id: etab, module } = request.params as { id: string; module: string };
    const { id, etablissement_id } = request.user as JwtPayload;
    try {
      return reply.send(await horsIsolation(() => autoriserModule(etab, module, corps.data.autorise, { id, etablissement_id })));
    } catch (err) { return envoyer(reply, err); }
  });

  // ─── Mesures d'usage (tableau de bord) ─────────────────────────────────────
  fastify.get('/mesures/apercu', garde, async (request, reply) => {
    const f = filtresMesures.safeParse(request.query);
    if (!f.success) return reply.status(400).send({ error: 'Période invalide' });
    return reply.send(await horsIsolation(() => apercu(f.data.jours as Periode)));
  });

  fastify.get('/mesures/fonctionnalites', garde, async (request, reply) => {
    const f = filtresMesures.safeParse(request.query);
    if (!f.success) return reply.status(400).send({ error: 'Filtres invalides' });
    return reply.send(await horsIsolation(() => fonctionnalites(f.data.jours as Periode, f.data.categorie)));
  });

  fastify.get('/mesures/performance', garde, async (request, reply) => {
    const f = filtresMesures.safeParse(request.query);
    if (!f.success) return reply.status(400).send({ error: 'Période invalide' });
    return reply.send(await horsIsolation(() => performance(f.data.jours as Periode)));
  });

  fastify.get('/mesures/capacite', garde, async (request, reply) => {
    const f = filtresMesures.safeParse(request.query);
    if (!f.success) return reply.status(400).send({ error: 'Période invalide' });
    return reply.send(await horsIsolation(() => capacite(f.data.jours as Periode)));
  });

  fastify.get('/mesures/ecoles/:id', garde, async (request, reply) => {
    const f = filtresMesures.safeParse(request.query);
    if (!f.success) return reply.status(400).send({ error: 'Période invalide' });
    const fiche = await horsIsolation(() => ficheEcole((request.params as { id: string }).id, f.data.jours as Periode));
    if (!fiche) return reply.status(404).send({ error: 'École introuvable' });
    return reply.send(fiche);
  });
}
