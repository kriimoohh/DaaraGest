// Textes des alertes WhatsApp (partie variable des modèles Meta). Fonctions pures.
// Contraintes Meta sur une variable : ni saut de ligne, ni tabulation, ni plus de 4 espaces de suite.

export type LangueAlerte = 'fr' | 'ar';
export type Contenu = 'detail' | 'avis';

export const LONGUEUR_MAX = 900;

export function nettoyerVariable(texte: string): string {
  return texte.replace(/\s+/g, ' ').trim();
}

// Joint des éléments ; au-delà de `max` caractères, coupe proprement et annonce le reste.
export function assembler(elements: string[], langue: LangueAlerte, separateur = ' ; ', max = LONGUEUR_MAX): string {
  const propres = elements.map(nettoyerVariable).filter(Boolean);
  const suite = (n: number) => (langue === 'ar' ? ` … و${n} أخرى` : ` … et ${n} autre${n > 1 ? 's' : ''}`);
  let texte = '';
  for (let i = 0; i < propres.length; i++) {
    const candidat = texte ? texte + separateur + propres[i] : propres[i];
    const restants = propres.length - i - 1;
    if (candidat.length + (restants > 0 ? suite(restants).length : 0) <= max) { texte = candidat; continue; }
    // L'élément i ne tient pas : on s'arrête là (s'il est le premier, on le tronque).
    if (!texte) {
      const fin = restants > 0 ? suite(restants) : '';
      return propres[i].slice(0, max - fin.length - 1) + '…' + fin;
    }
    return texte + suite(propres.length - i);
  }
  return texte;
}

export function dateCourte(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function montant(n: number, devise: string): string {
  // Espaces simples entre milliers (pas d'espace insécable : Meta compte les espaces).
  return `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${devise}`;
}

const MOIS: Record<LangueAlerte, string[]> = {
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
};
export const nomMois = (mois: number, langue: LangueAlerte) => MOIS[langue][mois - 1] ?? String(mois);

// ─── Absences ───────────────────────────────────────────────────────────────

export interface AbsenceJour { statut: 'absent' | 'retard'; justifiee: boolean; heure_arrivee: string | null }
export interface EnfantAbsences { prenom: string; sexe: string; absences: AbsenceJour[] }

const feminin = (sexe: string) => sexe.toUpperCase().startsWith('F');

// Une ligne par enfant. Un élève inscrit dans deux filières peut avoir deux fiches le même jour :
// une absence l'emporte sur un retard, « justifiée » seulement si toutes le sont.
export function texteAbsences(enfants: EnfantAbsences[], contenu: Contenu, langue: LangueAlerte): string {
  const lignes = enfants.filter(e => e.absences.length > 0).map(e => {
    const absent = e.absences.some(a => a.statut === 'absent');
    const concernees = e.absences.filter(a => a.statut === (absent ? 'absent' : 'retard'));
    const justifiee = concernees.every(a => a.justifiee);
    const f = feminin(e.sexe);
    if (contenu === 'avis') {
      if (langue === 'ar') return `${e.prenom}: ${absent ? 'غياب' : 'تأخر'}`;
      return `${e.prenom} : ${absent ? '1 absence' : '1 retard'}`;
    }
    const heure = !absent ? concernees.find(a => a.heure_arrivee)?.heure_arrivee : null;
    if (langue === 'ar') {
      const mot = absent ? (f ? 'غائبة' : 'غائب') : (f ? 'متأخرة' : 'متأخر');
      return `${e.prenom} ${mot}${heure ? ` (${heure})` : ''}${justifiee ? ' (مبرَّر)' : ''}`;
    }
    const mot = absent ? (f ? 'absente' : 'absent') : 'en retard';
    return `${e.prenom} ${mot}${heure ? ` (${heure.replace(':', 'h')})` : ''}${justifiee ? (absent ? ' (absence justifiée)' : ' (retard justifié)') : ''}`;
  });
  return assembler(lignes, langue);
}

// ─── Paiements ──────────────────────────────────────────────────────────────

export interface PaiementTexte { montant: number; libelle: string; mois: number | null; annee: number | null; recu: string | null; prenom: string }

export function textePaiementRecu(p: PaiementTexte, devise: string, langue: LangueAlerte): string {
  const periode = p.mois ? ` ${nomMois(p.mois, langue)}${p.annee ? ` ${p.annee}` : ''}` : '';
  if (langue === 'ar') {
    return nettoyerVariable(`${montant(p.montant, devise)}، ${p.libelle}${periode}${p.recu ? `، وصل رقم ${p.recu}` : ''}، للتلميذ(ة) ${p.prenom}`);
  }
  return nettoyerVariable(`${montant(p.montant, devise)}, ${p.libelle}${periode}${p.recu ? `, reçu n° ${p.recu}` : ''}, pour ${p.prenom}`);
}

export interface RetardTexte { prenom: string; mois: { mois: number; annee: number }[]; montant_du: number }

export function texteRappel(enfants: RetardTexte[], contenu: Contenu, devise: string, langue: LangueAlerte): string {
  const lignes = enfants.filter(e => e.mois.length > 0).map(e => {
    const n = e.mois.length;
    if (langue === 'ar') {
      const base = `${e.prenom}: عدد الأشهر غير المدفوعة ${n}`;
      return contenu === 'avis' ? base : `${base} (${e.mois.map(m => nomMois(m.mois, 'ar')).join('، ')})، ${montant(e.montant_du, devise)}`;
    }
    const base = `${e.prenom} : ${n} mois impayé${n > 1 ? 's' : ''}`;
    return contenu === 'avis' ? base : `${base} (${e.mois.map(m => nomMois(m.mois, 'fr')).join(', ')}), ${montant(e.montant_du, devise)}`;
  });
  return assembler(lignes, langue);
}

// ─── Notes de la semaine ────────────────────────────────────────────────────

export interface NoteTexte { matiere: string; valeur: number; max: number }
export interface EnfantNotes { prenom: string; notes: NoteTexte[] }

export function nombre(n: number, langue: LangueAlerte): string {
  const s = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  return langue === 'fr' ? s.replace('.', ',') : s;
}

// « Moussa : Maths 14/20, Français 11/20 — Awa : Arabe 16/20 » ; simple avis : des comptes.
export function texteNotes(enfants: EnfantNotes[], contenu: Contenu, langue: LangueAlerte): string {
  const blocs = enfants.filter(e => e.notes.length > 0).map(e => {
    const n = e.notes.length;
    if (contenu === 'avis') {
      return langue === 'ar' ? `${e.prenom}: نقاط جديدة ${n}` : `${e.prenom} : ${n} nouvelle${n > 1 ? 's' : ''} note${n > 1 ? 's' : ''}`;
    }
    const liste = e.notes.map(x => `${x.matiere} ${nombre(x.valeur, langue)}/${nombre(x.max, langue)}`).join(langue === 'ar' ? '، ' : ', ');
    return langue === 'ar' ? `${e.prenom}: ${liste}` : `${e.prenom} : ${liste}`;
  });
  return assembler(blocs, langue, ' — ');
}

// ─── Bulletin disponible ────────────────────────────────────────────────────

// `periode` nul = bulletin annuel.
export function texteBulletin(prenoms: string[], periode: { fr: string; ar: string } | null, langue: LangueAlerte): string {
  const liste = (sep: string, dernier: string) => (prenoms.length <= 1 ? prenoms.join('') : `${prenoms.slice(0, -1).join(sep)}${dernier}${prenoms[prenoms.length - 1]}`);
  if (langue === 'ar') {
    return nettoyerVariable(`${periode ? `كشف نقاط ${periode.ar}` : 'الكشف السنوي'} متوفر لـ ${liste('، ', ' و')}`);
  }
  return nettoyerVariable(`${periode ? `le bulletin du ${periode.fr}` : 'le bulletin annuel'} est disponible pour ${liste(', ', ' et ')}`);
}

// ─── Titres des notifications ───────────────────────────────────────────────

const TITRES: Record<string, { fr: string; ar: string }> = {
  absences: { fr: 'Absences et retards', ar: 'الغيابات والتأخرات' },
  notes: { fr: 'Notes de la semaine', ar: 'نقاط الأسبوع' },
  paiement: { fr: 'Paiement reçu', ar: 'تم استلام الدفع' },
  rappel: { fr: 'Rappel de paiement', ar: 'تذكير بالدفع' },
  bulletin: { fr: 'Bulletin disponible', ar: 'الكشف متوفر' },
  justification: { fr: 'Justification d\'absence', ar: 'تبرير الغياب' },
  carnet: { fr: 'Carnet de correspondance', ar: 'دفتر المراسلة' },
  annonce: { fr: 'Annonce', ar: 'إعلان' },
  message: { fr: 'Nouveau message', ar: 'رسالة جديدة' },
  rdv: { fr: 'Rendez-vous', ar: 'موعد' },
  cours: { fr: 'Changement de cours', ar: 'تغيير في الحصص' },
  devoir: { fr: 'Devoir corrigé', ar: 'تصحيح الواجب' },
};

// « École X · Absences et retards du 28/11 » : le nom de l'école d'abord (un parent peut en avoir deux).
export function titreAlerte(type: keyof typeof TITRES, ecole: string, langue: LangueAlerte, date?: string): string {
  const t = TITRES[type][langue];
  return nettoyerVariable(`${ecole} · ${t}${date ? (langue === 'ar' ? ` ${date}` : ` du ${date}`) : ''}`);
}

