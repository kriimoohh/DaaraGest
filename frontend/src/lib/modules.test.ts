import { describe, it, expect } from 'vitest';
import { moduleVisible, pagesCachees, etatPage } from './modules';

describe('modules côté interface', () => {
  const user = { modules_inactifs: ['finances'], modules_masques: ['bibliotheque'], pages_inactives: ['/finances'], pages_masquees: ['/bibliotheque'] };
  it('un module coupé ou masqué est caché ; les autres sont visibles', () => {
    expect(moduleVisible(user, 'finances')).toBe(false);
    expect(moduleVisible(user, 'bibliotheque')).toBe(false);
    expect(moduleVisible(user, 'cahier')).toBe(true);
    expect(moduleVisible(null, 'finances')).toBe(true);
  });
  it('pages cachées et état d\'une page', () => {
    expect(pagesCachees(user)).toEqual(['/finances', '/bibliotheque']);
    expect(etatPage(user, '/finances')).toBe('inactive');
    expect(etatPage(user, '/bibliotheque')).toBe('masquee');
    expect(etatPage(user, '/notes')).toBe('visible');
    expect(pagesCachees(undefined)).toEqual([]);
  });
  it('« Accès des familles » n\'est cachée que si les deux espaces le sont', () => {
    const famille = { modules_inactifs: ['espace_famille'], modules_masques: [], pages_inactives: [], pages_masquees: [] };
    expect(etatPage(famille, '/liens-portail')).toBe('visible');
    const deux = { ...famille, modules_inactifs: ['espace_famille', 'espace_eleve'] };
    expect(etatPage(deux, '/liens-portail')).toBe('inactive');
    expect(pagesCachees(deux)).toContain('/liens-portail');
    const masques = { ...famille, modules_masques: ['espace_eleve'] };
    expect(etatPage(masques, '/liens-portail')).toBe('masquee');
  });
});
