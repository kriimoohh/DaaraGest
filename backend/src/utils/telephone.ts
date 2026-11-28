// Numéros de téléphone des parents : forme canonique E.164 (+221XXXXXXXXX) servant à reconnaître une
// famille (même numéro sur plusieurs fiches) et à lui écrire sur WhatsApp.
//
// ⚠️ La même règle existe en SQL (fonction normaliser_telephone, migration famille_socle) pour remplir
// les fiches existantes. telephone.itest.ts vérifie que les deux donnent le même résultat sur
// ECHANTILLONS_TELEPHONE : toute modification doit être faite des deux côtés.

const SEPARATEURS = /[\s\u00a0.\-()/]/g;
const SENEGAL_LOCAL = /^[37]\d{8}$/; // mobiles 7x et fixes 33, 9 chiffres
const SENEGAL_COMPLET = /^221[37]\d{8}$/;

export function normaliserTelephone(brut: string | null | undefined): string | null {
  if (!brut) return null;
  let s = brut.replace(SEPARATEURS, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (s.startsWith('+')) {
    const d = s.slice(1);
    if (!/^\d+$/.test(d)) return null;
    if (d.startsWith('221')) return SENEGAL_COMPLET.test(d) ? `+${d}` : null;
    return d.length >= 8 && d.length <= 15 ? `+${d}` : null;
  }
  if (!/^\d+$/.test(s)) return null;
  if (SENEGAL_LOCAL.test(s)) return `+221${s}`;
  if (SENEGAL_COMPLET.test(s)) return `+${s}`;
  return null;
}

// Pour les journaux et Sentry : jamais le numéro complet.
export function masquerTelephone(tel: string | null | undefined): string {
  if (!tel || tel.length < 9) return '•••';
  return `${tel.slice(0, 6)}•••••${tel.slice(-2)}`;
}

// Cas de référence partagés par le test unitaire et le test d'équivalence avec la fonction SQL.
export const ECHANTILLONS_TELEPHONE: [string | null, string | null][] = [
  ['771234567', '+221771234567'],
  ['77 123 45 67', '+221771234567'],
  ['77.123.45.67', '+221771234567'],
  ['77-123-45-67', '+221771234567'],
  ['77\u00a0123\u00a045\u00a067', '+221771234567'],
  ['(77) 123 45 67', '+221771234567'],
  ['+221 77 123 45 67', '+221771234567'],
  ['00221771234567', '+221771234567'],
  ['221771234567', '+221771234567'],
  ['338211234', '+221338211234'],
  ['76 000 00 00', '+221760000000'],
  ['+33 6 12 34 56 78', '+33612345678'],
  ['0033612345678', '+33612345678'],
  ['', null],
  [null, null],
  ['770000', null],                              // trop court
  ['871234567', null],                           // ne commence ni par 7 ni par 3
  ['+221 87 123 45 67', null],                   // indicatif sénégalais mais numéro invalide
  ['+2217712345678', null],                      // 10 chiffres après +221
  ['77 123 45 67 / 76 123 45 67', null],         // deux numéros dans le champ
  ['néant', null],
  ['77123456a', null],
];
