import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma, { contexteTenant } from '../../config/database';

// Tables sans etablissement_id, isolées par leur parent (migration rls_tables_filles_lot1) : même une
// requête qui OUBLIE le filtre d'école ne lit, ne modifie et n'écrit rien chez une autre école.

const RUN = randomUUID().slice(0, 6).toUpperCase();
const E = { a: `rf-a-${RUN}`, b: `rf-b-${RUN}` };
type Cote = keyof typeof E;
const id = (table: string, c: Cote) => `rf-${table}-${c}-${RUN}`;
const dans = <T>(c: Cote, fn: () => Promise<T>) => contexteTenant.run({ etablissement_id: E[c] }, async () => await fn());
const etabs = { in: [E.a, E.b] };

// Chaque table : une nouvelle ligne rattachée au parent de l'école `c`.
const LIGNES: Record<string, (c: Cote, cle: string) => Record<string, unknown>> = {
  personnel: (c, cle) => ({ id: cle, utilisateur_id: id(cle.includes('neuf') ? 'libre' : 'user', c) }),
  refreshToken: (c, cle) => ({ id: cle, utilisateur_id: id('user', c), expires_at: new Date(Date.now() + 1e7) }),
  paiementPersonnel: (c, cle) => ({ id: cle, personnel_id: id('personnel', c), mois: 1, annee: 2026, montant_brut: 1, net_a_payer: 1 }),
  parent: (c, cle) => ({ id: cle, eleve_id: id('eleve', c), nom_fr: 'Ndiaye', lien: 'mere', telephone: '770000000' }),
  paiementEleve: (c, cle) => ({ id: cle, eleve_id: id('eleve', c), type: 'mensualite', montant: 1 }),
  note: (c, cle) => ({ id: cle, eleve_id: id('eleve', c), matiere_id: id('matiere', c), annee_scolaire_id: id('annee', c), periode: cle.includes('neuf') ? 2 : 1, valeur: 10 }),
  bulletin: (c, cle) => ({ id: cle, eleve_id: id('eleve', c), annee_scolaire_id: id('annee', c), filiere: 'FR', periode: cle.includes('neuf') ? 2 : 1 }),
  inscription: (c, cle) => ({ id: cle, eleve_id: id('eleve', c), annee_scolaire_id: id('annee', c) }),
};
const TABLES = Object.keys(LIGNES);
// Champ modifiable de chaque table, pour l'essai de modification croisée.
const MODIF: Record<string, Record<string, unknown>> = {
  personnel: { poste_fr: 'x' }, refreshToken: { revoked: true }, paiementPersonnel: { statut: 'x' }, parent: { nom_fr: 'x' },
  paiementEleve: { statut: 'x' }, note: { commentaire: 'x' }, bulletin: { appreciation: 'x' }, inscription: { statut: 'x' },
};
interface Table {
  findMany(a: unknown): Promise<{ id: string }[]>; create(a: unknown): Promise<{ id: string }>;
  updateMany(a: unknown): Promise<{ count: number }>; deleteMany(a: unknown): Promise<{ count: number }>;
}
const table = (t: string) => (prisma as unknown as Record<string, Table>)[t];

async function nettoyer() {
  for (const t of ['paiementEleve', 'note', 'bulletin', 'inscription', 'parent']) await table(t).deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.paiementPersonnel.deleteMany({ where: { personnel: { utilisateur: { etablissement_id: etabs } } } });
  await prisma.personnel.deleteMany({ where: { utilisateur: { etablissement_id: etabs } } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.matiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.anneeScolaire.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.filiere.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.etablissement.deleteMany({ where: { id: etabs } });
}

beforeAll(async () => {
  const role = await prisma.role.upsert({ where: { libelle_fr: 'professeur' }, update: {}, create: { libelle_fr: 'professeur' } });
  for (const c of ['a', 'b'] as const) {
    const etablissement_id = E[c];
    await prisma.etablissement.create({ data: { id: etablissement_id, nom_fr: `RF ${c}`, code: `F${c.toUpperCase()}${RUN.slice(0, 4)}` } });
    await prisma.anneeScolaire.create({ data: { id: id('annee', c), etablissement_id, libelle: '2026-2027', date_debut: new Date('2026-10-01'), date_fin: new Date('2027-07-01') } });
    await prisma.filiere.create({ data: { id: id('filiere', c), etablissement_id, code: 'FR', nom_fr: 'Français' } });
    await prisma.matiere.create({ data: { id: id('matiere', c), etablissement_id, nom_fr: 'Calcul', filiere_id: id('filiere', c) } });
    await prisma.eleve.create({ data: { id: id('eleve', c), etablissement_id, matricule: id('mat', c), nom_fr: 'Sow', prenom_fr: 'Awa', sexe: 'F', date_naissance: new Date('2015-01-01') } });
    for (const u of ['user', 'libre']) await prisma.utilisateur.create({ data: { id: id(u, c), etablissement_id, role_id: role.id, identifiant: u, mot_de_passe: 'x', nom_fr: 'Fall', prenom_fr: 'Ali' } });
    for (const t of TABLES) await table(t).create({ data: LIGNES[t](c, id(t, c)) });
  }
});
afterAll(async () => { await nettoyer(); await prisma.$disconnect(); });

describe.each(TABLES)('RLS par le parent — %s', (t) => {
  const deux = { where: { id: { in: [id(t, 'a'), id(t, 'b')] } } };

  it('une lecture sans filtre ne voit que son école', async () => {
    expect((await dans('a', () => table(t).findMany(deux))).map(l => l.id)).toEqual([id(t, 'a')]);
    expect((await dans('b', () => table(t).findMany(deux))).map(l => l.id)).toEqual([id(t, 'b')]);
    expect(await table(t).findMany(deux)).toHaveLength(2); // hors contexte : connexion, scripts
  });

  it('modifier ou supprimer la ligne d\'une autre école est sans effet', async () => {
    const cible = { where: { id: id(t, 'b') } };
    expect((await dans('a', () => table(t).updateMany({ ...cible, data: MODIF[t] }))).count).toBe(0);
    expect((await dans('a', () => table(t).deleteMany(cible))).count).toBe(0);
    expect(await table(t).findMany(cible)).toHaveLength(1);
  });

  it('écrire chez soi marche ; chez une autre école, la base refuse', async () => {
    const neuf = `rf-neuf-${t}-${RUN}`;
    await expect(dans('a', () => table(t).create({ data: LIGNES[t]('b', neuf) }))).rejects.toThrow(/row-level security/);
    expect((await dans('a', () => table(t).create({ data: LIGNES[t]('a', neuf) }))).id).toBe(neuf);
  });

  it('modifier la ligne de son école marche toujours', async () => {
    expect((await dans('a', () => table(t).updateMany({ where: { id: id(t, 'a') }, data: MODIF[t] }))).count).toBe(1);
  });
});
