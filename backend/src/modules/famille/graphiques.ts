import prisma from '../../config/database';
import { echelleNiveau, getBaremesClasse } from '../bulletins/bulletins.service';
import { DEFAULT_NOTE_MAX } from '../../utils/notes';
import { selectLiensClasse } from '../../utils/inscriptionClasse';

// Graphiques de notes de l'espace famille (lot D2) : la moyenne de l'enfant par période et par
// matière, comparée à la moyenne (et au min/max) de sa classe. Calcul à la demande, rien n'est
// stocké. Conception : docs/superpowers/specs/2026-11-29-espace-famille-lot-d-suivi-design.md
//
// Échelle : tout est ramené à l'échelle d'AFFICHAGE du niveau (Niveau.note_max, sinon
// ConfigNotes.note_max), comme les bulletins. Une note est normalisée par son barème effectif ;
// une moyenne de bulletin (base établissement) est re-scalée.
//
// Confidentialité : seules des statistiques de classe sortent, et seulement quand au moins
// MIN_NOTES_CLASSE élèves ont une note (sinon on pourrait déduire la note d'un camarade).

export const MIN_NOTES_CLASSE = 3;
const CODES = ['FR', 'AR', 'EN'] as const;

export interface StatsClasse { moyenne: number; min: number; max: number; n: number }
export interface PointGraphique { periode: number; eleve: number | null; classe: StatsClasse | null }
export interface MatiereGraphique { id: string; nom_fr: string; nom_ar: string | null; points: PointGraphique[] }
export interface FiliereGraphique { code: string; classe: string; generale: PointGraphique[]; matieres: MatiereGraphique[] }
export interface Graphiques { echelle: number; periodes: number[]; filieres: FiliereGraphique[] }

const arrondi = (x: number) => Math.round(x * 100) / 100;

export function statistiques(valeurs: number[]): StatsClasse | null {
  if (valeurs.length < MIN_NOTES_CLASSE) return null;
  const somme = valeurs.reduce((a, b) => a + b, 0);
  return { moyenne: arrondi(somme / valeurs.length), min: arrondi(Math.min(...valeurs)), max: arrondi(Math.max(...valeurs)), n: valeurs.length };
}

export async function graphiquesEleve(etablissement_id: string, eleve_id: string): Promise<Graphiques> {
  const config = await prisma.configNotes.findUnique({ where: { etablissement_id }, select: { note_max: true, nb_periodes: true } });
  // Decimal Prisma : Number() obligatoire avant tout calcul.
  const base = Number(config?.note_max ?? DEFAULT_NOTE_MAX);
  const periodes = Array.from({ length: config?.nb_periodes ?? 3 }, (_, i) => i + 1);

  const inscription = await prisma.inscription.findFirst({
    where: { eleve_id, statut: 'actif', annee_scolaire: { etablissement_id, active: true } },
    select: { annee_scolaire_id: true, ...selectLiensClasse },
  });
  if (!inscription) return { echelle: base, periodes, filieres: [] };
  const annee = inscription.annee_scolaire_id;

  const filieres: FiliereGraphique[] = [];
  let echelle: number | undefined;
  for (const code of CODES) {
    const classe_id = inscription.classes.find(l => l.filiere?.code === code)?.classe_id;
    if (!classe_id) continue;
    const classe = await prisma.classe.findUnique({ where: { id: classe_id }, select: { nom_fr: true, niveau_id: true, filiere_id: true } });
    if (!classe) continue;
    // Un élève est dans UN niveau : la première classe trouvée donne l'échelle de tout l'affichage.
    echelle ??= (await echelleNiveau(classe.niveau_id)) ?? base;

    // Camarades : inscrits actifs cette année dans la même classe.
    const camarades = (await prisma.inscriptionClasse.findMany({
      where: { classe_id, inscription: { annee_scolaire_id: annee, statut: 'actif' } },
      select: { inscription: { select: { eleve_id: true } } },
    })).map(i => i.inscription.eleve_id);

    const [baremes, notes, bulletins] = await Promise.all([
      getBaremesClasse(classe_id, periodes, [code], base),
      prisma.note.findMany({
        where: { annee_scolaire_id: annee, eleve_id: { in: camarades }, periode: { in: periodes }, matiere: { filiere_id: classe.filiere_id } },
        select: { eleve_id: true, matiere_id: true, periode: true, valeur: true },
      }),
      prisma.bulletin.findMany({
        where: { annee_scolaire_id: annee, eleve_id: { in: camarades }, filiere: code, periode: { in: periodes }, moyenne: { not: null } },
        select: { eleve_id: true, periode: true, moyenne: true },
      }),
    ]);
    const ech = echelle;

    // Moyenne générale par période (bulletins de la filière).
    const generale: PointGraphique[] = periodes.map(p => {
      const bs = bulletins.filter(b => b.periode === p).map(b => ({ eleve_id: b.eleve_id, v: Number(b.moyenne) * ech / base }));
      const moi = bs.find(b => b.eleve_id === eleve_id);
      return { periode: p, eleve: moi ? arrondi(moi.v) : null, classe: statistiques(bs.map(b => b.v)) };
    });

    // Par matière : la note normalisée par le barème effectif de (matière, période).
    const ids = [...new Set(notes.map(n => n.matiere_id))];
    const infos = await prisma.matiere.findMany({ where: { id: { in: ids } }, select: { id: true, nom_fr: true, nom_ar: true, ordre_bulletin: true } });
    const matieres: MatiereGraphique[] = infos
      .sort((a, b) => a.ordre_bulletin - b.ordre_bulletin || a.nom_fr.localeCompare(b.nom_fr, 'fr'))
      .map(m => ({
        id: m.id, nom_fr: m.nom_fr, nom_ar: m.nom_ar,
        points: periodes.map(p => {
          const max = baremes.get(`${m.id}|${p}`)?.note_max ?? base;
          const ns = notes.filter(n => n.matiere_id === m.id && n.periode === p).map(n => ({ eleve_id: n.eleve_id, v: Number(n.valeur) / max * ech }));
          const moi = ns.find(n => n.eleve_id === eleve_id);
          return { periode: p, eleve: moi ? arrondi(moi.v) : null, classe: statistiques(ns.map(n => n.v)) };
        }),
      }))
      // Seulement les matières où l'enfant a au moins une note.
      .filter(m => m.points.some(pt => pt.eleve !== null));

    filieres.push({ code, classe: classe.nom_fr, generale, matieres });
  }
  return { echelle: echelle ?? base, periodes, filieres };
}
