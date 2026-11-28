import prisma from '../../config/database';

// Élèves inscrits cette année qu'AUCUN parent ne permet de joindre : pas de fiche parent, ou aucun
// numéro lisible (Parent.telephone_norm nul). Leur famille ne pourra ni se connecter à l'espace
// famille ni recevoir de WhatsApp tant que la fiche n'est pas corrigée.

export type RaisonInjoignable = 'aucun_parent' | 'numero_absent' | 'numero_illisible';

export interface EleveInjoignable {
  eleve_id: string;
  matricule: string;
  nom_fr: string;
  prenom_fr: string;
  classes: string[];
  raison: RaisonInjoignable;
  parents: { nom_fr: string; lien: string; telephone: string }[];
}

export function raisonInjoignable(parents: { telephone: string; telephone_norm: string | null }[]): RaisonInjoignable | null {
  if (parents.length === 0) return 'aucun_parent';
  if (parents.some(p => p.telephone_norm)) return null;
  return parents.some(p => p.telephone.trim()) ? 'numero_illisible' : 'numero_absent';
}

export async function listerElevesInjoignables(etablissement_id: string): Promise<{ total_inscrits: number; eleves: EleveInjoignable[] }> {
  const annee = await prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } });
  if (!annee) return { total_inscrits: 0, eleves: [] };

  const inscriptions = await prisma.inscription.findMany({
    where: { annee_scolaire_id: annee.id, statut: 'actif', eleve: { etablissement_id, actif: true } },
    select: {
      eleve: {
        select: {
          id: true, matricule: true, nom_fr: true, prenom_fr: true,
          parents: { select: { nom_fr: true, lien: true, telephone: true, telephone_norm: true } },
        },
      },
      classes: { select: { classe: { select: { nom_fr: true } } } },
    },
  });

  const eleves: EleveInjoignable[] = [];
  for (const i of inscriptions) {
    const raison = raisonInjoignable(i.eleve.parents);
    if (!raison) continue;
    eleves.push({
      eleve_id: i.eleve.id,
      matricule: i.eleve.matricule,
      nom_fr: i.eleve.nom_fr,
      prenom_fr: i.eleve.prenom_fr,
      classes: i.classes.map(c => c.classe.nom_fr),
      raison,
      parents: i.eleve.parents.map(({ nom_fr, lien, telephone }) => ({ nom_fr, lien, telephone })),
    });
  }
  eleves.sort((a, b) => (a.classes[0] ?? '').localeCompare(b.classes[0] ?? '') || a.nom_fr.localeCompare(b.nom_fr) || a.prenom_fr.localeCompare(b.prenom_fr));
  return { total_inscrits: inscriptions.length, eleves };
}
