/**
 * Import PROD — Personnel FICAAM (roster Français + Arabe collecté via Google Forms).
 *
 * Source : prisma/data/personnel-ficaam.csv (32 lignes déjà nettoyées/mappées).
 *          Données personnelles : fichier NON versionné (.gitignore), à déposer
 *          localement avant de rejouer l'import.
 * Cible  : la plus ancienne école en base (DATABASE_URL=<url prod> pour la prod).
 *
 * Crée, pour chaque ligne, un Utilisateur (rôle de login « professeur ») + un
 * Personnel 1-1. La *fonction* (ENSEIGNANT / AGENT_ENTRETIEN) n'est qu'un attribut
 * descriptif — elle ne donne aucun droit ; tous les comptes ont le rôle professeur.
 *
 * DRY-RUN par défaut ; --apply pour écrire. Idempotent :
 *  - dédup sur les utilisateurs ACTIFS (nom_fr + prenom_fr, insensible casse/accents) ;
 *    un re-run ne recrée pas un personnel déjà actif.
 *  - les fiches soft-deletées (actif=false, identifiant suffixé `_deleted_…`) sont
 *    ignorées → un personnel supprimé puis re-listé est recréé en fiche neuve.
 *
 * Mot de passe temporaire ALÉATOIRE, différent pour chaque compte, +
 * must_change_password=true (changement imposé à la 1re connexion). Les identifiants
 * sont exportés au fil de l'eau dans `_credentials_ficaam_<horodatage>.csv` (NON commité,
 * lisible par son seul propriétaire) : remettre à chaque agent SA ligne, puis supprimer
 * le fichier. Les mots de passe ne sont jamais affichés dans la console.
 *
 *   tsx prisma/personnel-ficaam/import.ts             # dry-run
 *   DATABASE_URL=<url prod> tsx prisma/personnel-ficaam/import.ts --apply
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { parseFile } from 'fast-csv';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { genererMatricule } from '../../src/utils/matricule';
import { genererMotDePasseTemporaire } from '../../src/utils/passwordPolicy';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const CSV = join(__dirname, '..', 'data', 'personnel-ficaam.csv');
// Un fichier par exécution : un second passage n'écrase pas les mots de passe du premier.
const CREDENTIALS_OUT = join(__dirname, `_credentials_ficaam_${new Date().toISOString().replace(/[:.]/g, '-')}.csv`);

interface Row {
  nom_fr: string; prenom_fr: string; sexe: string; fonction: string;
  specialite_fr: string; telephone: string; email: string; poste_fr: string;
}

const slug = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9]/g, '');

/** Clé de dédup : nom+prénom normalisés (insensible casse/accents/espaces). */
const personKey = (nom: string, prenom: string) => `${slug(nom)}|${slug(prenom)}`;

/** Identifiants forcés (cas où `premier-prénom.nom` n'est pas idéal), keyés personKey. */
const IDENTIFIANT_OVERRIDES: Record<string, string> = {
  'ndiaye|elhadjidame': 'elhadji.ndiaye', // « El Hadji Dame Ndiaye » → premier mot « El » trop court
};

function loadCsv(): Promise<Row[]> {
  return new Promise((resolve, reject) => {
    const rows: Row[] = [];
    parseFile(CSV, { headers: true, ignoreEmpty: true })
      .on('error', reject)
      .on('data', (r: Row) => rows.push(r))
      .on('end', () => resolve(rows));
  });
}

async function main() {
  console.log(`\n━━━ Import Personnel FICAAM ${APPLY ? '' : '(DRY-RUN — relancer avec --apply pour écrire)'} ━━━`);

  // Jamais l'établissement technique PLATEFORME : la plus ancienne vraie école, comme seed-prod.cjs.
  const etab = await prisma.etablissement.findFirst({
    where: { est_plateforme: false },
    orderBy: { created_at: 'asc' },
    select: { id: true, code: true, nom_fr: true },
  });
  if (!etab) throw new Error('Aucun établissement en base.');

  const roleProf = await prisma.role.findFirst({ where: { libelle_fr: 'professeur' }, select: { id: true } });
  if (!roleProf) throw new Error('Rôle « professeur » introuvable.');

  const rows = await loadCsv();
  console.log(`Établissement : ${etab.nom_fr} (${etab.code}) · ${rows.length} lignes dans le CSV`);

  // ── Index des comptes ACTIFS pour la dédup (nom+prénom) ────────────────────
  const actifs = await prisma.utilisateur.findMany({
    where: { etablissement_id: etab.id, actif: true },
    select: { nom_fr: true, prenom_fr: true },
  });
  const actifsKeys = new Set(actifs.map(u => personKey(u.nom_fr, u.prenom_fr ?? '')));

  // ── Identifiants déjà pris (TOUS, actifs + supprimés) pour éviter collision ──
  const tousIdents = new Set(
    (await prisma.utilisateur.findMany({ where: { etablissement_id: etab.id }, select: { identifiant: true } }))
      .map(u => u.identifiant),
  );

  let crees = 0, skipped = 0;

  for (const r of rows) {
    const key = personKey(r.nom_fr, r.prenom_fr);
    if (actifsKeys.has(key)) {
      console.log(`  ⏭️  SKIP  ${r.prenom_fr} ${r.nom_fr} — déjà actif en prod`);
      skipped++;
      continue;
    }

    // identifiant = <premier prénom>.<nom> (ou override), suffixe numérique si déjà pris
    const base = IDENTIFIANT_OVERRIDES[key] ?? `${slug(r.prenom_fr.split(' ')[0])}.${slug(r.nom_fr)}`;
    let identifiant = base, n = 2;
    while (tousIdents.has(identifiant)) identifiant = `${base}${n++}`;
    tousIdents.add(identifiant);

    const matricule = APPLY ? await genererMatricule(etab.id, 'P') : `CAAM-P-26-(auto)`;

    console.log(`  ✅ CRÉER ${r.prenom_fr} ${r.nom_fr} · ${r.fonction} · id=${identifiant} · mat=${matricule}`);

    if (APPLY) {
      const motDePasse = genererMotDePasseTemporaire();
      const hash = await bcrypt.hash(motDePasse, 10);
      // Écrit AVANT la création : si l'import s'arrête en route, aucun compte créé n'a un mot de passe perdu.
      if (crees === 0) {
        writeFileSync(CREDENTIALS_OUT, 'nom,prenom,identifiant,matricule,mot_de_passe_initial\n', { mode: 0o600, flag: 'wx' });
      }
      appendFileSync(CREDENTIALS_OUT, `${r.nom_fr},${r.prenom_fr},${identifiant},${matricule},${motDePasse}\n`);
      const u = await prisma.utilisateur.create({
        data: {
          etablissement_id: etab.id,
          role_id: roleProf.id,
          nom_fr: r.nom_fr,
          prenom_fr: r.prenom_fr || null,
          sexe: r.sexe || null,
          identifiant,
          email: r.email || null,
          mot_de_passe: hash,
          must_change_password: true,
        },
      });
      await prisma.personnel.create({
        data: {
          utilisateur_id: u.id,
          matricule,
          fonction: r.fonction || 'ENSEIGNANT',
          specialite_fr: r.specialite_fr || null,
          telephone: r.telephone || null,
          poste_fr: r.poste_fr || null,
        },
      });
    }
    crees++;
  }

  console.log(`\nRésumé : ${crees} ${APPLY ? 'créés' : 'à créer'} · ${skipped} skippés (déjà actifs)`);

  if (APPLY && crees) {
    console.log(`🔑 Identifiants exportés → ${CREDENTIALS_OUT} (un mot de passe par compte ; à supprimer après remise)`);
  } else if (!APPLY) {
    console.log(`(dry-run : aucune écriture · l'export des identifiants se fait avec --apply)`);
  }
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
