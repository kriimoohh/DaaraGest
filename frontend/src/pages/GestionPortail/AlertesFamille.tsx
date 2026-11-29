import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { Button } from '../../components/ui/Button';
import { Toggle } from '../../components/ui/Toggle';
import { Segmented } from '../../components/ui/Segmented';
import { ConfirmModal } from '../../components/ui/ConfirmModal';

interface Reglages {
  actif: boolean;
  absences_mode: 'off' | 'soir' | 'immediat';
  absences_heure: string;
  notes_actif: boolean;
  notes_jour: number;
  notes_heure: string;
  paiement_recu_actif: boolean;
  rappel_actif: boolean;
  rappel_jour: number;
  rappel_heure: string;
  bulletin_actif: boolean;
  contenu: 'detail' | 'avis';
  notifications_actives: boolean;
}

const champHeure: React.CSSProperties = { width: 120 };

// Alertes envoyées aux familles en notifications de l'appli : absences et retards, notes, bulletins,
// paiements. Chaque parent choisit ce qu'il reçoit dans l'espace famille.
export function AlertesFamille() {
  const { t } = useTranslation();
  const api = useApi();
  const [r, setR] = useState<Reglages | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmEnvoi, setConfirmEnvoi] = useState<'absences' | 'notes' | 'rappel' | null>(null);

  const appliquer = (x: Reglages) => setR(x);
  useEffect(() => {
    api.get<Reglages>('/api/v1/alertes/reglages').then(appliquer).catch(() => toast.error(t('common.erreur', 'Erreur de chargement')));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!r) return null;
  const maj = <K extends keyof Reglages>(k: K, v: Reglages[K]) => setR({ ...r, [k]: v });

  async function enregistrer() {
    if (!r) return;
    setBusy('save');
    try {
      const { notifications_actives: _n, ...champs } = r;
      appliquer(await api.put<Reglages>('/api/v1/alertes/reglages', champs));
      toast.success(t('alertes.enregistre', 'Réglages des alertes enregistrés'));
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  async function envoyer(type: 'absences' | 'notes' | 'rappel') {
    setBusy(type);
    try {
      await api.post('/api/v1/alertes/envoyer', { type });
      toast.success(t('alertes.envoi_lance_push', 'Envoi lancé : suivez-le dans l’onglet Notifications envoyées.'));
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); setConfirmEnvoi(null); }
  }

  const ouvert = r.actif;
  const section: React.CSSProperties = { display: 'grid', gap: 10 };
  const ligne: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 13, color: 'var(--ink-2)' };

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 760 }}>
      {!r.notifications_actives && (
        <div className="card card-pad" role="note" style={{ fontSize: 13, color: 'var(--ink-2)' }}>
          {t('alertes.serveur_sans_cle', 'Les notifications ne sont pas encore branchées sur le serveur : les alertes sont calculées et apparaissent dans « Notifications envoyées », mais n’arrivent pas encore sur les téléphones.')}
        </div>
      )}

      <section className="card card-pad" style={section}>
        <h2 style={{ fontSize: 15, fontWeight: 600 }}>{t('alertes.titre_push', 'Alertes aux familles')}</h2>
        <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>
          {t('alertes.aide_push', 'Les parents qui ont activé les notifications dans l’espace famille reçoivent les alertes de leurs enfants sur leur téléphone. Chacun choisit les types d’alerte qu’il veut recevoir.')}
        </p>
        <Toggle checked={r.actif} onChange={v => maj('actif', v)}
          label={t('alertes.activer', 'Envoyer les alertes')}
          description={ouvert ? t('alertes.actives', 'Les alertes partent selon les réglages ci-dessous.') : t('alertes.inactives', 'Aucune alerte ne part pour l’instant.')} />
      </section>

      <section className="card card-pad" style={section}>
        <h3 style={{ fontSize: 14, fontWeight: 600 }}>{t('alertes.absences_titre', 'Absences et retards')}</h3>
        <Segmented variant="outline" ariaLabel={t('alertes.absences_titre', 'Absences et retards')} value={r.absences_mode}
          onChange={v => maj('absences_mode', v as Reglages['absences_mode'])}
          options={[
            { value: 'soir', label: t('alertes.mode_soir', 'Récapitulatif du soir') },
            { value: 'immediat', label: t('alertes.mode_immediat', 'Immédiat') },
            { value: 'off', label: t('alertes.mode_off', 'Désactivé') },
          ]} />
        {r.absences_mode === 'soir' && (
          <div style={ligne}>
            <label htmlFor="al-abs-h">{t('alertes.heure_envoi', 'Heure d’envoi')}</label>
            <input id="al-abs-h" className="input" type="time" value={r.absences_heure} onChange={e => maj('absences_heure', e.target.value)} style={champHeure} />
            <span style={{ color: 'var(--ink-4)' }}>{t('alertes.soir_aide', 'Un seul message par famille : les absences corrigées dans la journée ne sont pas envoyées.')}</span>
          </div>
        )}
        {r.absences_mode === 'immediat' && (
          <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>{t('alertes.immediat_aide', 'Le message part dès l’enregistrement de la feuille d’appel, une fois par jour et par famille. Une erreur corrigée ensuite n’est pas rattrapée.')}</div>
        )}
      </section>

      <section className="card card-pad" style={section}>
        <h3 style={{ fontSize: 14, fontWeight: 600 }}>{t('alertes.notes_titre', 'Notes et bulletins')}</h3>
        <Toggle checked={r.notes_actif} onChange={v => maj('notes_actif', v)}
          label={t('alertes.notes', 'Récapitulatif des notes de la semaine')}
          description={t('alertes.notes_aide', 'Les notes saisies ou corrigées depuis le dernier récapitulatif (7 jours au plus), chacune sur son barème.')} />
        {r.notes_actif && (
          <div style={ligne}>
            <label htmlFor="al-not-j">{t('alertes.notes_jour', 'Chaque')}</label>
            <select id="al-not-j" className="select" value={r.notes_jour} onChange={e => maj('notes_jour', Number(e.target.value))} style={{ width: 140 }}>
              {[1, 2, 3, 4, 5, 6, 0].map(j => <option key={j} value={j}>{t(`alertes.jours.${j}`)}</option>)}
            </select>
            <label htmlFor="al-not-h">{t('alertes.notes_heure', 'à')}</label>
            <input id="al-not-h" className="input" type="time" value={r.notes_heure} onChange={e => maj('notes_heure', e.target.value)} style={champHeure} />
          </div>
        )}
        <Toggle checked={r.bulletin_actif} onChange={v => maj('bulletin_actif', v)}
          label={t('alertes.bulletin', 'Bulletin disponible')}
          description={t('alertes.bulletin_aide', 'Envoyé quand vous cliquez « Prévenir les familles » sur l’écran des bulletins (par classe et par période).')} />
      </section>

      <section className="card card-pad" style={section}>
        <h3 style={{ fontSize: 14, fontWeight: 600 }}>{t('alertes.paiements_titre', 'Paiements')}</h3>
        <Toggle checked={r.paiement_recu_actif} onChange={v => maj('paiement_recu_actif', v)}
          label={t('alertes.paiement_recu', 'Paiement reçu')}
          description={t('alertes.paiement_recu_aide', 'Montant, mois et numéro de reçu, dès l’enregistrement du paiement.')} />
        <Toggle checked={r.rappel_actif} onChange={v => maj('rappel_actif', v)}
          label={t('alertes.rappel', 'Rappel des mensualités en retard')}
          description={t('alertes.rappel_aide', 'Une fois par mois, aux familles qui ont au moins une mensualité impayée (même calcul que l’écran des reliquats).')} />
        {r.rappel_actif && (
          <div style={ligne}>
            <label htmlFor="al-rap-j">{t('alertes.rappel_jour', 'Le')}</label>
            <select id="al-rap-j" className="select" value={r.rappel_jour} onChange={e => maj('rappel_jour', Number(e.target.value))} style={{ width: 80 }}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map(j => <option key={j} value={j}>{j}</option>)}
            </select>
            <label htmlFor="al-rap-h">{t('alertes.rappel_heure', 'du mois, à')}</label>
            <input id="al-rap-h" className="input" type="time" value={r.rappel_heure} onChange={e => maj('rappel_heure', e.target.value)} style={champHeure} />
          </div>
        )}
      </section>

      <section className="card card-pad" style={section}>
        <h3 style={{ fontSize: 14, fontWeight: 600 }}>{t('alertes.contenu_titre', 'Contenu des messages')}</h3>
        <Segmented variant="outline" ariaLabel={t('alertes.contenu_titre', 'Contenu des messages')} value={r.contenu}
          onChange={v => maj('contenu', v as Reglages['contenu'])}
          options={[
            { value: 'detail', label: t('alertes.contenu_detail', 'Détaillé') },
            { value: 'avis', label: t('alertes.contenu_avis', 'Simple avis') },
          ]} />
        <div style={{ fontSize: 13, color: 'var(--ink-3)', background: 'var(--paper-2)', borderRadius: 'var(--r-md)', padding: '10px 12px' }}>
          {r.contenu === 'detail'
            ? t('alertes.exemple_detail', 'Exemple : « Awa absente ; Moussa en retard (08h20) » — « Awa : 2 mois impayés (octobre, novembre), 15 000 FCFA »')
            : t('alertes.exemple_avis', 'Exemple : « Awa : 1 absence ; Moussa : 1 retard » — « Awa : 2 mois impayés ». Le détail est dans l’espace famille.')}
        </div>
      </section>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button onClick={enregistrer} loading={busy === 'save'}>{t('actions.enregistrer', 'Enregistrer')}</Button>
        <Button variant="secondary" disabled={!ouvert || r.absences_mode === 'off'} onClick={() => setConfirmEnvoi('absences')} loading={busy === 'absences'}>
          {t('alertes.envoyer_absences', 'Envoyer les absences du jour maintenant')}
        </Button>
        <Button variant="secondary" disabled={!ouvert || !r.notes_actif} onClick={() => setConfirmEnvoi('notes')} loading={busy === 'notes'}>
          {t('alertes.envoyer_notes', 'Envoyer les notes de la semaine maintenant')}
        </Button>
        <Button variant="secondary" disabled={!ouvert || !r.rappel_actif} onClick={() => setConfirmEnvoi('rappel')} loading={busy === 'rappel'}>
          {t('alertes.envoyer_rappel', 'Envoyer le rappel de paiement maintenant')}
        </Button>
      </div>
      <p style={{ fontSize: 12, color: 'var(--ink-4)' }}>
        {t('alertes.envoi_unique', 'Un envoi déjà parti aujourd’hui (absences), cette semaine (notes) ou ce mois-ci (rappel) ne repart pas. Enregistrez d’abord vos réglages.')}
      </p>

      <ConfirmModal
        isOpen={confirmEnvoi !== null}
        onClose={() => setConfirmEnvoi(null)}
        onConfirm={() => confirmEnvoi && envoyer(confirmEnvoi)}
        title={confirmEnvoi === 'rappel' ? t('alertes.confirm_rappel_titre', 'Envoyer le rappel de paiement ?')
          : confirmEnvoi === 'notes' ? t('alertes.confirm_notes_titre', 'Envoyer les notes de la semaine ?')
          : t('alertes.confirm_absences_titre', 'Envoyer les absences du jour ?')}
        message={t('alertes.confirm_msg_push', 'Les familles concernées recevront la notification maintenant. L’envoi automatique ne repartira pas pour la même période.')}
        confirmLabel={t('alertes.envoyer', 'Envoyer')}
      />
    </div>
  );
}
