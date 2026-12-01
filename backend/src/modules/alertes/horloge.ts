import prisma, { horsIsolation } from '../../config/database';
import { captureError } from '../../config/sentry';
import { echeancesDues } from './echeances';
import { Bilan, OptionsDiffusion } from './envoi';
import { envoyerAbsences } from './alertes-absences';
import { envoyerRappels } from './alertes-paiements';
import { envoyerNotes } from './alertes-notes';
import { modulesCachesEcole } from '../modules-ecole/modules.service';

// Horloge des alertes programmées : chaque minute, pour chaque école aux alertes ouvertes, envoie
// ce qui est dû (récapitulatif du soir, notes de la semaine, rappel du mois). Le journal EnvoiAlerte garantit l'unicité
// même si deux conteneurs tournent en même temps pendant un déploiement ; le drapeau `enCours`
// évite seulement que deux tours se chevauchent dans un même processus.

export interface ResultatTour { etablissement_id: string; type: string; cle: string; bilan: Bilan }

export async function tourHorloge(maintenant = new Date(), o: OptionsDiffusion = {}): Promise<ResultatTour[]> {
  return horsIsolation(async () => {
    const configs = await prisma.configAlertes.findMany({
      where: { actif: true, etablissement: { actif: true, est_plateforme: false } },
    });
    const resultats: ResultatTour[] = [];
    for (const c of configs) {
      // Modules coupés par la plateforme ou masqués par l'école : pas d'alerte de l'espace famille, ni
      // d'absences ni de paiements si le module correspondant l'est (diffuser() le vérifie aussi).
      const inactifs = await modulesCachesEcole(c.etablissement_id);
      if (inactifs.has('espace_famille')) continue;
      for (const e of echeancesDues(c, maintenant)) {
        if (e.type === 'absences' && inactifs.has('absences')) continue;
        if (e.type === 'rappel' && inactifs.has('finances')) continue;
        try {
          let bilan: Bilan | null = null;
          if (e.type === 'absences') bilan = await envoyerAbsences(c.etablissement_id, e.prevue, o);
          else if (e.type === 'rappel') bilan = await envoyerRappels(c.etablissement_id, e.prevue, o);
          else if (e.type === 'notes') bilan = await envoyerNotes(c.etablissement_id, e.prevue, o);
          if (bilan) resultats.push({ etablissement_id: c.etablissement_id, type: e.type, cle: e.cle, bilan });
        } catch (err) {
          captureError(err); // une école en erreur ne bloque pas les autres
        }
      }
    }
    return resultats;
  });
}

let minuteur: NodeJS.Timeout | null = null;
let enCours = false;

export function demarrerHorloge(periodeMs = 60_000): void {
  if (minuteur) return;
  minuteur = setInterval(() => {
    if (enCours) return;
    enCours = true;
    tourHorloge().catch(captureError).finally(() => { enCours = false; });
  }, periodeMs);
  minuteur.unref();
}

export function arreterHorloge(): void {
  if (minuteur) clearInterval(minuteur);
  minuteur = null;
}
