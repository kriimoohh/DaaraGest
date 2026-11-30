import { create } from 'zustand';

// Confirmation dans la fenêtre de l'application (traduite, RTL, au style de l'appli) au lieu de
// window.confirm(). Usage : `if (!(await confirmer({ message }))) return;`
export interface DemandeConfirmation {
  message: string;
  titre?: string;
  bouton?: string;          // libellé du bouton de confirmation (défaut : « Confirmer »)
  danger?: boolean;         // bouton rouge (suppression, action irréversible)
}

interface ConfirmStore {
  demande: (DemandeConfirmation & { repondre: (ok: boolean) => void }) | null;
  ouvrir: (d: DemandeConfirmation) => Promise<boolean>;
  repondre: (ok: boolean) => void;
}

export const useConfirmStore = create<ConfirmStore>((set, get) => ({
  demande: null,
  ouvrir: (d) => new Promise<boolean>((resolve) => {
    get().demande?.repondre(false); // une seule question à la fois : l'ancienne vaut « non »
    set({ demande: { ...d, repondre: resolve } });
  }),
  repondre: (ok) => {
    const d = get().demande;
    set({ demande: null });
    d?.repondre(ok);
  },
}));

export const confirmer = (d: DemandeConfirmation) => useConfirmStore.getState().ouvrir(d);
