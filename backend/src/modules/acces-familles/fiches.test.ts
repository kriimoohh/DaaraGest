import { describe, it, expect } from 'vitest';
import { grouperParNumero, htmlFiches, lienConnexion, adresseInterface, EleveFiche } from './fiches';
import { env } from '../../config/env';

const el = (id: string, prenom: string, classe: string, tels: (string | null)[]): EleveFiche => ({
  id, nom_fr: 'Diop', prenom_fr: prenom, classes: classe ? [classe] : [], parents: tels.map(t => ({ telephone_norm: t })),
});

describe('grouperParNumero', () => {
  it('une fiche par numéro : la fratrie est regroupée, chaque parent a sa fiche', () => {
    const { fiches, sans_numero } = grouperParNumero([
      el('a', 'Awa', 'CM1', ['+221771112233', '+221781112233']),
      el('m', 'Moussa', 'CE2', ['+221771112233']),
      el('s', 'Sans', 'CM1', [null]),
      el('v', 'Vide', 'CP', []),
    ]);
    expect(fiches.map(f => [f.telephone, f.enfants.map(e => e.prenom_fr)])).toEqual([
      ['+221771112233', ['Awa', 'Moussa']],
      ['+221781112233', ['Awa']],
    ]);
    expect(sans_numero.map(e => e.prenom_fr)).toEqual(['Sans', 'Vide']);
  });

  it('un numéro saisi deux fois pour le même élève ne le répète pas', () => {
    const { fiches } = grouperParNumero([el('a', 'Awa', 'CM1', ['+221771112233', '+221771112233'])]);
    expect(fiches).toHaveLength(1);
    expect(fiches[0].enfants).toHaveLength(1);
  });

  it('ordre d\'impression : classe du premier enfant puis nom', () => {
    const { fiches } = grouperParNumero([
      el('b', 'Binta', 'CM2', ['+221700000002']),
      el('c', 'Cheikh', 'CE1', ['+221700000003']),
    ]);
    expect(fiches.map(f => f.enfants[0].classe)).toEqual(['CE1', 'CM2']);
  });
});

describe('lienConnexion / adresseInterface', () => {
  it('pré-remplit l\'école et le numéro (encodés)', () => {
    expect(lienConnexion('https://dg.sakai.sn', 'CAAM', '+221771112233'))
      .toBe('https://dg.sakai.sn/famille/connexion?ecole=CAAM&tel=%2B221771112233');
  });
  it('FRONTEND_URL prioritaire, sans barre finale', () => {
    const avant = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://ecole.example/';
    try { expect(adresseInterface()).toBe('https://ecole.example'); } finally {
      if (avant === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = avant;
    }
  });

  // Incident prod 2026-11-30 : sans FRONTEND_URL, la 1re origine CORS (test-dg) partait sur les fiches de dg.
  describe('sans FRONTEND_URL', () => {
    const avecCors = (cors: string, f: () => void) => {
      const avantUrl = process.env.FRONTEND_URL, avantCors = env.CORS_ORIGIN;
      delete process.env.FRONTEND_URL;
      env.CORS_ORIGIN = cors;
      try { f(); } finally {
        env.CORS_ORIGIN = avantCors;
        if (avantUrl !== undefined) process.env.FRONTEND_URL = avantUrl;
      }
    };
    const CORS = 'https://test-dg.sakai.sn, https://dg.sakai.sn/';
    it("reprend l'origine du navigateur qui imprime quand elle est autorisée", () => avecCors(CORS, () => {
      expect(adresseInterface('https://dg.sakai.sn')).toBe('https://dg.sakai.sn');
      expect(adresseInterface('https://test-dg.sakai.sn')).toBe('https://test-dg.sakai.sn');
    }));
    it('ignore une origine inconnue (jamais de lien vers un site tiers)', () => avecCors(CORS, () => {
      expect(adresseInterface('https://pirate.example')).toBe('https://test-dg.sakai.sn');
      expect(adresseInterface(['https://dg.sakai.sn'])).toBe('https://test-dg.sakai.sn');
    }));
    it('sans origine : la première origine autorisée', () => avecCors(CORS, () => {
      expect(adresseInterface()).toBe('https://test-dg.sakai.sn');
    }));
  });
});

describe('htmlFiches', () => {
  const fiche = { telephone: '+221771112233', enfants: [{ prenom_fr: '<b>Awa</b>', nom_fr: 'Diop', classe: 'CM1' }], qr: 'data:image/png;base64,AAAA', lien: 'x' };

  it('deux fiches par page A4 et une page pour les élèves sans numéro', () => {
    const html = htmlFiches({ nom_fr: 'École', code: 'EC', logo_url: null }, [fiche, fiche, fiche], [el('s', 'Sans', 'CP', [])]);
    expect(html.match(/class="page"/g)).toHaveLength(2);
    expect(html.match(/class="page liste"/g)).toHaveLength(1);
    expect(html.match(/class="fiche"/g)).toHaveLength(3);
    expect(html).toContain('Sans Diop');
  });

  it('échappe les noms (pas d\'injection HTML dans Puppeteer)', () => {
    const html = htmlFiches({ nom_fr: '<script>x</script>', code: 'EC', logo_url: null }, [fiche], []);
    expect(html).not.toContain('<script>x');
    expect(html).not.toContain('<b>Awa</b>');
    expect(html).toContain('&lt;b&gt;Awa&lt;/b&gt;');
  });

  it('logo : seulement data:image ou https (jamais file:// ni http local)', () => {
    const avec = (logo_url: string) => htmlFiches({ nom_fr: 'É', code: 'EC', logo_url }, [fiche], []);
    expect(avec('file:///etc/passwd')).not.toContain('file://');
    expect(avec('http://169.254.169.254/x')).not.toContain('169.254');
    expect(avec('https://cdn.example/logo.png')).toContain('https://cdn.example/logo.png');
    expect(avec('data:image/png;base64,QUJD')).toContain('data:image/png;base64,QUJD');
  });
});
