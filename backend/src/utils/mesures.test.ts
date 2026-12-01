import { describe, it, expect } from 'vitest';
import { CollecteurMesures, empreinteActeur, moduleDeRoute, seau, heureUtc, jourUtc, ROUTE_INCONNUE } from './mesures';

const T = new Date('2026-12-02T14:37:12Z');
const base = { etablissement_id: 'A', profil: 'admin', methode: 'GET', route: '/api/v1/eleves/:id', statut: 200, duree_ms: 50, maintenant: T };

describe('mesures — collecteur en mémoire', () => {
  it('agrège par (école, heure, profil, méthode, route) et compte erreurs, durées et seaux', () => {
    const c = new CollecteurMesures();
    c.enregistrer(base);
    c.enregistrer({ ...base, statut: 404, duree_ms: 250 });
    c.enregistrer({ ...base, statut: 503, duree_ms: 5000, octets: 1200 });
    c.enregistrer({ ...base, profil: 'enseignant' });
    const { usage } = c.vider();
    expect(usage).toHaveLength(2);
    const a = usage.find(l => l.profil === 'admin')!;
    expect(a).toMatchObject({
      heure: '2026-12-02 14:00:00', jour: '2026-12-02', module: 'eleves',
      nb: 3, nb_4xx: 1, nb_5xx: 1, duree_totale_ms: 5300, duree_max_ms: 5000, octets: 1200,
    });
    expect(a.seaux).toEqual([1, 1, 0, 0, 1]);
  });

  it('ne garde que le MODÈLE de route ; une route absente (404) devient (inconnue)', () => {
    const c = new CollecteurMesures();
    c.enregistrer({ ...base, route: undefined, statut: 404 });
    const [l] = c.vider().usage;
    expect(l.route).toBe(ROUTE_INCONNUE);
    expect(l.module).toBe(ROUTE_INCONNUE);
  });

  it('une personne n\'est notée active qu\'une fois par jour, et de nouveau le lendemain', () => {
    const c = new CollecteurMesures();
    c.enregistrer({ ...base, acteur: 'x' });
    c.enregistrer({ ...base, acteur: 'x' });
    expect(c.vider().activite).toHaveLength(1);
    c.enregistrer({ ...base, acteur: 'x' });                       // même jour, après un vidage
    expect(c.vider().activite).toHaveLength(0);
    c.enregistrer({ ...base, acteur: 'x', maintenant: new Date('2026-12-03T08:00:00Z') });
    expect(c.vider().activite).toEqual([{ etablissement_id: 'A', jour: '2026-12-03', profil: 'admin', acteur: 'x' }]);
  });

  it('vider remet à zéro ; restituer additionne un lot non écrit', () => {
    const c = new CollecteurMesures();
    c.enregistrer(base);
    const lot = c.vider();
    expect(c.taille).toBe(0);
    c.enregistrer(base);
    c.restituer(lot);
    const [l] = c.vider().usage;
    expect(l.nb).toBe(2);
  });

  it('outils : module, seau, dates UTC, empreinte stable et non lisible', () => {
    expect(moduleDeRoute('/api/v1/famille/moi')).toBe('famille');
    expect(moduleDeRoute('/health')).toBe('(hors-api)');
    expect([seau(0), seau(99), seau(100), seau(2999), seau(3000)]).toEqual([0, 0, 1, 3, 4]);
    expect(heureUtc(T)).toBe('2026-12-02 14:00:00');
    expect(jourUtc(T)).toBe('2026-12-02');
    const e = empreinteActeur('s'.repeat(32), 'u', 'user-123');
    expect(e).toHaveLength(16);
    expect(e).not.toContain('user-123');
    expect(empreinteActeur('s'.repeat(32), 'u', 'user-123')).toBe(e);
    expect(empreinteActeur('s'.repeat(32), 'f', 'user-123')).not.toBe(e);
  });
});

describe('mesures — pages du front et compteurs du processus', () => {
  it('normaliserPage garde le modèle : identifiants et jetons remplacés, requête retirée, valeurs invalides refusées', async () => {
    const { normaliserPage } = await import('./mesures');
    expect(normaliserPage('/eleves')).toBe('/eleves');
    expect(normaliserPage('/eleves?search=awa#x')).toBe('/eleves');
    expect(normaliserPage('/eleves/3f2504e0-4f89-11d3-9a0c-0305e82c3301')).toBe('/eleves/:id');
    expect(normaliserPage('/classes/42/notes')).toBe('/classes/:id/notes');
    expect(normaliserPage('/portail/abcdefXYZ')).toBe('/portail/:token');
    expect(normaliserPage('/plateforme/journal/')).toBe('/plateforme/journal');
    expect(normaliserPage('/emploi-du-temps')).toBe('/emploi-du-temps');
    expect(normaliserPage('eleves')).toBeNull();
    expect(normaliserPage('/<script>')).toBeNull();
    expect(normaliserPage('/' + 'a'.repeat(200))).toBeNull();
    expect(normaliserPage(42)).toBeNull();
  });

  it('cumule les pages par (école, jour, profil, page) et relève les compteurs du processus', () => {
    const c = new CollecteurMesures();
    c.enregistrerPages('A', 'admin', [{ page: '/eleves', nb: 2 }, { page: '/notes', nb: 1 }], T);
    c.enregistrerPages('A', 'admin', [{ page: '/eleves', nb: 3 }], T);
    expect(c.vider().pages).toEqual([
      { etablissement_id: 'A', jour: '2026-12-02', profil: 'admin', page: '/eleves', nb: 5 },
      { etablissement_id: 'A', jour: '2026-12-02', profil: 'admin', page: '/notes', nb: 1 },
    ]);
    c.enregistrer(base);
    c.noterPdf(1200, true);
    c.noterPdf(800, false);
    expect(c.releverProcessus()).toEqual({ requetes: 1, pdf_nb: 2, pdf_echecs: 1, pdf_duree_ms: 2000 });
    expect(c.releverProcessus()).toEqual({ requetes: 0, pdf_nb: 0, pdf_echecs: 0, pdf_duree_ms: 0 });
  });
});
