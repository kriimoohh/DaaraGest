import type { FastifyReply, FastifyRequest } from 'fastify';
import prisma from '../../config/database';
import { MODULES, definitionModule, moduleDeRoute, modulesInactifs, pagesInactives } from '../../config/modules';
import { logAction } from '../../utils/audit';
import { NotFoundError, ValidationError } from '../../utils/errors';

// Modules par école (phase 3) : état calculé à partir de ModuleEtablissement et du catalogue
// (config/modules.ts), garde serveur (403 MODULE_INACTIF) et réglage par la plateforme.

const TTL_MS = 60_000;
const cache = new Map<string, { expire: number; inactifs: Set<string> }>();

/** Modules inactifs d'une école (cache 60 s par école ; vidé à chaque modification). */
export async function modulesInactifsEcole(etablissement_id: string): Promise<Set<string>> {
  const c = cache.get(etablissement_id);
  if (c && c.expire > Date.now()) return c.inactifs;
  const refuses = await prisma.moduleEtablissement.findMany({
    where: { etablissement_id, autorise: false }, select: { module: true },
  });
  const inactifs = modulesInactifs(refuses.map(r => r.module));
  cache.set(etablissement_id, { expire: Date.now() + TTL_MS, inactifs });
  return inactifs;
}

export function viderCacheModules(etablissement_id?: string): void {
  if (etablissement_id) cache.delete(etablissement_id); else cache.clear();
}

export const MESSAGE_MODULE_INACTIF = "Cette fonctionnalité n'est pas activée pour votre école.";

/**
 * Garde : refuse (403 MODULE_INACTIF) une route dont le module est inactif pour l'école. Appelée par
 * les middlewares d'authentification (personnel, famille, élève) une fois l'école connue.
 * Rend true si la requête a été refusée.
 */
export async function refuserSiModuleInactif(request: FastifyRequest, reply: FastifyReply, etablissement_id: string): Promise<boolean> {
  const module = moduleDeRoute(request.routeOptions?.url);
  if (!module) return false;
  const inactifs = await modulesInactifsEcole(etablissement_id);
  if (!inactifs.has(module)) return false;
  await reply.status(403).send({ error: MESSAGE_MODULE_INACTIF, code: 'MODULE_INACTIF', module });
  return true;
}

/** Ce que le front doit masquer pour l'utilisateur connecté. */
export async function modulesPourInterface(etablissement_id: string) {
  const inactifs = await modulesInactifsEcole(etablissement_id);
  return { modules_inactifs: [...inactifs], pages_inactives: pagesInactives(inactifs) };
}

// ─── Console plateforme ──────────────────────────────────────────────────────

export async function listerModulesEcole(etablissement_id: string) {
  const etab = await prisma.etablissement.findFirst({ where: { id: etablissement_id, est_plateforme: false }, select: { id: true } });
  if (!etab) throw new NotFoundError('École introuvable');
  const lignes = await prisma.moduleEtablissement.findMany({ where: { etablissement_id } });
  const parCle = new Map(lignes.map(l => [l.module, l]));
  const inactifs = modulesInactifs(lignes.filter(l => !l.autorise).map(l => l.module));
  return MODULES.map(m => ({
    cle: m.cle,
    parent: m.parent ?? null,
    dependances: m.dependances ?? [],
    autorise: parCle.get(m.cle)?.autorise ?? true,
    masque: parCle.get(m.cle)?.masque ?? false,
    actif: !inactifs.has(m.cle),
  }));
}

export async function autoriserModule(
  etablissement_id: string, module: string, autorise: boolean, acteur: { id: string; etablissement_id: string },
) {
  if (!definitionModule(module)) throw new ValidationError('Module inconnu');
  const etab = await prisma.etablissement.findFirst({ where: { id: etablissement_id, est_plateforme: false }, select: { id: true, nom_fr: true, code: true } });
  if (!etab) throw new NotFoundError('École introuvable');
  await prisma.moduleEtablissement.upsert({
    where: { etablissement_id_module: { etablissement_id, module } },
    create: { etablissement_id, module, autorise, modifie_par: acteur.id },
    update: { autorise, modifie_par: acteur.id },
  });
  viderCacheModules(etablissement_id);
  await logAction(acteur.etablissement_id, acteur.id, 'UPDATE', 'ModuleEtablissement', `${etablissement_id}:${module}`, {
    etablissement: etab.nom_fr, code: etab.code, module, autorise,
  });
  return listerModulesEcole(etablissement_id);
}
