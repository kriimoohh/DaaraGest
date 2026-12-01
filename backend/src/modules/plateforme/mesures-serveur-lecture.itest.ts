import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { performance, capacite, ficheEcole, seauP95, croissanceParJour, MIN_APPELS_LENTEUR } from './mesures.service';

// Tableau de bord de la plateforme (phase 2.2) : routes lentes / appelées / en erreur, PDF et état du
// processus ; taille de la base et projection ; fiche santé d'une école et ses points d'attention.
// Date figée dans le passé : seules les données de ce test tombent dans les fenêtres.

const RUN = randomUUID().slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
const EA = `msl-a-${RUN}`, EB = `msl-b-${RUN}`;
const MAINTENANT = new Date('2025-03-15T12:00:00Z');
const J = (iso: string) => new Date(`${iso}T00:00:00Z`);
const JOURS_BASE = ['2025-02-13', '2025-03-01', '2025-03-15'];
const ADM = `msl-adm-${RUN}`;
const eleveAvec = `msl-el1-${RUN}`, eleveSans = `msl-el2-${RUN}`;

async function nettoyer() {
  const where = { etablissement_id: { in: [EA, EB] } };
  await prisma.usageApiJour.deleteMany({ where });
  await prisma.activiteJour.deleteMany({ where });
  await prisma.tailleEcole.deleteMany({ where });
  await prisma.notificationFamille.deleteMany({ where });
  await prisma.mesureServeur.deleteMany({ where: { instance: `test-${RUN}` } });
  await prisma.tailleBase.deleteMany({ where: { jour: { in: JOURS_BASE.map(J) } } });
  await prisma.parent.deleteMany({ where: { eleve: { etablissement_id: { in: [EA, EB] } } } });
  await prisma.eleve.deleteMany({ where });
  await prisma.utilisateur.deleteMany({ where });
  await prisma.etablissement.deleteMany({ where: { id: { in: [EA, EB] } } });
}

beforeAll(async () => {
  await nettoyer();
  await prisma.etablissement.createMany({ data: [
    { id: EA, nom_fr: 'Alpha', code: `SA${RUN.slice(0, 4)}` },
    { id: EB, nom_fr: 'Beta', code: `SB${RUN.slice(0, 4)}` },
  ] });
  const u = (route: string, nb: number, seaux: number[], extra: Record<string, number> = {}) => ({
    etablissement_id: EA, jour: J('2025-03-14'), profil: 'admin', methode: 'GET', route, module: route.split('/')[3], nb,
    duree_totale_ms: BigInt(extra.total ?? nb * 50), duree_max_ms: extra.max ?? 100, nb_5xx: extra.e ?? 0,
    d_100: seaux[0], d_300: seaux[1], d_1000: seaux[2], d_3000: seaux[3], d_plus: seaux[4],
  });
  await prisma.usageApiJour.createMany({ data: [
    u('/api/v1/bulletins/pdf', 40, [0, 0, 10, 20, 10], { total: 40 * 2500, max: 9000, e: 3 }),  // lente
    u('/api/v1/eleves', 500, [490, 10, 0, 0, 0]),                                            // très appelée, rapide
    u('/api/v1/rapports/rare', 5, [0, 0, 0, 0, 5], { total: 5 * 8000 }),                      // lente mais trop rare
    { ...u('/api/v1/x', 9000, [9000, 0, 0, 0, 0]), route: '(inconnue)', module: '(inconnue)' }, // 404 : hors classements
  ] });
  await prisma.mesureServeur.createMany({ data: [
    { instance: `test-${RUN}`, horodatage: new Date('2025-03-14T10:00:00Z'), rss_mo: 300, tas_mo: 120, lag_p99_ms: 12, requetes: 100, pdf_nb: 4, pdf_echecs: 1, pdf_duree_ms: 8000 },
    { instance: `test-${RUN}`, horodatage: new Date('2025-03-14T10:05:00Z'), rss_mo: 320, tas_mo: 130, lag_p99_ms: 40, requetes: 80, pdf_nb: 2, pdf_echecs: 0, pdf_duree_ms: 4000 },
  ] });
  // Base : +100 Mo en 30 jours (13/02 → 15/03 hors fenêtre des 30 derniers jours pour le premier point).
  await prisma.tailleBase.createMany({ data: [
    { jour: J('2025-02-13'), table_nom: '(base)', octets: BigInt(1_000_000_000) },
    { jour: J('2025-03-01'), table_nom: '(base)', octets: BigInt(1_050_000_000) },
    { jour: J('2025-03-15'), table_nom: '(base)', octets: BigInt(1_120_000_000) },
    { jour: J('2025-03-15'), table_nom: 'PhotoRendu', octets: BigInt(600_000_000) },
    { jour: J('2025-03-15'), table_nom: 'Note', octets: BigInt(90_000_000) },
  ] });
  await prisma.tailleEcole.create({ data: { etablissement_id: EA, jour: J('2025-03-15'), photos_octets: BigInt(500_000_000), nb_eleves: 2, nb_notes: 40, nb_absences: 3, nb_notifications: 5, nb_messages: 1 } });
  await prisma.notificationFamille.createMany({ data: ['envoyee', 'envoyee', 'echec', 'aucun_appareil'].map(statut => ({
    etablissement_id: EA, telephone: '+221770000000', type: 'absence', titre: 't', corps: 'c', statut, created_at: new Date('2025-03-14T08:00:00Z'),
  })) });

  // Fiche : EA active aujourd'hui, un élève sans numéro de parent, un admin bloqué ; EB inactive depuis 14 j.
  await prisma.activiteJour.createMany({ data: [
    { etablissement_id: EA, jour: J('2025-03-15'), profil: 'admin', acteur: 'a1' },
    { etablissement_id: EA, jour: J('2025-03-14'), profil: 'enseignant', acteur: 'p1' },
    { etablissement_id: EA, jour: J('2025-03-13'), profil: 'enseignant', acteur: 'p2' },
    { etablissement_id: EB, jour: J('2025-03-01'), profil: 'admin', acteur: 'b1' },
  ] });
  for (const [id, tel] of [[eleveAvec, '+221771111111'], [eleveSans, null]] as const) {
    await prisma.eleve.create({ data: { id, etablissement_id: EA, matricule: id, nom_fr: 'Test', prenom_fr: 'E', sexe: 'F', date_naissance: new Date('2015-01-01') } });
    await prisma.parent.create({ data: { eleve_id: id, nom_fr: 'P', lien: 'mere', telephone: tel ?? '', telephone_norm: tel } });
  }
  const roleAdmin = await prisma.role.upsert({ where: { libelle_fr: 'admin' }, update: {}, create: { libelle_fr: 'admin' } });
  await prisma.utilisateur.create({ data: { id: ADM, etablissement_id: EA, role_id: roleAdmin.id, nom_fr: 'Adm', identifiant: `adm-${RUN}`, mot_de_passe: 'x', verrouille_jusqu: new Date(Date.now() + 3_600_000) } });
});

afterAll(async () => {
  await nettoyer();
  await prisma.$disconnect();
});

describe('outils', () => {
  it('seauP95 : premier seau où le cumul atteint 95 %', () => {
    expect(seauP95([0, 0, 0, 0, 0])).toBe(0);
    expect(seauP95([490, 10, 0, 0, 0])).toBe(0);
    expect(seauP95([90, 5, 5, 0, 0])).toBe(1);
    expect(seauP95([0, 0, 10, 20, 10])).toBe(4);
  });
  it('croissanceParJour : pente entre le premier et le dernier relevé', () => {
    expect(croissanceParJour([{ jour: '2025-03-01', octets: 100 }])).toBeNull();
    expect(croissanceParJour([{ jour: '2025-03-01', octets: 100 }, { jour: '2025-03-11', octets: 300 }])).toBe(20);
  });
});

describe('performance', () => {
  it('routes lentes (assez appelées), très appelées et en erreur ; PDF et processus', async () => {
    const p = await performance(30, MAINTENANT);
    const lente = p.lentes.find(r => r.route === '/api/v1/bulletins/pdf');
    expect(lente).toMatchObject({ nb: 40, nb_5xx: 3, duree_moy_ms: 2500, duree_max_ms: 9000, p95_seau: 4 });
    expect(p.lentes.findIndex(r => r.route === '/api/v1/bulletins/pdf')).toBeLessThan(p.lentes.findIndex(r => r.route === '/api/v1/eleves'));
    expect(p.lentes.some(r => r.route === '/api/v1/rapports/rare')).toBe(false); // < MIN_APPELS_LENTEUR
    expect(MIN_APPELS_LENTEUR).toBeGreaterThan(5);
    expect(p.appelees[0].route).toBe('/api/v1/eleves');
    expect(p.appelees.some(r => r.route === '(inconnue)')).toBe(false);
    expect(p.erreurs.map(r => r.route)).toContain('/api/v1/bulletins/pdf');
    expect(p.pdf.find(x => x.jour === '2025-03-14')).toMatchObject({ nb: 6, echecs: 1, duree_moy_ms: 2000 });
    expect(p.serveur.pas).toBe('day');
    const pt = p.serveur.points.find(x => x.t.startsWith('2025-03-14'));
    expect(pt).toMatchObject({ rss_mo: 310, lag_p99_ms: 40, requetes: 180 });
    expect((await performance(7, MAINTENANT)).serveur.pas).toBe('hour');
  });
});

describe('capacité', () => {
  it('taille actuelle, croissance sur 30 jours et projection, tables, écoles, notifications', async () => {
    const c = await capacite(30, MAINTENANT);
    expect(c.base.actuelle).toBe(1_120_000_000);
    expect(c.base.croissance_jour).toBe(5_000_000);           // (1120 − 1050) Mo sur 14 jours
    expect(c.base.projection_30j).toBe(1_270_000_000);
    expect(c.tables.slice(0, 2).map(t => t.table)).toEqual(['PhotoRendu', 'Note']);
    expect(c.ecoles.find(e => e.id === EA)).toMatchObject({ photos_octets: 500_000_000, nb_notes: 40 });
    expect(c.ecoles.find(e => e.id === EB)).toMatchObject({ photos_octets: 0 });
    expect(c.notifications).toMatchObject({ envoyee: 2, echec: 1, aucun_appareil: 1 });
  });
});

describe('fiche santé d\'une école', () => {
  it('activité, modules, volume et points d\'attention', async () => {
    const f = (await ficheEcole(EA, 30, MAINTENANT))!;
    expect(f.derniere_activite).toBe('2025-03-15');
    expect(f.actifs).toEqual([{ profil: 'enseignant', nb: 2 }, { profil: 'admin', nb: 1 }]);
    expect(f.modules.map(m => m.module)).toEqual(expect.arrayContaining(['bulletins', 'eleves']));
    expect(f.taille).toMatchObject({ nb_notes: 40 });
    expect(f.chiffres).toMatchObject({ eleves: 2, sans_numero: 1, admins_bloques: 1 });
    expect(f.alertes.map(a => a.code)).toEqual(['admin_bloque', 'fiches_jamais_remises', 'eleves_sans_numero']);
  });

  it('école inactive depuis 7 jours ou plus ; école inconnue', async () => {
    const f = (await ficheEcole(EB, 30, MAINTENANT))!;
    expect(f.alertes).toContainEqual({ code: 'inactive', niveau: 'warning', n: 14 });
    expect(await ficheEcole('inconnue', 30, MAINTENANT)).toBeNull();
  });
});
