import prisma from '../config/database';
import { NotFoundError } from './errors';

// Contrôles d'appartenance à l'école pour les identifiants reçus du client et écrits dans une table
// « fille » (sans etablissement_id, donc sans politique RLS). PostgreSQL ne protège pas ici : la
// vérification d'une clé étrangère ignore la RLS. Réponse : « introuvable », comme partout ailleurs.

const uniques = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((i): i is string => !!i))];

export async function assertElevesDeLEcole(etablissement_id: string, ids: string[]): Promise<void> {
  const u = uniques(ids);
  if (u.length && await prisma.eleve.count({ where: { id: { in: u }, etablissement_id } }) !== u.length) {
    throw new NotFoundError('Élève introuvable');
  }
}

export async function assertAnneeDeLEcole(etablissement_id: string, id: string): Promise<void> {
  if (!await prisma.anneeScolaire.count({ where: { id, etablissement_id } })) {
    throw new NotFoundError('Année scolaire introuvable');
  }
}

export async function assertClassesDeLEcole(etablissement_id: string, ids: (string | null | undefined)[]): Promise<void> {
  const u = uniques(ids);
  if (u.length && await prisma.classe.count({ where: { id: { in: u }, etablissement_id } }) !== u.length) {
    throw new NotFoundError('Classe introuvable');
  }
}

export async function assertInscriptionDeLEcole(etablissement_id: string, id: string | null | undefined): Promise<void> {
  if (id && !await prisma.inscription.count({ where: { id, eleve: { etablissement_id } } })) {
    throw new NotFoundError('Inscription introuvable');
  }
}
