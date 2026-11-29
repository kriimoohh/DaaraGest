import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import { SearchInput } from '../../components/ui/SearchInput';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { FichesConnexion } from './FichesConnexion';

interface Appareil { id: string; appareil: string | null; created_at: string; derniere_activite: string }
interface Compte {
  id: string; telephone: string; langue: string; actif: boolean;
  derniere_connexion: string | null; created_at: string;
  sessions: Appareil[];
  enfants: { id: string; nom_fr: string; prenom_fr: string; matricule: string }[];
}
interface CodeDonne { code: string; telephone: string; expires_at: string; enfants: string[] }

// Comptes de l'espace famille (un par numéro de parent) : appareils connectés, couper / rétablir
// l'accès, et code de connexion donné de vive voix par le secrétariat.
export function ComptesFamille() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [comptes, setComptes] = useState<Compte[]>([]);
  const [loading, setLoading] = useState(false);
  const [recherche, setRecherche] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [modalCode, setModalCode] = useState(false);
  const [telephone, setTelephone] = useState('');
  const [codeDonne, setCodeDonne] = useState<CodeDonne | null>(null);
  const [confirmCouper, setConfirmCouper] = useState<Compte | null>(null);
  const [modalFiches, setModalFiches] = useState(false);

  const charger = () => {
    setLoading(true);
    api.get<Compte[]>('/api/v1/acces-familles/comptes')
      .then(setComptes)
      .catch(() => toast.error(t('common.erreur', 'Erreur de chargement')))
      .finally(() => setLoading(false));
  };
  useEffect(() => { charger(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
  const q = recherche.trim().toLowerCase();
  const lignes = comptes.filter(c => !q || `${c.telephone} ${c.enfants.map(e => `${e.prenom_fr} ${e.nom_fr} ${e.matricule}`).join(' ')}`.toLowerCase().includes(q));

  async function donnerCode() {
    setBusy('code');
    try {
      setCodeDonne(await api.post<CodeDonne>('/api/v1/acces-familles/code', { telephone }));
    } catch (err) {
      toast.error((err as Error).message);
    } finally { setBusy(null); }
  }

  async function basculer(c: Compte, actif: boolean) {
    setBusy(c.id);
    try {
      await api.patch(`/api/v1/acces-familles/comptes/${c.id}`, { actif });
      toast.success(actif ? t('acces_familles.acces_retabli', 'Accès rétabli') : t('acces_familles.acces_coupe', 'Accès coupé : tous les appareils sont déconnectés'));
      setConfirmCouper(null);
      charger();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  async function deconnecter(a: Appareil) {
    setBusy(a.id);
    try {
      await api.delete(`/api/v1/acces-familles/sessions/${a.id}`);
      toast.success(t('acces_familles.appareil_deconnecte', 'Appareil déconnecté'));
      charger();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  const fermerModal = () => { setModalCode(false); setCodeDonne(null); setTelephone(''); };

  return (
    <>
      <div className="card card-pad" style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <div style={{ flex: '1 1 260px', maxWidth: 360 }}>
          <SearchInput value={recherche} onChange={setRecherche} placeholder={t('acces_familles.rechercher_compte', 'Numéro ou élève…')} />
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant="secondary" onClick={() => setModalFiches(true)}>{t('acces_familles.fiches_bouton', 'Imprimer les fiches de connexion')}</Button>
          <Button onClick={() => setModalCode(true)}>{t('acces_familles.donner_code', 'Donner un code de connexion')}</Button>
        </div>
      </div>
      <FichesConnexion isOpen={modalFiches} onClose={() => setModalFiches(false)} />

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{t('acces_familles.numero', 'Numéro')}</th>
                <th>{t('acces_familles.enfants', 'Enfants')}</th>
                <th>{t('acces_familles.derniere_connexion', 'Dernière connexion')}</th>
                <th>{t('acces_familles.appareils', 'Appareils')}</th>
                <th style={{ textAlign: 'end' }}>{t('gestion_portail.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="empty">{t('common.chargement', 'Chargement…')}</td></tr>
              ) : lignes.length === 0 ? (
                <tr><td colSpan={5} className="empty">{t('acces_familles.aucun_compte', 'Aucune famille ne s’est encore connectée')}</td></tr>
              ) : lignes.map(c => (
                <tr key={c.id}>
                  <td>
                    <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }} dir="ltr">{c.telephone}</div>
                    {!c.actif && <Badge label={t('acces_familles.coupe', 'Accès coupé')} variant="danger" />}
                  </td>
                  <td style={{ fontSize: 13 }}>{c.enfants.map(e => `${e.prenom_fr} ${e.nom_fr}`).join(', ') || '—'}</td>
                  <td style={{ fontSize: 12, color: 'var(--ink-3)' }}>{date(c.derniere_connexion)}</td>
                  <td style={{ fontSize: 12 }}>
                    {c.sessions.length === 0 ? '—' : c.sessions.map(a => (
                      <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>{a.appareil ?? '—'}</span>
                        <button type="button" className="btn btn-ghost btn-sm" disabled={busy === a.id} onClick={() => deconnecter(a)}>{t('acces_familles.deconnecter', 'Déconnecter')}</button>
                      </div>
                    ))}
                  </td>
                  <td style={{ textAlign: 'end' }}>
                    {c.actif
                      ? <Button variant="danger" size="sm" disabled={busy === c.id} onClick={() => setConfirmCouper(c)}>{t('acces_familles.couper', 'Couper l’accès')}</Button>
                      : <Button variant="secondary" size="sm" loading={busy === c.id} onClick={() => basculer(c, true)}>{t('acces_familles.retablir', 'Rétablir')}</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal isOpen={modalCode} onClose={fermerModal} title={t('acces_familles.donner_code', 'Donner un code de connexion')} size="sm">
        {codeDonne ? (
          <div style={{ textAlign: 'center' }}>
            <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>{t('acces_familles.code_pour', { defaultValue: 'Code pour {{tel}} ({{enfants}}) :', tel: codeDonne.telephone, enfants: codeDonne.enfants.join(', ') })}</p>
            <div dir="ltr" style={{ fontSize: 36, fontFamily: 'var(--font-mono)', letterSpacing: '0.3em', fontWeight: 700, margin: '12px 0' }}>{codeDonne.code}</div>
            <p style={{ fontSize: 12, color: 'var(--ink-4)' }}>{t('acces_familles.code_validite', 'Valable 10 minutes, une seule fois. Le parent le saisit sur la page « Espace famille ». Ce code ne sera plus affiché.')}</p>
            <Button onClick={fermerModal}>{t('actions.fermer', 'Fermer')}</Button>
          </div>
        ) : (
          <form onSubmit={e => { e.preventDefault(); void donnerCode(); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: 0 }}>{t('acces_familles.code_aide', 'Pour un parent qui a perdu sa fiche ou dont le code a expiré : vérifiez son identité, puis dictez-lui le code. Le numéro doit figurer sur la fiche d’un élève inscrit.')}</p>
            <Input label={t('acces_familles.numero', 'Numéro')} type="tel" dir="ltr" value={telephone} onChange={e => setTelephone(e.target.value)} placeholder="77 123 45 67" required />
            <Button type="submit" loading={busy === 'code'}>{t('acces_familles.generer_code', 'Générer le code')}</Button>
          </form>
        )}
      </Modal>

      <ConfirmModal
        isOpen={!!confirmCouper}
        onClose={() => setConfirmCouper(null)}
        onConfirm={() => confirmCouper && basculer(confirmCouper, false)}
        loading={busy === confirmCouper?.id}
        title={t('acces_familles.couper', 'Couper l’accès')}
        message={confirmCouper ? t('acces_familles.couper_message', { defaultValue: 'Le numéro {{tel}} ne pourra plus se connecter à l’espace famille et ses appareils seront déconnectés. Vous pourrez rétablir l’accès.', tel: confirmCouper.telephone }) : ''}
      />
    </>
  );
}
