import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/toastStore';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Toggle } from '../../components/ui/Toggle';
import { ConfirmModal } from '../../components/ui/ConfirmModal';

interface EtatWhatsApp {
  mode: 'journal' | 'meta';
  plateforme_configuree: boolean;
  chiffrement_disponible: boolean;
  ecole: null | { phone_number_id: string; actif: boolean; jeton_configure: boolean; app_secret_configure: boolean; updated_at: string };
}
interface ResultatTest { statut: 'envoye' | 'journal' | 'echec'; erreur?: string; telephone: string }

// Réglages de l'espace famille : fermeture des anciens liens par enfant, et numéro WhatsApp propre à
// l'école (facultatif, administrateur seulement : sinon les messages partent du numéro DaaraGest).
export function ReglagesFamille() {
  const { t } = useTranslation();
  const api = useApi();
  const estAdmin = useAuthStore(s => s.user?.role === 'admin');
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

      {estAdmin && <WhatsAppEcole />}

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

function WhatsAppEcole() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [etat, setEtat] = useState<EtatWhatsApp | null>(null);
  const [phoneId, setPhoneId] = useState('');
  const [jeton, setJeton] = useState('');
  const [secret, setSecret] = useState('');
  const [actif, setActif] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | null>(null);
  const [telTest, setTelTest] = useState('');
  const [resultat, setResultat] = useState<ResultatTest | null>(null);
  const [confirmRetirer, setConfirmRetirer] = useState(false);

  const appliquer = (e: EtatWhatsApp) => {
    setEtat(e);
    setPhoneId(e.ecole?.phone_number_id ?? '');
    setActif(e.ecole?.actif ?? false);
    setJeton(''); setSecret('');
  };

  useEffect(() => {
    api.get<EtatWhatsApp>('/api/v1/acces-familles/whatsapp').then(appliquer)
      .catch(() => toast.error(t('common.erreur', 'Erreur de chargement')));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function enregistrer() {
    setBusy('save');
    try {
      appliquer(await api.put<EtatWhatsApp>('/api/v1/acces-familles/whatsapp', {
        phone_number_id: phoneId, actif,
        ...(jeton.trim() ? { token: jeton.trim() } : {}),
        ...(secret.trim() ? { app_secret: secret.trim() } : {}),
      }));
      toast.success(t('acces_familles.wa_enregistre', 'Numéro WhatsApp de l’école enregistré'));
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  async function tester() {
    setBusy('test'); setResultat(null);
    try { setResultat(await api.post<ResultatTest>('/api/v1/acces-familles/whatsapp/test', { telephone: telTest })); }
    catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  async function retirer() {
    setBusy('delete');
    try {
      await api.delete('/api/v1/acces-familles/whatsapp');
      appliquer(await api.get<EtatWhatsApp>('/api/v1/acces-familles/whatsapp'));
      setResultat(null);
      toast.success(t('acces_familles.wa_retire', 'Numéro de l’école retiré : les messages partent du numéro DaaraGest'));
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); setConfirmRetirer(false); }
  }

  if (!etat) return null;
  const expediteurActuel = etat.ecole?.actif
    ? t('acces_familles.wa_exp_ecole', 'numéro de l’école')
    : etat.plateforme_configuree ? t('acces_familles.wa_exp_plateforme', 'numéro DaaraGest') : t('acces_familles.wa_exp_aucun', 'aucun numéro configuré');

  return (
    <section className="card card-pad">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600 }}>{t('acces_familles.wa_titre', 'WhatsApp de l’école')}</h2>
        <Badge variant="neutral" label={t('acces_familles.facultatif', 'Facultatif')} />
      </div>
      <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 12 }}>
        {t('acces_familles.wa_aide', 'Par défaut, les codes et alertes partent du numéro WhatsApp DaaraGest. Si l’école a son propre compte WhatsApp Business (Meta), saisissez ici l’identifiant du numéro et le jeton d’accès : les messages partiront alors au nom de l’école.')}
      </p>

      <div style={{ fontSize: 13, marginBottom: 12, display: 'grid', gap: 4 }}>
        <div>{t('acces_familles.wa_expediteur', 'Les messages partent actuellement du :')} <strong>{expediteurActuel}</strong></div>
        {etat.mode === 'journal' && (
          <div style={{ color: 'var(--warning-text, var(--ink-2))' }}>{t('acces_familles.wa_mode_journal', 'Le serveur est en mode « journal » : aucun message WhatsApp n’est réellement envoyé pour l’instant.')}</div>
        )}
        {!etat.chiffrement_disponible && (
          <div style={{ color: 'var(--danger-text)' }}>{t('acces_familles.wa_sans_cle', 'Le serveur n’a pas encore de clé de chiffrement WhatsApp : l’enregistrement d’un numéro d’école est impossible.')}</div>
        )}
      </div>

      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <Input label={t('acces_familles.wa_phone_id', 'Identifiant du numéro (Phone number ID)')} value={phoneId} inputMode="numeric" dir="ltr"
          onChange={e => setPhoneId(e.target.value.replace(/\D/g, ''))} />
        <Input label={t('acces_familles.wa_jeton', 'Jeton d’accès permanent')} type="password" autoComplete="off" value={jeton} dir="ltr"
          placeholder={etat.ecole?.jeton_configure ? t('acces_familles.wa_deja', 'Enregistré — laisser vide pour le garder') : ''}
          onChange={e => setJeton(e.target.value)} />
        <Input label={t('acces_familles.wa_secret', 'Clé secrète de l’application (facultatif)')} type="password" autoComplete="off" value={secret} dir="ltr"
          placeholder={etat.ecole?.app_secret_configure ? t('acces_familles.wa_deja', 'Enregistré — laisser vide pour le garder') : ''}
          onChange={e => setSecret(e.target.value)} />
      </div>
      <div style={{ marginTop: 12 }}>
        <Toggle checked={actif} onChange={setActif}
          label={t('acces_familles.wa_actif', 'Envoyer depuis le numéro de l’école')}
          description={t('acces_familles.wa_actif_aide', 'Activez seulement après un message de test réussi et l’approbation des modèles par Meta.')} />
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <Button onClick={enregistrer} loading={busy === 'save'} disabled={!phoneId || !etat.chiffrement_disponible || (!etat.ecole && !jeton.trim())}>
          {t('actions.enregistrer', 'Enregistrer')}
        </Button>
        {etat.ecole && (
          <Button variant="ghost" onClick={() => setConfirmRetirer(true)} loading={busy === 'delete'}>{t('acces_familles.wa_retirer', 'Retirer le numéro de l’école')}</Button>
        )}
      </div>
      {etat.ecole && (
        <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 8 }}>
          {t('acces_familles.wa_maj', 'Dernière modification :')} {new Date(etat.ecole.updated_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
        </div>
      )}

      {etat.ecole && (
        <div style={{ borderTop: '1px solid var(--rule)', marginTop: 16, paddingTop: 16 }}>
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>{t('acces_familles.wa_test_titre', 'Message de test')}</h3>
          <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 8 }}>
            {t('acces_familles.wa_test_aide', 'Envoie le message d’exemple « hello_world » de Meta avec les identifiants de l’école, même si le numéro n’est pas encore activé.')}
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ minWidth: 220 }}>
              <Input label={t('acces_familles.wa_test_numero', 'Numéro qui reçoit le test')} value={telTest} inputMode="tel" dir="ltr" onChange={e => setTelTest(e.target.value)} />
            </div>
            <Button variant="secondary" onClick={tester} loading={busy === 'test'} disabled={telTest.trim().length < 6}>{t('acces_familles.wa_tester', 'Envoyer le test')}</Button>
          </div>
          {resultat && (
            <div role="status" style={{ marginTop: 8, fontSize: 13, color: resultat.statut === 'echec' ? 'var(--danger-text)' : 'var(--ink-2)' }}>
              {resultat.statut === 'envoye' && t('acces_familles.wa_test_ok', 'Message accepté par Meta pour le {{tel}}. Vérifiez sa réception sur le téléphone.', { tel: resultat.telephone })}
              {resultat.statut === 'journal' && t('acces_familles.wa_test_journal', 'Mode journal : le message a été tracé mais pas envoyé.')}
              {resultat.statut === 'echec' && `${t('acces_familles.wa_test_echec', 'Échec :')} ${resultat.erreur ?? ''}`}
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        isOpen={confirmRetirer}
        onClose={() => setConfirmRetirer(false)}
        onConfirm={retirer}
        title={t('acces_familles.wa_retirer_titre', 'Retirer le numéro de l’école ?')}
        message={t('acces_familles.wa_retirer_msg', 'Le jeton enregistré sera effacé. Les messages partiront du numéro DaaraGest.')}
        confirmLabel={t('acces_familles.wa_retirer', 'Retirer le numéro de l’école')}
      />
    </section>
  );
}
