import { describe, expect, it } from 'vitest';
import { ipPublique, ressourcePdfAutorisee } from './ressourcePdf';

describe('ressourcePdfAutorisee', () => {
  const vers = (...ips: string[]) => async () => ips.map(address => ({ address }));
  it('accepte images intégrées, polices Google et images https publiques', async () => {
    expect(await ressourcePdfAutorisee('data:image/png;base64,AA', 'image')).toBe(true);
    expect(await ressourcePdfAutorisee('https://fonts.googleapis.com/css2?family=X', 'stylesheet')).toBe(true);
    expect(await ressourcePdfAutorisee('https://fonts.gstatic.com/x.woff2', 'font')).toBe(true);
    expect(await ressourcePdfAutorisee('https://exemple.sn/logo.png', 'image', vers('8.8.8.8'))).toBe(true);
  });
  it('refuse le réseau interne, les autres protocoles et les autres types', async () => {
    expect(await ressourcePdfAutorisee('https://interne.sn/x.png', 'image', vers('10.0.1.5'))).toBe(false);
    expect(await ressourcePdfAutorisee('https://interne.sn/x.png', 'image', vers('8.8.8.8', '172.18.0.2'))).toBe(false);
    expect(await ressourcePdfAutorisee('https://169.254.169.254/x', 'image')).toBe(false);
    expect(await ressourcePdfAutorisee('https://[::1]/x', 'image')).toBe(false);
    expect(await ressourcePdfAutorisee('http://exemple.sn/logo.png', 'image', vers('8.8.8.8'))).toBe(false);
    expect(await ressourcePdfAutorisee('https://exemple.sn:8443/x.png', 'image', vers('8.8.8.8'))).toBe(false);
    expect(await ressourcePdfAutorisee('file:///etc/passwd', 'image')).toBe(false);
    for (const type of ['document', 'script', 'xhr', 'fetch', 'stylesheet']) expect(await ressourcePdfAutorisee('https://exemple.sn/x', type, vers('8.8.8.8'))).toBe(false);
    expect(await ressourcePdfAutorisee('data:text/html,<b>x', 'document')).toBe(false);
  });
  it('reconnaît les adresses publiques', () => {
    expect(ipPublique('::ffff:127.0.0.1')).toBe(false);
    expect(ipPublique('fd00::1')).toBe(false);
    expect(ipPublique('2a01:4f8::1')).toBe(true);
    expect(ipPublique('pas-une-ip')).toBe(false);
  });
});
