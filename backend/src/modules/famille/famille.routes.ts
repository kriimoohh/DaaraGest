import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import prisma from '../../config/database';
import { env, isProd } from '../../config/env';
import { donneesEleve, pdfBulletinEleve } from '../portail-parent/portail-parent.service';
import {
  ACCES_DUREE, SESSION_DUREE_MS, AccesFamilleError, SessionOuverte,
  verifierCode, renouvelerSession, fermerSessionParRefresh,
  enfantsDuNumero, sessionsDuCompte, revoquerSession,
} from './famille.service';
import { familleMiddleware, COOKIE_ACCES_FAMILLE, COOKIE_REFRESH_FAMILLE, JetonFamille } from './famille.middleware';
import { enregistrerPreferences, preferencesFamille, preferencesSchema } from '../alertes/alertes.service';
import { genererPdfRecu } from '../finances/finances.service';
import { agendaEleve } from './agenda';
import { graphiquesEleve } from './graphiques';
import { RenduError, deposerRendu, photoFamille, renduSchema, rendusEnfant, retirerRendu } from '../rendus-devoirs/rendus-devoirs.service';
import { creerDemande, demandesDeLEleve } from '../justifications/justifications.service';
import { JustificationError, MOTIFS } from '../justifications/regles';
import { configPushDepuisEnv, enregistrerAbonnement, nombreAppareilsAbonnes, supprimerAbonnement } from '../notifications-famille/push';
import {
  MessagerieFamilleError, conversationsFamille, creerConversationFamille, lireConversationFamille,
  nouvelleConversationFamilleSchema, professeursDeLEleve, repondreFamille as repondreMessageFamille,
} from '../messagerie-familles/messagerie-familles.service';
import {
  RendezVousError, annulerFamille, demandeSchema as demandeRdvSchema, demanderRendezVous, presenceSchema, rendezVousAgenda, rendezVousFamille, repondrePresence,
} from '../rendez-vous/rendez-vous.service';
import { CarnetError, OBJET_MAX, TEXTE_MAX, creerMotFamille, lireMotFamille, motsFamille, repondreFamille, signerMot } from '../carnet/carnet.service';
import { AnnonceError, annoncesFamille, marquerLue, repondreSondage } from '../annonces/annonces.service';

// Espace famille, monté sous /api/v1/famille. Les cookies de session ne sont envoyés qu'à ces routes.
const CHEMIN = '/api/v1/famille';


const demandeSchema = z.object({ ecole: z.string().trim().min(1).max(20), telephone: z.string().trim().min(6).max(30) });
const verifSchema = demandeSchema.extend({ code: z.string().trim().min(6).max(10) });
const profilSchema = z.object({ langue: z.enum(['fr', 'ar', 'en']) });

function cookie(maxAgeS: number) {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? ('none' as const) : ('lax' as const),
    domain: isProd ? env.COOKIE_DOMAIN : undefined,
    path: CHEMIN,
    maxAge: maxAgeS,
    signed: false,
  };
}

function resumeAppareil(ua: string | undefined): string | undefined {
  if (!ua) return undefined;
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Appareil';
  const nav = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Navigateur';
  return `${os} · ${nav}`;
}

async function poserSession(reply: FastifyReply, s: SessionOuverte) {
  const jeton: JetonFamille = { typ: 'famille', cf: s.compte.id, etab: s.compte.etablissement_id, tel: s.compte.telephone, sid: s.session_id };
  const acces = await reply.jwtSign(jeton, { expiresIn: ACCES_DUREE });
  reply.setCookie(COOKIE_ACCES_FAMILLE, acces, cookie(60 * 60));
  reply.setCookie(COOKIE_REFRESH_FAMILLE, s.refresh, cookie(Math.floor(SESSION_DUREE_MS / 1000)));
}

function effacerSession(reply: FastifyReply) {
  reply.clearCookie(COOKIE_ACCES_FAMILLE, { path: CHEMIN, domain: isProd ? env.COOKIE_DOMAIN : undefined });
  reply.clearCookie(COOKIE_REFRESH_FAMILLE, { path: CHEMIN, domain: isProd ? env.COOKIE_DOMAIN : undefined });
}

async function profil(f: JetonFamille) {
  const [etablissement, compte, enfants] = await Promise.all([
    prisma.etablissement.findUnique({ where: { id: f.etab }, select: { nom_fr: true, code: true, logo_url: true } }),
    prisma.compteFamille.findUnique({ where: { id: f.cf }, select: { langue: true } }),
    enfantsDuNumero(f.etab, f.tel),
  ]);
  return { etablissement, compte: { telephone: f.tel, langue: compte?.langue ?? 'fr' }, enfants };
}

function erreur(reply: FastifyReply, e: unknown) {
  if (e instanceof AccesFamilleError) return reply.status(e.statusCode).send({ error: e.message });
  throw e;
}

export async function familleRoutes(fastify: FastifyInstance) {
  // ── Connexion (public) ────────────────────────────────────────────────────
  fastify.post('/verifier', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = verifSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'École, numéro et code requis' });
    try {
      const s = await verifierCode(p.data.ecole, p.data.telephone, p.data.code, resumeAppareil(request.headers['user-agent']));
      await poserSession(reply, s);
      return reply.send(await profil({ typ: 'famille', cf: s.compte.id, etab: s.compte.etablissement_id, tel: s.compte.telephone, sid: s.session_id }));
    } catch (e) { return erreur(reply, e); }
  });

  fastify.post('/renouveler', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const refresh = request.cookies?.[COOKIE_REFRESH_FAMILLE];
    if (!refresh) return reply.status(401).send({ error: 'Non connecté' });
    try {
      await poserSession(reply, await renouvelerSession(refresh));
      return reply.send({ ok: true });
    } catch (e) {
      effacerSession(reply);
      return erreur(reply, e);
    }
  });

  fastify.post('/deconnexion', async (request, reply) => {
    const refresh = request.cookies?.[COOKIE_REFRESH_FAMILLE];
    if (refresh) await fermerSessionParRefresh(refresh);
    effacerSession(reply);
    return reply.send({ ok: true });
  });

  // ── Espace connecté ───────────────────────────────────────────────────────
  const connecte = { preHandler: [familleMiddleware] };
  const f = (r: FastifyRequest) => r.famille as JetonFamille;

  fastify.get('/moi', connecte, async (request) => profil(f(request)));

  fastify.patch('/moi', connecte, async (request, reply) => {
    const p = profilSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Langue invalide' });
    await prisma.compteFamille.update({ where: { id: f(request).cf }, data: { langue: p.data.langue } });
    return reply.send({ ok: true });
  });

  // Un parent ne voit QUE les enfants rattachés à son numéro dans son école (sinon 404).
  async function enfantAutorise(request: FastifyRequest, eleve_id: string) {
    const j = f(request);
    return (await enfantsDuNumero(j.etab, j.tel)).some(e => e.id === eleve_id);
  }

  fastify.get('/enfants/:eleve_id', connecte, async (request, reply) => {
    const { eleve_id } = request.params as { eleve_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    const j = f(request);
    const [eleve, etablissement] = await Promise.all([
      prisma.eleve.findUniqueOrThrow({ where: { id: eleve_id }, select: { id: true, nom_fr: true, prenom_fr: true, matricule: true, sexe: true } }),
      prisma.etablissement.findUniqueOrThrow({ where: { id: j.etab }, select: { nom_fr: true, logo_url: true, actif: true } }),
    ]);
    return donneesEleve(j.etab, eleve, etablissement);
  });

  fastify.get('/enfants/:eleve_id/bulletins/:bulletin_id/pdf', { ...connecte, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { eleve_id, bulletin_id } = request.params as { eleve_id: string; bulletin_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    try {
      const { buffer, filename } = await pdfBulletinEleve(f(request).etab, eleve_id, bulletin_id);
      return reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="${filename}"`).send(buffer);
    } catch {
      return reply.status(404).send({ error: 'Bulletin introuvable' });
    }
  });

  // Notifications de l'appli (Web Push) : clé publique, appareils abonnés, abonnement / désabonnement.
  fastify.get('/notifications', connecte, async (request) => {
    const j = f(request);
    return { cle_publique: configPushDepuisEnv().cle_publique, appareils: await nombreAppareilsAbonnes(j.etab, j.cf) };
  });

  const abonnementSchema = z.object({
    endpoint: z.string().url().max(1000),
    keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(4).max(100) }),
  });

  fastify.post('/notifications/abonnement', { ...connecte, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = abonnementSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Abonnement invalide' });
    const j = f(request);
    await enregistrerAbonnement(j.etab, j.cf, j.tel, { endpoint: p.data.endpoint, p256dh: p.data.keys.p256dh, auth: p.data.keys.auth, appareil: resumeAppareil(request.headers['user-agent']) });
    return reply.status(201).send({ ok: true });
  });

  fastify.delete('/notifications/abonnement', connecte, async (request, reply) => {
    const p = z.object({ endpoint: z.string().max(1000) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Abonnement invalide' });
    const j = f(request);
    await supprimerAbonnement(j.etab, j.cf, p.data.endpoint);
    return reply.send({ ok: true });
  });

  // Alertes : ce que l'école envoie et ce que CE numéro accepte de recevoir.
  fastify.get('/alertes', connecte, async (request) => {
    const j = f(request);
    return preferencesFamille(j.etab, j.tel);
  });

  fastify.put('/alertes', connecte, async (request, reply) => {
    const p = preferencesSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Préférences invalides' });
    const j = f(request);
    return enregistrerPreferences(j.etab, j.tel, p.data);
  });

  // Devoirs rendus en photo (lot E) : un rendu par enfant et par devoir, visible de tous ses parents.
  const rendu = async (request: FastifyRequest, reply: FastifyReply, action: (j: JetonFamille, eleve_id: string, devoir_id: string) => Promise<unknown>, code = 200) => {
    const { eleve_id, devoir_id } = request.params as { eleve_id: string; devoir_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    try { return reply.status(code).send(await action(f(request), eleve_id, devoir_id)); }
    catch (e) {
      if (e instanceof RenduError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  };

  fastify.get('/enfants/:eleve_id/rendus', connecte, (request, reply) =>
    rendu(request, reply, (j, eleve_id) => rendusEnfant(j.etab, eleve_id)));

  fastify.put('/enfants/:eleve_id/devoirs/:devoir_id/rendu', { ...connecte, bodyLimit: 3_500_000, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, (request, reply) => {
    const p = renduSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Ajoutez de 1 à 3 photos.' });
    return rendu(request, reply, (j, eleve_id, devoir_id) => deposerRendu(j.etab, j.tel, eleve_id, devoir_id, p.data));
  });

  fastify.delete('/enfants/:eleve_id/devoirs/:devoir_id/rendu', connecte, (request, reply) =>
    rendu(request, reply, (j, eleve_id, devoir_id) => retirerRendu(j.etab, eleve_id, devoir_id)));

  fastify.get('/enfants/:eleve_id/devoirs/:devoir_id/rendu/photos/:ordre', { ...connecte, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { eleve_id, devoir_id, ordre } = request.params as { eleve_id: string; devoir_id: string; ordre: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    try {
      const p = await photoFamille(f(request).etab, eleve_id, devoir_id, Number(ordre) || 0);
      return reply.header('Content-Type', p.mime).header('Cache-Control', 'private, no-store').send(Buffer.from(p.donnees));
    } catch (e) {
      if (e instanceof RenduError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });

  // Graphiques de notes (lot D2) : l'enfant comparé à sa classe, statistiques de classe seulement.
  fastify.get('/enfants/:eleve_id/graphiques', { ...connecte, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { eleve_id } = request.params as { eleve_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    return graphiquesEleve(f(request).etab, eleve_id);
  });

  // Agenda de la semaine (?semaine=AAAA-MM-JJ, n'importe quel jour de la semaine voulue).
  fastify.get('/enfants/:eleve_id/agenda', connecte, async (request, reply) => {
    const { eleve_id } = request.params as { eleve_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    const { semaine } = request.query as { semaine?: string };
    const reference = semaine && /^\d{4}-\d{2}-\d{2}$/.test(semaine) ? new Date(`${semaine}T00:00:00Z`) : new Date();
    if (Number.isNaN(reference.getTime())) return reply.status(400).send({ error: 'Semaine invalide' });
    const j = f(request);
    const agenda = await agendaEleve(j.etab, eleve_id, reference);
    // Rendez-vous confirmés de la semaine, pour CE numéro (lot C3).
    const rdvs = await rendezVousAgenda(j.etab, j.tel, eleve_id, new Date(`${agenda.debut}T00:00:00Z`), new Date(new Date(`${agenda.fin}T00:00:00Z`).getTime() + 86_400_000));
    return {
      ...agenda,
      jours: agenda.jours.map(jour => ({
        ...jour,
        rendez_vous: rdvs.filter(r => r.date_heure!.toISOString().slice(0, 10) === jour.date)
          .map(r => ({ id: r.id, heure: r.date_heure!.toISOString().slice(11, 16), lieu: r.lieu, motif: r.motif, convocation: r.origine === 'ecole' })),
      })),
    };
  });

  // Justifications d'absence (lot B2) : demandes de l'enfant, et envoi d'une nouvelle demande.
  fastify.get('/enfants/:eleve_id/justifications', connecte, async (request, reply) => {
    const { eleve_id } = request.params as { eleve_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    return demandesDeLEleve(f(request).etab, eleve_id);
  });

  const justificationSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('justification'), absence_id: z.string().min(1).max(64) }),
    z.object({ type: z.literal('prevision'), date_debut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), date_fin: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  ]).and(z.object({
    motif: z.enum(MOTIFS),
    commentaire: z.string().trim().max(500).optional(),
    photo: z.string().max(900_000).optional(), // data URL ; la taille réelle est contrôlée au décodage
  }));

  fastify.post('/enfants/:eleve_id/justifications', { ...connecte, bodyLimit: 1_048_576, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { eleve_id } = request.params as { eleve_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    const p = justificationSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Demande incomplète : choisissez l\'absence ou les dates, et le motif.' });
    const j = f(request);
    try {
      return reply.status(201).send(await creerDemande(j.etab, j.tel, eleve_id, p.data));
    } catch (e) {
      if (e instanceof JustificationError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  });

  // Annonces de l'école (lot C1) : celles qui concernent un des enfants du numéro.
  const enfantsIds = async (j: JetonFamille) => (await enfantsDuNumero(j.etab, j.tel)).map(e => e.id);
  const annonceAction = async (reply: FastifyReply, action: () => Promise<unknown>) => {
    try { return reply.send(await action() ?? { ok: true }); }
    catch (e) {
      if (e instanceof AnnonceError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  };

  fastify.get('/annonces', connecte, async (request) => {
    const j = f(request);
    return annoncesFamille(j.etab, j.tel, await enfantsIds(j));
  });

  fastify.post('/annonces/:id/lu', connecte, async (request, reply) => {
    const j = f(request);
    return annonceAction(reply, async () => { await marquerLue(j.etab, j.tel, (request.params as { id: string }).id, await enfantsIds(j)); return undefined; });
  });

  fastify.post('/annonces/:id/reponse', { ...connecte, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const p = z.object({ choix: z.array(z.number().int().min(0).max(20)).min(1).max(10) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Choisissez une réponse.' });
    const j = f(request);
    return annonceAction(reply, async () => { await repondreSondage(j.etab, j.tel, (request.params as { id: string }).id, p.data.choix, await enfantsIds(j)); return undefined; });
  });

  // Carnet de correspondance (lot B3) : échanges avec la vie scolaire au sujet de l'enfant.
  const carnet = async (request: FastifyRequest, reply: FastifyReply, action: (j: JetonFamille, eleve_id: string) => Promise<unknown>, code = 200) => {
    const { eleve_id } = request.params as { eleve_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    try { return reply.status(code).send(await action(f(request), eleve_id)); }
    catch (e) {
      if (e instanceof CarnetError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  };
  const texteSchema = z.object({ texte: z.string().trim().min(1).max(TEXTE_MAX) });

  fastify.get('/enfants/:eleve_id/carnet', connecte, (request, reply) =>
    carnet(request, reply, (j, eleve_id) => motsFamille(j.etab, j.tel, eleve_id)));

  fastify.get('/enfants/:eleve_id/carnet/:mot_id', connecte, (request, reply) =>
    carnet(request, reply, (j, eleve_id) => lireMotFamille(j.etab, j.tel, eleve_id, (request.params as { mot_id: string }).mot_id)));

  fastify.post('/enfants/:eleve_id/carnet', { ...connecte, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, (request, reply) => {
    const p = z.object({ objet: z.string().trim().min(1).max(OBJET_MAX), texte: z.string().trim().min(1).max(TEXTE_MAX) }).safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Indiquez l\'objet et le message.' });
    return carnet(request, reply, (j, eleve_id) => creerMotFamille(j.etab, j.tel, eleve_id, p.data.objet, p.data.texte), 201);
  });

  fastify.post('/enfants/:eleve_id/carnet/:mot_id/messages', { ...connecte, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, (request, reply) => {
    const p = texteSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Le message est vide.' });
    return carnet(request, reply, (j, eleve_id) => repondreFamille(j.etab, j.tel, eleve_id, (request.params as { mot_id: string }).mot_id, p.data.texte), 201);
  });

  fastify.post('/enfants/:eleve_id/carnet/:mot_id/signer', connecte, (request, reply) =>
    carnet(request, reply, (j, eleve_id) => signerMot(j.etab, j.tel, eleve_id, (request.params as { mot_id: string }).mot_id)));

  // Messagerie (lot C2) : échanges libres avec la vie scolaire ou un professeur de l'enfant.
  const messages = async (request: FastifyRequest, reply: FastifyReply, action: (j: JetonFamille, eleve_id: string) => Promise<unknown>, code = 200) => {
    const { eleve_id } = request.params as { eleve_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    try { return reply.status(code).send(await action(f(request), eleve_id)); }
    catch (e) {
      if (e instanceof MessagerieFamilleError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  };

  fastify.get('/enfants/:eleve_id/messages', connecte, (request, reply) =>
    messages(request, reply, async (j, eleve_id) => ({
      conversations: await conversationsFamille(j.etab, j.tel, eleve_id),
      professeurs: (await professeursDeLEleve(j.etab, eleve_id)).map(p => ({ id: p.id, nom: p.nom, matieres: p.matieres })),
    })));

  fastify.get('/enfants/:eleve_id/messages/:conv_id', connecte, (request, reply) =>
    messages(request, reply, (j, eleve_id) => lireConversationFamille(j.etab, j.tel, eleve_id, (request.params as { conv_id: string }).conv_id)));

  fastify.post('/enfants/:eleve_id/messages', { ...connecte, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, (request, reply) => {
    const p = nouvelleConversationFamilleSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Indiquez le destinataire, le sujet et le message.' });
    return messages(request, reply, (j, eleve_id) => creerConversationFamille(j.etab, j.tel, eleve_id, p.data), 201);
  });

  fastify.post('/enfants/:eleve_id/messages/:conv_id', { ...connecte, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, (request, reply) => {
    const p = texteSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Le message est vide.' });
    return messages(request, reply, (j, eleve_id) => repondreMessageFamille(j.etab, j.tel, eleve_id, (request.params as { conv_id: string }).conv_id, p.data.texte), 201);
  });

  // Rendez-vous (lot C3) : demandes du parent, convocations de l'école, réponse de présence.
  const rdv = async (request: FastifyRequest, reply: FastifyReply, action: (j: JetonFamille, eleve_id: string) => Promise<unknown>, code = 200) => {
    const { eleve_id } = request.params as { eleve_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    try { return reply.status(code).send(await action(f(request), eleve_id)); }
    catch (e) {
      if (e instanceof RendezVousError) return reply.status(e.statusCode).send({ error: e.message });
      throw e;
    }
  };
  const rdvId = (request: FastifyRequest) => (request.params as { rdv_id: string }).rdv_id;

  fastify.get('/enfants/:eleve_id/rendez-vous', connecte, (request, reply) =>
    rdv(request, reply, async (j, eleve_id) => ({
      rendez_vous: await rendezVousFamille(j.etab, j.tel, eleve_id),
      professeurs: (await professeursDeLEleve(j.etab, eleve_id)).map(p => ({ id: p.id, nom: p.nom, matieres: p.matieres })),
    })));

  fastify.post('/enfants/:eleve_id/rendez-vous', { ...connecte, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, (request, reply) => {
    const p = demandeRdvSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Indiquez l\'interlocuteur et le motif.' });
    return rdv(request, reply, (j, eleve_id) => demanderRendezVous(j.etab, j.tel, eleve_id, p.data), 201);
  });

  fastify.post('/enfants/:eleve_id/rendez-vous/:rdv_id/annuler', connecte, (request, reply) =>
    rdv(request, reply, (j, eleve_id) => annulerFamille(j.etab, j.tel, eleve_id, rdvId(request))));

  fastify.post('/enfants/:eleve_id/rendez-vous/:rdv_id/presence', connecte, (request, reply) => {
    const p = presenceSchema.safeParse(request.body);
    if (!p.success) return reply.status(400).send({ error: 'Réponse invalide.' });
    return rdv(request, reply, (j, eleve_id) => repondrePresence(j.etab, j.tel, eleve_id, rdvId(request), p.data));
  });

  // Reçu PDF d'un paiement d'un enfant du numéro (404 si le paiement n'est pas à cet enfant).
  fastify.get('/enfants/:eleve_id/paiements/:paiement_id/recu', { ...connecte, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { eleve_id, paiement_id } = request.params as { eleve_id: string; paiement_id: string };
    if (!(await enfantAutorise(request, eleve_id))) return reply.status(404).send({ error: 'Élève introuvable' });
    const paiement = await prisma.paiementEleve.findFirst({ where: { id: paiement_id, eleve_id }, select: { id: true, recu_numero: true } });
    if (!paiement) return reply.status(404).send({ error: 'Reçu introuvable' });
    const pdf = await genererPdfRecu(paiement.id, f(request).etab);
    return reply.header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `inline; filename="recu_${(paiement.recu_numero ?? paiement.id).replace(/[^\w-]/g, '_')}.pdf"`)
      .send(pdf);
  });

  fastify.get('/sessions', connecte, async (request) => {
    const j = f(request);
    return (await sessionsDuCompte(j.cf)).map(s => ({ ...s, courante: s.id === j.sid }));
  });

  fastify.delete('/sessions/:id', connecte, async (request, reply) => {
    const j = f(request);
    const ok = await revoquerSession(j.etab, (request.params as { id: string }).id, j.cf);
    return ok ? reply.send({ ok: true }) : reply.status(404).send({ error: 'Appareil introuvable' });
  });
}
