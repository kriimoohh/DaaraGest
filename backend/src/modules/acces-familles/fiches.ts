import QRCode from 'qrcode';
import prisma from '../../config/database';
import { env } from '../../config/env';
import { escapeHtml } from '../../utils/escapeHtml';

// Fiches de connexion à l'espace famille, à imprimer et remettre aux parents : UNE FICHE PAR NUMÉRO
// de parent (les frères et sœurs d'une même famille sont regroupés), avec un QR code qui ouvre la page
// de connexion déjà remplie (école + numéro). Les élèves sans numéro lisible sont listés à part pour
// que le secrétariat complète leur fiche.

export interface EleveFiche {
  id: string;
  nom_fr: string;
  prenom_fr: string;
  classes: string[];
  parents: { telephone_norm: string | null }[];
}

export interface FicheFamille { telephone: string; enfants: { prenom_fr: string; nom_fr: string; classe: string }[] }

export function grouperParNumero(eleves: EleveFiche[]): { fiches: FicheFamille[]; sans_numero: EleveFiche[] } {
  const parNumero = new Map<string, FicheFamille>();
  const sans_numero: EleveFiche[] = [];
  for (const e of eleves) {
    const numeros = [...new Set(e.parents.map(p => p.telephone_norm).filter((t): t is string => !!t))];
    if (numeros.length === 0) { sans_numero.push(e); continue; }
    for (const telephone of numeros) {
      const fiche = parNumero.get(telephone) ?? { telephone, enfants: [] };
      fiche.enfants.push({ prenom_fr: e.prenom_fr, nom_fr: e.nom_fr, classe: e.classes[0] ?? '' });
      parNumero.set(telephone, fiche);
    }
  }
  // Ordre d'impression : par classe du premier enfant puis par nom, pour distribuer classe par classe.
  const fiches = [...parNumero.values()].sort((a, b) =>
    a.enfants[0].classe.localeCompare(b.enfants[0].classe) || a.enfants[0].nom_fr.localeCompare(b.enfants[0].nom_fr) || a.telephone.localeCompare(b.telephone));
  return { fiches, sans_numero };
}

// Adresse publique de l'interface : FRONTEND_URL, sinon la première origine CORS autorisée.
export function adresseInterface(): string {
  const brute = process.env.FRONTEND_URL || env.CORS_ORIGIN.split(',').map(s => s.trim()).find(Boolean) || 'http://localhost:5173';
  return brute.replace(/\/+$/, '');
}

export function lienConnexion(interfaceUrl: string, codeEcole: string, telephone: string): string {
  return `${interfaceUrl}/famille/connexion?ecole=${encodeURIComponent(codeEcole)}&tel=${encodeURIComponent(telephone)}`;
}

interface EcoleFiche { nom_fr: string; code: string; logo_url: string | null }

// Seules les images embarquées ou en https sont acceptées dans le PDF (jamais file:// ni réseau local).
function logoSur(url: string | null): string | null {
  if (!url) return null;
  return /^data:image\/(png|jpe?g|webp|svg\+xml);base64,/i.test(url) || /^https:\/\//i.test(url) ? url : null;
}

export function htmlFiches(ecole: EcoleFiche, fiches: (FicheFamille & { qr: string; lien: string })[], sans_numero: EleveFiche[]): string {
  const logo = logoSur(ecole.logo_url);
  const entete = `
    <div class="entete">
      ${logo ? `<img class="logo" src="${escapeHtml(logo)}" alt="">` : ''}
      <div><div class="ecole">${escapeHtml(ecole.nom_fr)}</div><div class="titre">Espace famille · <span dir="rtl" lang="ar">فضاء الأسرة</span></div></div>
    </div>`;
  const fiche = (f: FicheFamille & { qr: string; lien: string }) => `
    <section class="fiche">
      ${entete}
      <div class="corps">
        <div class="gauche">
          <div class="etiquette">Pour suivre · <span lang="ar">لمتابعة</span></div>
          <ul class="enfants">${f.enfants.map(e => `<li><b>${escapeHtml(e.prenom_fr)} ${escapeHtml(e.nom_fr)}</b>${e.classe ? ` — ${escapeHtml(e.classe)}` : ''}</li>`).join('')}</ul>
          <div class="etiquette">Numéro de connexion · <span lang="ar">رقم الدخول</span></div>
          <div class="numero" dir="ltr">${escapeHtml(f.telephone)}</div>
          <ol class="etapes">
            <li>Scannez le QR code avec l'appareil photo du téléphone.</li>
            <li>Touchez « Recevoir mon code » : un code arrive sur WhatsApp.</li>
            <li>Saisissez le code. Ajoutez la page à l'écran d'accueil pour la retrouver.</li>
          </ol>
          <ol class="etapes ar" dir="rtl" lang="ar">
            <li>امسحوا رمز QR بكاميرا الهاتف.</li>
            <li>اضغطوا «استلام الرمز»: يصلكم رمز على واتساب.</li>
            <li>أدخلوا الرمز. أضيفوا الصفحة إلى الشاشة الرئيسية لتجدوها بسهولة.</li>
          </ol>
          <div class="aide">Pas de WhatsApp ? Le secrétariat vous donne un code.</div>
          <div class="aide" dir="rtl" lang="ar">لا تملكون واتساب؟ تمنحكم كتابة المدرسة رمزًا.</div>
        </div>
        <div class="droite">
          <img class="qr" src="${f.qr}" alt="">
          <div class="code-ecole">Code école : <b>${escapeHtml(ecole.code)}</b></div>
        </div>
      </div>
    </section>`;

  const pages: string[] = [];
  for (let i = 0; i < fiches.length; i += 2) {
    pages.push(`<div class="page">${fiche(fiches[i])}${fiches[i + 1] ? `<div class="coupe"></div>${fiche(fiches[i + 1])}` : ''}</div>`);
  }
  if (sans_numero.length > 0) {
    pages.push(`<div class="page liste">
      <h2>Élèves sans numéro de parent utilisable (${sans_numero.length})</h2>
      <p>Aucune fiche n'a pu être préparée : complétez le numéro d'un parent sur la fiche de l'élève, puis imprimez à nouveau.</p>
      <table><thead><tr><th>Élève</th><th>Classe</th></tr></thead><tbody>
      ${sans_numero.map(e => `<tr><td>${escapeHtml(e.prenom_fr)} ${escapeHtml(e.nom_fr)}</td><td>${escapeHtml(e.classes[0] ?? '')}</td></tr>`).join('')}
      </tbody></table></div>`);
  }

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><style>
    @import url('https://fonts.googleapis.com/css2?family=Noto+Sans:wght@400;700&family=Noto+Naskh+Arabic:wght@400;700&display=swap');
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: 'Noto Sans', 'Noto Naskh Arabic', Arial, sans-serif; color: #1f1b16; font-size: 11.5px; }
    .page { width: 210mm; height: 297mm; padding: 10mm 12mm; display: flex; flex-direction: column; page-break-after: always; overflow: hidden; }
    .page:last-child { page-break-after: auto; }
    .fiche { height: 133mm; border: 1px solid #d8d0c4; border-radius: 8px; padding: 7mm; display: flex; flex-direction: column; }
    .coupe { height: 11mm; border-bottom: 1px dashed #b5aa9a; margin-bottom: 11mm; }
    .entete { display: flex; align-items: center; gap: 10px; border-bottom: 1px solid #ece5da; padding-bottom: 8px; margin-bottom: 10px; }
    .logo { width: 40px; height: 40px; object-fit: contain; }
    .ecole { font-size: 15px; font-weight: 700; }
    .titre { font-size: 12px; color: #8a5a3b; }
    .corps { display: flex; gap: 8mm; flex: 1; }
    .gauche { flex: 1; min-width: 0; }
    .droite { width: 52mm; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .qr { width: 50mm; height: 50mm; }
    .code-ecole { margin-top: 4px; font-size: 11px; color: #5c544a; }
    .etiquette { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #7a7064; margin-top: 4px; }
    .enfants { margin: 3px 0 6px; padding-left: 16px; }
    .numero { font-size: 17px; font-weight: 700; letter-spacing: .03em; margin: 2px 0 6px; }
    .etapes { margin: 4px 0; padding-left: 18px; line-height: 1.45; }
    .etapes.ar { padding-left: 0; padding-right: 18px; font-size: 12.5px; }
    .aide { margin-top: 4px; font-size: 10.5px; color: #5c544a; }
    .liste h2 { font-size: 15px; margin: 0 0 6px; }
    .liste table { border-collapse: collapse; width: 100%; margin-top: 8px; }
    .liste th, .liste td { border-bottom: 1px solid #ece5da; text-align: left; padding: 5px 6px; }
  </style></head><body>${pages.join('')}</body></html>`;
}

export class FichesError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

// Élèves inscrits cette année (une classe, ou toute l'école), regroupés en fiches par numéro.
export async function preparerFiches(etablissement_id: string, classe_id?: string) {
  const [ecole, annee] = await Promise.all([
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true, code: true, logo_url: true } }),
    prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } }),
  ]);
  if (!ecole) throw new FichesError('Établissement introuvable', 404);
  if (!annee) throw new FichesError('Aucune année scolaire active');
  if (classe_id) {
    const classe = await prisma.classe.findFirst({ where: { id: classe_id, etablissement_id }, select: { id: true } });
    if (!classe) throw new FichesError('Classe introuvable', 404);
  }
  const inscriptions = await prisma.inscription.findMany({
    where: {
      annee_scolaire_id: annee.id, statut: 'actif', eleve: { etablissement_id, actif: true },
      ...(classe_id ? { classes: { some: { classe_id } } } : {}),
    },
    select: {
      eleve: { select: { id: true, nom_fr: true, prenom_fr: true, parents: { select: { telephone_norm: true } } } },
      classes: { select: { classe: { select: { nom_fr: true } } } },
    },
    orderBy: [{ eleve: { nom_fr: 'asc' } }, { eleve: { prenom_fr: 'asc' } }],
  });
  const eleves: EleveFiche[] = inscriptions.map(i => ({ ...i.eleve, classes: i.classes.map(c => c.classe.nom_fr) }));
  return { ecole, ...grouperParNumero(eleves) };
}

export async function genererFichesPdf(etablissement_id: string, classe_id?: string): Promise<{ pdf: Buffer; nb_fiches: number; nb_sans_numero: number }> {
  const { ecole, fiches, sans_numero } = await preparerFiches(etablissement_id, classe_id);
  if (fiches.length === 0 && sans_numero.length === 0) throw new FichesError('Aucun élève inscrit dans cette sélection');
  const base = adresseInterface();
  const avecQr = await Promise.all(fiches.map(async f => {
    const lien = lienConnexion(base, ecole.code, f.telephone);
    return { ...f, lien, qr: await QRCode.toDataURL(lien, { width: 400, margin: 1, errorCorrectionLevel: 'M' }) };
  }));
  const { renderPdfHtml } = await import('../../utils/browserPool');
  const pdf = await renderPdfHtml(htmlFiches(ecole, avecQr, sans_numero), { format: 'A4', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
  return { pdf, nb_fiches: fiches.length, nb_sans_numero: sans_numero.length };
}
