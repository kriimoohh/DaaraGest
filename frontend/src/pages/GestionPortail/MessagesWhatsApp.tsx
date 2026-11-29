import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { Badge } from '../../components/ui/Badge';
import { Segmented } from '../../components/ui/Segmented';

interface Message {
  id: string; telephone: string; modele: string; langue: string; expediteur: string; type_alerte: string | null;
  statut: 'en_attente' | 'envoye' | 'remis' | 'lu' | 'echec'; erreur: string | null; created_at: string;
}

const VARIANT: Record<Message['statut'], 'neutral' | 'info' | 'success' | 'danger'> = {
  en_attente: 'neutral', envoye: 'info', remis: 'success', lu: 'success', echec: 'danger',
};

// Historique des messages WhatsApp envoyés aux familles (statut renvoyé par Meta).
export function MessagesWhatsApp() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  // Filtre : « connexion » = codes et messages de test (sans type d'alerte).
  const [filtre, setFiltre] = useState<'tous' | 'connexion' | 'absences' | 'notes' | 'paiements' | 'bulletins'>('tous');

  useEffect(() => {
    setLoading(true);
    api.get<Message[]>('/api/v1/acces-familles/messages')
      .then(setMessages)
      .catch(() => toast.error(t('common.erreur', 'Erreur de chargement')))
      .finally(() => setLoading(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const affiches = messages.filter(m => filtre === 'tous' || (filtre === 'connexion' ? !m.type_alerte : m.type_alerte === filtre));

  return (
    <>
    <div style={{ marginBottom: 12 }}>
      <Segmented variant="outline" ariaLabel={t('acces_familles.filtre_type', 'Type de message')} value={filtre} onChange={v => setFiltre(v as typeof filtre)}
        options={[
          { value: 'tous', label: t('acces_familles.filtre_tous', 'Tous') },
          { value: 'connexion', label: t('acces_familles.filtre_connexion', 'Codes de connexion') },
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
              <th>{t('acces_familles.message', 'Message')}</th>
              <th>{t('gestion_portail.statut', 'Statut')}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={4} className="empty">{t('common.chargement', 'Chargement…')}</td></tr>
            ) : affiches.length === 0 ? (
              <tr><td colSpan={4} className="empty">{t('acces_familles.aucun_message', 'Aucun message envoyé')}</td></tr>
            ) : affiches.map(m => (
              <tr key={m.id}>
                <td style={{ fontSize: 12, color: 'var(--ink-3)' }}>{new Date(m.created_at).toLocaleString(locale, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                <td style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }} dir="ltr">{m.telephone}</td>
                <td style={{ fontSize: 13 }}>{t(`acces_familles.modeles.${m.modele}`, m.modele)}</td>
                <td>
                  <Badge label={t(`acces_familles.statuts.${m.statut}`, m.statut)} variant={VARIANT[m.statut]} />
                  {m.erreur && <div style={{ fontSize: 11, color: 'var(--danger-text)', marginTop: 4 }}>{m.erreur}</div>}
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
