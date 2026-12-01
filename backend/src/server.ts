import Fastify from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import crypto from 'crypto';
import prisma, { brancherContexteTenant } from './config/database';
import { env, isProd } from './config/env';
import { initSentry } from './config/sentry';
import { isOriginBlocked } from './utils/csrf';
import { gestionnaireErreurs } from './utils/errorHandler';
import { checkBrowser } from './utils/browserPool';
import { authRoutes } from './modules/auth/auth.routes';
import { anneeScolaireRoutes } from './modules/annees-scolaires/annees-scolaires.routes';
import { matiereRoutes } from './modules/matieres/matieres.routes';
import { domainesRoutes } from './modules/domaines/domaines.routes';
import { classeRoutes } from './modules/classes/classes.routes';
import { filiereRoutes } from './modules/filieres/filieres.routes';
import { eleveRoutes } from './modules/eleves/eleves.routes';
import { personnelRoutes } from './modules/personnel/personnel.routes';
import { noteRoutes } from './modules/notes/notes.routes';
import { bulletinRoutes } from './modules/bulletins/bulletins.routes';
import { financesRoutes } from './modules/finances/finances.routes';
import { parametresRoutes } from './modules/parametres/parametres.routes';
import { utilisateurRoutes } from './modules/utilisateurs/utilisateurs.routes';
import { pointageRoutes } from './modules/pointage/pointage.routes';
import { absencesRoutes } from './modules/absences/absences.routes';
import { niveauxRoutes } from './modules/niveaux/niveaux.routes';
import { emploiDuTempsRoutes } from './modules/emploi-du-temps/emploi-du-temps.routes';
import { calendrierRoutes } from './modules/calendrier/calendrier.routes';
import { notificationsRoutes } from './modules/notifications/notifications.routes';
import { messagerieRoutes } from './modules/messagerie/messagerie.routes';
import { portailParentRoutes } from './modules/portail-parent/portail-parent.routes';
import { evaluationsRoutes } from './modules/evaluations/evaluations.routes';
import { activitesRoutes } from './modules/activites/activites.routes';
import { progressionRoutes } from './modules/progression/progression.routes';
import { documentsRoutes } from './modules/documents/documents.routes';
import { demandesAbsencePersonnelRoutes } from './modules/demandes-absence-personnel/demandes-absence.routes';
import { statsRoutes } from './modules/stats/stats.routes';
import { auditRoutes } from './modules/audit/audit.routes';
import { rapportsRoutes } from './modules/rapports/rapports.routes';
import { bibliothequeRoutes } from './modules/bibliotheque/bibliotheque.routes';
import { cahierRoutes } from './modules/cahier/cahier.routes';
import { plateformeRoutes } from './modules/plateforme/plateforme.routes';
import { fonctionsRoutes } from './modules/fonctions/fonctions.routes';
import { tarifsRoutes } from './modules/tarifs/tarifs.routes';
import { mentionsRoutes } from './modules/mentions/mentions.routes';
import { accesFamillesRoutes } from './modules/acces-familles/acces-familles.routes';
import { alertesRoutes } from './modules/alertes/alertes.routes';
import { justificationsRoutes } from './modules/justifications/justifications.routes';
import { carnetRoutes } from './modules/carnet/carnet.routes';
import { annoncesRoutes } from './modules/annonces/annonces.routes';
import { messagerieFamillesRoutes } from './modules/messagerie-familles/messagerie-familles.routes';
import { rendezVousRoutes } from './modules/rendez-vous/rendez-vous.routes';
import { changementsCoursRoutes } from './modules/changements-cours/changements-cours.routes';
import { rendusDevoirsRoutes } from './modules/rendus-devoirs/rendus-devoirs.routes';
import { accesElevesRoutes } from './modules/espace-eleve/acces-eleves.routes';
import { espaceEleveRoutes } from './modules/espace-eleve/eleve.routes';
import { demarrerHorloge, arreterHorloge } from './modules/alertes/horloge';
import { demarrerHorlogeMesures, arreterHorlogeMesures } from './modules/mesures/horloge';
import { observerRequete } from './modules/mesures/observer';
import { mesuresRoutes } from './modules/mesures/mesures.routes';
import { familleRoutes } from './modules/famille/famille.routes';

// La validation des variables d'environnement (JWT_SECRET, QR_SECRET, etc.)
// est faite au boot dans config/env.ts via Zod. On en récupère les valeurs.
const JWT_SECRET = env.JWT_SECRET;

if (isProd && !env.COOKIE_DOMAIN) {
  console.warn('[AVERTISSEMENT] COOKIE_DOMAIN non défini en production — les cookies n\'auront pas de domain explicite.');
}

const fastify = Fastify({
  // Derrière le proxy Railway : on fait confiance au X-Forwarded-For pour que
  // request.ip reflète la vraie IP cliente (sinon le rate-limit clé sur l'IP du
  // proxy, qui varie selon l'edge → plafonnement inefficace).
  trustProxy: true,
  logger: {
    redact: {
      paths: [
        'req.body.mot_de_passe',
        'req.body.ancien_mot_de_passe',
        'req.body.nouveau_mot_de_passe',
        'req.headers.cookie',
        'req.headers.authorization',
        'res.headers["set-cookie"]',
      ],
      remove: true,
    },
  },
});

async function build() {
  initSentry();
  // Contexte établissement par requête (isolation RLS) — avant tout autre hook.
  brancherContexteTenant(fastify);
  // Support plusieurs origines séparées par des virgules
  const corsOrigins = env.CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean);
  await fastify.register(cors, {
    origin: corsOrigins.length === 1 ? corsOrigins[0] : corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Cookie', 'Accept'],
    // En-têtes lus par l'interface (autre origine que l'API) sur les PDF générés en lot.
    exposedHeaders: ['Set-Cookie', 'X-Cartes-Erreurs', 'X-Fiches', 'X-Sans-Numero'],
    preflight: true,
    strictPreflight: false,
  });

  // Protection CSRF par validation d'Origin. L'auth se faisant par cookie
  // (sameSite=none en prod, donc envoyé en cross-site), une page malveillante
  // pourrait forger une requête mutante. Les navigateurs attachent TOUJOURS
  // l'en-tête Origin aux requêtes POST/PUT/PATCH/DELETE cross-site (y compris
  // les form-POST « simples » que le CORS ne bloque pas à l'émission). On
  // rejette donc toute mutation dont l'Origin est présent mais non autorisé.
  // L'absence d'Origin (clients non-navigateur : tests, scripts) n'est pas un
  // vecteur CSRF et reste acceptée.
  const allowedOrigins = new Set(corsOrigins);
  fastify.addHook('onRequest', async (req, reply) => {
    if (isOriginBlocked(req.method, req.url, req.headers.origin, allowedOrigins)) {
      return reply.status(403).send({ error: 'Origine non autorisée' });
    }
  });

  await fastify.register(cookie);
  await fastify.register(jwt, {
    secret: JWT_SECRET,
    cookie: { cookieName: 'daaragest_token', signed: false },
  });

  // Rate-limit global. La clé est PAR UTILISATEUR connecté (cookie/JWT) et non
  // par IP : tout l'établissement passe par une unique IP publique (NAT), donc
  // une clé par IP ferait partager un seul quota à tout le personnel (et le
  // polling des notifications l'épuisait à lui seul → cascade de 500). Les
  // routes publiques (login, portail parent) n'ont pas de cookie → repli sur
  // l'IP, ce qui préserve la protection anti-brute-force par IP de ces routes.
  await fastify.register(rateLimit, {
    global: true,
    max: 1000,
    timeWindow: '15 minutes',
    keyGenerator: (req) => {
      // Session du personnel OU de l'espace famille : les parents partagent souvent une même IP
      // (opérateur mobile, wifi de l'école), le quota doit être par session.
      const token =
        req.cookies?.daaragest_token ||
        req.cookies?.daaragest_famille ||
        (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      return token
        ? `u:${crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)}`
        : `ip:${req.ip}`;
    },
    // Le plugin fait `throw errorResponseBuilder(...)` : on renvoie une vraie
    // Error porteuse du statusCode (429, ou 403 si banni) pour que le
    // gestionnaire d'erreurs global réponde 429 — et non 500 (cas où l'objet
    // renvoyé n'avait pas de statusCode → error.statusCode ?? 500).
    errorResponseBuilder: (_req, context) => {
      const err = new Error('Trop de requêtes. Réessayez dans quelques minutes.') as Error & {
        statusCode: number;
      };
      err.statusCode = context.statusCode;
      return err;
    },
  });

  // Headers de sécurité HTTP sur toutes les réponses
  const cspDirectives = [
    "default-src 'self'",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "script-src 'self'",
    `connect-src 'self' ${env.CORS_ORIGIN}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');

  fastify.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'microphone=(), geolocation=(), camera=(self)');
    reply.header(isProd ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only', cspDirectives);
    if (isProd) {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  // Mesures d'usage agrégées (console plateforme) : comptage en mémoire, écrit en base chaque minute
  // par l'horloge des mesures. Aucune écriture par requête.
  fastify.addHook('onResponse', (request, reply, done) => { observerRequete(request, reply); done(); });

  fastify.get('/health', async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      return reply.status(503).send({ status: 'error', db: 'unreachable', timestamp: new Date().toISOString() });
    }
    const pdf = await checkBrowser();
    const allOk = pdf === 'ok';
    return reply
      .status(allOk ? 200 : 207)
      .send({ status: allOk ? 'ok' : 'degraded', db: 'ok', pdf, timestamp: new Date().toISOString() });
  });

  await fastify.register(
    async (api) => {
      await api.register(authRoutes, { prefix: '/auth' });
      await api.register(anneeScolaireRoutes, { prefix: '/annees-scolaires' });
      await api.register(matiereRoutes, { prefix: '/matieres' });
      await api.register(domainesRoutes, { prefix: '/domaines' });
      await api.register(classeRoutes, { prefix: '/classes' });
      await api.register(filiereRoutes, { prefix: '/filieres' });
      await api.register(eleveRoutes, { prefix: '/eleves' });
      await api.register(personnelRoutes, { prefix: '/personnel' });
      await api.register(fonctionsRoutes,  { prefix: '/fonctions' });
      await api.register(tarifsRoutes,     { prefix: '/tarifs' });
      await api.register(mentionsRoutes,   { prefix: '/mentions' });
      await api.register(noteRoutes, { prefix: '/notes' });
      await api.register(bulletinRoutes, { prefix: '/bulletins' });
      await api.register(financesRoutes, { prefix: '/finances' });
      await api.register(parametresRoutes, { prefix: '/parametres' });
      await api.register(utilisateurRoutes, { prefix: '/utilisateurs' });
      await api.register(pointageRoutes, { prefix: '/pointage' });
      await api.register(absencesRoutes, { prefix: '/absences' });
      await api.register(niveauxRoutes,  { prefix: '/niveaux' });
      await api.register(emploiDuTempsRoutes, { prefix: '/emploi-du-temps' });
      await api.register(calendrierRoutes, { prefix: '/calendrier' });
      await api.register(notificationsRoutes, { prefix: '/notifications' });
      await api.register(messagerieRoutes, { prefix: '/messagerie' });
      await api.register(portailParentRoutes, { prefix: '/portail-parent' });
      await api.register(evaluationsRoutes, { prefix: '/evaluations' });
      await api.register(activitesRoutes,   { prefix: '/activites' });
      await api.register(progressionRoutes, { prefix: '/progression' });
      await api.register(documentsRoutes,   { prefix: '/documents' });
      await api.register(demandesAbsencePersonnelRoutes, { prefix: '/demandes-absence-personnel' });
      await api.register(statsRoutes,       { prefix: '/stats' });
      await api.register(auditRoutes,       { prefix: '/audit' });
      await api.register(rapportsRoutes,    { prefix: '/rapports' });
      await api.register(bibliothequeRoutes,{ prefix: '/bibliotheque' });
      await api.register(cahierRoutes,      { prefix: '/cahier' });
      await api.register(plateformeRoutes,  { prefix: '/plateforme' });
      await api.register(accesFamillesRoutes, { prefix: '/acces-familles' });
      await api.register(alertesRoutes, { prefix: '/alertes' });
      await api.register(justificationsRoutes, { prefix: '/justifications' });
      await api.register(carnetRoutes, { prefix: '/carnet' });
      await api.register(annoncesRoutes, { prefix: '/annonces' });
      await api.register(messagerieFamillesRoutes, { prefix: '/messagerie-familles' });
      await api.register(rendezVousRoutes, { prefix: '/rendez-vous' });
      await api.register(changementsCoursRoutes, { prefix: '/changements-cours' });
      await api.register(rendusDevoirsRoutes, { prefix: '/rendus-devoirs' });
      await api.register(accesElevesRoutes, { prefix: '/acces-eleves' });
      await api.register(espaceEleveRoutes, { prefix: '/eleve' });
      await api.register(familleRoutes,     { prefix: '/famille' });
      await api.register(mesuresRoutes,     { prefix: '/mesures' });
    },
    { prefix: '/api/v1' }
  );

  fastify.setErrorHandler(gestionnaireErreurs);

  return fastify;
}

async function start() {
  const app = await build();
  const port = env.PORT;
  app.addHook('onClose', async () => { arreterHorloge(); await arreterHorlogeMesures(); });
  try {
    await app.listen({ port, host: '0.0.0.0' });
    // Alertes WhatsApp programmées (récapitulatif du soir, rappel du mois) : une vérification par minute.
    demarrerHorloge();
    demarrerHorlogeMesures();
    // Arrêt du conteneur (déploiement) : fermeture propre, pour écrire les mesures de la dernière minute.
    // Filet de sécurité : sortie forcée au bout de 8 s.
    const arreter = () => {
      setTimeout(() => process.exit(0), 8000).unref();
      app.close().then(() => process.exit(0), () => process.exit(1));
    };
    process.once('SIGTERM', arreter);
    process.once('SIGINT', arreter);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
