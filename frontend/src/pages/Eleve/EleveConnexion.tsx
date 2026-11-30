import { useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChampEcole, ecoleMemorisee, memoriserEcole, type EcoleChoisie } from '../../components/auth/ChampEcole';
import { LogoMark } from '../../components/ui/LogoMark';
import { LanguageSelect } from '../../components/ui/LanguageSelect';
import { appelEleve, ErreurEleve } from './api';

// Connexion d'un élève (lot F) : école + matricule + mot de passe (imprimé sur la fiche remise par
// l'école). Le QR de la fiche ouvre cette page avec ?ecole=&matricule= : il reste le mot de passe.
export function EleveConnexionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const ecoleQr = params.get('ecole');
  const [ecole, setEcole] = useState<EcoleChoisie | null>(() => (ecoleQr ? { code: ecoleQr, nom: ecoleQr } : ecoleMemorisee()));
  const [saisieEcole, setSaisieEcole] = useState('');
  const [matricule, setMatricule] = useState(params.get('matricule') ?? '');
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const codeEcole = ecole?.code ?? saisieEcole.trim();

  async function seConnecter(e: FormEvent) {
    e.preventDefault();
    setErreur(null);
    if (!codeEcole || !matricule.trim() || !motDePasse) { setErreur(t('eleve_espace.err_champs', 'Choisis ton école, puis saisis ton matricule et ton mot de passe.')); return; }
    setChargement(true);
    try {
      await appelEleve('/connexion', { method: 'POST', body: JSON.stringify({ ecole: codeEcole, matricule: matricule.trim(), mot_de_passe: motDePasse }) });
      if (ecole) memoriserEcole(ecole);
      navigate('/eleve', { replace: true });
    } catch (err) {
      // Accès suspendu ou classe non ouverte (seulement après un bon mot de passe) : message traduit.
      const code = err instanceof ErreurEleve ? err.code : undefined;
      setErreur(code === 'ACCES_SUSPENDU' ? t('eleve_espace.err_acces_suspendu', (err as Error).message)
        : code === 'NON_OUVERT' ? t('eleve_espace.err_non_ouvert', (err as Error).message)
        : (err as Error).message);
    } finally { setChargement(false); }
  }

  return (
    <div className="login-page">
      <div style={{ position: 'absolute', top: 16, insetInlineEnd: 16 }}><LanguageSelect /></div>
      <div className="login-card">
        <div className="login-brand" style={{ flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <LogoMark size={56} />
          <div className="sb-name" style={{ fontSize: 20 }}>Daara<span style={{ color: 'var(--terra)' }}>Gest</span></div>
        </div>
        <h1 className="login-title">{t('eleve_espace.titre_connexion', 'Espace élève')}</h1>
        <p className="login-sub">{t('eleve_espace.sous_titre_connexion', 'Ton emploi du temps, tes devoirs, tes notes.')}</p>
        <form className="login-form" onSubmit={seConnecter}>
          <ChampEcole valeur={ecole} onChoix={setEcole} saisie={saisieEcole} onSaisie={setSaisieEcole} />
          <div className="field">
            <label className="field-label" htmlFor="matricule">{t('eleve_espace.matricule', 'Matricule')}</label>
            <input id="matricule" className="input" dir="ltr" autoComplete="username" autoCapitalize="characters" value={matricule} onChange={e => setMatricule(e.target.value)} required />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="mdp">{t('eleve_espace.mot_de_passe', 'Mot de passe')}</label>
            <input id="mdp" type="password" className="input" dir="ltr" autoComplete="current-password" value={motDePasse} onChange={e => setMotDePasse(e.target.value)} required />
            <p style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 4 }}>{t('eleve_espace.mdp_aide', 'Il est sur la fiche remise par l’école. Oublié ? Demande-en un nouveau à l’école.')}</p>
          </div>
          {erreur && <div role="alert" style={{ padding: '10px 14px', background: 'var(--danger-soft)', borderRadius: 'var(--r-md)', fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
          <button type="submit" disabled={chargement} className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: '10px 14px' }}>
            {chargement ? t('famille.verification', 'Vérification…') : t('famille.se_connecter', 'Se connecter')}
          </button>
        </form>
      </div>
    </div>
  );
}
