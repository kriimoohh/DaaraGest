import prisma from '../../config/database';
import { logAction } from '../../utils/audit';
import { regenererBulletinsImpactes } from '../bulletins/bulletins.service';
import { assertProfPeutSaisirNotes, getPolitiqueSaisieNotes } from '../../utils/teachingPolicy';
import { NoteItem } from './notes.schema';
import { DEFAULT_NOTE_MAX } from '../../utils/notes';
import { NotFoundError, ForbiddenError } from '../../utils/errors';
import { porteeDe, classeVisible, filtreEleve, type Portee } from '../../utils/portee';

export async function listerNotes(
  etablissement_id: string,
  classe_id?: string,
  matiere_id?: string,
  periode?: number,
  annee_scolaire_id?: string,
  portee: Portee = null,
) {
  if (classe_id) {
    const classe = await prisma.classe.findFirst({ where: { id: classe_id, etablissement_id } });
    if (!classe || !classeVisible(portee, classe_id)) throw new NotFoundError('Classe introuvable');
  }

  const where: Record<string, unknown> = {};
  if (matiere_id) where.matiere_id = matiere_id;
  if (periode !== undefined) where.periode = periode;
  if (annee_scolaire_id) where.annee_scolaire_id = annee_scolaire_id;
  // Toujours borné à l'établissement (sans classe_id, la liste couvrait TOUS les établissements) et,
  // pour un professeur, aux élèves de ses classes.
  const eleveWhere: Record<string, unknown> = { etablissement_id };
  if (classe_id) eleveWhere.inscriptions = { some: { classes: { some: { classe_id } } } };
  if (portee) eleveWhere.AND = [filtreEleve(portee)];
  where.eleve = eleveWhere;

  return prisma.note.findMany({
    where,
    include: { matiere: true },
    orderBy: [{ periode: 'asc' }],
  });
}

export async function bulkUpsertNotes(
  notes: NoteItem[],
  insertOnlyHint = false,
  acteurId?: string,
  etablissement_id?: string,
  classe_id?: string,
  role?: string,
) {
  // Le schéma d'entrée impose min(1) ; forme homogène avec le retour nominal.
  if (notes.length === 0) return { count: 0, created: 0, updated: 0, ignored: 0, groupes_regeneres: 0, groupes_signes_ignores: 0 };

  // Précharger toutes les matières concernées en une seule requête (élimine le N+1)
  const matiereIds = [...new Set(notes.map(n => n.matiere_id))];

  // Garde-fous d'établissement : élèves, matières et années cités doivent appartenir à l'établissement
  // de l'appelant (sans cela, on pouvait écrire des notes pour l'élève d'un autre établissement).
  if (etablissement_id) {
    const eleveIds = [...new Set(notes.map(n => n.eleve_id))];
    const anneeIds = [...new Set(notes.map(n => n.annee_scolaire_id))];
    const [nEleves, nMatieres, nAnnees] = await Promise.all([
      prisma.eleve.count({ where: { id: { in: eleveIds }, etablissement_id } }),
      prisma.matiere.count({ where: { id: { in: matiereIds }, etablissement_id } }),
      prisma.anneeScolaire.count({ where: { id: { in: anneeIds }, etablissement_id } }),
    ]);
    if (nEleves !== eleveIds.length) throw new NotFoundError('Élève introuvable');
    if (nMatieres !== matiereIds.length) throw new NotFoundError('Matière introuvable');
    if (nAnnees !== anneeIds.length) throw new NotFoundError('Année scolaire introuvable');
  }

  // Professeur : chaque élève doit appartenir à une classe où il enseigne — que `classe_id` soit
  // fourni ou non (avant, l'absence de `classe_id` désactivait toute vérification d'affectation).
  if (role && acteurId && etablissement_id && role === 'professeur') {
    const portee = await porteeDe({ id: acteurId, role });
    const eleveIds = [...new Set(notes.map(n => n.eleve_id))];
    if (classe_id) {
      if (!classeVisible(portee, classe_id)) throw new ForbiddenError('Vous n\'enseignez pas dans cette classe');
      const dansClasse = await prisma.inscriptionClasse.findMany({
        where: { classe_id, inscription: { eleve_id: { in: eleveIds } } },
        select: { inscription: { select: { eleve_id: true } } },
      });
      const ok = new Set(dansClasse.map(l => l.inscription.eleve_id));
      if (eleveIds.some(id => !ok.has(id))) throw new ForbiddenError('Un élève n\'appartient pas à cette classe');
    } else {
      const liens = await prisma.inscriptionClasse.findMany({
        where: { classe_id: { in: portee?.classe_ids ?? [] }, inscription: { eleve_id: { in: eleveIds } } },
        select: { classe_id: true, inscription: { select: { eleve_id: true } } },
      });
      const classeParEleve = new Map<string, string>();
      for (const l of liens) if (!classeParEleve.has(l.inscription.eleve_id)) classeParEleve.set(l.inscription.eleve_id, l.classe_id);
      if (eleveIds.some(id => !classeParEleve.has(id))) throw new ForbiddenError('Vous n\'enseignez pas dans la classe de cet élève');
      // Politique matières/classes appliquée classe par classe.
      const matieresParClasse = new Map<string, Set<string>>();
      for (const n of notes) {
        const c = classeParEleve.get(n.eleve_id)!;
        if (!matieresParClasse.has(c)) matieresParClasse.set(c, new Set());
        matieresParClasse.get(c)!.add(n.matiere_id);
      }
      for (const [c, ms] of matieresParClasse) await assertProfPeutSaisirNotes(role, acteurId, c, [...ms], etablissement_id);
    }
  }

  // Politique de saisie : strict (chacun ses matières/classes) ou variantes
  // libérées définies par ConfigNotes.autoriser_toutes_matieres/_classes.
  // Le verrou insertOnly (professeur) est DÉCOUPLÉ de la politique : un professeur
  // ne peut JAMAIS réécrire une note déjà enregistrée, quelle que soit la config.
  // Seuls admin/directeur/gestionnaire peuvent modifier une note existante — c'est
  // ce qui empêche un enseignant de retoucher une note par favoritisme. La politique
  // ne fait que définir QUELLES classes/matières un prof peut saisir (notes neuves).
  const insertOnly = insertOnlyHint;
  let politiqueAppliquee = { autoriser_toutes_matieres: false, autoriser_toutes_classes: false };
  if (role && acteurId && classe_id && etablissement_id) {
    await assertProfPeutSaisirNotes(role, acteurId, classe_id, matiereIds, etablissement_id);
    politiqueAppliquee = await getPolitiqueSaisieNotes(etablissement_id);
  }

  // Si classe_id fourni, vérifier que toutes les matières sont dans le programme de la classe
  if (classe_id) {
    const programmeMatieres = await prisma.classeMatiere.findMany({
      where: { classe_id },
      select: { matiere_id: true },
    });
    const matieresAutorisees = new Set(programmeMatieres.map(pm => pm.matiere_id));
    for (const note of notes) {
      if (!matieresAutorisees.has(note.matiere_id)) {
        throw new Error(`La matière ${note.matiere_id} ne fait pas partie du programme de cette classe`);
      }
    }
  }
  const matieres = await prisma.matiere.findMany({ where: { id: { in: matiereIds } } });
  const matiereMap = new Map(matieres.map(m => [m.id, m]));

  // Échelle de l'établissement : barème de repli quand une matière n'a aucun
  // override de classe/période (la note est alors réputée sur cette échelle).
  const etabId = etablissement_id ?? matieres[0]?.etablissement_id;
  const config = etabId
    ? await prisma.configNotes.findUnique({ where: { etablissement_id: etabId }, select: { note_max: true } })
    : null;
  const baseNote = Number(config?.note_max ?? DEFAULT_NOTE_MAX);

  // Barème EFFECTIF de chaque matière pour cette classe : on valide sur le barème
  // réellement utilisé (ex: CLC /40 ou /60, Rés.Prob /4), pas sur l'échelle plate
  // de l'établissement — sinon on rejette des notes /60 légitimes ET on accepte
  // des notes hors barème pour les matières < base. Priorité : période > classe > établissement.
  const baremeOverride = new Map<string, number>();     // matiere_id → note_max (défaut classe)
  const baremePeriode  = new Map<string, number>();      // `${matiere_id}|${periode}` → note_max
  if (classe_id) {
    const [cms, cmps] = await Promise.all([
      prisma.classeMatiere.findMany({
        where: { classe_id, matiere_id: { in: matiereIds } },
        select: { matiere_id: true, note_max_override: true },
      }),
      prisma.classeMatierePeriode.findMany({
        where: { classe_id, matiere_id: { in: matiereIds } },
        select: { matiere_id: true, periode: true, note_max: true },
      }),
    ]);
    for (const cm of cms) if (cm.note_max_override != null) baremeOverride.set(cm.matiere_id, Number(cm.note_max_override));
    for (const cmp of cmps) baremePeriode.set(`${cmp.matiere_id}|${cmp.periode}`, Number(cmp.note_max));
  }

  // Valider toutes les notes avant d'ouvrir la transaction
  for (const note of notes) {
    const matiere = matiereMap.get(note.matiere_id);
    if (matiere) {
      const noteMax = baremePeriode.get(`${note.matiere_id}|${note.periode}`)
        ?? baremeOverride.get(note.matiere_id)
        ?? (matiere.note_max != null ? Number(matiere.note_max) : baseNote);
      const noteMin = Number(matiere.note_min);
      if (note.valeur > noteMax) {
        throw new Error(`La note ${note.valeur} dépasse le maximum autorisé (${noteMax}) pour "${matiere.nom_fr}"`);
      }
      if (note.valeur < noteMin) {
        throw new Error(`La note ${note.valeur} est inférieure au minimum (${noteMin}) pour "${matiere.nom_fr}"`);
      }
    }
  }

  const keyOf = (n: { eleve_id: string; matiere_id: string; periode: number; annee_scolaire_id: string }) =>
    `${n.eleve_id}|${n.matiere_id}|${n.periode}|${n.annee_scolaire_id}`;

  // Transaction efficace : une boucle de N upsert (findUnique + upsert par note) sur
  // une classe entière (ex. 507 notes → ~1000 allers-retours séquentiels) dépasse le
  // timeout de transaction (5 s par défaut) → « Transaction not found ». On précharge
  // donc les notes existantes en UNE requête, puis createMany (nouvelles) + update
  // ciblés (existantes modifiées). Le timeout est aussi relevé par sécurité.
  const { created, updated, ignored } = await prisma.$transaction(async (tx) => {
    const existing = await tx.note.findMany({
      where: {
        eleve_id:          { in: [...new Set(notes.map(n => n.eleve_id))] },
        matiere_id:        { in: matiereIds },
        periode:           { in: [...new Set(notes.map(n => n.periode))] },
        annee_scolaire_id: { in: [...new Set(notes.map(n => n.annee_scolaire_id))] },
      },
      select: { id: true, eleve_id: true, matiere_id: true, periode: true, annee_scolaire_id: true, valeur: true, commentaire: true },
    });
    const existingMap = new Map(existing.map(e => [keyOf(e), e]));

    const toCreate: { eleve_id: string; matiere_id: string; periode: number; annee_scolaire_id: string; valeur: number; commentaire?: string | null }[] = [];
    const toUpdate: { id: string; valeur: number; commentaire?: string | null }[] = [];
    // Notes qu'un professeur a tenté de modifier mais qui existaient déjà (verrou) :
    // on les compte pour informer l'UI sans jamais les écraser.
    let ignoredCount = 0;
    for (const note of notes) {
      const ex = existingMap.get(keyOf(note));
      const changed = ex && (Number(ex.valeur) !== note.valeur || (ex.commentaire ?? null) !== (note.commentaire ?? null));
      if (!ex) {
        toCreate.push({
          eleve_id: note.eleve_id, matiere_id: note.matiere_id,
          periode: note.periode, annee_scolaire_id: note.annee_scolaire_id,
          valeur: note.valeur, commentaire: note.commentaire,
        });
      } else if (!insertOnly) {
        // Mise à jour seulement si la valeur ou le commentaire change (évite des écritures inutiles).
        if (changed) {
          toUpdate.push({ id: ex.id, valeur: note.valeur, commentaire: note.commentaire });
        }
      } else if (changed) {
        // insertOnly + note déjà existante avec une valeur différente → ignorée (verrou professeur).
        ignoredCount++;
      }
    }

    if (toCreate.length > 0) await tx.note.createMany({ data: toCreate, skipDuplicates: true });
    for (const u of toUpdate) {
      await tx.note.update({ where: { id: u.id }, data: { valeur: u.valeur, commentaire: u.commentaire } });
    }
    return { created: toCreate.length, updated: toUpdate.length, ignored: ignoredCount };
  }, { timeout: 20000, maxWait: 10000 });

  const count = created + updated;
  if (count > 0 && acteurId && etablissement_id) {
    await logAction(etablissement_id, acteurId, insertOnly ? 'CREATE' : 'UPDATE', 'Note', 'bulk', {
      count, created, updated, ignored, insertOnly, matiere_ids: matiereIds, politique: politiqueAppliquee,
    });
  }

  // Les bulletins déjà générés qui dépendent de ces notes sont resynchronisés
  // (moyenne/rang/mention) — les groupes signés sont laissés intacts. Ne doit
  // jamais faire échouer la saisie : les notes SONT enregistrées à ce stade.
  let regen = { groupes_regeneres: 0, groupes_signes_ignores: 0 };
  if (count > 0 && etablissement_id) {
    try {
      const parAnnee = new Map<string, typeof notes>();
      for (const n of notes) {
        if (!parAnnee.has(n.annee_scolaire_id)) parAnnee.set(n.annee_scolaire_id, []);
        parAnnee.get(n.annee_scolaire_id)!.push(n);
      }
      for (const [annee_scolaire_id, lot] of parAnnee) {
        const r = await regenererBulletinsImpactes(etablissement_id, annee_scolaire_id, lot);
        regen = {
          groupes_regeneres: regen.groupes_regeneres + r.groupes_regeneres,
          groupes_signes_ignores: regen.groupes_signes_ignores + r.groupes_signes_ignores,
        };
      }
    } catch (err) {
      console.error('Régénération auto des bulletins échouée (notes enregistrées) :', err);
    }
  }
  return { count, created, updated, ignored, ...regen };
}

/**
 * Suppression multiple de notes — réservée à la direction/gestion (garde de rôle
 * appliquée en amont dans la route). Deux modes exclusifs :
 *  - `note_ids` : suppression ciblée d'une sélection (cases à cocher) ;
 *  - `criteres` : « vider une colonne » (toutes les notes d'une classe × matière ×
 *    période × année).
 * Le filtre `matiere.etablissement_id` garantit qu'on ne touche jamais aux données
 * d'un autre établissement, même si un id étranger est fourni.
 */
export async function supprimerNotes(
  input: { note_ids?: string[]; criteres?: { classe_id: string; matiere_id: string; periode: number; annee_scolaire_id: string } },
  etablissement_id: string,
  acteurId: string,
) {
  let where: Record<string, unknown>;

  if (input.note_ids && input.note_ids.length > 0) {
    where = { id: { in: input.note_ids }, matiere: { etablissement_id } };
  } else if (input.criteres) {
    const { classe_id, matiere_id, periode, annee_scolaire_id } = input.criteres;
    const classe = await prisma.classe.findFirst({ where: { id: classe_id, etablissement_id } });
    if (!classe) throw new NotFoundError('Classe introuvable');
    where = {
      matiere_id,
      periode,
      annee_scolaire_id,
      matiere: { etablissement_id },
      eleve: { inscriptions: { some: { classes: { some: { classe_id } } } } },
    };
  } else {
    throw new Error('Fournir note_ids ou criteres');
  }

  // Périmètre capturé AVANT la suppression (après, les notes n'existent plus) —
  // il sert à resynchroniser les bulletins impactés.
  const supprimees = await prisma.note.findMany({
    where,
    select: { eleve_id: true, matiere_id: true, periode: true, annee_scolaire_id: true },
  });

  const { count } = await prisma.note.deleteMany({ where });

  if (count > 0) {
    await logAction(etablissement_id, acteurId, 'DELETE', 'Note', 'bulk', {
      count,
      mode: input.note_ids ? 'ids' : 'criteres',
      note_ids: input.note_ids,
      criteres: input.criteres,
    });
  }

  // Même resynchronisation qu'à la saisie (groupes signés intacts, jamais bloquant).
  let regen = { groupes_regeneres: 0, groupes_signes_ignores: 0 };
  if (count > 0) {
    try {
      const parAnnee = new Map<string, typeof supprimees>();
      for (const n of supprimees) {
        if (!parAnnee.has(n.annee_scolaire_id)) parAnnee.set(n.annee_scolaire_id, []);
        parAnnee.get(n.annee_scolaire_id)!.push(n);
      }
      for (const [annee_scolaire_id, lot] of parAnnee) {
        const r = await regenererBulletinsImpactes(etablissement_id, annee_scolaire_id, lot);
        regen = {
          groupes_regeneres: regen.groupes_regeneres + r.groupes_regeneres,
          groupes_signes_ignores: regen.groupes_signes_ignores + r.groupes_signes_ignores,
        };
      }
    } catch (err) {
      console.error('Régénération auto des bulletins échouée (notes supprimées) :', err);
    }
  }
  return { count, ...regen };
}

export async function listerNotesEleve(eleve_id: string, etablissement_id: string, annee_scolaire_id?: string) {
  const eleve = await prisma.eleve.findFirst({ where: { id: eleve_id, etablissement_id } });
  if (!eleve) throw new NotFoundError('Élève introuvable');
  return prisma.note.findMany({
    where: { eleve_id, ...(annee_scolaire_id ? { annee_scolaire_id } : {}) },
    include: { matiere: true, annee_scolaire: true },
    orderBy: [{ periode: 'asc' }, { matiere: { ordre_bulletin: 'asc' } }, { matiere: { nom_fr: 'asc' } }],
  });
}
