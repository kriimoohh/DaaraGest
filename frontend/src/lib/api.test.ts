import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { useAuthStore } from '../store/authStore';

const rep = (status: number, corps: unknown = {}) => new Response(JSON.stringify(corps), { status });
const connecte = () => useAuthStore.getState().isAuthenticated;

describe('session et erreurs réseau', () => {
  beforeEach(() => useAuthStore.setState({ isAuthenticated: true }));
  afterEach(() => vi.unstubAllGlobals());
  // `routes` : réponses successives des routes ; `refresh` : réponse du renouvellement.
  const simuler = (refresh: () => Response | Promise<Response>, ...routes: (() => Response)[]) => {
    const f = vi.fn(async (url: string) => (url.endsWith('/auth/refresh') ? refresh() : (routes.length > 1 ? routes.shift()! : routes[0])()));
    vi.stubGlobal('fetch', f);
    return f;
  };

  it('/auth/me avec un jeton expiré : renouvelle puis répond', async () => {
    simuler(() => rep(200), () => rep(401), () => rep(200, { id: 'x' }));
    expect(await api.get('/api/v1/auth/me')).toEqual({ id: 'x' });
    expect(connecte()).toBe(true);
  });
  it('renouvellement refusé : déconnecte', async () => {
    simuler(() => rep(401), () => rep(401));
    await expect(api.get('/api/v1/auth/me')).rejects.toThrow('Session expirée');
    expect(connecte()).toBe(false);
  });
  it('réseau coupé, 503 ou 429 : ne déconnecte pas', async () => {
    for (const refresh of [() => Promise.reject(new TypeError('réseau')), () => rep(503), () => rep(429)]) {
      simuler(refresh, () => rep(401));
      await expect(api.get('/api/v1/eleves')).rejects.toThrow();
      expect(connecte()).toBe(true);
    }
  });
  it('requêtes simultanées : un seul renouvellement, et toutes se terminent même s\'il échoue', async () => {
    const f = simuler(() => rep(401), () => rep(401));
    const r = await Promise.allSettled([api.get('/api/v1/a'), api.get('/api/v1/b'), api.get('/api/v1/c')]);
    expect(r.every(x => x.status === 'rejected')).toBe(true);
    expect(f.mock.calls.filter(([u]) => u.endsWith('/auth/refresh'))).toHaveLength(1);
  });
  it('mot de passe faux à la connexion : message du serveur, pas de renouvellement', async () => {
    const f = simuler(() => rep(200), () => rep(401, { error: 'Identifiants incorrects' }));
    await expect(api.post('/api/v1/auth/login', {})).rejects.toThrow('Identifiants incorrects');
    expect(f).toHaveBeenCalledTimes(1);
  });
});
