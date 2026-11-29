import { describe, it, expect } from 'vitest';
import { assembler, nettoyerVariable, texteAbsences, textePaiementRecu, texteRappel, montant, LONGUEUR_MAX, texteNotes, texteBulletin, nombre } from './textes';
import { echeancesDues, cleSemaine, cleJour, cleMois, ReglagesProgrammes } from './echeances';
import { estStop, extraireStops } from './alertes.service';
import { estCoupe, parNumero, alertesOuvertes } from './envoi';

describe('textes des alertes', () => {
  it('une variable Meta tient sur une ligne : sauts de ligne, tabulations et espaces multiples supprimés', () => {
    expect(nettoyerVariable('Awa\nabsente\t\t  (journée)     ')).toBe('Awa absente (journée)');
  });

  it('coupe proprement au-delà de la longueur maximale et annonce le reste', () => {
    const elements = Array.from({ length: 200 }, (_, i) => `Élève ${i} absent`);
    const t = assembler(elements, 'fr');
    expect(t.length).toBeLessThanOrEqual(LONGUEUR_MAX);
    expect(t).toMatch(/ … et \d+ autres$/);
    const affiches = t.split(' … ')[0].split(' ; ').length;
    expect(t.endsWith(`et ${200 - affiches} autres`)).toBe(true);
    expect(assembler(['a', 'b'], 'fr')).toBe('a ; b');
    expect(assembler(['x'.repeat(2000)], 'fr').length).toBeLessThanOrEqual(LONGUEUR_MAX);
  });

  it('absences : détail (genre, retard avec heure, justifiée) et simple avis', () => {
    const enfants = [
      { prenom: 'Awa', sexe: 'F', absences: [{ statut: 'absent' as const, justifiee: false, heure_arrivee: null }] },
      { prenom: 'Moussa', sexe: 'M', absences: [{ statut: 'retard' as const, justifiee: false, heure_arrivee: '08:20' }] },
      { prenom: 'Fatou', sexe: 'F', absences: [{ statut: 'absent' as const, justifiee: true, heure_arrivee: null }] },
    ];
    expect(texteAbsences(enfants, 'detail', 'fr')).toBe('Awa absente ; Moussa en retard (08h20) ; Fatou absente (absence justifiée)');
    expect(texteAbsences(enfants, 'avis', 'fr')).toBe('Awa : 1 absence ; Moussa : 1 retard ; Fatou : 1 absence');
    expect(texteAbsences(enfants, 'detail', 'ar')).toContain('Awa غائبة');
    expect(texteAbsences(enfants, 'detail', 'ar')).toContain('Moussa متأخر (08:20)');
  });

  it('absences : deux fiches le même jour (deux filières) → l\'absence l\'emporte, justifiée seulement si toutes le sont', () => {
    const t = texteAbsences([{ prenom: 'Awa', sexe: 'F', absences: [
      { statut: 'retard', justifiee: false, heure_arrivee: '09:00' },
      { statut: 'absent', justifiee: true, heure_arrivee: null },
      { statut: 'absent', justifiee: false, heure_arrivee: null },
    ] }], 'detail', 'fr');
    expect(t).toBe('Awa absente');
  });

  it('paiement reçu et rappel : montant, mois, reçu', () => {
    expect(montant(15000, 'FCFA')).toBe('15 000 FCFA');
    expect(textePaiementRecu({ montant: 7500, libelle: 'mensualité', mois: 11, annee: 2026, recu: '0123', prenom: 'Awa' }, 'FCFA', 'fr'))
      .toBe('7 500 FCFA, mensualité novembre 2026, reçu n° 0123, pour Awa');
    const retards = [{ prenom: 'Awa', mois: [{ mois: 10, annee: 2026 }, { mois: 11, annee: 2026 }], montant_du: 15000 }];
    expect(texteRappel(retards, 'detail', 'FCFA', 'fr')).toBe('Awa : 2 mois impayés (octobre, novembre), 15 000 FCFA');
    expect(texteRappel(retards, 'avis', 'FCFA', 'fr')).toBe('Awa : 2 mois impayés');
    expect(texteRappel(retards, 'detail', 'FCFA', 'ar')).toContain('أكتوبر');
  });
});

describe('textes des notes et des bulletins', () => {
  const enfants = [
    { prenom: 'Moussa', notes: [{ matiere: 'Maths', valeur: 14.5, max: 20 }, { matiere: 'Français', valeur: 11, max: 20 }] },
    { prenom: 'Awa', notes: [{ matiere: 'Lecture', valeur: 8, max: 10 }] },
    { prenom: 'Fatou', notes: [] },
  ];
  it('détail : notes sur leur barème, virgule décimale en français ; enfant sans note omis', () => {
    expect(texteNotes(enfants, 'detail', 'fr')).toBe('Moussa : Maths 14,5/20, Français 11/20 — Awa : Lecture 8/10');
    expect(texteNotes(enfants, 'detail', 'ar')).toBe('Moussa: Maths 14.5/20، Français 11/20 — Awa: Lecture 8/10');
  });
  it('simple avis : des comptes (singulier, pluriel)', () => {
    expect(texteNotes(enfants, 'avis', 'fr')).toBe('Moussa : 2 nouvelles notes — Awa : 1 nouvelle note');
    expect(texteNotes(enfants, 'avis', 'ar')).toContain('نقاط جديدة 2');
  });
  it('nombres : entiers sans décimale, arrondi au centième', () => {
    expect(nombre(15, 'fr')).toBe('15');
    expect(nombre(12.345, 'fr')).toBe('12,35');
    expect(nombre(12.5, 'ar')).toBe('12.5');
  });
  it('bulletin : période ou annuel, un ou plusieurs enfants', () => {
    const t1 = { fr: '1er Trimestre', ar: 'الفترة الأولى' };
    expect(texteBulletin(['Awa'], t1, 'fr')).toBe('le bulletin du 1er Trimestre est disponible pour Awa');
    expect(texteBulletin(['Awa', 'Moussa', 'Fatou'], t1, 'fr')).toBe('le bulletin du 1er Trimestre est disponible pour Awa, Moussa et Fatou');
    expect(texteBulletin(['Awa'], null, 'fr')).toBe('le bulletin annuel est disponible pour Awa');
    expect(texteBulletin(['Awa', 'Moussa'], t1, 'ar')).toBe('كشف نقاط الفترة الأولى متوفر لـ Awa وMoussa');
  });
});

describe('échéances', () => {
  const c: ReglagesProgrammes = {
    absences_mode: 'soir', absences_heure: '17:00',
    notes_actif: true, notes_jour: 5, notes_heure: '18:00',
    rappel_actif: true, rappel_jour: 10, rappel_heure: '09:00',
  };
  const t = (iso: string) => new Date(iso);
  const types = (iso: string, cfg = c) => echeancesDues(cfg, t(iso)).map(e => `${e.type}:${e.cle}`);

  it('rien avant l\'heure ; dû à l\'heure ; rattrapé dans les 3 h ; abandonné au-delà', () => {
    expect(types('2026-11-24T16:59:00Z')).toEqual([]);
    expect(types('2026-11-24T17:00:00Z')).toEqual(['absences:2026-11-24']);
    expect(types('2026-11-24T19:59:00Z')).toEqual(['absences:2026-11-24']);
    expect(types('2026-11-24T20:00:00Z')).toEqual([]);
  });

  it('une échéance tardive est rattrapée après minuit avec la clé de la veille', () => {
    expect(types('2026-11-25T00:30:00Z', { ...c, absences_heure: '23:00' })).toEqual(['absences:2026-11-24']);
  });

  it('notes : seulement le jour de la semaine réglé ; rappel : seulement le jour du mois réglé', () => {
    expect(types('2026-11-27T18:05:00Z')).toContain('notes:2026-W48'); // vendredi
    expect(types('2026-11-26T18:05:00Z').some(x => x.startsWith('notes'))).toBe(false);
    expect(types('2026-12-10T09:30:00Z')).toContain('rappel:2026-12');
    expect(types('2026-12-11T09:30:00Z').some(x => x.startsWith('rappel'))).toBe(false);
  });

  it('modes désactivés ou immédiat : pas de récapitulatif programmé', () => {
    expect(types('2026-11-24T17:00:00Z', { ...c, absences_mode: 'immediat' })).toEqual([]);
    expect(types('2026-11-24T17:00:00Z', { ...c, absences_mode: 'off' })).toEqual([]);
    expect(types('2026-12-10T09:30:00Z', { ...c, rappel_actif: false })).toEqual([]);
  });

  it('clés : jour, mois, semaine ISO (y compris au changement d\'année)', () => {
    expect(cleJour(t('2026-11-24T23:59:00Z'))).toBe('2026-11-24');
    expect(cleMois(t('2026-11-24T10:00:00Z'))).toBe('2026-11');
    expect(cleSemaine(t('2026-01-01T12:00:00Z'))).toBe('2026-W01'); // jeudi
    expect(cleSemaine(t('2027-01-01T12:00:00Z'))).toBe('2026-W53'); // vendredi : semaine 53 de 2026
    expect(cleSemaine(t('2024-12-30T12:00:00Z'))).toBe('2025-W01');
  });
});

describe('coupures et destinataires', () => {
  it('« tout » coupe chaque catégorie ; une catégorie ne coupe qu\'elle-même', () => {
    expect(estCoupe(new Set(['tout']), 'absences')).toBe(true);
    expect(estCoupe(new Set(['notes']), 'notes')).toBe(true);
    expect(estCoupe(new Set(['notes']), 'absences')).toBe(false);
    expect(estCoupe(undefined, 'paiements')).toBe(false);
  });

  it('un numéro commun à deux enfants reçoit un seul message qui les regroupe', () => {
    const m = parNumero([
      { id: 'a', telephones: ['+221771', '+221781'] },
      { id: 'b', telephones: ['+221771'] },
    ]);
    expect(m.get('+221771')?.map(e => e.id)).toEqual(['a', 'b']);
    expect(m.get('+221781')?.map(e => e.id)).toEqual(['a']);
  });

  it('alertes ouvertes seulement si activées ET attestées', () => {
    expect(alertesOuvertes({ actif: true, accord_atteste_le: new Date() })).toBe(true);
    expect(alertesOuvertes({ actif: true, accord_atteste_le: null })).toBe(false);
    expect(alertesOuvertes({ actif: false, accord_atteste_le: new Date() })).toBe(false);
  });
});

describe('STOP', () => {
  it('reconnaît les variantes, en français et en arabe', () => {
    for (const s of ['STOP', 'stop', ' Stop ', 'arret', 'Arrêt', 'توقف']) expect(estStop(s)).toBe(true);
    for (const s of ['stopper', 'ok', '', null]) expect(estStop(s)).toBe(false);
  });

  it('extrait le numéro (normalisé) et le numéro WhatsApp qui a reçu le message', () => {
    const payload = { entry: [{ changes: [{ value: {
      metadata: { phone_number_id: '111' },
      messages: [
        { from: '221771112233', type: 'text', text: { body: 'STOP' } },
        { from: '221781112233', type: 'text', text: { body: 'Merci' } },
        { from: '221701112233', type: 'image' },
      ],
    } }] }] };
    expect(extraireStops(payload)).toEqual([{ telephone: '+221771112233', phone_number_id: '111' }]);
    expect(extraireStops({})).toEqual([]);
  });
});
