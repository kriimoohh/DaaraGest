import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { Badge } from '../../components/ui/Badge';
import { Segmented } from '../../components/ui/Segmented';

interface Notification {
  id: string; telephone: string; type: string; titre: string; corps: string;
  statut: 'envoyee' | 'aucun_appareil' | 'echec' | 'journal'; appareils: number; erreur: string | null; created_at: string;
}

const VARIANT: Record<Notification['statut'], 'success' | 'neutral' | 'danger' | 'info'> = {
  envoyee: 'success', aucun_appareil: 'neutral', echec: 'danger', journal: 'info',
};

// Historique des notifications envoyées aux familles (alertes, décisions de justification…).
// « Aucun appareil » : le parent n'a pas encore activé les notifications dans l'espace famille.
export function NotificationsEnvoyees() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [liste, setListe] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const [filtre, setFiltre] = useState<'tous' | 'absences' | 'notes' | 'paiements' | 'bulletins'>('tous');

  useEffect(() => {
    setLoading(true);
    api.get<Notification[]>('/api/v1/acces-familles/notifications')
      .then(setListe)
      .catch(() => toast.error(t('common.erreur', 'Erreur de chargement')))
      .finally(() => setLoading(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const affiches = liste.filter(n => filtre === 'tous' || n.type === filtre);

  return (
    <>
      <div style={{ marginBottom: 12 }}>
        <Segmented variant="outline" ariaLabel={t('acces_familles.filtre_type', 'Type de message')} value={filtre} onChange={v => setFiltre(v as typeof filtre)}
          options={[
            { value: 'tous', label: t('acces_familles.filtre_tous', 'Tous') },
            { value: 'absences', label: t('famille.alerte_absences', 'Absences et retards') },
            { value: 'notes', label: t('famille.alerte_notes', 'Nouvelles notes') },
            { value: 'paiements', label: t('alertes.paiements_titre', 'Paiements') },
            { value: 'bulletins', label: t('famille.alerte_bulletins', 'Bulletins disponibles') },
          ]} />
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{t('acces_familles.date', 'Date')}</th>
                <th>{t('acces_familles.numero', 'Numéro')}</th>
                <th>{t('acces_familles.notification', 'Notification')}</th>
                <th>{t('gestion_portail.statut', 'Statut')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={4} className="empty">{t('common.chargement', 'Chargement…')}</td></tr>
              ) : affiches.length === 0 ? (
                <tr><td colSpan={4} className="empty">{t('acces_familles.aucune_notification', 'Aucune notification envoyée')}</td></tr>
              ) : affiches.map(n => (
                <tr key={n.id}>
                  <td style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{new Date(n.created_at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td className="mono" dir="ltr" style={{ fontSize: 13 }}>{n.telephone}</td>
                  <td style={{ fontSize: 13 }}>
                    <div style={{ fontWeight: 600 }}>{n.titre}</div>
                    <div style={{ color: 'var(--ink-3)' }}>{n.corps}</div>
                  </td>
                  <td>
                    <Badge label={t(`acces_familles.statuts_notif.${n.statut}`, n.statut)} variant={VARIANT[n.statut]} />
                    {n.statut === 'envoyee' && n.appareils > 1 && <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 4 }}>{t('acces_familles.appareils_n', '{{n}} appareils', { n: n.appareils })}</div>}
                    {n.erreur && <div style={{ fontSize: 11, color: 'var(--danger-text)', marginTop: 4 }}>{n.erreur}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
