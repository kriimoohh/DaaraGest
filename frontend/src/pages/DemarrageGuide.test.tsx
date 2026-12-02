// Stockage en mémoire posé avant les imports (magasin d'authentification persistant).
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
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { DemarrageGuide } from './DemarrageGuide';
import { useAuthStore, type AuthUser } from '../store/authStore';

let reponse: unknown = null;
const appels = vi.fn();
vi.mock('../lib/api', () => ({ api: { get: (p: string) => { appels(p); return Promise.resolve(reponse); } } }));

const etapes = [
  { cle: 'annee', fait: true, nombre: 1, lien: '/annees-scolaires' },
  { cle: 'classes', fait: true, nombre: 12, lien: '/classes' },
  { cle: 'eleves', fait: false, nombre: 0, lien: '/eleves' },
];

function afficher() {
  cleanup();
  useAuthStore.setState({ user: { id: 'u', etablissement_id: 'e1', role: 'admin' } as AuthUser, isAuthenticated: true });
  return render(<MemoryRouter><DemarrageGuide /></MemoryRouter>);
}

describe('DemarrageGuide', () => {
  beforeEach(() => { globalThis.localStorage.clear(); appels.mockClear(); });

  it('liste les étapes, la progression, et un lien vers ce qui reste à faire', async () => {
    reponse = { afficher: true, etapes };
    afficher();
    expect(await screen.findByText('2 / 3 étapes')).toBeInTheDocument();
    expect(screen.getByText('Inscrire les élèves')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Y aller' }).map(l => l.getAttribute('href'))).toEqual(['/eleves']);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
  });

  it('rien quand le serveur ne le propose pas', async () => {
    reponse = { afficher: false, etapes };
    afficher();
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByText(/étapes/)).toBeNull();
  });

  it('« Masquer » le retire et s\'en souvient (plus d\'appel au serveur)', async () => {
    reponse = { afficher: true, etapes };
    afficher();
    await userEvent.click(await screen.findByRole('button', { name: 'Masquer' }));
    expect(screen.queryByText(/étapes/)).toBeNull();
    appels.mockClear();
    afficher();
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByText(/étapes/)).toBeNull();
    expect(appels).not.toHaveBeenCalled();
  });
});
