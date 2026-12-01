import { describe, it, expect } from 'vitest';
import { joursPeriode, remplir, tendance, cleModule, clePage, joursCouverts, graduations } from './mesures';

describe('tableau de bord Usage — outils', () => {
  const M = new Date('2026-12-03T22:30:00Z');

  it('joursPeriode : les N derniers jours UTC, aujourd\'hui inclus, dans l\'ordre', () => {
    expect(joursPeriode(3, M)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(joursPeriode(30, M)).toHaveLength(30);
  });

  it('remplir : 0 les jours sans donnée, somme des lignes d\'un même jour', () => {
    const j = joursPeriode(3, M);
    expect(remplir(j, [{ jour: '2026-12-01', v: 2 }, { jour: '2026-12-03', v: 1 }, { jour: '2026-12-03', v: 4 }], l => l.v)).toEqual([2, 0, 5]);
  });

  it('tendance : hausse, baisse, stable, nouveau, aucune', () => {
    expect(tendance(15, 10)).toEqual({ sens: 'hausse', p: 50 });
    expect(tendance(5, 10)).toEqual({ sens: 'baisse', p: 50 });
    expect(tendance(10, 10)).toEqual({ sens: 'stable', p: 0 });
    expect(tendance(3, 0)).toEqual({ sens: 'nouveau', p: 0 });
    expect(tendance(0, 0)).toEqual({ sens: 'aucune', p: 0 });
  });

  it('clés de libellés des modules et des pages', () => {
    expect(cleModule('emploi-du-temps')).toBe('emploi_du_temps');
    expect(clePage('/famille/connexion')).toBe('famille_connexion');
    expect(clePage('/portail/:token')).toBe('portail_token');
    expect(clePage('/liens-portail')).toBe('liens_portail');
    expect(clePage('/')).toBe('racine');
  });

  it('joursCouverts : null si la collecte couvre toute la période, sinon le nombre de jours couverts', () => {
    const j = joursPeriode(7, M);
    expect(joursCouverts(null, j)).toBeNull();
    expect(joursCouverts('2026-11-01', j)).toBeNull();
    expect(joursCouverts('2026-12-02', j)).toBe(2);
  });

  it('graduations : valeurs rondes couvrant le maximum', () => {
    expect(graduations(0)).toEqual([0, 1]);
    expect(graduations(7)).toEqual([0, 2, 4, 6, 8]);
    expect(graduations(130)).toEqual([0, 50, 100, 150]);
    const g = graduations(1234);
    expect(g[g.length - 1]).toBeGreaterThanOrEqual(1234);
    expect(g.length).toBeLessThanOrEqual(6);
  });
});

describe('tailles lisibles', () => {
  it('octets : unité adaptée, une décimale sous 10', async () => {
    const { octets } = await import('./mesures');
    expect(octets(0)).toEqual({ valeur: 0, unite: 'o' });
    expect(octets(512)).toEqual({ valeur: 512, unite: 'o' });
    expect(octets(1536)).toEqual({ valeur: 1.5, unite: 'ko' });
    expect(octets(250 * 1024 * 1024)).toEqual({ valeur: 250, unite: 'mo' });
    expect(octets(1.25 * 1024 ** 3)).toEqual({ valeur: 1.3, unite: 'go' });
  });
});
