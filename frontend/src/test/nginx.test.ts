import { describe, expect, it } from 'vitest';
import conf from '../../nginx.conf?raw';

// Régression : `camera=()` interdisait la caméra à notre propre site. Les scanners QR de /scanner
// (pointage) et de la page Finances (carte élève) échouaient en production seulement, car le
// serveur de développement Vite n'envoie pas cet en-tête.
describe('nginx.conf — Permissions-Policy', () => {
  const politique = /add_header Permissions-Policy "([^"]*)"/.exec(conf)?.[1] ?? '';

  it('autorise la caméra pour notre site uniquement', () => {
    expect(politique).toMatch(/(^|,\s*)camera=\(self\)(,|$)/);
  });

  it('garde le micro et la géolocalisation interdits', () => {
    expect(politique).toContain('microphone=()');
    expect(politique).toContain('geolocation=()');
  });
});
