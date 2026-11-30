// Le motif d'une absence justifiée en ligne est recopié côté serveur en français
// (« Maladie — commentaire », voir backend justifications/regles.ts LIBELLE_MOTIF).
// À l'affichage, on retraduit ce libellé dans la langue de l'interface ; le commentaire
// du parent et les motifs saisis à la main par l'école restent tels quels.
const LIBELLES_FR: Record<string, string> = {
  Maladie: 'maladie', 'Raison familiale': 'famille', Transport: 'transport', Autre: 'autre',
};

export function motifAbsenceTraduit(motif: string, t: (cle: string) => string): string {
  const [tete, ...reste] = motif.split(' — ');
  const cle = LIBELLES_FR[tete];
  if (!cle) return motif;
  return [t(`justif.motifs.${cle}`), ...reste].join(' — ');
}
