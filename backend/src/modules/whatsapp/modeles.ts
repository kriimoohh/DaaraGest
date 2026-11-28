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
} as const satisfies Record<string, DefinitionModele>;

export type NomModele = keyof typeof MODELES;

export function langueDuModele(modele: NomModele, demandee: string | null | undefined): Langue {
  const langues: readonly Langue[] = MODELES[modele].langues;
  return langues.includes(demandee as Langue) ? (demandee as Langue) : langues[0];
}
