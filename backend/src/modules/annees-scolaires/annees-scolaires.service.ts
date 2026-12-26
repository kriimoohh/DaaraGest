import prisma from '../../config/database';
import { AnneeScolaireInput } from './annees-scolaires.schema';
import { NotFoundError } from '../../utils/errors';

export async function listerAnneesScolaires(etablissement_id: string) {
  const [annees, inscrits] = await Promise.all([
    prisma.anneeScolaire.findMany({ where: { etablissement_id }, orderBy: { date_debut: 'desc' } }),
    // Un élève inscrit deux fois la même année ne compte qu'une fois.
    prisma.$queryRaw<{ id: string; n: number }[]>`
      SELECT i.annee_scolaire_id AS id, COUNT(DISTINCT i.eleve_id)::int AS n
      FROM "Inscription" i JOIN "AnneeScolaire" a ON a.id = i.annee_scolaire_id
      WHERE a.etablissement_id = ${etablissement_id} AND i.statut = 'actif' GROUP BY 1`,
  ]);
  const nb = new Map(inscrits.map(i => [i.id, i.n]));
  return annees.map(a => ({ ...a, nb_eleves: nb.get(a.id) ?? 0 }));
}

export async function creerAnneeScolaire(etablissement_id: string, data: AnneeScolaireInput) {
  return prisma.anneeScolaire.create({
    data: {
      etablissement_id,
      libelle: data.libelle,
      date_debut: new Date(data.date_debut),
      date_fin: new Date(data.date_fin),
    },
  });
}

export async function modifierAnneeScolaire(id: string, etablissement_id: string, data: AnneeScolaireInput) {
  const existing = await prisma.anneeScolaire.findFirst({ where: { id, etablissement_id } });
  if (!existing) throw new NotFoundError('Année scolaire introuvable');

  return prisma.anneeScolaire.update({
    where: { id },
    data: {
      libelle: data.libelle,
      date_debut: new Date(data.date_debut),
      date_fin: new Date(data.date_fin),
    },
  });
}

export async function activerAnneeScolaire(id: string, etablissement_id: string) {
  const existing = await prisma.anneeScolaire.findFirst({ where: { id, etablissement_id } });
  if (!existing) throw new NotFoundError('Année scolaire introuvable');

  await prisma.anneeScolaire.updateMany({
    where: { etablissement_id, active: true },
    data: { active: false },
  });

  return prisma.anneeScolaire.update({
    where: { id },
    data: { active: true },
  });
}

export async function supprimerAnneeScolaire(id: string, etablissement_id: string) {
  const existing = await prisma.anneeScolaire.findFirst({ where: { id, etablissement_id } });
  if (!existing) throw Object.assign(new NotFoundError('Année scolaire introuvable'), { statusCode: 404 });

  // L'année est référencée par de nombreuses tables (Restrict par défaut) : on
  // refuse la suppression si des données y sont rattachées, avec un message clair
  // plutôt que de laisser remonter une erreur FK brute (P2003).
  const [classes, inscriptions, bulletins] = await Promise.all([
    prisma.classe.count({ where: { annee_scolaire_id: id } }),
    prisma.inscription.count({ where: { annee_scolaire_id: id } }),
    prisma.bulletin.count({ where: { annee_scolaire_id: id } }),
  ]);

  if (classes > 0 || inscriptions > 0 || bulletins > 0) {
    const details = [
      classes > 0 && `${classes} classe(s)`,
      inscriptions > 0 && `${inscriptions} inscription(s)`,
      bulletins > 0 && `${bulletins} bulletin(s)`,
    ].filter(Boolean).join(', ');
    throw Object.assign(
      new Error(`Impossible de supprimer cette année scolaire : ${details} y sont rattaché(e)s. Désactivez-la plutôt que de la supprimer.`),
      { statusCode: 409 },
    );
  }

  return prisma.anneeScolaire.delete({ where: { id } });
}
