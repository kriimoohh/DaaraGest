import { describe, it, expect } from 'vitest';
import { absenceJustifiable, decoderPhoto, joursDeCours, verifierPeriodePrevue, motifFiche, PHOTO_MAX_OCTETS, JustificationError } from './regles';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const MAINTENANT = new Date('2026-11-29T10:00:00Z');

describe('jours de cours d\'une période', () => {
  const semaine = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'];
  it('exclut le week-end et les jours non travaillés de l\'école', () => {
    expect(joursDeCours(d('2026-11-27'), d('2026-12-01'), semaine, []).map(x => x.toISOString().slice(0, 10)))
      .toEqual(['2026-11-27', '2026-11-30', '2026-12-01']);
    expect(joursDeCours(d('2026-11-28'), d('2026-11-28'), [...semaine, 'samedi'], []).length).toBe(1);
  });
  it('exclut les vacances et fermetures (bornes incluses)', () => {
    const vacances = [{ date_debut: d('2026-12-01'), date_fin: d('2026-12-02') }];
    expect(joursDeCours(d('2026-11-30'), d('2026-12-03'), semaine, vacances).map(x => x.toISOString().slice(0, 10)))
      .toEqual(['2026-11-30', '2026-12-03']);
  });
});

describe('photo jointe', () => {
  it('accepte JPEG/PNG/WebP en data URL', () => {
    const p = decoderPhoto(`data:image/jpeg;base64,${Buffer.from('abc').toString('base64')}`);
    expect(p.mime).toBe('image/jpeg');
    expect(p.donnees.toString()).toBe('abc');
  });
  it('refuse un autre format, un contenu vide ou trop lourd', () => {
    expect(() => decoderPhoto('data:application/pdf;base64,QUJD')).toThrow(JustificationError);
    expect(() => decoderPhoto('data:image/svg+xml;base64,QUJD')).toThrow(JustificationError);
    expect(() => decoderPhoto('https://exemple.sn/photo.jpg')).toThrow(JustificationError);
    expect(() => decoderPhoto(`data:image/png;base64,${Buffer.alloc(PHOTO_MAX_OCTETS + 1).toString('base64')}`)).toThrow(/600 Ko/);
  });
});

describe('dates', () => {
  it('justifiable : absent ou en retard, non justifié, 30 jours au plus', () => {
    expect(absenceJustifiable({ statut: 'absent', justifiee: false, date: d('2026-11-29') }, MAINTENANT)).toBe(true);
    expect(absenceJustifiable({ statut: 'retard', justifiee: false, date: d('2026-10-30') }, MAINTENANT)).toBe(true);
    expect(absenceJustifiable({ statut: 'absent', justifiee: false, date: d('2026-10-29') }, MAINTENANT)).toBe(false);
    expect(absenceJustifiable({ statut: 'absent', justifiee: true, date: d('2026-11-28') }, MAINTENANT)).toBe(false);
    expect(absenceJustifiable({ statut: 'present', justifiee: false, date: d('2026-11-28') }, MAINTENANT)).toBe(false);
    expect(absenceJustifiable({ statut: 'absent', justifiee: false, date: d('2026-11-30') }, MAINTENANT)).toBe(false); // futur
  });
  it('absence prévue : à partir d\'aujourd\'hui, 60 jours au plus à l\'avance, 30 jours au plus', () => {
    expect(() => verifierPeriodePrevue(d('2026-11-29'), d('2026-11-29'), MAINTENANT)).not.toThrow();
    expect(() => verifierPeriodePrevue(d('2026-11-28'), d('2026-11-30'), MAINTENANT)).toThrow(/Justifier/);
    expect(() => verifierPeriodePrevue(d('2026-12-05'), d('2026-12-04'), MAINTENANT)).toThrow(/suivre/);
    expect(() => verifierPeriodePrevue(d('2027-01-20'), d('2027-01-30'), MAINTENANT)).toThrow(/60 jours/);
    expect(() => verifierPeriodePrevue(d('2026-12-01'), d('2027-01-05'), MAINTENANT)).toThrow(/trop longue/);
  });
  it('motif recopié sur la fiche : libellé et commentaire', () => {
    expect(motifFiche('maladie', 'Fièvre')).toBe('Maladie — Fièvre');
    expect(motifFiche('transport', null)).toBe('Transport');
  });
});
