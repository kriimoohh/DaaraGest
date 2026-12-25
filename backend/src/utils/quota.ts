import type { FastifyRequest } from 'fastify';

// Clé du quota de requêtes : une par compte connecté (toute une école passe souvent par une seule IP
// publique), sinon l'adresse IP. Seul un jeton SIGNÉ par nous compte : une valeur quelconque dans un
// cookie ou l'en-tête Authorization revient au quota par IP.
// Un jeton expiré reste accepté ici : il sert au renouvellement de session, et il désigne bien son compte.
export function cleQuota(req: FastifyRequest): string {
  const jetons = [
    req.cookies?.daaragest_token,
    req.cookies?.daaragest_famille,
    req.cookies?.daaragest_eleve,
    (req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''),
  ];
  for (const jeton of jetons) {
    if (!jeton) continue;
    try {
      const p = req.server.jwt.verify<{ typ?: string; id?: string; cf?: string; ce?: string }>(jeton, { ignoreExpiration: true });
      const id = p.id ?? p.cf ?? p.ce;
      if (id) return `u:${p.typ ?? 'personnel'}:${id}`;
    } catch { /* jeton invalide : suivant, puis IP */ }
  }
  return `ip:${req.ip}`;
}
