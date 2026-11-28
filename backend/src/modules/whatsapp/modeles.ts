// Modèles de messages WhatsApp. Meta impose que tout message initié par l'école utilise un modèle
// APPROUVÉ à l'avance dans le compte WhatsApp Business (même nom, mêmes langues). Une école qui
// branche son propre numéro doit faire approuver les MÊMES noms chez elle (docs/WHATSAPP-META.md).

export type Langue = 'fr' | 'ar' | 'en';

export interface DefinitionModele {
  // Langues approuvées ; une autre langue demandée retombe sur la première.
  langues: Langue[];
}

export const MODELES = {
  // Catégorie Meta « Authentication » : corps = le code, bouton « Copier le code » = le code.
  code_connexion: { langues: ['fr', 'ar'] },
  // Alertes aux familles (lot B1), catégorie « Utility ». Corps : {{1}} = école, puis le détail
  // (une seule ligne : Meta refuse sauts de ligne et tabulations dans une variable). Bouton URL fixe
  // « Ouvrir l'espace famille » (sans variable). Texte exact à faire approuver : docs/WHATSAPP-META.md.
  alerte_absences: { langues: ['fr', 'ar'] },     // {{1}} école, {{2}} date, {{3}} détail
  alerte_notes: { langues: ['fr', 'ar'] },        // {{1}} école, {{2}} détail
  paiement_recu: { langues: ['fr', 'ar'] },       // {{1}} école, {{2}} détail
  rappel_paiement: { langues: ['fr', 'ar'] },     // {{1}} école, {{2}} détail
  bulletin_disponible: { langues: ['fr', 'ar'] }, // {{1}} école, {{2}} détail
} as const satisfies Record<string, DefinitionModele>;

export type NomModele = keyof typeof MODELES;

export function langueDuModele(modele: NomModele, demandee: string | null | undefined): Langue {
  const langues: readonly Langue[] = MODELES[modele].langues;
  return langues.includes(demandee as Langue) ? (demandee as Langue) : langues[0];
}
