import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface AuthUser {
  id: string;
  nom_fr: string;
  prenom_fr?: string;
  email?: string | null;
  identifiant: string;
  langue: string;
  theme: string;
  role: string;
  etablissement_id: string;
  must_change_password?: boolean;
  last_login?: string;
  /** Code de l'école de rattachement (saisi à la connexion). */
  etablissement_code?: string;
  /** Nom de l'école de rattachement (renvoyé à la connexion, mémorisé pour la page de connexion). */
  etablissement_nom?: string;
  /** Super-administrateur de la plateforme (création/suspension d'établissements). */
  super_admin?: boolean;
  /** Compte de la console plateforme (rattaché à aucune école). */
  compte_plateforme?: boolean;
  /** Modules coupés par la plateforme pour l'école (catalogue : backend/src/config/modules.ts). */
  modules_inactifs?: string[];
  /** Pages du front à masquer (menu) et à remplacer par un message (accès direct). */
  pages_inactives?: string[];
  /** Modules masqués par l'école (Paramètres → Modules) : affichage seulement. */
  modules_masques?: string[];
  pages_masquees?: string[];
}

interface AuthState {
  user: AuthUser | null;
  isAuthenticated: boolean;
  globalTheme: 'light' | 'dark';
  login: (user: AuthUser) => void;
  logout: () => void;
  updatePreferences: (langue: string, theme: string) => void;
  updateProfile: (patch: Partial<Pick<AuthUser, 'nom_fr' | 'prenom_fr' | 'email'>>) => void;
  setGlobalTheme: (theme: 'light' | 'dark') => void;
}

// Note sécurité : le token JWT n'est JAMAIS stocké côté client (ni ici ni
// ailleurs en JS). L'authentification est gérée par le cookie httpOnly
// `daaragest_token`, inaccessible au JavaScript et donc immunisé contre
// l'exfiltration via XSS. L'objet `user` ci-dessous n'est qu'un cache de
// préférences UI (langue, theme, role) — il est revalidé à chaque mount
// du Layout via un appel à `/auth/me`.
export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      globalTheme: 'light',

      login: (user) => {
        set({ user, isAuthenticated: true, globalTheme: (user.theme as 'light' | 'dark') ?? 'light' });
      },

      logout: () => {
        set({ user: null, isAuthenticated: false });
      },

      updatePreferences: (langue, theme) => {
        set((state) => {
          // Persistance côté serveur (fire-and-forget) : sans cela, le
          // /auth/me du prochain chargement écrase la préférence locale.
          // fetch direct pour éviter le cycle d'import avec lib/api.
          if (state.user) {
            fetch(`${import.meta.env.VITE_API_URL ?? 'http://localhost:3000'}/api/v1/auth/profil`, {
              method: 'PUT',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                nom_fr: state.user.nom_fr,
                prenom_fr: state.user.prenom_fr ?? null,
                email: state.user.email ?? null,
                langue,
                theme,
              }),
            }).catch(() => {});
          }
          return {
            globalTheme: theme as 'light' | 'dark',
            user: state.user ? { ...state.user, langue, theme } : null,
          };
        });
      },

      updateProfile: (patch) => {
        set((state) => ({
          user: state.user ? { ...state.user, ...patch } : null,
        }));
      },

      setGlobalTheme: (theme) => {
        set({ globalTheme: theme });
      },
    }),
    {
      name: 'daaragest-auth',
      version: 4,
      migrate: () => ({ user: null, isAuthenticated: false, globalTheme: 'light' as const }),
      partialize: (state) => ({
        user: state.user,
        isAuthenticated: state.isAuthenticated,
        globalTheme: state.globalTheme,
      }),
    }
  )
);
