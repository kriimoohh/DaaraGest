import type { FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env';
import { collecteur, empreinteActeur, type CollecteurMesures } from '../../utils/mesures';

// Hook onResponse : compte la réponse dans le collecteur en mémoire. Ne fait AUCUNE écriture en base et
// ne lève jamais : la mesure ne doit pas pouvoir casser une requête.

// /health : sondes de Coolify ; /mesures/pages : la mesure ne se mesure pas elle-même.
const IGNOREES = new Set(['/health', '/api/v1/mesures/pages']);

interface Identite { etablissement_id: string; profil: string; acteur?: string }

/** Qui a fait la requête : personnel, famille, élève, ou anonyme (connexion, pages publiques). */
export function identifier(request: FastifyRequest, secret: string): Identite {
  if (request.famille) {
    return { etablissement_id: request.famille.etab, profil: 'famille', acteur: empreinteActeur(secret, 'f', request.famille.cf) };
  }
  if (request.eleveConnecte) {
    return { etablissement_id: request.eleveConnecte.etab, profil: 'eleve', acteur: empreinteActeur(secret, 'e', request.eleveConnecte.ce) };
  }
  // request.user n'est fiable que s'il a la forme d'un jeton du personnel (authMiddleware l'a validé) ;
  // un jeton famille/élève présenté sur une route du personnel est refusé et compte comme anonyme.
  const u = request.user as { id?: unknown; role?: unknown; etablissement_id?: unknown; typ?: unknown } | undefined;
  if (u && !u.typ && typeof u.id === 'string' && typeof u.role === 'string' && typeof u.etablissement_id === 'string') {
    return { etablissement_id: u.etablissement_id, profil: u.role, acteur: empreinteActeur(secret, 'u', u.id) };
  }
  return { etablissement_id: '', profil: 'anonyme' };
}

export function observerRequete(request: FastifyRequest, reply: FastifyReply, cible: CollecteurMesures = collecteur): void {
  try {
    if (request.method === 'OPTIONS' || request.method === 'HEAD') return;
    const route = request.routeOptions?.url;
    if (route && IGNOREES.has(route)) return;
    const id = identifier(request, env.JWT_SECRET);
    const longueur = Number(reply.getHeader('content-length'));
    cible.enregistrer({
      ...id,
      methode: request.method,
      route,
      statut: reply.statusCode,
      duree_ms: reply.elapsedTime,
      octets: Number.isFinite(longueur) ? longueur : undefined,
    });
  } catch {
    // Jamais d'erreur remontée par la mesure.
  }
}
