// Parents dans le formulaire élève : une ligne par parent (4 au plus, comme l'API).
// Une ligne entièrement vide est ignorée ; une ligne commencée doit être complète,
// car c'est le numéro qui sert à joindre la famille (espace famille, notifications).

export interface ParentLigne {
  nom_fr: string;
  lien: string;
  telephone: string;
  email?: string;
  adresse?: string;
  /** Numéro déjà enregistré sur la fiche : accepté tel quel, même illisible (données importées). */
  enregistre?: string;
}

export const PARENTS_MAX = 4;
export const PARENT_VIDE: ParentLigne = { nom_fr: '', lien: '', telephone: '' };

const vide = (p: ParentLigne) => !p.nom_fr.trim() && !p.telephone.trim();

// Les fiches historiques portent « Père », « mère », « Tutrice »… : on les ramène aux valeurs de la liste.
export function lienCanonique(lien: string | undefined): string {
  const s = (lien ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  if (s === 'pere' || s === 'mere') return s;
  if (s.startsWith('tut')) return 'tuteur';
  return '';
}

// Même règle que normaliserTelephone côté serveur : 9 chiffres (7x ou 3x), avec ou sans 221, ou numéro étranger en + / 00.
export function telephoneLisible(brut: string): boolean {
  const s = brut.replace(/[\s\u00a0.\-()/]/g, '').replace(/^00/, '+');
  if (/^\+?221/.test(s)) return /^\+?221[37]\d{8}$/.test(s);
  return /^[37]\d{8}$/.test(s) || /^\+\d{8,15}$/.test(s);
}

// Lignes du formulaire à partir de la fiche (au moins une ligne, vide pour un nouvel élève).
export function lignesParents(parents: { nom_fr: string; lien: string; telephone?: string | null; email?: string | null; adresse?: string | null }[]): ParentLigne[] {
  if (parents.length === 0) return [{ ...PARENT_VIDE }];
  return parents.map(p => ({
    nom_fr: p.nom_fr, lien: lienCanonique(p.lien), telephone: p.telephone ?? '',
    ...(p.telephone && !telephoneLisible(p.telephone) ? { enregistre: p.telephone } : {}),
    ...(p.email ? { email: p.email } : {}), ...(p.adresse ? { adresse: p.adresse } : {}),
  }));
}

// Erreurs par ligne, clés `parent_<champ>_<index>`.
export function erreursParents(lignes: ParentLigne[], t: (k: string) => string): Record<string, string> {
  const e: Record<string, string> = {};
  lignes.forEach((p, i) => {
    if (vide(p)) return;
    if (!p.nom_fr.trim()) e[`parent_nom_fr_${i}`] = t('eleve.err_parent_nom_req');
    if (!p.lien) e[`parent_lien_${i}`] = t('eleve.err_parent_lien_req');
    if (!p.telephone.trim()) e[`parent_telephone_${i}`] = t('eleve.err_parent_tel_req');
    else if (p.telephone !== p.enregistre && !telephoneLisible(p.telephone)) e[`parent_telephone_${i}`] = t('eleve.err_parent_tel_invalide');
  });
  return e;
}

// Parents à envoyer à l'API (la liste remplace celle de la fiche) : lignes vides retirées.
export function parentsAEnvoyer(lignes: ParentLigne[]): ParentLigne[] {
  return lignes.filter(p => !vide(p)).map(p => ({
    nom_fr: p.nom_fr.trim(), lien: p.lien, telephone: p.telephone.trim(),
    ...(p.email ? { email: p.email } : {}), ...(p.adresse ? { adresse: p.adresse } : {}),
  }));
}
