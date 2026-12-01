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

// ─── Performance (phase 2.2) ──────────────────────────────────────────────────

/** Seaux de durée (bornes hautes en ms ; le dernier est ouvert), comme utils/mesures.ts. */
export const SEAUX_LIBELLES = ['< 100 ms', '100–300 ms', '300 ms–1 s', '1–3 s', '> 3 s'] as const;
/** Une route n'entre dans le classement des lenteurs qu'à partir de ce nombre d'appels (sinon bruit). */
export const MIN_APPELS_LENTEUR = 20;

/**
 * Seau qui contient le 95ᵉ centile, à partir de l'histogramme : premier seau où le cumul atteint 95 %
 * des appels. Estimation volontairement grossière (on ne garde pas chaque durée).
 */
export function seauP95(seaux: number[]): number {
  const total = seaux.reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  let cumul = 0;
  for (let i = 0; i < seaux.length; i++) {
    cumul += seaux[i];
    if (cumul >= 0.95 * total) return i;
  }
  return seaux.length - 1;
}

type LigneRoute = { methode: string; route: string; module: string; nb: bigint; nb_5xx: bigint; duree_totale_ms: bigint; duree_max_ms: number; d_100: bigint; d_300: bigint; d_1000: bigint; d_3000: bigint; d_plus: bigint };

export async function performance(jours: Periode, maintenant = new Date()) {
  const auj = jourUtc(maintenant);
  const fenetre = Prisma.sql`"jour" > ${debut(auj, jours)} AND "jour" <= ${auj}::date`;
  const lignes = await prisma.$queryRaw<LigneRoute[]>`
    SELECT "methode", "route", MIN("module") AS module, SUM("nb") AS nb, SUM("nb_5xx") AS nb_5xx,
      SUM("duree_totale_ms") AS duree_totale_ms, MAX("duree_max_ms") AS duree_max_ms,
      SUM("d_100") AS d_100, SUM("d_300") AS d_300, SUM("d_1000") AS d_1000, SUM("d_3000") AS d_3000, SUM("d_plus") AS d_plus
    FROM "UsageApiJour" WHERE ${fenetre} AND "route" <> '(inconnue)'
    GROUP BY 1, 2`;
  const routes = lignes.map(l => {
    const seaux = [l.d_100, l.d_300, l.d_1000, l.d_3000, l.d_plus].map(n);
    const nb = n(l.nb);
    return {
      methode: l.methode, route: l.route, module: l.module, nb, nb_5xx: n(l.nb_5xx),
      duree_moy_ms: nb ? Math.round(n(l.duree_totale_ms) / nb) : 0, duree_max_ms: l.duree_max_ms, p95_seau: seauP95(seaux),
    };
  });
  const lentes = routes.filter(r => r.nb >= MIN_APPELS_LENTEUR)
    .sort((a, b) => b.p95_seau - a.p95_seau || b.duree_moy_ms - a.duree_moy_ms).slice(0, 15);
  const appelees = [...routes].sort((a, b) => b.nb - a.nb).slice(0, 15);
  const erreurs = routes.filter(r => r.nb_5xx > 0).sort((a, b) => b.nb_5xx - a.nb_5xx).slice(0, 15);
  const total = routes.reduce((a, r) => a + r.nb, 0);
  const total5xx = routes.reduce((a, r) => a + r.nb_5xx, 0);

  const pdf = await prisma.$queryRaw<{ jour: Date; nb: bigint; echecs: bigint; duree: bigint }[]>`
    SELECT "horodatage"::date AS jour, SUM("pdf_nb") AS nb, SUM("pdf_echecs") AS echecs, SUM("pdf_duree_ms") AS duree
    FROM "MesureServeur"
    WHERE "horodatage" > (${auj}::date - ${jours}::int + 1)::timestamp AND "horodatage" < (${auj}::date + 1)::timestamp
    GROUP BY 1 ORDER BY 1`;

  // État du processus : par heure sur 7 jours, par jour au-delà (sinon trop de points).
  const pas = jours <= 7 ? 'hour' : 'day';
  const serveur = await prisma.$queryRaw<{ t: Date; rss_mo: number; tas_mo: number; lag_p99_ms: number; requetes: bigint }[]>`
    SELECT date_trunc(${pas}, "horodatage") AS t, ROUND(AVG("rss_mo"))::int AS rss_mo, ROUND(AVG("tas_mo"))::int AS tas_mo,
      MAX("lag_p99_ms") AS lag_p99_ms, SUM("requetes") AS requetes
    FROM "MesureServeur"
    WHERE "horodatage" > (${auj}::date - ${jours}::int + 1)::timestamp AND "horodatage" < (${auj}::date + 1)::timestamp
    GROUP BY 1 ORDER BY 1`;

  return {
    periode: jours,
    total, total_5xx: total5xx,
    lentes, appelees, erreurs,
    pdf: pdf.map(p => ({ jour: jourUtc(p.jour), nb: n(p.nb), echecs: n(p.echecs), duree_moy_ms: n(p.nb) ? Math.round(n(p.duree) / n(p.nb)) : 0 })),
    serveur: { pas, points: serveur.map(s => ({ t: s.t.toISOString(), rss_mo: s.rss_mo, tas_mo: s.tas_mo, lag_p99_ms: Number(s.lag_p99_ms), requetes: n(s.requetes) })) },
  };
}

// ─── Capacité (phase 2.2) ─────────────────────────────────────────────────────

/** Croissance moyenne par jour entre le premier et le dernier relevé d'une série (octets/jour). */
export function croissanceParJour(serie: { jour: string; octets: number }[]): number | null {
  if (serie.length < 2) return null;
  const premier = serie[0], dernier = serie[serie.length - 1];
  const ecart = (Date.parse(`${dernier.jour}T00:00:00Z`) - Date.parse(`${premier.jour}T00:00:00Z`)) / 86_400_000;
  return ecart > 0 ? (dernier.octets - premier.octets) / ecart : null;
}

export async function capacite(jours: Periode, maintenant = new Date()) {
  const auj = jourUtc(maintenant);
  const base = await prisma.$queryRaw<{ jour: Date; octets: bigint }[]>`
    SELECT "jour", "octets" FROM "TailleBase" WHERE "table_nom" = '(base)' AND "jour" <= ${auj}::date ORDER BY "jour"`;
  const serieBase = base.map(b => ({ jour: jourUtc(b.jour), octets: n(b.octets) }));  // jusqu'à aujourd'hui inclus
  const recents = serieBase.filter(b => b.jour > jourUtc(new Date(maintenant.getTime() - 30 * 86_400_000)));
  const parJour = croissanceParJour(recents);

  const [dernier] = await prisma.$queryRaw<{ jour: Date | null }[]>`SELECT MAX("jour") AS jour FROM "TailleBase" WHERE "jour" <= ${auj}::date`;
  const tables = dernier?.jour
    ? await prisma.$queryRaw<{ table_nom: string; octets: bigint }[]>`
        SELECT "table_nom", "octets" FROM "TailleBase" WHERE "jour" = ${dernier.jour} AND "table_nom" <> '(base)'
        ORDER BY "octets" DESC LIMIT 12`
    : [];

  const ecoles = await prisma.$queryRaw<{ id: string; nom_fr: string; code: string; photos_octets: bigint | null; nb_eleves: number | null; nb_notes: number | null; nb_absences: number | null; nb_notifications: number | null; nb_messages: number | null }[]>`
    SELECT e."id", e."nom_fr", e."code", t."photos_octets", t."nb_eleves", t."nb_notes", t."nb_absences", t."nb_notifications", t."nb_messages"
    FROM "Etablissement" e
    LEFT JOIN LATERAL (SELECT * FROM "TailleEcole" x WHERE x."etablissement_id" = e."id" AND x."jour" <= ${auj}::date ORDER BY x."jour" DESC LIMIT 1) t ON true
    WHERE NOT e."est_plateforme" AND e."actif"
    ORDER BY t."photos_octets" DESC NULLS LAST, e."nom_fr"`;

  const notifications = await prisma.$queryRaw<{ statut: string; nb: bigint }[]>`
    SELECT "statut", COUNT(*) AS nb FROM "NotificationFamille"
    WHERE "created_at" > (${auj}::date - ${jours}::int + 1)::timestamp AND "created_at" < (${auj}::date + 1)::timestamp
    GROUP BY 1`;

  const actuelle = serieBase[serieBase.length - 1]?.octets ?? null;
  return {
    periode: jours,
    base: {
      actuelle, croissance_jour: parJour === null ? null : Math.round(parJour),
      projection_30j: actuelle !== null && parJour !== null ? Math.round(actuelle + parJour * 30) : null,
      serie: serieBase.filter(b => b.jour > jourUtc(new Date(maintenant.getTime() - jours * 86_400_000))),
    },
    tables: tables.map(t => ({ table: t.table_nom, octets: n(t.octets) })),
    ecoles: ecoles.map(e => ({
      id: e.id, nom_fr: e.nom_fr, code: e.code, photos_octets: n(e.photos_octets), nb_eleves: n(e.nb_eleves), nb_notes: n(e.nb_notes),
      nb_absences: n(e.nb_absences), nb_notifications: n(e.nb_notifications), nb_messages: n(e.nb_messages),
    })),
    notifications: Object.fromEntries(notifications.map(s => [s.statut, n(s.nb)])),
  };
}

// ─── Fiche santé d'une école (phase 2.2) ─────────────────────────────────────

export const JOURS_INACTIVITE = 7;

export async function ficheEcole(etablissement_id: string, jours: Periode, maintenant = new Date()) {
  const etab = await prisma.etablissement.findFirst({
    where: { id: etablissement_id, est_plateforme: false }, select: { id: true, nom_fr: true, code: true, actif: true, created_at: true },
  });
  if (!etab) return null;
  const auj = jourUtc(maintenant);
  const fenetre = Prisma.sql`"jour" > ${debut(auj, jours)} AND "jour" <= ${auj}::date`;

  const [derniere] = await prisma.$queryRaw<{ jour: Date | null }[]>`
    SELECT MAX("jour") AS jour FROM "ActiviteJour" WHERE "etablissement_id" = ${etab.id} AND "jour" <= ${auj}::date`;
  const actifs = await prisma.$queryRaw<{ profil: string; nb: bigint }[]>`
    SELECT "profil", COUNT(DISTINCT "acteur") AS nb FROM "ActiviteJour"
    WHERE "etablissement_id" = ${etab.id} AND ${fenetre} GROUP BY 1 ORDER BY 2 DESC`;
  const modules = await prisma.$queryRaw<{ module: string; nb: bigint; jours: bigint }[]>`
    SELECT "module", SUM("nb") AS nb, COUNT(DISTINCT "jour") AS jours FROM "UsageApiJour"
    WHERE "etablissement_id" = ${etab.id} AND ${fenetre} AND "module" NOT IN (${Prisma.join(MODULES_TECHNIQUES)})
    GROUP BY 1 ORDER BY 3 DESC, 2 DESC`;
  const [taille] = await prisma.$queryRaw<{ jour: Date; photos_octets: bigint; nb_eleves: number; nb_notes: number; nb_absences: number; nb_notifications: number; nb_messages: number }[]>`
    SELECT * FROM "TailleEcole" WHERE "etablissement_id" = ${etab.id} AND "jour" <= ${auj}::date ORDER BY "jour" DESC LIMIT 1`;

  const [chiffres] = await prisma.$queryRaw<{ eleves: bigint; sans_numero: bigint; comptes_famille: bigint; codes_fiches: bigint; admins_bloques: bigint }[]>`
    SELECT
      (SELECT COUNT(*) FROM "Eleve" e WHERE e."etablissement_id" = ${etab.id} AND e."actif") AS eleves,
      (SELECT COUNT(*) FROM "Eleve" e WHERE e."etablissement_id" = ${etab.id} AND e."actif"
        AND NOT EXISTS (SELECT 1 FROM "Parent" p WHERE p."eleve_id" = e."id" AND p."telephone_norm" IS NOT NULL)) AS sans_numero,
      (SELECT COUNT(*) FROM "CompteFamille" c WHERE c."etablissement_id" = ${etab.id} AND c."actif") AS comptes_famille,
      (SELECT COUNT(*) FROM "CodeConnexionFamille" k WHERE k."etablissement_id" = ${etab.id} AND k."origine" = 'fiche') AS codes_fiches,
      (SELECT COUNT(*) FROM "Utilisateur" u JOIN "Role" r ON r."id" = u."role_id"
        WHERE u."etablissement_id" = ${etab.id} AND u."actif" AND r."libelle_fr" = 'admin' AND u."verrouille_jusqu" > NOW()) AS admins_bloques`;

  const derniereActivite = derniere?.jour ? jourUtc(derniere.jour) : null;
  const joursSansActivite = derniereActivite
    ? Math.round((Date.parse(`${auj}T00:00:00Z`) - Date.parse(`${derniereActivite}T00:00:00Z`)) / 86_400_000)
    : null;
  const c = {
    eleves: n(chiffres?.eleves), sans_numero: n(chiffres?.sans_numero), comptes_famille: n(chiffres?.comptes_famille),
    codes_fiches: n(chiffres?.codes_fiches), admins_bloques: n(chiffres?.admins_bloques),
  };

  // Points d'attention, du plus grave au moins grave. Codes stables : le front les traduit.
  const alertes: { code: string; niveau: 'danger' | 'warning' | 'info'; n?: number }[] = [];
  if (c.admins_bloques > 0) alertes.push({ code: 'admin_bloque', niveau: 'danger', n: c.admins_bloques });
  if (joursSansActivite === null) alertes.push({ code: 'jamais_active', niveau: 'warning' });
  else if (joursSansActivite >= JOURS_INACTIVITE) alertes.push({ code: 'inactive', niveau: 'warning', n: joursSansActivite });
  if (c.eleves > 0 && c.codes_fiches === 0 && c.comptes_famille === 0) alertes.push({ code: 'fiches_jamais_remises', niveau: 'info' });
  if (c.sans_numero > 0) alertes.push({ code: 'eleves_sans_numero', niveau: 'info', n: c.sans_numero });

  return {
    ecole: { id: etab.id, nom_fr: etab.nom_fr, code: etab.code, actif: etab.actif },
    periode: jours,
    derniere_activite: derniereActivite,
    actifs: actifs.map(a => ({ profil: a.profil, nb: n(a.nb) })),
    modules: modules.map(m => ({ module: m.module, nb: n(m.nb), jours: n(m.jours) })),
    taille: taille ? {
      jour: jourUtc(taille.jour), photos_octets: n(taille.photos_octets), nb_eleves: taille.nb_eleves, nb_notes: taille.nb_notes,
      nb_absences: taille.nb_absences, nb_notifications: taille.nb_notifications, nb_messages: taille.nb_messages,
    } : null,
    chiffres: c,
    alertes,
  };
}
