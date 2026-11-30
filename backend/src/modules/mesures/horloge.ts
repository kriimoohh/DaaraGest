import { Prisma } from '@prisma/client';
import prisma, { horsIsolation } from '../../config/database';
import { captureError } from '../../config/sentry';
import { collecteur, jourUtc, type CollecteurMesures, type LigneActivite, type LigneUsage } from '../../utils/mesures';

// Horloge des mesures : chaque minute, écrit en base ce que le collecteur a compté ; une fois par jour,
// consolide les personnes actives de la veille et purge ce qui dépasse la durée de conservation.
// Les écritures AJOUTENT (ON CONFLICT … nb = nb + EXCLUDED.nb) : deux conteneurs qui tournent en même
// temps pendant un déploiement ne s'écrasent pas. Tout est idempotent ou additif.

export const CONSERVATION_JOURS = 90;
const TAILLE_LOT = 500;
// Si la base reste indisponible, on ne garde pas indéfiniment les compteurs en mémoire.
const PLAFOND_MEMOIRE = 50_000;

const lots = <T>(t: T[]) => Array.from({ length: Math.ceil(t.length / TAILLE_LOT) }, (_, i) => t.slice(i * TAILLE_LOT, (i + 1) * TAILLE_LOT));

const valeursUsage = (l: LigneUsage, temps: Prisma.Sql) => Prisma.sql`(
  ${l.etablissement_id}, ${temps}, ${l.profil}, ${l.methode}, ${l.route}, ${l.module},
  ${l.nb}, ${l.nb_4xx}, ${l.nb_5xx}, ${BigInt(l.duree_totale_ms)}, ${l.duree_max_ms},
  ${l.seaux[0]}, ${l.seaux[1]}, ${l.seaux[2]}, ${l.seaux[3]}, ${l.seaux[4]}, ${BigInt(l.octets)})`;

const AJOUT = (table: string) => Prisma.raw(`
  "nb" = "${table}"."nb" + EXCLUDED."nb",
  "nb_4xx" = "${table}"."nb_4xx" + EXCLUDED."nb_4xx",
  "nb_5xx" = "${table}"."nb_5xx" + EXCLUDED."nb_5xx",
  "duree_totale_ms" = "${table}"."duree_totale_ms" + EXCLUDED."duree_totale_ms",
  "duree_max_ms" = GREATEST("${table}"."duree_max_ms", EXCLUDED."duree_max_ms"),
  "d_100" = "${table}"."d_100" + EXCLUDED."d_100",
  "d_300" = "${table}"."d_300" + EXCLUDED."d_300",
  "d_1000" = "${table}"."d_1000" + EXCLUDED."d_1000",
  "d_3000" = "${table}"."d_3000" + EXCLUDED."d_3000",
  "d_plus" = "${table}"."d_plus" + EXCLUDED."d_plus",
  "octets" = "${table}"."octets" + EXCLUDED."octets"`);

const COLONNES = Prisma.raw(`"profil", "methode", "route", "module", "nb", "nb_4xx", "nb_5xx", "duree_totale_ms", "duree_max_ms", "d_100", "d_300", "d_1000", "d_3000", "d_plus", "octets"`);

async function ecrireUsage(usage: LigneUsage[]): Promise<void> {
  for (const lot of lots(usage)) {
    await prisma.$executeRaw`
      INSERT INTO "UsageApi" ("etablissement_id", "heure", ${COLONNES})
      VALUES ${Prisma.join(lot.map(l => valeursUsage(l, Prisma.sql`${l.heure}::timestamp`)))}
      ON CONFLICT ("etablissement_id", "heure", "profil", "methode", "route") DO UPDATE SET ${AJOUT('UsageApi')}`;
  }
  // Même chose par jour : plusieurs heures d'une même route fusionnent dans une ligne journalière.
  const parJour = new Map<string, LigneUsage>();
  for (const l of usage) {
    const cle = [l.etablissement_id, l.jour, l.profil, l.methode, l.route].join('\u0000');
    const j = parJour.get(cle);
    if (!j) { parJour.set(cle, { ...l, seaux: [...l.seaux] as LigneUsage['seaux'] }); continue; }
    j.nb += l.nb; j.nb_4xx += l.nb_4xx; j.nb_5xx += l.nb_5xx;
    j.duree_totale_ms += l.duree_totale_ms; j.duree_max_ms = Math.max(j.duree_max_ms, l.duree_max_ms);
    l.seaux.forEach((v, i) => { j.seaux[i] += v; });
    j.octets += l.octets;
  }
  for (const lot of lots([...parJour.values()])) {
    await prisma.$executeRaw`
      INSERT INTO "UsageApiJour" ("etablissement_id", "jour", ${COLONNES})
      VALUES ${Prisma.join(lot.map(l => valeursUsage(l, Prisma.sql`${l.jour}::date`)))}
      ON CONFLICT ("etablissement_id", "jour", "profil", "methode", "route") DO UPDATE SET ${AJOUT('UsageApiJour')}`;
  }
}

async function ecrireActivite(activite: LigneActivite[]): Promise<void> {
  for (const lot of lots(activite)) {
    await prisma.$executeRaw`
      INSERT INTO "ActiviteJour" ("etablissement_id", "jour", "profil", "acteur")
      VALUES ${Prisma.join(lot.map(a => Prisma.sql`(${a.etablissement_id}, ${a.jour}::date, ${a.profil}, ${a.acteur})`))}
      ON CONFLICT DO NOTHING`;
  }
}

/** Écrit en base le contenu du collecteur. En cas d'échec, le lot y est remis (dans la limite du plafond). */
export async function viderMesures(c: CollecteurMesures = collecteur): Promise<number> {
  const lot = c.vider();
  if (lot.usage.length === 0 && lot.activite.length === 0) return 0;
  try {
    await horsIsolation(async () => {
      if (lot.usage.length) await ecrireUsage(lot.usage);
      if (lot.activite.length) await ecrireActivite(lot.activite);
    });
    return lot.usage.length + lot.activite.length;
  } catch (err) {
    captureError(err);
    if (c.taille + lot.usage.length + lot.activite.length <= PLAFOND_MEMOIRE) c.restituer(lot);
    return 0;
  }
}

/** Personnes distinctes actives le jour `jour` (et sur les 7 / 30 jours qui s'y terminent). Idempotent. */
export async function consoliderActivite(jour: string): Promise<void> {
  await horsIsolation(() => prisma.$executeRaw`
    INSERT INTO "ActiviteResume" ("etablissement_id", "jour", "profil", "actifs_jour", "actifs_7j", "actifs_30j")
    SELECT "etablissement_id", ${jour}::date, "profil",
      COUNT(DISTINCT "acteur") FILTER (WHERE "jour" = ${jour}::date)::int,
      COUNT(DISTINCT "acteur") FILTER (WHERE "jour" > ${jour}::date - 7)::int,
      COUNT(DISTINCT "acteur")::int
    FROM "ActiviteJour"
    WHERE "jour" > ${jour}::date - 30 AND "jour" <= ${jour}::date
    GROUP BY "etablissement_id", "profil"
    ON CONFLICT ("etablissement_id", "jour", "profil") DO UPDATE SET
      "actifs_jour" = EXCLUDED."actifs_jour", "actifs_7j" = EXCLUDED."actifs_7j", "actifs_30j" = EXCLUDED."actifs_30j"`);
}

/** Supprime le détail horaire et les présences de plus de CONSERVATION_JOURS jours (les cumuls restent). */
export async function purgerMesures(maintenant = new Date()): Promise<void> {
  const limite = jourUtc(new Date(maintenant.getTime() - CONSERVATION_JOURS * 86_400_000));
  await horsIsolation(async () => {
    await prisma.$executeRaw`DELETE FROM "UsageApi" WHERE "heure" < ${limite}::timestamp`;
    await prisma.$executeRaw`DELETE FROM "ActiviteJour" WHERE "jour" < ${limite}::date`;
  });
}

let derniereConsolidation = '';

/** Un tour d'horloge : vidage, puis (une fois par jour) consolidation de la veille et purge. */
export async function tourMesures(maintenant = new Date()): Promise<void> {
  await viderMesures();
  const aujourdhui = jourUtc(maintenant);
  if (derniereConsolidation === aujourdhui) return;
  await consoliderActivite(jourUtc(new Date(maintenant.getTime() - 86_400_000)));
  await purgerMesures(maintenant);
  derniereConsolidation = aujourdhui;
}

let minuteur: NodeJS.Timeout | null = null;
let enCours = false;

export function demarrerHorlogeMesures(periodeMs = 60_000): void {
  if (minuteur) return;
  minuteur = setInterval(() => {
    if (enCours) return;
    enCours = true;
    tourMesures().catch(captureError).finally(() => { enCours = false; });
  }, periodeMs);
  minuteur.unref();
}

/** Arrêt : stoppe l'horloge et écrit ce qui reste en mémoire. */
export async function arreterHorlogeMesures(): Promise<void> {
  if (minuteur) clearInterval(minuteur);
  minuteur = null;
  await viderMesures().catch(captureError);
}
