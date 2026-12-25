import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';

// Échelle de notation de l'établissement (ConfigNotes.note_max, ex: 10).
// Chargée une seule fois et partagée pour éviter les "/20" codés en dur dans
// l'UI : les moyennes calculées côté backend sont sur cette échelle.
interface NoteScaleState {
  noteMax: number;
  nbPeriodes: number;
  nomsPeriodesFr: string[];
  loaded: boolean;
  loading: boolean;
  load: () => Promise<void>;
}

export const useNoteScaleStore = create<NoteScaleState>((set, get) => ({
  noteMax: 20,
  nbPeriodes: 3,
  nomsPeriodesFr: [],
  loaded: false,
  loading: false,
  load: async () => {
    if (get().loaded || get().loading) return;
    set({ loading: true });
    try {
      const cfg = await api.get<{ note_max?: number; nb_periodes?: number; noms_periodes_fr?: string[] }>('/api/v1/parametres/notes/politique'); // ouvert à tous les rôles
      const nm = Number(cfg?.note_max);
      const np = Number(cfg?.nb_periodes);
      set({
        noteMax: Number.isFinite(nm) && nm > 0 ? nm : 20,
        nbPeriodes: Number.isFinite(np) && np > 0 ? np : 3,
        nomsPeriodesFr: cfg?.noms_periodes_fr ?? [],
        loaded: true, loading: false,
      });
    } catch {
      set({ loaded: true, loading: false }); // garde les défauts (20, 3) en cas d'échec
    }
  },
}));

/** Hook pratique : déclenche le chargement et renvoie le nb de périodes (2/3/6). */
export function useNbPeriodes(): number {
  const nbPeriodes = useNoteScaleStore(s => s.nbPeriodes);
  const load = useNoteScaleStore(s => s.load);
  void load();
  return nbPeriodes;
}

/** Initiale d'une période : Semestre, Bimestre ou Trimestre. */
export const motPeriodeCourt = (nb: number) => (nb === 2 ? 'S' : nb === 6 ? 'B' : 'T');

/** Périodes de l'année pour les listes déroulantes, avec les noms choisis par l'école (en français). */
export function usePeriodes(): { value: string; label: string }[] {
  const { t, i18n } = useTranslation();
  const nb = useNbPeriodes();
  const noms = useNoteScaleStore(s => s.nomsPeriodesFr);
  const fr = i18n.language.startsWith('fr');
  return Array.from({ length: nb }, (_, i) => ({
    value: String(i + 1),
    label: (fr && noms[i]) || (i < 3 && nb === 3 ? t(`common.trimestre_${i + 1}`) : t('evaluation.periode_n', { n: i + 1 })),
  }));
}

/** Hook pratique : déclenche le chargement et renvoie l'échelle courante. */
export function useNoteMax(): number {
  const noteMax = useNoteScaleStore(s => s.noteMax);
  const load = useNoteScaleStore(s => s.load);
  // Lancement paresseux (idempotent) au premier rendu du consommateur.
  void load();
  return noteMax;
}
