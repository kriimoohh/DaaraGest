import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma, { contexteTenant } from '../../config/database';

// Tables sans etablissement_id, isolées par leur parent (migrations rls_tables_filles_lot1 et lot2) : même une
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
// Lot 2. `cible` désigne un second parent libre, pour créer une ligne neuve sans heurter une clé unique.
const libre = (cle: string, table: string) => (cle.includes('neuf') ? `${table}2` : table);
Object.assign(LIGNES, {
  classeMatiere: (c, cle) => ({ id: cle, classe_id: id('classe', c), matiere_id: id(libre(cle, 'matiere'), c) }),
  classeMatierePeriode: (c, cle) => ({ id: cle, classe_id: id('classe', c), matiere_id: id('matiere', c), periode: cle.includes('neuf') ? 2 : 1, coeff: 1, note_max: 20 }),
  inscriptionClasse: (c, cle) => ({ id: cle, inscription_id: id('inscription', c), classe_id: id('classe', c), filiere_id: id(libre(cle, 'filiere'), c) }),
  personnelMatiereClasse: (c, cle) => ({ id: cle, personnel_id: id('personnel', c), classe_id: id('classe', c), matiere_id: id('matiere', c), annee_scolaire_id: id('annee', c) }),
  personnelCarte: (c, cle) => ({ id: cle, personnel_id: id('personnel', c), uid_nfc: cle }),
  pointage: (c, cle) => ({ id: cle, personnel_id: id('personnel', c), type: 'arrivee', uid_carte: 'x' }),
  heureTravail: (c, cle) => ({ id: cle, personnel_id: id('personnel', c), date_jour: new Date('2026-10-05') }),
  presencePersonnel: (c, cle) => ({ id: cle, personnel_id: id('personnel', c), date: new Date(cle.includes('neuf') ? '2026-10-06' : '2026-10-05'), statut: 'present' }),
  conversationParticipant: (c, cle) => ({ id: cle, conversation_id: id('conversation', c), utilisateur_id: id(cle.includes('neuf') ? 'libre' : 'user', c) }),
  messageConversation: (c, cle) => ({ id: cle, conversation_id: id('conversation', c), expediteur_id: id('user', c), corps: 'x' }),
  noteEvaluation: (c, cle) => ({ id: cle, evaluation_id: id('evaluation', c), eleve_id: id(libre(cle, 'eleve'), c) }),
  inscriptionActivite: (c, cle) => ({ id: cle, activite_id: id('activite', c), eleve_id: id(libre(cle, 'eleve'), c), annee_scolaire_id: id('annee', c) }),
  evaluationActivite: (c, cle) => ({ id: cle, inscription_activite_id: id('inscriptionActivite', c) }),
  seanceActivite: (c, cle) => ({ id: cle, activite_id: id('activite', c), date: new Date('2026-10-05') }),
  presenceActivite: (c, cle) => ({ id: cle, seance_id: id('seanceActivite', c), eleve_id: id(libre(cle, 'eleve'), c), statut: 'present' }),
} satisfies typeof LIGNES);
const TABLES = Object.keys(LIGNES);
// Tables de liaison : le second parent, que la base contrôle aussi à l'écriture.
const LIAISONS: [string, string, string][] = [
  ['classeMatiere', 'matiere_id', 'matiere2'], ['classeMatierePeriode', 'matiere_id', 'matiere'], ['inscriptionClasse', 'inscription_id', 'inscription'],
  ['personnelMatiereClasse', 'personnel_id', 'personnel'], ['personnelMatiereClasse', 'matiere_id', 'matiere'],
  ['conversationParticipant', 'utilisateur_id', 'libre'], ['messageConversation', 'expediteur_id', 'user'], ['noteEvaluation', 'eleve_id', 'eleve'],
  ['inscriptionActivite', 'eleve_id', 'eleve'], ['presenceActivite', 'eleve_id', 'eleve'],
];
// Champ modifiable de chaque table, pour l'essai de modification croisée.
const MODIF: Record<string, Record<string, unknown>> = {
  personnel: { poste_fr: 'x' }, refreshToken: { revoked: true }, paiementPersonnel: { statut: 'x' }, parent: { nom_fr: 'x' },
  paiementEleve: { statut: 'x' }, note: { commentaire: 'x' }, bulletin: { appreciation: 'x' }, inscription: { statut: 'x' },
  classeMatiere: { evaluee: false }, classeMatierePeriode: { coeff: 2 }, inscriptionClasse: { created_at: new Date() },
  personnelMatiereClasse: { matiere_id: `rf-matiere-a-${RUN}` }, personnelCarte: { active: false }, pointage: { valide: false }, heureTravail: { duree_minutes: 5 },
  presencePersonnel: { motif: 'x' }, conversationParticipant: { derniere_lecture: new Date() }, messageConversation: { corps: 'y' }, noteEvaluation: { commentaire: 'x' },
  inscriptionActivite: { date_inscription: new Date() }, evaluationActivite: { appreciation: 'x' }, seanceActivite: { notes: 'x' }, presenceActivite: { statut: 'retard' },
};
interface Table {
  findMany(a: unknown): Promise<{ id: string }[]>; create(a: unknown): Promise<{ id: string }>;
  updateMany(a: unknown): Promise<{ count: number }>; deleteMany(a: unknown): Promise<{ count: number }>;
}
const table = (t: string) => (prisma as unknown as Record<string, Table>)[t];

async function nettoyer() {
  const parClasse = { where: { classe: { etablissement_id: etabs } } }, parPersonnel = { where: { personnel: { utilisateur: { etablissement_id: etabs } } } };
  await prisma.evaluation.deleteMany({ where: { etablissement_id: etabs } }); // cascade : notes d'évaluation
  await prisma.activite.deleteMany({ where: { etablissement_id: etabs } }); // cascade : inscriptions, séances, présences
  await prisma.conversation.deleteMany({ where: { etablissement_id: etabs } }); // cascade : participants, messages
  for (const t of ['classeMatiere', 'inscriptionClasse', 'personnelMatiereClasse']) await table(t).deleteMany(parClasse);
  await prisma.classeMatierePeriode.deleteMany({ where: { classe_id: { in: [id('classe', 'a'), id('classe', 'b')] } } });
  for (const t of ['personnelCarte', 'pointage', 'heureTravail', 'presencePersonnel']) await table(t).deleteMany(parPersonnel);
  for (const t of ['paiementEleve', 'note', 'bulletin', 'inscription', 'parent']) await table(t).deleteMany({ where: { eleve: { etablissement_id: etabs } } });
  await prisma.paiementPersonnel.deleteMany({ where: { personnel: { utilisateur: { etablissement_id: etabs } } } });
  await prisma.personnel.deleteMany({ where: { utilisateur: { etablissement_id: etabs } } });
  await prisma.utilisateur.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.eleve.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.classe.deleteMany({ where: { etablissement_id: etabs } });
  await prisma.niveau.deleteMany({ where: { etablissement_id: etabs } });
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
    for (const [f, code] of [['filiere', 'FR'], ['filiere2', 'AR']]) await prisma.filiere.create({ data: { id: id(f, c), etablissement_id, code, nom_fr: code } });
    for (const m of ['matiere', 'matiere2']) await prisma.matiere.create({ data: { id: id(m, c), etablissement_id, nom_fr: m, filiere_id: id('filiere', c) } });
    for (const e of ['eleve', 'eleve2']) await prisma.eleve.create({ data: { id: id(e, c), etablissement_id, matricule: id(e, c), nom_fr: 'Sow', prenom_fr: 'Awa', sexe: 'F', date_naissance: new Date('2015-01-01') } });
    for (const u of ['user', 'libre']) await prisma.utilisateur.create({ data: { id: id(u, c), etablissement_id, role_id: role.id, identifiant: u, mot_de_passe: 'x', nom_fr: 'Fall', prenom_fr: 'Ali' } });
    await prisma.niveau.create({ data: { id: id('niveau', c), etablissement_id, libelle: 'CI', ordre: 1 } });
    await prisma.classe.create({ data: { id: id('classe', c), etablissement_id, nom_fr: 'CI A', niveau_id: id('niveau', c), filiere_id: id('filiere', c), annee_scolaire_id: id('annee', c) } });
    await prisma.activite.create({ data: { id: id('activite', c), etablissement_id, nom_fr: 'Foot' } });
    await prisma.conversation.create({ data: { id: id('conversation', c), etablissement_id, sujet: 'x' } });
    await prisma.evaluation.create({ data: { id: id('evaluation', c), etablissement_id, classe_id: id('classe', c), matiere_id: id('matiere', c), annee_scolaire_id: id('annee', c), periode: 1, titre: 'x', type: 'DS', date: new Date('2026-11-01'), created_by: 'x' } });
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

describe('RLS — second parent des tables de liaison', () => {
  it.each(LIAISONS)('%s : %s d\'une autre école est refusé', async (t, colonne, parent) => {
    const cle = `rf-neuf-${t}-croise-${RUN}`;
    const data = { ...LIGNES[t]('a', cle), [colonne]: id(parent, 'b') };
    await expect(dans('a', () => table(t).create({ data }))).rejects.toThrow(/row-level security/);
  });
});
