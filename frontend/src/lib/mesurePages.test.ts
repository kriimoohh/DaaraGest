import { describe, it, expect, vi } from 'vitest';
import { noterPage, envoyerPages, PAGES_PAR_ENVOI } from './mesurePages';

describe('mesurePages — cumul et envoi des pages ouvertes', () => {
  it('cumule par chemin (sans requête ni ancre) et envoie un lot en text/plain avec les cookies', () => {
    const envoi = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    noterPage('/eleves');
    noterPage('/eleves?search=awa');
    noterPage('/notes#t1');
    envoyerPages(envoi);
    expect(envoi).toHaveBeenCalledTimes(1);
    const [url, init] = envoi.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/v1\/mesures\/pages$/);
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', keepalive: true, headers: { 'Content-Type': 'text/plain' } });
    expect(JSON.parse(init.body)).toEqual({ pages: [{ page: '/eleves', nb: 2 }, { page: '/notes', nb: 1 }] });
    // Le lot est vidé : un second envoi sans nouvelle page ne part pas.
    envoyerPages(envoi);
    expect(envoi).toHaveBeenCalledTimes(1);
  });

  it('un échec réseau est ignoré, et un lot ne dépasse jamais la limite acceptée par le serveur', () => {
    const envoi = vi.fn().mockRejectedValue(new Error('hors ligne'));
    for (let i = 0; i < PAGES_PAR_ENVOI - 1; i++) noterPage(`/p${i}`);
    expect(() => envoyerPages(envoi)).not.toThrow();
    expect(JSON.parse(envoi.mock.calls[0][1].body).pages.length).toBeLessThanOrEqual(PAGES_PAR_ENVOI);
  });
});
