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

// ─── Comptes famille (vue du personnel) ─────────────────────────────────────

export async function listerComptesFamille(etablissement_id: string) {
  const comptes = await prisma.compteFamille.findMany({
    where: { etablissement_id },
    select: {
      id: true, telephone: true, langue: true, actif: true, derniere_connexion: true, created_at: true,
      sessions: {
        where: { revoked_at: null, expires_at: { gt: new Date() } },
        select: { id: true, appareil: true, created_at: true, derniere_activite: true },
        orderBy: { derniere_activite: 'desc' },
      },
    },
    orderBy: [{ derniere_connexion: { sort: 'desc', nulls: 'last' } }],
  });
  // Enfants de chaque numéro, en une requête.
  const parents = comptes.length === 0 ? [] : await prisma.parent.findMany({
    where: { telephone_norm: { in: comptes.map(c => c.telephone) }, eleve: { etablissement_id, actif: true } },
    select: { telephone_norm: true, eleve: { select: { id: true, nom_fr: true, prenom_fr: true, matricule: true } } },
  });
  const parNumero = new Map<string, { id: string; nom_fr: string; prenom_fr: string; matricule: string }[]>();
  for (const p of parents) {
    const liste = parNumero.get(p.telephone_norm!) ?? [];
    if (!liste.some(e => e.id === p.eleve.id)) liste.push(p.eleve);
    parNumero.set(p.telephone_norm!, liste);
  }
  return comptes.map(c => ({ ...c, enfants: parNumero.get(c.telephone) ?? [] }));
}

// Historique des notifications envoyées aux familles (statut : envoyée, sans appareil, échec, journal).
export async function historiqueNotifications(etablissement_id: string, limite = 100) {
  return prisma.notificationFamille.findMany({
    where: { etablissement_id },
    select: { id: true, telephone: true, type: true, titre: true, corps: true, statut: true, appareils: true, erreur: true, created_at: true },
    orderBy: { created_at: 'desc' },
    take: Math.min(Math.max(limite, 1), 500),
  });
}
