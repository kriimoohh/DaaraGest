import { useEffect, useState, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LanguageSelect } from '../../components/ui/LanguageSelect';
import { VueEleve, libellesPeriodes, type PortailData } from '../PortailParent';
import { AgendaFamille } from '../Famille/AgendaFamille';
import { GraphiquesFamille } from '../Famille/GraphiquesFamille';
import { useRendusFamille } from '../Famille/RendusFamille';
import { NonConnecteError } from '../Famille/api';
import { appelEleve, clientEleve, MotDePasseAChangerError, type ProfilEleve } from './api';

// Espace élève (lot F) : la même vue que l'espace famille pour un enfant, en lecture seule, sans les
// paiements ni les échanges école ↔ parents ; l'élève rend lui-même ses devoirs en photo.
// À la première connexion (mot de passe de la fiche), il choisit d'abord son mot de passe.
export function EleveEspacePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [profil, setProfil] = useState<ProfilEleve | null>(null);
  const [donnees, setDonnees] = useState<PortailData | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const versConnexion = () => navigate('/eleve/connexion', { replace: true });
  const gerer = (e: unknown) => {
    if (e instanceof NonConnecteError) versConnexion();
    else if (e instanceof MotDePasseAChangerError) setProfil(p => (p ? { ...p, doit_changer: true } : p));
    else setErreur((e as Error).message);
  };

  const charger = async () => {
    try {
      const p = await appelEleve<ProfilEleve>('/moi');
      setProfil(p);
      if (!p.doit_changer) setDonnees(await appelEleve<PortailData>('/donnees'));
    } catch (e) { gerer(e); }
  };
  useEffect(() => { void charger(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rendus = useRendusFamille(profil && !profil.doit_changer ? profil.eleve?.id ?? null : null, versConnexion, clientEleve);

  async function deconnexion() {
    await appelEleve('/deconnexion', { method: 'POST' }).catch(() => undefined);
    versConnexion();
  }

  if (!profil) return <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 48 }}>{erreur ?? t('portail_parent.chargement')}</div>;

  // Avec les données, la carte de VueEleve affiche déjà le nom et le matricule : l'en-tête
  // ne porte alors que l'école (sinon tout apparaît deux fois).
  const enTete = (avecEleve: boolean) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{profil.etablissement?.nom_fr} · {t('eleve_espace.titre_connexion', 'Espace élève')}</div>
        {avecEleve && <>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{profil.eleve?.prenom_fr} {profil.eleve?.nom_fr}</div>
          <div className="mono" style={{ fontSize: 12, color: 'var(--ink-3)' }}>{profil.eleve?.matricule}</div>
        </>}
      </div>
    </div>
  );

  return (
    <div style={{ minHeight: '100vh', background: 'var(--paper)' }}>
      <div style={{ maxWidth: 960, margin: '0 auto', padding: '16px 16px 48px' }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 12 }}>
          <LanguageSelect />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void deconnexion()}>{t('famille.deconnexion', 'Se déconnecter')}</button>
        </div>
        {profil.doit_changer ? (
          <div className="card card-pad">{enTete(true)}<ChoixMotDePasse onFait={() => { setProfil({ ...profil, doit_changer: false }); void charger(); }} onDeconnecte={versConnexion} /></div>
        ) : !donnees ? (
          <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 40 }}>{erreur ?? t('portail_parent.chargement')}</div>
        ) : (
          <>
            {/* Modules coupés ou masqués pour l'école (donnees.modules_caches) : onglet non passé. */}
            <VueEleve data={donnees} enTete={enTete(false)} sansPaiements
              agenda={<AgendaFamille eleveId={donnees.eleve.id} onDeconnecte={versConnexion} client={clientEleve} />}
              graphiques={(donnees.modules_caches ?? []).includes('graphiques') ? undefined : <GraphiquesFamille eleveId={donnees.eleve.id} onDeconnecte={versConnexion} periodeLabels={libellesPeriodes(donnees, i18n.language)} client={clientEleve} />}
              devoirsAction={(donnees.modules_caches ?? []).includes('devoirs_photo') ? undefined : rendus.action} />
            {rendus.modale}
          </>
        )}
      </div>
    </div>
  );
}

// Première connexion : l'élève remplace le mot de passe de la fiche par le sien.
function ChoixMotDePasse({ onFait, onDeconnecte }: { onFait: () => void; onDeconnecte: () => void }) {
  const { t } = useTranslation();
  const [actuel, setActuel] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);

  async function valider(e: FormEvent) {
    e.preventDefault();
    setErreur(null);
    if (nouveau.length < 8) { setErreur(t('eleve_espace.mdp_court', 'Choisis au moins 8 caractères.')); return; }
    if (nouveau !== confirmation) { setErreur(t('eleve_espace.mdp_differents', 'Les deux mots de passe ne sont pas identiques.')); return; }
    setEnvoi(true);
    try { await appelEleve('/mot-de-passe', { method: 'POST', body: JSON.stringify({ actuel, nouveau }) }); onFait(); }
    catch (err) { if (err instanceof NonConnecteError) onDeconnecte(); else setErreur((err as Error).message); }
    finally { setEnvoi(false); }
  }

  return (
    <form onSubmit={valider} style={{ display: 'grid', gap: 12, maxWidth: 420 }}>
      <h2 style={{ fontSize: 16, fontWeight: 600 }}>{t('eleve_espace.choisir_mdp', 'Choisis ton mot de passe')}</h2>
      <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>{t('eleve_espace.choisir_mdp_aide', 'Remplace le mot de passe de la fiche par le tien. Garde-le pour toi.')}</p>
      <label className="field"><span className="field-label">{t('eleve_espace.mdp_fiche', 'Mot de passe de la fiche')}</span>
        <input type="password" className="input" dir="ltr" autoComplete="current-password" value={actuel} onChange={e => setActuel(e.target.value)} required /></label>
      <label className="field"><span className="field-label">{t('eleve_espace.mdp_nouveau', 'Nouveau mot de passe (8 caractères au moins)')}</span>
        <input type="password" className="input" dir="ltr" autoComplete="new-password" minLength={8} value={nouveau} onChange={e => setNouveau(e.target.value)} required /></label>
      <label className="field"><span className="field-label">{t('eleve_espace.mdp_confirmer', 'Encore une fois')}</span>
        <input type="password" className="input" dir="ltr" autoComplete="new-password" value={confirmation} onChange={e => setConfirmation(e.target.value)} required /></label>
      {erreur && <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
      <div><button type="submit" className="btn btn-primary" disabled={envoi}>{envoi ? t('famille.envoi', 'Envoi…') : t('eleve_espace.valider_mdp', 'Valider')}</button></div>
    </form>
  );
}
