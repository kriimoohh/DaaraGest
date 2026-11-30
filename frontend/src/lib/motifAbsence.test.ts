import { describe, it, expect } from 'vitest';
import { motifAbsenceTraduit } from './motifAbsence';

const ar: Record<string, string> = { 'justif.motifs.maladie': 'مرض', 'justif.motifs.famille': 'سبب عائلي' };
const t = (k: string) => ar[k] ?? k;

describe('motifAbsenceTraduit', () => {
  it('retraduit le libellé recopié par la justification en ligne, garde le commentaire', () => {
    expect(motifAbsenceTraduit('Maladie — fièvre', t)).toBe('مرض — fièvre');
    expect(motifAbsenceTraduit('Raison familiale', t)).toBe('سبب عائلي');
  });
  it('laisse intact un motif saisi par l\'école', () => {
    expect(motifAbsenceTraduit('Malade depuis lundi', t)).toBe('Malade depuis lundi');
    expect(motifAbsenceTraduit('Convocation — tribunal', t)).toBe('Convocation — tribunal');
  });
});
