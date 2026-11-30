import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import prisma from '../../config/database';
import { env, isProd } from '../../config/env';
import { donneesEleve, pdfBulletinEleve } from '../portail-parent/portail-parent.service';
import { agendaEleve } from '../famille/agenda';
import { graphiquesEleve } from '../famille/graphiques';
import { RenduError, deposerRendu, photoFamille, renduSchema, rendusEnfant, retirerRendu } from '../rendus-devoirs/rendus-devoirs.service';
import { ACCES_ELEVE_DUREE, EspaceEleveError, MDP_MIN, SESSION_ELEVE_DUREE_MS, SessionEleveOuverte, changerMotDePasse, connecter, fermerSessionParRefresh, invaliderEtatSessionEleve, renouvelerSession } from './espace-eleve.service';
import { COOKIE_ACCES_ELEVE, COOKIE_REFRESH_ELEVE, JetonEleve, eleveMiddleware } from './eleve.middleware';

// Espace élève (lot F), monté sous /api/v1/eleve. Lecture seule (sans paiements ni échanges école ↔
// parents) + rendu des devoirs en photo. Les cookies ne sont envoyés qu'à ces routes.
const CHEMIN = '/api/v1/eleve';
export const DEPOSANT_ELEVE = 'eleve'; // valeur de RenduDevoir.telephone quand l'élève dépose lui-même

function cookie(maxAgeS: number) {
  return {
    httpOnly: true, secure: isProd, sameSite: isProd ? ('none' as const) : ('lax' as const),
    domain: isProd ? env.COOKIE_DOMAIN : undefined, path: CHEMIN, maxAge: maxAgeS, signed: false,
  };
}

async function poserSession(reply: FastifyReply, s: SessionEleveOuverte) {
  const jeton: JetonEleve = { typ: 'eleve', ce: s.compte.id, eleve: s.compte.eleve_id, etab: s.compte.etablissement_id, sid: s.session_id };
  reply.setCookie(COOKIE_ACCES_ELEVE, await reply.jwtSign(jeton, { expiresIn: ACCES_ELEVE_DUREE }), cookie(60 * 60));
  reply.setCookie(COOKIE_REFRESH_ELEVE, s.refresh, cookie(Math.floor(SESSION_ELEVE_DUREE_MS / 1000)));
}
function effacerSession(reply: FastifyReply) {
  for (const c of [COOKIE_ACCES_ELEVE, COOKIE_REFRESH_ELEVE]) reply.clearCookie(c, { path: CHEMIN, domain: isProd ? env.COOKIE_DOMAIN : undefined });
}
function appareil(ua: string | undefined) {
  if (!ua) return undefined;
  return /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : 'Appareil';
}
const erreur = (reply: FastifyReply, e: unknown) => {
  if (e instanceof EspaceEleveError) return reply.status(e.statusCode).send({ error: e.message, ...(e.code ? { code: e.code } : {}) });
  if (e instanceof RenduError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
};

async function profil(j: JetonEleve) {
  const [etablissement, compte] = await Promise.all([
    prisma.etablissement.findUnique({ where: { id: j.etab }, select: { nom_fr: true, code: true, logo_url: true } }),
    prisma.compteEleve.findUnique({ where: { id: j.ce }, select: { langue: true, doit_changer: true, eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true } } } }),
  ]);
  return { etablissement, eleve: compte?.eleve, langue: compte?.langue ?? 'fr', doit_changer: !!compte?.doit_changer };
}

export async function espaceEleveRoutes(fastify: FastifyInstance) {
  // ── Connexion (public) ────────────────────────────────────────────────────
  fastify.post('/connexion', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ ecole: z.string().trim().min(1).max(20), matricule: z.string().trim().min(1).max(40), mot_de_passe: z.string().min(1).max(100) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Code école, matricule et mot de passe requis.' });
    try {
      const s = await connecter(p.data.ecole, p.data.matricule, p.data.mot_de_passe, appareil(request.headers['user-agent']));
      await poserSession(reply, s);
      return reply.send({ doit_changer: s.compte.doit_changer });
    } catch (e) { return erreur(reply, e); }
  });

  fastify.post('/renouveler', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const refresh = request.cookies?.[COOKIE_REFRESH_ELEVE];
    if (!refresh) return reply.status(401).send({ error: 'Non connecté' });
    try { await poserSession(reply, await renouvelerSession(refresh)); return reply.send({ ok: true }); }
    catch (e) { effacerSession(reply); return erreur(reply, e); }
  });

  fastify.post('/deconnexion', async (request, reply) => {
    const refresh = request.cookies?.[COOKIE_REFRESH_ELEVE];
    if (refresh) await fermerSessionParRefresh(refresh);
    invaliderEtatSessionEleve();
    effacerSession(reply);
    return reply.send({ ok: true });
  });

  // ── Connecté (mot de passe provisoire permis) ─────────────────────────────
  const provisoire = { preHandler: [eleveMiddleware(true)] };
  const j = (r: FastifyRequest) => r.eleveConnecte as JetonEleve;

  fastify.get('/moi', provisoire, async (request) => profil(j(request)));

  fastify.patch('/moi', provisoire, async (request, reply) => {
    const p = z.object({ langue: z.enum(['fr', 'ar', 'en']) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Langue invalide' });
    await prisma.compteEleve.update({ where: { id: j(request).ce }, data: { langue: p.data.langue } });
    return { ok: true };
  });

  fastify.post('/mot-de-passe', { ...provisoire, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ actuel: z.string().min(1).max(100), nouveau: z.string().min(MDP_MIN).max(100) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: `Choisissez au moins ${MDP_MIN} caractères.` });
    try { return await changerMotDePasse(j(request).ce, j(request).sid, p.data.actuel, p.data.nouveau); } catch (e) { return erreur(reply, e); }
  });

  // ── Connecté, mot de passe choisi ─────────────────────────────────────────
  const connecte = { preHandler: [eleveMiddleware()] };

  // Mêmes données que l'espace famille pour cet enfant, SANS les paiements.
  fastify.get('/donnees', connecte, async (request) => {
    const { eleve: eleve_id, etab } = j(request);
    const [eleve, etablissement] = await Promise.all([
      prisma.eleve.findUniqueOrThrow({ where: { id: eleve_id }, select: { id: true, nom_fr: true, prenom_fr: true, matricule: true, sexe: true } }),
      prisma.etablissement.findUniqueOrThrow({ where: { id: etab }, select: { nom_fr: true, logo_url: true, actif: true } }),
    ]);
    const d = await donneesEleve(etab, eleve, etablissement);
    return { ...d, paiements: [] };
  });

  fastify.get('/agenda', connecte, async (request, reply) => {
    const { semaine } = request.query as { semaine?: string };
    const reference = semaine && /^\d{4}-\d{2}-\d{2}$/.test(semaine) ? new Date(`${semaine}T00:00:00Z`) : new Date();
    if (Number.isNaN(reference.getTime())) return reply.status(400).send({ error: 'Semaine invalide' });
    return agendaEleve(j(request).etab, j(request).eleve, reference);
  });

  fastify.get('/graphiques', { ...connecte, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => graphiquesEleve(j(request).etab, j(request).eleve));

  fastify.get('/bulletins/:bulletin_id/pdf', { ...connecte, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    try {
      const { buffer, filename } = await pdfBulletinEleve(j(request).etab, j(request).eleve, (request.params as { bulletin_id: string }).bulletin_id);
      return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="${filename}"`).send(buffer);
    } catch { return reply.status(404).send({ error: 'Bulletin introuvable' }); }
  });

  // Devoirs rendus en photo : le même rendu que celui des parents (un par devoir et par élève).
  fastify.get('/rendus', connecte, async (request) => rendusEnfant(j(request).etab, j(request).eleve));

  fastify.put('/devoirs/:devoir_id/rendu', { ...connecte, bodyLimit: 3_500_000, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = renduSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Ajoute de 1 à 3 photos.' });
    try { return await deposerRendu(j(request).etab, DEPOSANT_ELEVE, j(request).eleve, (request.params as { devoir_id: string }).devoir_id, p.data); }
    catch (e) { return erreur(reply, e); }
  });

  fastify.delete('/devoirs/:devoir_id/rendu', connecte, async (request, reply) => {
    try { return await retirerRendu(j(request).etab, j(request).eleve, (request.params as { devoir_id: string }).devoir_id); }
    catch (e) { return erreur(reply, e); }
  });

  fastify.get('/devoirs/:devoir_id/rendu/photos/:ordre', { ...connecte, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { devoir_id, ordre } = request.params as { devoir_id: string; ordre: string };
    try {
      const p = await photoFamille(j(request).etab, j(request).eleve, devoir_id, Number(ordre) || 0);
      return reply.header('Content-Type', p.mime).header('Cache-Control', 'private, no-store').send(Buffer.from(p.donnees));
    } catch (e) { return erreur(reply, e); }
  });
}
