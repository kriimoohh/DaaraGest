// Stockage en mémoire, posé AVANT les imports : le magasin d'authentification (persist) l'utilise dès
// sa création, et l'environnement de test n'en fournit pas d'utilisable.
vi.hoisted(() => {
  const memoire = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => memoire.get(k) ?? null, setItem: (k: string, v: string) => { memoire.set(k, String(v)); },
      removeItem: (k: string) => { memoire.delete(k); }, clear: () => memoire.clear(), key: () => null, length: 0,
    },
  });
});
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { useAuthStore, type AuthUser } from '../../store/authStore';

// Menu par domaines (phase 4) : plus d'« Accueil » (page publique), une entrée « Familles » unique,
// Configuration repliée par défaut, raccourcis automatiques filtrés par rôle et modules.

let raccourcis: string[] = [];
vi.mock('../../lib/api', () => ({
  api: { get: (path: string) => Promise.resolve(path === '/api/v1/mesures/raccourcis' ? { pages: raccourcis } : path.includes('limit=1') ? { total: 0 } : []) },
}));

const utilisateur = (role: string, extra: Partial<AuthUser> = {}) =>
  ({ id: 'u', nom_fr: 'N', identifiant: 'u', role, etablissement_id: 'e', langue: 'fr', theme: 'light', ...extra }) as AuthUser;

function afficher(role: string, chemin = '/dashboard', extra: Partial<AuthUser> = {}) {
  cleanup(); // un seul menu affiché à la fois
  try { globalThis.localStorage?.removeItem?.('daaragest-sb-collapsed'); } catch { /* pas de stockage en test */ }
  useAuthStore.setState({ user: utilisateur(role, extra), isAuthenticated: true });
  return render(<MemoryRouter initialEntries={[chemin]}><Sidebar /></MemoryRouter>);
}

describe('Sidebar — menu par domaines', () => {
  beforeEach(() => { raccourcis = []; });

  it('administrateur : domaines, « Familles » unique, pas d\'« Accueil », Configuration repliée', async () => {
    afficher('admin');
    const nav = screen.getByRole('navigation');
    expect(within(nav).queryByRole('link', { name: 'Accueil' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Familles' })).toHaveAttribute('href', '/familles');
    for (const ancien of ['Annonces aux familles', 'Carnet de correspondance', 'Accès des familles']) {
      expect(within(nav).queryByRole('link', { name: ancien })).toBeNull();
    }
    expect(screen.getByRole('button', { name: /Configuration/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /Pédagogie/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('« Familles » est active sur ses pages ; la Configuration s\'ouvre sur l\'une des siennes', () => {
    afficher('admin', '/carnet');
    expect(screen.getByRole('link', { name: 'Familles' })).toHaveClass('active');
    afficher('admin', '/parametres');
    expect(screen.getByRole('button', { name: /Configuration/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('« Familles » absente quand aucun de ses onglets n\'est accessible', () => {
    afficher('pointeur');
    expect(screen.queryByRole('link', { name: 'Familles' })).toBeNull();
    afficher('admin', '/dashboard', { pages_inactives: ['/annonces', '/carnet', '/rendez-vous'], modules_inactifs: ['espace_famille', 'espace_eleve'] });
    expect(screen.queryByRole('link', { name: 'Familles' })).toBeNull();
  });

  it('raccourcis : pages les plus utilisées, seulement celles du rôle et des modules visibles', async () => {
    // Les pages interdites au rôle ne prennent pas de place : on garde 4 raccourcis utilisables.
    raccourcis = ['/finances', '/bibliotheque', '/notes', '/annonces', '/cahier-texte', '/absences', '/classes'];
    afficher('professeur', '/dashboard');
    const section = (await screen.findByRole('button', { name: /Raccourcis/ })).closest('.sb-section') as HTMLElement;
    const liens = within(section).getAllByRole('link').map(l => l.textContent);
    expect(liens).toEqual(['Notes', 'Annonces aux familles', 'Cahier de texte', 'Absences élèves']);
  });

  it('pas de section Raccourcis sans assez d\'usage', async () => {
    afficher('admin');
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByRole('button', { name: /Raccourcis/ })).toBeNull();
  });
});
