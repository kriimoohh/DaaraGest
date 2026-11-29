import prisma from '../../config/database';
import { periodeNomAr, periodeNomFr } from '../bulletins/bulletin.template';
import { Bilan, OptionsDiffusion, diffuser, elevesAvecNumeros, parNumero } from './envoi';
import { texteBulletin, titreAlerte } from './textes';

// « Bulletin disponible » : envoyé par le bouton « Prévenir les familles » de l'écran des bulletins
// (classe × filière × période), aux parents des élèves de la classe qui ont ce bulletin généré.
// La visibilité des bulletins ne change pas (visibles dès leur génération, comme avant).

export class BulletinsAlerteError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

export interface CibleBulletins { classe_id: string; filiere: string; periode: number }

export const cleBulletins = (c: CibleBulletins) => `bulletin:${c.classe_id}:${c.filiere}:${c.periode}`;

export async function dernierEnvoiBulletins(etablissement_id: string, c: CibleBulletins): Promise<Date | null> {
  const e = await prisma.envoiAlerte.findFirst({
    where: { etablissement_id, type: 'bulletin', cle: cleBulletins(c) }, orderBy: { created_at: 'desc' }, select: { created_at: true },
  });
  return e?.created_at ?? null;
}

export async function envoyerBulletins(etablissement_id: string, c: CibleBulletins, o: OptionsDiffusion = {}): Promise<Bilan & { sans_numero: number }> {
  const [ecole, classe, annee, config] = await Promise.all([
    prisma.etablissement.findUnique({ where: { id: etablissement_id }, select: { nom_fr: true } }),
    prisma.classe.findFirst({ where: { id: c.classe_id, etablissement_id }, select: { id: true } }),
    prisma.anneeScolaire.findFirst({ where: { etablissement_id, active: true }, select: { id: true } }),
    prisma.configNotes.findUnique({ where: { etablissement_id }, select: { nb_periodes: true, noms_periodes: true } }),
  ]);
  if (!ecole || !classe) throw new BulletinsAlerteError('Classe introuvable', 404);
  if (!annee) throw new BulletinsAlerteError('Aucune année scolaire active');

  const bulletins = await prisma.bulletin.findMany({
    where: {
      annee_scolaire_id: annee.id, periode: c.periode, filiere: c.filiere,
      eleve: { etablissement_id, inscriptions: { some: { annee_scolaire_id: annee.id, statut: 'actif', classes: { some: { classe_id: c.classe_id } } } } },
    },
    select: { eleve_id: true },
  });
  if (bulletins.length === 0) throw new BulletinsAlerteError('Aucun bulletin généré pour cette classe et cette période.');

  const eleves = await elevesAvecNumeros(etablissement_id, [...new Set(bulletins.map(b => b.eleve_id))]);
  const sans_numero = [...eleves.values()].filter(e => e.telephones.length === 0).length;
  const noms = (config?.noms_periodes as { fr?: string[] } | null)?.fr;
  const periode = c.periode === 0 ? null : { fr: periodeNomFr(c.periode, config?.nb_periodes ?? 3, noms), ar: periodeNomAr(c.periode) };
  const messages = [...parNumero([...eleves.values()])].map(([telephone, enfants]) => ({
    telephone,
    notification: (langue: 'fr' | 'ar') => ({ titre: titreAlerte('bulletin', ecole.nom_fr, langue), corps: texteBulletin(enfants.map(e => e.prenom_fr), periode, langue) }),
  }));
  const bilan = await diffuser(etablissement_id, 'bulletin', cleBulletins(c), messages, o);
  return { ...bilan, sans_numero };
}
