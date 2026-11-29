import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LanguageSelect, applyDocumentLang, currentLang } from '../../components/ui/LanguageSelect';
import { VueEleve, type PortailData } from '../PortailParent';
import { appelFamille, fichierFamille, NonConnecteError, type ProfilFamille, type AppareilFamille, type AlertesFamille, type CategorieAlerte } from './api';
import { activerAppliFamille, useInstallationFamille } from './pwa';
import { AgendaFamille } from './AgendaFamille';
import { useJustificationsFamille } from './JustificationsFamille';

const CLE_ENFANT = 'daaragest_famille_enfant';
const CLE_INSTALLATION_MASQUEE = 'daaragest_famille_installation_masquee';

function lireEnfantMemorise(): string | null {
  try { return localStorage.getItem(CLE_ENFANT); } catch { return null; }
}
function memoriserEnfant(id: string) {
  try { localStorage.setItem(CLE_ENFANT, id); } catch { /* stockage indisponible */ }
}

// Invite à installer l'appli sur l'écran d'accueil (Android : bouton ; iPhone : marche à suivre).
function InviteInstallation() {
  const { t } = useTranslation();
  const { peutInstaller, aideIphone, installer } = useInstallationFamille();
  const [masquee, setMasquee] = useState(() => { try { return localStorage.getItem(CLE_INSTALLATION_MASQUEE) === '1'; } catch { return false; } });
  if (masquee || (!peutInstaller && !aideIphone)) return null;
  const masquer = () => { setMasquee(true); try { localStorage.setItem(CLE_INSTALLATION_MASQUEE, '1'); } catch { /* sans gravité */ } };
  return (
    <div className="card card-pad" role="region" aria-label={t('famille.installer_titre', 'Installer l’application')}
      style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <img src="/famille-icons/icon-192.png" alt="" width={40} height={40} style={{ borderRadius: 10 }} />
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{t('famille.installer_titre', 'Installer l’application')}</div>
        <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>
          {peutInstaller
            ? t('famille.installer_texte', 'Retrouvez l’espace famille sur l’écran d’accueil de votre téléphone, comme une application.')
            : t('famille.installer_iphone', 'Sur iPhone : touchez le bouton Partager, puis « Sur l’écran d’accueil ».')}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {peutInstaller && <button type="button" className="btn btn-primary btn-sm" onClick={() => void installer()}>{t('famille.installer', 'Installer')}</button>}
        <button type="button" className="btn btn-ghost btn-sm" onClick={masquer}>{t('famille.plus_tard', 'Plus tard')}</button>
      </div>
    </div>
  );
}

// Espace famille : tous les enfants du numéro connecté, un sélecteur pour passer de l'un à l'autre,
// et pour chacun le même contenu que le portail parent.
export function FamilleEspacePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [profil, setProfil] = useState<ProfilFamille | null>(null);
  const [enfantId, setEnfantId] = useState<string | null>(null);
  const [donnees, setDonnees] = useState<PortailData | null>(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [panneau, setPanneau] = useState<'aucun' | 'appareils' | 'alertes'>('aucun');
  const [alertes, setAlertes] = useState<AlertesFamille | null>(null);
  const [appareils, setAppareils] = useState<AppareilFamille[]>([]);

  const versConnexion = () => navigate('/famille/connexion', { replace: true });

  useEffect(() => { activerAppliFamille(); }, []);

  useEffect(() => {
    appelFamille<ProfilFamille>('/moi')
      .then(p => {
        setProfil(p);
        // Langue choisie par la famille (retenue sur son compte) : texte ET sens de lecture (RTL en arabe).
        if (p.compte.langue && !i18n.language.startsWith(p.compte.langue)) {
          void i18n.changeLanguage(p.compte.langue).then(() => applyDocumentLang(currentLang(p.compte.langue)));
        }
        const memo = lireEnfantMemorise();
        setEnfantId(p.enfants.find(e => e.id === memo)?.id ?? p.enfants[0]?.id ?? null);
        if (p.enfants.length === 0) setChargement(false);
      })
      .catch(e => { if (e instanceof NonConnecteError) versConnexion(); else { setErreur((e as Error).message); setChargement(false); } });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!enfantId) return;
    memoriserEnfant(enfantId);
    setChargement(true);
    setDonnees(null);
    appelFamille<PortailData>(`/enfants/${enfantId}`)
      .then(setDonnees)
      .catch(e => { if (e instanceof NonConnecteError) versConnexion(); else setErreur((e as Error).message); })
      .finally(() => setChargement(false));
  }, [enfantId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function changerLangue(code: string) {
    try { await appelFamille('/moi', { method: 'PATCH', body: JSON.stringify({ langue: code }) }); } catch { /* préférence non enregistrée : sans gravité */ }
  }

  async function ouvrirAppareils() {
    setPanneau(p => (p === 'appareils' ? 'aucun' : 'appareils'));
    try { setAppareils(await appelFamille<AppareilFamille[]>('/sessions')); } catch (e) { if (e instanceof NonConnecteError) versConnexion(); }
  }

  async function ouvrirAlertes() {
    setPanneau(p => (p === 'alertes' ? 'aucun' : 'alertes'));
    try { setAlertes(await appelFamille<AlertesFamille>('/alertes')); } catch (e) { if (e instanceof NonConnecteError) versConnexion(); }
  }

  async function changerAlerte(c: CategorieAlerte, v: boolean) {
    if (!alertes) return;
    // Cocher une case annule un STOP : on repart de ce que l'école envoie, type par type.
    const base = alertes.stop ? { absences: false, notes: false, paiements: false, bulletins: false } : alertes.recues;
    const avant = alertes;
    const voulu = { ...base, [c]: v };
    setAlertes({ ...alertes, stop: false, recues: voulu }); // affichage immédiat, annulé si l'envoi échoue
    try {
      setAlertes(await appelFamille<AlertesFamille>('/alertes', { method: 'PUT', body: JSON.stringify(voulu) }));
    } catch (e) {
      setAlertes(avant);
      if (e instanceof NonConnecteError) versConnexion(); else setErreur((e as Error).message);
    }
  }

  async function ouvrirRecu(paiementId: string) {
    if (!enfantId) return;
    try {
      // Téléchargement direct : une nouvelle fenêtre ouverte après un appel réseau serait bloquée.
      const url = URL.createObjectURL(await fichierFamille(`/enfants/${enfantId}/paiements/${paiementId}/recu`));
      const a = Object.assign(document.createElement('a'), { href: url, download: `recu_${paiementId.slice(0, 8)}.pdf` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { if (e instanceof NonConnecteError) versConnexion(); else setErreur((e as Error).message); }
  }

  async function deconnecterAppareil(a: AppareilFamille) {
    await appelFamille(`/sessions/${a.id}`, { method: 'DELETE' }).catch(() => undefined);
    if (a.courante) { versConnexion(); return; }
    setAppareils(liste => liste.filter(x => x.id !== a.id));
  }

  async function deconnexion() {
    await appelFamille('/deconnexion', { method: 'POST' }).catch(() => undefined);
    versConnexion();
  }

  const justif = useJustificationsFamille(enfantId, versConnexion);

  const enfant = profil?.enfants.find(e => e.id === enfantId);
  const dateCourte = (iso: string) => new Date(iso).toLocaleDateString(i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });

  const enTete = profil && (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        {profil.etablissement?.logo_url
          ? <img src={profil.etablissement.logo_url} alt="" style={{ width: 44, height: 44, borderRadius: 'var(--r-lg)', objectFit: 'contain' }} />
          : <div style={{ width: 44, height: 44, borderRadius: 'var(--r-lg)', background: 'var(--terra)' }} aria-hidden />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="font-display" style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)' }}>{profil.etablissement?.nom_fr}</div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{t('famille.titre_connexion', 'Espace famille')}</div>
        </div>
      </div>
      {profil.enfants.length > 1 && (
        <div role="tablist" aria-label={t('famille.choisir_enfant', 'Choisir un enfant')} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {profil.enfants.map(e => (
            <button key={e.id} role="tab" aria-selected={e.id === enfantId} type="button"
              className={`btn btn-sm ${e.id === enfantId ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setEnfantId(e.id)}>
              {e.prenom_fr}{e.classes[0] ? ` · ${e.classes[0]}` : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div style={{ minHeight: '100vh', background: 'var(--paper)', padding: '16px 16px 32px' }}>
      <div style={{ maxWidth: 800, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <LanguageSelect onChange={changerLangue} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={ouvrirAlertes}>{t('famille.alertes', 'Alertes WhatsApp')}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={ouvrirAppareils}>{t('famille.appareils', 'Appareils connectés')}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={deconnexion}>{t('famille.deconnexion', 'Se déconnecter')}</button>
        </div>

        {panneau === 'alertes' && alertes && (
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <h2 style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>{t('famille.alertes', 'Alertes WhatsApp')}</h2>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 8 }}>{t('famille.alertes_aide', 'Choisissez les messages que l’école vous envoie sur WhatsApp, pour ce numéro.')}</p>
            {alertes.stop && (
              <div role="note" style={{ fontSize: 13, color: 'var(--ink-2)', background: 'var(--paper-2)', borderRadius: 'var(--r-md)', padding: '8px 10px', marginBottom: 8 }}>
                {t('famille.alertes_stop', 'Vous avez répondu STOP : vous ne recevez plus aucune alerte. Cochez celles que vous voulez recevoir à nouveau.')}
              </div>
            )}
            {(['absences', 'notes', 'paiements', 'bulletins'] as CategorieAlerte[]).map(c => {
              const ouverte = alertes.ecole[c];
              return (
                <label key={c} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: '1px solid var(--rule)', fontSize: 14, color: ouverte ? 'var(--ink)' : 'var(--ink-4)' }}>
                  <input type="checkbox" disabled={!ouverte} checked={ouverte && alertes.recues[c]} onChange={e => void changerAlerte(c, e.target.checked)} />
                  <span style={{ flex: 1 }}>{t(`famille.alerte_${c}`)}</span>
                  {!ouverte && <span style={{ fontSize: 12 }}>{t('famille.alerte_ecole_off', 'non envoyé par l’école')}</span>}
                </label>
              );
            })}
          </div>
        )}

        {panneau === 'appareils' && (
          <div className="card card-pad" style={{ marginBottom: 16 }}>
            <h2 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>{t('famille.appareils', 'Appareils connectés')}</h2>
            {appareils.map(a => (
              <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid var(--rule)' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>{a.appareil ?? t('famille.appareil_inconnu', 'Appareil')}{a.courante ? ` · ${t('famille.cet_appareil', 'cet appareil')}` : ''}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{t('famille.depuis', 'Connecté le')} {dateCourte(a.created_at)}</div>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => deconnecterAppareil(a)}>{t('famille.deconnecter_appareil', 'Déconnecter')}</button>
              </div>
            ))}
          </div>
        )}

        {profil && <InviteInstallation />}

        {erreur && <div role="alert" className="card card-pad" style={{ color: 'var(--danger-text)', marginBottom: 16 }}>{erreur}</div>}

        {profil && profil.enfants.length === 0 && (
          <div className="card card-pad">
            {enTete}
            <p style={{ fontSize: 14, color: 'var(--ink-2)' }}>{t('famille.aucun_enfant', 'Aucun élève inscrit cette année n’est rattaché à votre numéro. Contactez le secrétariat de l’école.')}</p>
          </div>
        )}

        {chargement && profil?.enfants.length !== 0 && (
          <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 40 }}>{t('portail_parent.chargement')}</div>
        )}

        {donnees && enfant && <VueEleve key={enfant.id} data={donnees} enTete={enTete} onRecu={ouvrirRecu} agenda={<AgendaFamille eleveId={enfant.id} onDeconnecte={versConnexion} />}
          absences={{ enTete: justif.enTete, action: justif.actionAbsence }} />}
        {justif.modale}
      </div>
    </div>
  );
}
