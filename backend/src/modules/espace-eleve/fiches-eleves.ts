import QRCode from 'qrcode';
import prisma from '../../config/database';
import { escapeHtml } from '../../utils/escapeHtml';
import { adresseInterface } from '../acces-familles/fiches';
import type { IdentifiantsEleve } from './espace-eleve.service';

// Fiches de connexion à l'espace élève (lot F) : matricule + mot de passe donné par l'école, deux
// fiches par page A4, à découper et remettre en main propre. Le mot de passe n'existe en clair QUE
// sur cette fiche (la base ne garde que son empreinte).

export function lienConnexionEleve(interfaceUrl: string, codeEcole: string, matricule: string): string {
  return `${interfaceUrl}/eleve/connexion?ecole=${encodeURIComponent(codeEcole)}&matricule=${encodeURIComponent(matricule)}`;
}

export function htmlFichesEleves(ecole: { nom_fr: string; code: string }, fiches: (IdentifiantsEleve & { qr: string; lien: string })[], adresse: string): string {
  const fiche = (f: IdentifiantsEleve & { qr: string; lien: string }) => `
    <section class="fiche">
      <div class="entete"><div class="ecole">${escapeHtml(ecole.nom_fr)}</div><div class="titre">Espace élève · <span lang="ar">فضاء التلميذ</span></div></div>
      <div class="corps">
        <div class="gauche">
          <div class="nom">${escapeHtml(f.prenom_fr)} ${escapeHtml(f.nom_fr)}</div>
          <div class="classe">${escapeHtml(f.classe)}</div>
          <div class="etiquette">Code école · <span lang="ar">رمز المدرسة</span></div><div class="valeur" dir="ltr">${escapeHtml(ecole.code)}</div>
          <div class="etiquette">Matricule · <span lang="ar">رقم التسجيل</span></div><div class="valeur" dir="ltr">${escapeHtml(f.matricule)}</div>
          <div class="etiquette">Mot de passe · <span lang="ar">كلمة المرور</span></div><div class="valeur mdp" dir="ltr">${escapeHtml(f.mot_de_passe)}</div>
          <ol class="etapes">
            <li>Scanne le QR code ou ouvre la page de connexion, puis saisis ton mot de passe.</li>
            <li>À la première connexion, choisis ton propre mot de passe (8 caractères au moins).</li>
            <li>Garde ton mot de passe pour toi. En cas d'oubli, demande-en un nouveau à l'école.</li>
          </ol>
          <ol class="etapes ar" dir="rtl" lang="ar">
            <li>امسح رمز QR أو افتح صفحة الدخول، ثم أدخل كلمة المرور.</li>
            <li>عند أول دخول، اختر كلمة مرورك الخاصة (8 أحرف على الأقل).</li>
            <li>احتفظ بكلمة مرورك لنفسك. إذا نسيتها، اطلب واحدة جديدة من المدرسة.</li>
          </ol>
        </div>
        <div class="droite"><img class="qr" src="${f.qr}" alt=""><div class="adresse" dir="ltr">${escapeHtml(adresse)}</div></div>
      </div>
    </section>`;
  const pages: string[] = [];
  for (let i = 0; i < fiches.length; i += 2) {
    pages.push(`<div class="page">${fiche(fiches[i])}${fiches[i + 1] ? `<div class="coupe"></div>${fiche(fiches[i + 1])}` : ''}</div>`);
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
    .entete { border-bottom: 1px solid #ece5da; padding-bottom: 8px; margin-bottom: 10px; }
    .ecole { font-size: 15px; font-weight: 700; }
    .titre { font-size: 12px; color: #2d3a6e; }
    .corps { display: flex; gap: 8mm; flex: 1; }
    .gauche { flex: 1; min-width: 0; }
    .droite { width: 50mm; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .qr { width: 48mm; height: 48mm; }
    .adresse { margin-top: 4px; font-size: 10px; color: #5c544a; text-align: center; word-break: break-all; }
    .nom { font-size: 17px; font-weight: 700; }
    .classe { font-size: 12px; color: #5c544a; margin-bottom: 6px; }
    .etiquette { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #7a7064; margin-top: 4px; }
    .valeur { font-size: 15px; font-weight: 700; margin: 1px 0 3px; }
    .valeur.mdp { font-family: 'Courier New', monospace; font-size: 20px; letter-spacing: .1em; }
    .etapes { margin: 6px 0 0; padding-left: 18px; line-height: 1.45; }
    .etapes.ar { padding-left: 0; padding-right: 18px; font-size: 12.5px; }
  </style></head><body>${pages.join('')}</body></html>`;
}

export async function pdfFichesEleves(etablissement_id: string, identifiants: IdentifiantsEleve[], origine?: string): Promise<Buffer> {
  const ecole = await prisma.etablissement.findUniqueOrThrow({ where: { id: etablissement_id }, select: { nom_fr: true, code: true } });
  const base = adresseInterface(origine);
  const fiches = await Promise.all(identifiants.map(async f => {
    const lien = lienConnexionEleve(base, ecole.code, f.matricule);
    return { ...f, lien, qr: await QRCode.toDataURL(lien, { width: 400, margin: 1, errorCorrectionLevel: 'M' }) };
  }));
  const { renderPdfHtml } = await import('../../utils/browserPool');
  return renderPdfHtml(htmlFichesEleves(ecole, fiches, `${base}/eleve/connexion`), { format: 'A4', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
}
