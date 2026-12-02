import prisma from '../../config/database';
import { modulesCachesEcole } from '../modules-ecole/modules.service';

// Démarrage guidé d'une école (administration plateforme, phase 4) : les étapes de mise en route,
// cochées d'après les données (rien à déclarer à la main). Proposé sur le tableau de bord de la
// direction tant que l'école est récente et que tout n'est pas fait.

/** Une école est « récente » pendant ce nombre de jours après sa création. */
export const JOURS_ECOLE_RECENTE = 90;

export interface EtapeDemarrage { cle: string; fait: boolean; nombre: number; lien: string }

export async function demarrageEcole(etablissement_id: string, maintenant = new Date()) {
  const etab = await prisma.etablissement.findUniqueOrThrow({ where: { id: etablissement_id }, select: { created_at: true } });
  const annee = await prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } });
  const caches = await modulesCachesEcole(etablissement_id);

  const [classes, programme, eleves, professeurs, fiches, comptes] = annee ? await Promise.all([
    prisma.classe.count({ where: { etablissement_id, annee_scolaire_id: annee.id, active: true } }),
    // Classes dont le programme (matières) est saisi.
    prisma.classe.count({ where: { etablissement_id, annee_scolaire_id: annee.id, active: true, classe_matieres: { some: {} } } }),
    prisma.inscription.count({ where: { annee_scolaire_id: annee.id, statut: 'actif', eleve: { etablissement_id } } }),
    // Enseignants affectés à au moins une matière d'une classe cette année.
    prisma.personnelMatiereClasse.findMany({ where: { annee_scolaire_id: annee.id, classe: { etablissement_id } }, distinct: ['personnel_id'], select: { personnel_id: true } }).then(l => l.length),
    prisma.codeConnexionFamille.count({ where: { etablissement_id, origine: 'fiche' } }),
    prisma.compteFamille.count({ where: { etablissement_id } }),
  ]) : [0, 0, 0, 0, 0, 0];

  const etapes: EtapeDemarrage[] = [
    { cle: 'annee', fait: !!annee, nombre: annee ? 1 : 0, lien: '/annees-scolaires' },
    { cle: 'classes', fait: classes > 0, nombre: classes, lien: '/classes' },
    { cle: 'programme', fait: classes > 0 && programme === classes, nombre: programme, lien: '/classes' },
    { cle: 'eleves', fait: eleves > 0, nombre: eleves, lien: '/eleves' },
    { cle: 'professeurs', fait: professeurs > 0, nombre: professeurs, lien: '/personnel' },
    // Espace famille : seulement s'il n'est ni coupé ni masqué pour l'école.
    ...(caches.has('espace_famille') ? [] : [{ cle: 'fiches_famille', fait: fiches > 0 || comptes > 0, nombre: comptes, lien: '/liens-portail' }]),
  ];
  const recente = maintenant.getTime() - etab.created_at.getTime() < JOURS_ECOLE_RECENTE * 86_400_000;
  return { afficher: recente && etapes.some(e => !e.fait), etapes };
}
