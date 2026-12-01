import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { jourUtc } from '../../utils/mesures';

// Lecture des mesures d'usage pour le tableau de bord de la plateforme (super-admin, hors isolation).
// Tout est AGRÉGÉ : par école, par catégorie de profil, par module ou page. Les empreintes de
// personnes (ActiviteJour.acteur) ne servent qu'à des COUNT(DISTINCT) et ne sortent jamais.
// Conception : docs/superpowers/specs/2026-11-30-administration-plateforme-design.md (phase 2)

export const PERIODES = [7, 30, 90] as const;
export type Periode = (typeof PERIODES)[number];
export const CATEGORIES = ['personnel', 'famille', 'eleve'] as const;
export type Categorie = (typeof CATEGORIES)[number];

/** Modules techniques exclus du classement (connexion, sondage des notifications, console, mesure). */
export const MODULES_TECHNIQUES = ['auth', 'notifications', 'plateforme', 'mesures', '(inconnue)', '(hors-api)'];

// Catégorie d'un profil : famille, élève, sinon personnel (tous les rôles de l'école).
const CAT = Prisma.raw(`CASE WHEN "profil" IN ('famille', 'eleve') THEN "profil" ELSE 'personnel' END`);
// Écoles réelles (pas l'établissement technique de la plateforme ni les requêtes sans école).
const ECOLES = Prisma.raw(`"etablissement_id" IN (SELECT "id" FROM "Etablissement" WHERE NOT "est_plateforme")`);

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
// Fenêtres de `jours` jours se terminant AUJOURD'HUI inclus : (aujourd'hui − jours, aujourd'hui].
const debut = (aujourdhui: string, jours: number) => Prisma.sql`${aujourdhui}::date - ${jours}::int`;
const filtreCategorie = (c?: Categorie) => (c ? Prisma.sql`AND ${CAT} = ${c}` : Prisma.empty);

export interface ActifsCategorie { categorie: Categorie; jour: number; j7: number; j7_prec: number; j30: number; j30_prec: number }

export async function apercu(jours: Periode, maintenant = new Date()) {
  const auj = jourUtc(maintenant);

  const actifs = await prisma.$queryRaw<{ categorie: Categorie; jour: bigint; j7: bigint; j7_prec: bigint; j30: bigint; j30_prec: bigint }[]>`
    SELECT ${CAT} AS categorie,
      COUNT(DISTINCT "acteur") FILTER (WHERE "jour" = ${auj}::date) AS jour,
      COUNT(DISTINCT "acteur") FILTER (WHERE "jour" > ${debut(auj, 7)}) AS j7,
      COUNT(DISTINCT "acteur") FILTER (WHERE "jour" > ${debut(auj, 14)} AND "jour" <= ${debut(auj, 7)}) AS j7_prec,
      COUNT(DISTINCT "acteur") FILTER (WHERE "jour" > ${debut(auj, 30)}) AS j30,
      COUNT(DISTINCT "acteur") FILTER (WHERE "jour" > ${debut(auj, 60)} AND "jour" <= ${debut(auj, 30)}) AS j30_prec
    FROM "ActiviteJour"
    WHERE ${ECOLES} AND "jour" > ${debut(auj, 60)} AND "jour" <= ${auj}::date
    GROUP BY 1`;

  const serie = await prisma.$queryRaw<{ jour: Date; categorie: Categorie; actifs: bigint }[]>`
    SELECT "jour", ${CAT} AS categorie, COUNT(DISTINCT "acteur") AS actifs
    FROM "ActiviteJour"
    WHERE ${ECOLES} AND "jour" > ${debut(auj, jours)} AND "jour" <= ${auj}::date
    GROUP BY 1, 2 ORDER BY 1`;

  const requetes = await prisma.$queryRaw<{ jour: Date; nb: bigint; nb_5xx: bigint }[]>`
    SELECT "jour", SUM("nb") AS nb, SUM("nb_5xx") AS nb_5xx
    FROM "UsageApiJour"
    WHERE "jour" > ${debut(auj, jours)} AND "jour" <= ${auj}::date
    GROUP BY 1 ORDER BY 1`;

  const [ecoles] = await prisma.$queryRaw<{ total: bigint; actives_7j: bigint }[]>`
    SELECT COUNT(*) FILTER (WHERE "actif") AS total,
      (SELECT COUNT(DISTINCT "etablissement_id") FROM "ActiviteJour" WHERE ${ECOLES} AND "jour" > ${debut(auj, 7)} AND "jour" <= ${auj}::date) AS actives_7j
    FROM "Etablissement" WHERE NOT "est_plateforme"`;

  const [famille] = await prisma.$queryRaw<{ comptes: bigint; eleves: bigint }[]>`
    SELECT (SELECT COUNT(*) FROM "CompteFamille" WHERE "actif" AND ${ECOLES}) AS comptes,
      (SELECT COUNT(*) FROM "Eleve" WHERE "actif" AND ${ECOLES}) AS eleves`;

  // Début de la collecte : le tableau de bord le signale tant qu'il y a moins de jours que la période.
  const [collecte] = await prisma.$queryRaw<{ depuis: Date | null }[]>`SELECT MIN("jour") AS depuis FROM "UsageApiJour"`;

  const parCat = new Map(actifs.map(a => [a.categorie, a]));
  return {
    periode: jours,
    collecte_depuis: collecte?.depuis ? jourUtc(collecte.depuis) : null,
    ecoles: { total: n(ecoles?.total), actives_7j: n(ecoles?.actives_7j) },
    actifs: CATEGORIES.map((c): ActifsCategorie => {
      const a = parCat.get(c);
      return { categorie: c, jour: n(a?.jour), j7: n(a?.j7), j7_prec: n(a?.j7_prec), j30: n(a?.j30), j30_prec: n(a?.j30_prec) };
    }),
    famille: { comptes: n(famille?.comptes), eleves: n(famille?.eleves), actives_30j: n(parCat.get('famille')?.j30) },
    serie_actifs: serie.map(s => ({ jour: jourUtc(s.jour), categorie: s.categorie, actifs: n(s.actifs) })),
    serie_requetes: requetes.map(r => ({ jour: jourUtc(r.jour), nb: n(r.nb), nb_5xx: n(r.nb_5xx) })),
  };
}

export async function fonctionnalites(jours: Periode, categorie?: Categorie, maintenant = new Date()) {
  const auj = jourUtc(maintenant);
  const techniques = Prisma.join(MODULES_TECHNIQUES);

  // Par module : appels, erreurs, écoles qui s'en servent, et « jours-école » d'usage (combien de couples
  // école × jour l'ont utilisé) — plus parlant que le nombre d'appels, gonflé par les écrans bavards.
  const modules = await prisma.$queryRaw<{ module: string; nb: bigint; nb_5xx: bigint; ecoles: bigint; jours_ecole: bigint }[]>`
    SELECT "module", SUM("nb") AS nb, SUM("nb_5xx") AS nb_5xx,
      COUNT(DISTINCT "etablissement_id") AS ecoles,
      COUNT(DISTINCT ("etablissement_id", "jour")) AS jours_ecole
    FROM "UsageApiJour"
    WHERE ${ECOLES} AND "jour" > ${debut(auj, jours)} AND "jour" <= ${auj}::date AND "module" NOT IN (${techniques}) ${filtreCategorie(categorie)}
    GROUP BY 1 ORDER BY jours_ecole DESC, nb DESC`;

  const matrice = await prisma.$queryRaw<{ etablissement_id: string; module: string; nb: bigint; jours: bigint }[]>`
    SELECT "etablissement_id", "module", SUM("nb") AS nb, COUNT(DISTINCT "jour") AS jours
    FROM "UsageApiJour"
    WHERE ${ECOLES} AND "jour" > ${debut(auj, jours)} AND "jour" <= ${auj}::date AND "module" NOT IN (${techniques}) ${filtreCategorie(categorie)}
    GROUP BY 1, 2`;

  const pages = await prisma.$queryRaw<{ page: string; nb: bigint; ecoles: bigint }[]>`
    SELECT "page", SUM("nb") AS nb, COUNT(DISTINCT "etablissement_id") AS ecoles
    FROM "UsagePage"
    WHERE ${ECOLES} AND "jour" > ${debut(auj, jours)} AND "jour" <= ${auj}::date ${filtreCategorie(categorie)}
    GROUP BY 1 ORDER BY nb DESC LIMIT 40`;

  const ecoles = await prisma.etablissement.findMany({
    where: { est_plateforme: false, actif: true }, select: { id: true, nom_fr: true, code: true }, orderBy: { nom_fr: 'asc' },
  });

  return {
    periode: jours,
    categorie: categorie ?? null,
    modules: modules.map(m => ({ module: m.module, nb: n(m.nb), nb_5xx: n(m.nb_5xx), ecoles: n(m.ecoles), jours_ecole: n(m.jours_ecole) })),
    ecoles,
    matrice: matrice.map(c => ({ etablissement_id: c.etablissement_id, module: c.module, nb: n(c.nb), jours: n(c.jours) })),
    pages: pages.map(p => ({ page: p.page, nb: n(p.nb), ecoles: n(p.ecoles) })),
  };
}
