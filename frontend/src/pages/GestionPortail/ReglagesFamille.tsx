import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { Toggle } from '../../components/ui/Toggle';
import { ConfirmModal } from '../../components/ui/ConfirmModal';


// Réglages de l'espace famille : fermeture des anciens liens par enfant.
export function ReglagesFamille() {
  const { t } = useTranslation();
  const api = useApi();
  const [liensActifs, setLiensActifs] = useState<boolean | null>(null);
  const [confirmFermer, setConfirmFermer] = useState(false);

  useEffect(() => {
    api.get<{ portail_liens_eleve_actifs: boolean }>('/api/v1/acces-familles/reglages')
      .then(r => setLiensActifs(r.portail_liens_eleve_actifs))
      .catch(() => toast.error(t('common.erreur', 'Erreur de chargement')));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function changerLiens(actifs: boolean) {
    try {
      const r = await api.put<{ portail_liens_eleve_actifs: boolean }>('/api/v1/acces-familles/reglages', { portail_liens_eleve_actifs: actifs });
      setLiensActifs(r.portail_liens_eleve_actifs);
      toast.success(actifs ? t('acces_familles.liens_rouverts', 'Les liens par enfant fonctionnent de nouveau') : t('acces_familles.liens_fermes', 'Les liens par enfant sont désactivés'));
    } catch (err) { toast.error((err as Error).message); }
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 720 }}>
      <section className="card card-pad">
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>{t('acces_familles.reglage_liens_titre', 'Anciens liens par enfant')}</h2>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 12 }}>
          {t('acces_familles.reglage_liens_aide', 'Quand toutes les familles utilisent l’espace famille, désactivez les anciens liens : ils afficheront « Ce lien n’est plus utilisé » avec un bouton vers l’espace famille. Vous pouvez les réactiver à tout moment.')}
        </p>
        {liensActifs !== null && (
          <Toggle
            checked={liensActifs}
            onChange={v => (v ? void changerLiens(true) : setConfirmFermer(true))}
            label={t('acces_familles.reglage_liens', 'Liens par enfant actifs')}
            description={liensActifs ? t('acces_familles.reglage_liens_on', 'Les liens envoyés aux parents fonctionnent.') : t('acces_familles.reglage_liens_off', 'Les liens renvoient vers l’espace famille.')}
          />
        )}
      </section>

      <ConfirmModal
        isOpen={confirmFermer}
        onClose={() => setConfirmFermer(false)}
        onConfirm={async () => { await changerLiens(false); setConfirmFermer(false); }}
        title={t('acces_familles.confirmer_fermer_titre', 'Désactiver les liens par enfant ?')}
        message={t('acces_familles.confirmer_fermer_msg', 'Les parents qui utilisent encore un lien ne verront plus les notes par ce lien : ils devront se connecter à l’espace famille avec leur numéro.')}
        confirmLabel={t('acces_familles.desactiver', 'Désactiver')}
      />
    </div>
  );
}
