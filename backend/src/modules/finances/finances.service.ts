import { TYPE_LABELS_PAIEMENT } from '../../utils/libellesPaiement';
import prisma from '../../config/database';
import { logAction } from '../../utils/audit';
import { PaiementEleveInput, BulkPaiementEleveInput, UpdatePaiementEleveInput, PaiementPersonnelInput } from './finances.schema';
import { NotFoundError } from '../../utils/errors';
import { declencherPaiementsRecus } from '../alertes/alertes-paiements';
import { assertInscriptionDeLEcole } from '../../utils/appartenance';

// Numéros de reçu REC-AAAAMMJJ-NNNNNN, à la suite DANS l'école (compteur de MatriculeCounter, type 'R').
// Au premier appel, le compteur reprend après le dernier reçu de l'école : la suite était commune à toutes.
async function genererRecus(etablissement_id: string, n: number): Promise<string[]> {
  const cle = { etablissement_id, type: 'R', annee: '00' };
  if (!await prisma.matriculeCounter.findUnique({ where: { etablissement_id_type_annee: cle } })) {
    const [{ max }] = await prisma.$queryRaw<[{ max: number }]>`
      SELECT COALESCE(MAX(substring(p.recu_numero from '^REC-[0-9]{8}-([0-9]{1,9})$')::int), 0)::int AS max
      FROM "PaiementEleve" p JOIN "Eleve" e ON e.id = p.eleve_id WHERE e.etablissement_id = ${etablissement_id}`;
    await prisma.matriculeCounter.createMany({ data: [{ ...cle, last_value: max }], skipDuplicates: true });
  }
  const { last_value } = await prisma.matriculeCounter.update({
    where: { etablissement_id_type_annee: cle }, data: { last_value: { increment: n } },
  });
  const jour = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return Array.from({ length: n }, (_, i) => `REC-${jour}-${String(last_value - n + 1 + i).padStart(6, '0')}`);
}

// Mensualité de l'école : le tarif MENSUALITE de Paramètres > Tarifs, sinon l'ancien réglage de ConfigNotes.
export async function mensualiteDe(etablissement_id: string): Promise<number> {
  const [tarif, config] = await Promise.all([
    prisma.tarif.findFirst({ where: { etablissement_id, code: 'MENSUALITE', actif: true }, select: { montant_defaut: true } }),
    prisma.configNotes.findUnique({ where: { etablissement_id }, select: { montant_mensualite: true } }),
  ]);
  return Number(tarif?.montant_defaut ?? config?.montant_mensualite ?? 7500);
}

export type PaiementEleveFiltres = { search?: string; type?: string; mois?: number; annee?: number; statut?: string };

const PAIEMENT_ELEVE_INCLUDE = {
  eleve: { select: { id: true, nom_fr: true, prenom_fr: true, matricule: true } },
} as const;

// Construit le filtre Prisma commun (liste paginée + exports).
function buildPaiementEleveWhere(etablissement_id: string, f: PaiementEleveFiltres): Record<string, unknown> {
  const eleveWhere: Record<string, unknown> = { etablissement_id };
  if (f.search) {
    eleveWhere.OR = [
      { nom_fr: { contains: f.search, mode: 'insensitive' } },
      { matricule: { contains: f.search, mode: 'insensitive' } },
    ];
  }
  const where: Record<string, unknown> = { eleve: eleveWhere };
  if (f.type) where.type = f.type;
  if (f.mois) where.mois = f.mois;
  if (f.annee) where.annee = f.annee;
  if (f.statut === 'paye') where.statut = 'paye';
  if (f.statut === 'impaye') where.statut = { not: 'paye' };
  return where;
}

export async function listerPaiementsEleves(
  etablissement_id: string,
  page = 1,
  search?: string,
  type?: string,
  mois?: number,
  annee?: number,
  statut?: string,
) {
  const limit = 20;
  const skip = (page - 1) * limit;
  const where = buildPaiementEleveWhere(etablissement_id, { search, type, mois, annee, statut });

  const [total, items] = await Promise.all([
    prisma.paiementEleve.count({ where }),
    prisma.paiementEleve.findMany({
      where,
      skip,
      take: limit,
      include: PAIEMENT_ELEVE_INCLUDE,
      orderBy: { created_at: 'desc' },
    }),
  ]);

  return { total, page, limit, data: items };
}

// Tous les paiements correspondant aux filtres (sans pagination) — pour les exports.
export async function listerTousPaiementsElevesFiltres(etablissement_id: string, f: PaiementEleveFiltres) {
  return prisma.paiementEleve.findMany({
    where: buildPaiementEleveWhere(etablissement_id, f),
    include: PAIEMENT_ELEVE_INCLUDE,
    orderBy: { created_at: 'desc' },
  });
}

// PDF imprimable de la liste des paiements filtrés (A4 paysage).
export async function genererPdfPaiementsEleves(etablissement_id: string, f: PaiementEleveFiltres): Promise<Buffer> {
  const [etab, paiements] = await Promise.all([
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true, devise: true } }),
    listerTousPaiementsElevesFiltres(etablissement_id, f),
  ]);
  const { renderPdfHtml } = await import('../../utils/browserPool');
  const { escapeHtml: esc } = await import('../../utils/escapeHtml');
  const devise = etab?.devise ?? 'FCFA';
  const fmt = (n: number) => Number(n).toLocaleString('fr-FR');
  const total = paiements.reduce((s, p) => s + Number(p.montant), 0);
  const statutFr = (s: string) => (s === 'paye' ? 'Payé' : s === 'impaye' ? 'Non payé' : s);
  const filtreLabel = [
    f.statut ? `Statut : ${statutFr(f.statut)}` : null,
    f.type ? `Type : ${TYPE_LABELS_PAIEMENT[f.type] ?? f.type}` : null,
    f.mois ? `Mois : ${f.mois}` : null,
    f.annee ? `Année : ${f.annee}` : null,
    f.search ? `Recherche : ${f.search}` : null,
  ].filter(Boolean).join(' · ') || 'Tous';
  const rows = paiements.map((p, i) => `<tr>
    <td>${i + 1}</td>
    <td>${esc(p.recu_numero ?? '')}</td>
    <td class="l">${esc(p.eleve?.prenom_fr ?? '')} ${esc(p.eleve?.nom_fr ?? '')}</td>
    <td>${esc(p.eleve?.matricule ?? '')}</td>
    <td class="l">${esc(TYPE_LABELS_PAIEMENT[p.type] ?? p.type)}</td>
    <td class="r">${fmt(Number(p.montant))}</td>
    <td>${statutFr(p.statut)}</td>
    <td>${p.mois ?? ''}/${p.annee ?? ''}</td>
    <td>${new Date(p.created_at).toLocaleDateString('fr-FR')}</td>
  </tr>`).join('');
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:Arial,sans-serif;font-size:9px;color:#000;padding:8mm 10mm}
    h1{font-size:13px;text-align:center;margin-bottom:2px}
    .meta{text-align:center;font-size:9px;color:#374151;margin-bottom:8px}
    table{width:100%;border-collapse:collapse}
    th,td{border:1px solid #333;padding:3px 4px;text-align:center;font-size:8.5px}
    th{background:#0F172A;color:#fff}
    td.l{text-align:left}td.r{text-align:right;font-family:monospace}
    tr:nth-child(even){background:#f6f6f6}
    tfoot td{font-weight:bold;background:#e8f5e9}
  </style></head><body>
    <h1>${esc(etab?.nom_fr ?? '')}</h1>
    <div class="meta">Liste des paiements élèves — ${esc(filtreLabel)} · ${paiements.length} paiement(s)</div>
    <table>
      <thead><tr><th>N°</th><th>N° Reçu</th><th>Élève</th><th>Matricule</th><th>Type</th><th>Montant (${esc(devise)})</th><th>Statut</th><th>Mois/Année</th><th>Date</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="9" style="padding:10px">Aucun paiement</td></tr>'}</tbody>
      <tfoot><tr><td colspan="5" class="r">TOTAL</td><td class="r">${fmt(total)}</td><td colspan="3"></td></tr></tfoot>
    </table>
  </body></html>`;
  return renderPdfHtml(html, { format: 'A4', landscape: true, printBackground: true, margin: { top: '8mm', bottom: '8mm', left: '8mm', right: '8mm' } });
}

type ReliquatExportFiltres = { annee_scolaire_id?: string; mois?: number; annee?: number };

const MOIS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MOIS_C = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];

// Libellés lisibles des types de paiement ('inscription', 'mensualite'…) ; repli = code brut.

/** Données du reçu d'un paiement : élève, classes (via l'inscription ou l'année active), établissement. */
export async function getDonneesRecu(id: string, etablissement_id: string) {
  const paiement = await prisma.paiementEleve.findFirst({
    where: { id, eleve: { etablissement_id } },
    include: {
      eleve: { select: { nom_fr: true, prenom_fr: true, matricule: true } },
      inscription: { include: { annee_scolaire: { select: { libelle: true } }, classes: { include: { classe: { select: { nom_fr: true } } } } } },
    },
  });
  if (!paiement) throw new NotFoundError('Paiement introuvable');

  // Paiement non rattaché à une inscription (ex. mensualité) : on retombe sur l'inscription
  // de l'année active pour afficher la classe.
  let inscription = paiement.inscription;
  if (!inscription) {
    inscription = await prisma.inscription.findFirst({
      where: { eleve_id: paiement.eleve_id, annee_scolaire: { etablissement_id, active: true } },
      include: { annee_scolaire: { select: { libelle: true } }, classes: { include: { classe: { select: { nom_fr: true } } } } },
    });
  }
  const etab = await prisma.etablissement.findUnique({
    where: { id: etablissement_id },
    select: { nom_fr: true, adresse: true, telephone: true, devise: true, logo_url: true, cachet_url: true },
  });
  return { paiement, inscription, etab };
}

// Reçu individuel (A5 portrait) à remettre au parent.
export async function genererPdfRecu(id: string, etablissement_id: string): Promise<Buffer> {
  const { paiement: p, inscription, etab } = await getDonneesRecu(id, etablissement_id);
  const { renderPdfHtml } = await import('../../utils/browserPool');
  const { escapeHtml: esc } = await import('../../utils/escapeHtml');
  const devise = etab?.devise ?? 'FCFA';
  const montant = Number(p.montant).toLocaleString('fr-FR');
  const classes = (inscription?.classes ?? []).map(c => c.classe.nom_fr).join(' · ');
  const periode = p.mois && p.annee ? `${MOIS_LONG[p.mois - 1]} ${p.annee}` : null;
  const date = new Date(p.created_at).toLocaleDateString('fr-FR');
  const ligne = (k: string, v: string | null | undefined) => (v ? `<tr><th>${k}</th><td>${esc(v)}</td></tr>` : '');
  const { logoMarkSvg } = await import('../bulletins/bulletin.template');
  // Identité visuelle du site (cf. DESIGN.md : tokens clairs, Bricolage Grotesque / Instrument Sans /
  // JetBrains Mono). Hex en dur assumés : template d'impression ouvert hors app.
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><style>
    @import url('https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=Instrument+Sans:wght@400;500;600&family=JetBrains+Mono:wght@500&display=swap');
    @page{size:A5;margin:0}
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:148mm;height:210mm;overflow:hidden}
    body{font-family:'Instrument Sans',Arial,sans-serif;font-size:12px;color:#1B1812;background:#FAF6EE;-webkit-print-color-adjust:exact;print-color-adjust:exact;position:relative}
    .band{height:8mm;background:#B85433;border-bottom:1.2mm solid #C8932B}
    
    .wrap{padding:9mm 12mm 0}
    .head{display:flex;align-items:center;gap:12px;padding-bottom:10px;border-bottom:1px solid #C9BB9D}
    .head img{width:56px;height:56px;object-fit:contain}
    .head .nom{font-family:'Bricolage Grotesque',system-ui,sans-serif;font-size:17px;font-weight:700;line-height:1.15}
    .head .sub{font-size:10px;color:#6A604F;margin-top:3px}
    .titre{display:flex;justify-content:space-between;align-items:flex-end;margin:14px 0 10px}
    h1{font-family:'Bricolage Grotesque',system-ui,sans-serif;font-size:24px;font-weight:600;letter-spacing:.2px}
    .num{font-family:'JetBrains Mono',monospace;font-size:11px;color:#8C3E25;background:#F4DACD;border-radius:6px;padding:4px 8px}
    table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #E0D5BD;border-radius:8px}
    th,td{padding:7px 10px;border-bottom:1px solid #E0D5BD;text-align:left;vertical-align:top}
    tr:last-child th,tr:last-child td{border-bottom:0}
    th{width:34%;font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:500;text-transform:uppercase;letter-spacing:.6px;color:#6A604F;background:#F3ECDD}
    td{font-weight:500}
    .montant{margin:14px 0 6px;padding:12px;background:#F4DACD;border:1px solid #B85433;border-radius:12px;text-align:center}
    .montant .lbl{font-family:'JetBrains Mono',monospace;font-size:9px;text-transform:uppercase;letter-spacing:.8px;color:#6B2E1B}
    .montant .val{font-family:'Bricolage Grotesque',system-ui,sans-serif;font-size:28px;font-weight:700;color:#6B2E1B;margin-top:2px}
    .statut{text-align:center;font-size:10.5px;color:#8A5A12;margin-top:4px}
    .sign{display:flex;justify-content:space-between;gap:14mm;margin-top:10px}
    .sign div{flex:1;text-align:center;font-size:10px;color:#6A604F}
    .sign .zone{height:17mm;border-bottom:1px solid #C9BB9D;display:flex;align-items:center;justify-content:center}
    .sign img{max-height:16mm;max-width:100%;object-fit:contain}
    .foot{position:absolute;left:12mm;right:12mm;bottom:7mm;text-align:center;font-size:9px;color:#8C7E66;border-top:1px solid #E0D5BD;padding-top:5px}
  </style></head><body>
    <div class="band"></div>
    <div class="wrap">
      <div class="head">
        ${etab?.logo_url ? `<img src="${esc(etab.logo_url)}" alt=""/>` : logoMarkSvg(56)}
        <div><div class="nom">${esc(etab?.nom_fr ?? '')}</div>
        <div class="sub">${esc([etab?.adresse, etab?.telephone].filter(Boolean).join(' · '))}</div></div>
      </div>
      <div class="titre"><h1>${p.statut === 'impaye' ? 'Paiement en attente' : 'Reçu de paiement'}</h1><div class="num">${esc(p.recu_numero ?? '')}</div></div>
      <table>
        ${ligne('Élève', `${p.eleve.prenom_fr} ${p.eleve.nom_fr}`)}
        ${ligne('Matricule', p.eleve.matricule)}
        ${ligne('Classe', classes)}
        ${ligne('Année scolaire', inscription?.annee_scolaire.libelle)}
        ${ligne('Motif', TYPE_LABELS_PAIEMENT[p.type] ?? p.type)}
        ${ligne('Période', periode)}
        ${ligne('Date', date)}
      </table>
      <div class="montant"><div class="lbl">${p.statut === 'impaye' ? 'Montant non payé' : 'Montant reçu'}</div><div class="val">${montant} ${esc(devise)}</div></div>
      ${p.statut === 'impaye' ? '<div class="statut">Ce document ne vaut pas reçu : la somme n\'a pas été encaissée.</div>' : ''}
      <div class="sign">
        <div><div class="zone"></div>Le parent / payeur</div>
        <div><div class="zone">${etab?.cachet_url ? `<img src="${esc(etab.cachet_url)}" alt=""/>` : ''}</div>Cachet et signature</div>
      </div>
    </div>
    <div class="foot">Merci de conserver ce reçu — document généré par DaaraGest</div>
  </body></html>`;
  return renderPdfHtml(html, { format: 'A5', printBackground: true, margin: { top: '0', bottom: '0', left: '0', right: '0' } });
}


export async function genererExcelReliquats(etablissement_id: string, f: ReliquatExportFiltres): Promise<Buffer> {
  const [etab, reliquats] = await Promise.all([
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
    getReliquats(etablissement_id, f.annee_scolaire_id, f.mois, f.annee),
  ]);
  const { exportReliquatsExcel } = await import('../../utils/excel');
  return exportReliquatsExcel(reliquats, etab?.nom_fr ?? '');
}

// PDF imprimable de la liste des élèves en retard de paiement (reliquats).
export async function genererPdfReliquats(etablissement_id: string, f: ReliquatExportFiltres): Promise<Buffer> {
  const [etab, reliquats] = await Promise.all([
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
    getReliquats(etablissement_id, f.annee_scolaire_id, f.mois, f.annee),
  ]);
  const { renderPdfHtml } = await import('../../utils/browserPool');
  const { escapeHtml: esc } = await import('../../utils/escapeHtml');
  const fmt = (n: number) => Number(n).toLocaleString('fr-FR');
  const total = reliquats.reduce((s, r) => s + r.montant_du, 0);
  const periodeLabel = f.mois && f.annee ? `${MOIS_LONG[f.mois - 1]} ${f.annee}` : "Année scolaire en cours";
  const rows = reliquats.map((r, i) => `<tr>
    <td>${i + 1}</td>
    <td class="l">${esc(r.eleve.prenom_fr)} ${esc(r.eleve.nom_fr)}</td>
    <td>${esc(r.eleve.matricule)}</td>
    <td>${r.nb_mois_dus}</td>
    <td class="l">${esc(r.mois_manquants.map(m => `${MOIS_C[m.mois - 1]} ${m.annee}`).join(', '))}</td>
    <td class="r">${fmt(r.montant_du)}</td>
  </tr>`).join('');
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:Arial,sans-serif;font-size:9px;color:#000;padding:8mm 10mm}
    h1{font-size:13px;text-align:center;margin-bottom:2px}
    .meta{text-align:center;font-size:9px;color:#374151;margin-bottom:8px}
    table{width:100%;border-collapse:collapse}
    th,td{border:1px solid #333;padding:3px 4px;text-align:center;font-size:8.5px}
    th{background:#B91C1C;color:#fff}
    td.l{text-align:left}td.r{text-align:right;font-family:monospace}
    tr:nth-child(even){background:#fef2f2}
    tfoot td{font-weight:bold;background:#fee2e2}
  </style></head><body>
    <h1>${esc(etab?.nom_fr ?? '')}</h1>
    <div class="meta">Élèves en retard de paiement — ${esc(periodeLabel)} · ${reliquats.length} élève(s)</div>
    <table>
      <thead><tr><th>N°</th><th>Élève</th><th>Matricule</th><th>Mois dus</th><th>Mois manquants</th><th>Montant dû (FCFA)</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" style="padding:10px">Aucun reliquat — tous les élèves sont à jour</td></tr>'}</tbody>
      <tfoot><tr><td colspan="5" class="r">TOTAL DÛ</td><td class="r">${fmt(total)}</td></tr></tfoot>
    </table>
  </body></html>`;
  return renderPdfHtml(html, { format: 'A4', landscape: true, printBackground: true, margin: { top: '8mm', bottom: '8mm', left: '8mm', right: '8mm' } });
}

export async function creerPaiementEleve(etablissement_id: string, data: PaiementEleveInput, acteurId: string) {
  const eleve = await prisma.eleve.findFirst({ where: { id: data.eleve_id, etablissement_id } });
  if (!eleve) throw new NotFoundError('Élève introuvable');
  await assertInscriptionDeLEcole(etablissement_id, data.inscription_id);

  const paiement = await prisma.paiementEleve.create({
    data: {
      eleve_id: data.eleve_id,
      inscription_id: data.inscription_id,
      type: data.type,
      montant: data.montant,
      mois: data.mois,
      annee: data.annee,
      recu_numero: data.recu_numero || (await genererRecus(etablissement_id, 1))[0],
    },
    include: { eleve: true },
  });
  await logAction(etablissement_id, acteurId, 'CREATE', 'PaiementEleve', paiement.id, {
    eleve_id: data.eleve_id, type: data.type, montant: String(data.montant), recu: paiement.recu_numero,
  });
  void declencherPaiementsRecus(etablissement_id, [paiement.id]); // WhatsApp « paiement reçu », en arrière-plan
  return paiement;
}

export async function bulkCreerPaiementEleve(etablissement_id: string, data: BulkPaiementEleveInput, acteurId: string) {
  const eleves = await prisma.eleve.findMany({
    where: { id: { in: data.eleve_ids }, etablissement_id },
    select: { id: true },
  });
  if (eleves.length === 0) throw new Error('Aucun élève valide trouvé');
  await assertInscriptionDeLEcole(etablissement_id, data.inscription_id);

  const recuNumeros = await genererRecus(etablissement_id, eleves.length);

  const created = await prisma.$transaction(
    eleves.map((e, i) =>
      prisma.paiementEleve.create({
        data: {
          eleve_id: e.id,
          inscription_id: data.inscription_id,
          type: data.type,
          montant: data.montant,
          mois: data.mois,
          annee: data.annee,
          recu_numero: recuNumeros[i],
        },
        include: { eleve: { select: { id: true, nom_fr: true, matricule: true } } },
      })
    )
  );

  await logAction(etablissement_id, acteurId, 'CREATE', 'PaiementEleve', 'bulk', {
    count: created.length, type: data.type, montant: String(data.montant),
  });
  void declencherPaiementsRecus(etablissement_id, created.map(p => p.id));
  return { count: created.length, paiements: created };
}

export async function modifierPaiementEleve(id: string, etablissement_id: string, data: UpdatePaiementEleveInput, acteurId: string) {
  const existing = await prisma.paiementEleve.findFirst({
    where: { id, eleve: { etablissement_id } },
  });
  if (!existing) throw new NotFoundError('Paiement introuvable');

  const paiement = await prisma.paiementEleve.update({
    where: { id },
    data: {
      ...(data.type !== undefined && { type: data.type }),
      ...(data.montant !== undefined && { montant: data.montant }),
      ...(data.mois !== undefined && { mois: data.mois }),
      ...(data.annee !== undefined && { annee: data.annee }),
      ...(data.statut !== undefined && { statut: data.statut }),
    },
    include: { eleve: { select: { id: true, nom_fr: true, matricule: true } } },
  });
  await logAction(etablissement_id, acteurId, 'UPDATE', 'PaiementEleve', id, { changes: data });
  return paiement;
}

export async function supprimerPaiementEleve(id: string, etablissement_id: string, acteurId: string) {
  const existing = await prisma.paiementEleve.findFirst({
    where: { id, eleve: { etablissement_id } },
  });
  if (!existing) throw new NotFoundError('Paiement introuvable');
  await prisma.paiementEleve.delete({ where: { id } });
  await logAction(etablissement_id, acteurId, 'DELETE', 'PaiementEleve', id, {
    eleve_id: existing.eleve_id, montant: String(existing.montant), recu: existing.recu_numero,
  });
}

export async function listerPaiementsPersonnel(
  etablissement_id: string,
  page = 1,
  mois?: number,
  annee?: number
) {
  const limit = 20;
  const skip = (page - 1) * limit;

  const where: Record<string, unknown> = {
    personnel: { utilisateur: { etablissement_id } },
  };

  if (mois) where.mois = mois;
  if (annee) where.annee = annee;

  const [total, items] = await Promise.all([
    prisma.paiementPersonnel.count({ where }),
    prisma.paiementPersonnel.findMany({
      where,
      skip,
      take: limit,
      include: {
        personnel: {
          include: {
            utilisateur: { select: { nom_fr: true } },
          },
        },
      },
      orderBy: [{ annee: 'desc' }, { mois: 'desc' }],
    }),
  ]);

  return { total, page, limit, data: items };
}

export async function creerPaiementPersonnel(etablissement_id: string, data: PaiementPersonnelInput, acteurId: string) {
  const personnel = await prisma.personnel.findFirst({
    where: { id: data.personnel_id, utilisateur: { etablissement_id } },
  });
  if (!personnel) throw new NotFoundError('Personnel introuvable');

  const paiement = await prisma.paiementPersonnel.create({
    data: {
      personnel_id: data.personnel_id,
      mois: data.mois,
      annee: data.annee,
      montant_brut: data.montant_brut,
      retenues: data.retenues ?? 0,
      net_a_payer: data.net_a_payer,
      heures_theoriques: data.heures_theoriques,
      heures_reelles: data.heures_reelles,
    },
  });
  await logAction(etablissement_id, acteurId, 'CREATE', 'PaiementPersonnel', paiement.id, {
    personnel_id: data.personnel_id, mois: data.mois, annee: data.annee, net: String(data.net_a_payer),
  });
  return paiement;
}

export async function getStatsMensuels(etablissement_id: string, nbMois = 6) {
  const now = new Date();
  const MOIS_LABELS = ['Jan','Fév','Mar','Avr','Mai','Jun','Jul','Aoû','Sep','Oct','Nov','Déc'];

  // Construire la liste des (mois, annee) couverts
  const periodes: { mois: number; annee: number }[] = [];
  for (let i = nbMois - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    periodes.push({ mois: d.getMonth() + 1, annee: d.getFullYear() });
  }

  // Sommes par date d'encaissement (et non par mois dû), sans les paiements marqués « non payé ».
  const rows = await prisma.$queryRaw<{ mois: number; annee: number; total: number }[]>`
    SELECT EXTRACT(MONTH FROM p.created_at)::int AS mois, EXTRACT(YEAR FROM p.created_at)::int AS annee, SUM(p.montant)::float AS total
    FROM "PaiementEleve" p JOIN "Eleve" e ON e.id = p.eleve_id
    WHERE e.etablissement_id = ${etablissement_id} AND p.statut = 'paye'
      AND p.created_at >= ${new Date(Date.UTC(periodes[0].annee, periodes[0].mois - 1, 1))}
    GROUP BY 1, 2`;

  const totauxMap = new Map(rows.map(r => [`${r.mois}-${r.annee}`, r.total]));

  return periodes.map(({ mois, annee }) => ({
    label: `${MOIS_LABELS[mois - 1]} ${annee}`,
    mois,
    annee,
    total: totauxMap.get(`${mois}-${annee}`) ?? 0,
  }));
}

export async function getStatsFinances(etablissement_id: string) {
  const now = new Date();
  const moisCourant = now.getMonth() + 1;
  const anneeCourante = now.getFullYear();
  // Encaissé ce mois : selon la date d'encaissement, quel que soit le mois payé.
  const encaisses = {
    eleve: { etablissement_id }, statut: 'paye',
    created_at: { gte: new Date(Date.UTC(anneeCourante, moisCourant - 1, 1)), lt: new Date(Date.UTC(anneeCourante, moisCourant, 1)) },
  };

  const [totalEncaisse, nbPaiements, mensualite, totalProfesseurs] = await Promise.all([
    prisma.paiementEleve.aggregate({ where: encaisses, _sum: { montant: true } }),
    prisma.paiementEleve.count({ where: encaisses }),
    mensualiteDe(etablissement_id),
    prisma.paiementPersonnel.aggregate({
      where: {
        personnel: { utilisateur: { etablissement_id } },
        mois: moisCourant,
        annee: anneeCourante,
      },
      _sum: { net_a_payer: true },
    }),
  ]);

  return {
    mois: moisCourant,
    annee: anneeCourante,
    // Number() obligatoire : _sum d'un Decimal Prisma est sérialisé en string dans le
    // JSON (le type annoncé est number). Sans conversion, tout calcul futur concaténerait.
    total_encaisse_eleves: Number(totalEncaisse._sum.montant ?? 0),
    nb_paiements_eleves: nbPaiements,
    mensualite,
    total_paye_professeurs: Number(totalProfesseurs._sum.net_a_payer ?? 0),
  };
}

// Mois d'une année scolaire déjà commencés, du premier au dernier (bornes comprises).
// Dates en UTC : date_debut et date_fin sont des dates sans heure.
export function moisEcoules(debut: Date, fin: Date, maintenant: Date): { mois: number; annee: number }[] {
  const rang = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const dernier = Math.min(rang(fin), rang(maintenant));
  const mois: { mois: number; annee: number }[] = [];
  for (let r = rang(debut); r <= dernier; r++) mois.push({ mois: (r % 12) + 1, annee: Math.floor(r / 12) });
  return mois;
}

// Mensualités dues, une ligne par élève, pour UNE année scolaire : celle demandée, sinon celle qui
// contient le mois filtré, sinon l'année active.
export async function getReliquats(
  etablissement_id: string,
  annee_scolaire_id?: string,
  filtreMois?: number,
  filtreAnnee?: number,
  maintenant = new Date(),
) {
  const unMois = filtreMois && filtreAnnee ? { mois: filtreMois, annee: filtreAnnee } : null;
  const anneeScolaire = await prisma.anneeScolaire.findFirst({
    where: {
      etablissement_id,
      ...(annee_scolaire_id ? { id: annee_scolaire_id }
        : unMois ? {
          date_debut: { lt: new Date(Date.UTC(unMois.annee, unMois.mois, 1)) },
          date_fin: { gte: new Date(Date.UTC(unMois.annee, unMois.mois - 1, 1)) },
        } : { active: true }),
    },
    orderBy: [{ active: 'desc' }, { date_debut: 'desc' }],
  });
  if (!anneeScolaire) return [];

  const moisDus = unMois ? [unMois] : moisEcoules(anneeScolaire.date_debut, anneeScolaire.date_fin, maintenant);
  const montantMensualite = await mensualiteDe(etablissement_id);

  const eleves = await prisma.eleve.findMany({
    where: { etablissement_id, inscriptions: { some: { annee_scolaire_id: anneeScolaire.id, statut: 'actif' } } },
    select: {
      id: true, nom_fr: true, prenom_fr: true, matricule: true,
      parents: { where: { telephone: { not: '' } }, select: { telephone: true }, take: 1 },
      // Un paiement marqué « non payé » ne solde pas le mois.
      paiements: { where: { type: 'mensualite', statut: 'paye', annee: { in: [...new Set(moisDus.map(m => m.annee))] } }, select: { mois: true, annee: true } },
    },
    orderBy: [{ nom_fr: 'asc' }, { prenom_fr: 'asc' }, { id: 'asc' }],
  });

  return eleves
    .map(({ paiements, parents, ...eleve }) => {
      const payes = new Set(paiements.map(p => `${p.mois}-${p.annee}`));
      const manquants = moisDus.filter(({ mois, annee }) => !payes.has(`${mois}-${annee}`));
      return {
        eleve,
        nb_mois_dus: manquants.length,
        mois_manquants: manquants,
        montant_du: manquants.length * montantMensualite,
        parent_telephone: parents[0]?.telephone,
      };
    })
    .filter(r => r.nb_mois_dus > 0)
    .sort((a, b) => b.nb_mois_dus - a.nb_mois_dus);
}
