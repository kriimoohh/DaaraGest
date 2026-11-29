import { useEffect, useRef, useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChampEcole, ecoleMemorisee, memoriserEcole, type EcoleChoisie } from '../../components/auth/ChampEcole';
import { LogoMark } from '../../components/ui/LogoMark';
import { LanguageSelect } from '../../components/ui/LanguageSelect';
import { appelFamille } from './api';
import { activerAppliFamille } from './pwa';

// Connexion d'un parent : école + numéro + code à 6 chiffres (imprimé sur la fiche remise par l'école,
// ou donné par le secrétariat). Le QR de la fiche ouvre cette page avec ?ecole=&tel=&code= : la
// connexion se fait alors toute seule.
export function FamilleConnexionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const ecoleQr = params.get('ecole');
  const codeQr = params.get('code');
  const [ecole, setEcole] = useState<EcoleChoisie | null>(() => (ecoleQr ? { code: ecoleQr, nom: ecoleQr } : ecoleMemorisee()));
  const [saisieEcole, setSaisieEcole] = useState('');
  const [telephone, setTelephone] = useState(params.get('tel') ?? '');
  const [code, setCode] = useState((codeQr ?? '').replace(/\D/g, '').slice(0, 6));
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const autoTente = useRef(false);

  const codeEcole = ecole?.code ?? saisieEcole.trim();

  useEffect(() => { activerAppliFamille(); }, []);

  async function seConnecter(e?: FormEvent) {
    e?.preventDefault();
    setErreur(null);
    if (!codeEcole || telephone.trim().length < 6 || code.length !== 6) {
      setErreur(t('famille.err_champs_code', 'Choisissez votre école, puis saisissez votre numéro et le code à 6 chiffres.'));
      return;
    }
    setChargement(true);
    try {
      const profil = await appelFamille<{ etablissement: { code: string; nom_fr: string } | null }>('/verifier', {
        method: 'POST', body: JSON.stringify({ ecole: codeEcole, telephone, code }),
      });
      if (profil.etablissement) memoriserEcole({ code: profil.etablissement.code, nom: profil.etablissement.nom_fr });
      navigate('/famille', { replace: true });
    } catch (err) {
      setErreur((err as Error).message);
    } finally { setChargement(false); }
  }

  // QR de la fiche : école, numéro et code sont déjà là → connexion automatique (une seule tentative).
  useEffect(() => {
    if (autoTente.current || !ecoleQr || !codeQr || !telephone || code.length !== 6) return;
    autoTente.current = true;
    void seConnecter();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="login-page">
      <div style={{ position: 'absolute', top: 16, insetInlineEnd: 16 }}><LanguageSelect /></div>
      <div className="login-card">
        <div className="login-brand" style={{ flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <LogoMark size={56} />
          <div className="sb-name" style={{ fontSize: 20 }}>Daara<span style={{ color: 'var(--terra)' }}>Gest</span></div>
        </div>
        <h1 className="login-title">{t('famille.titre_connexion', 'Espace famille')}</h1>
        <p className="login-sub">{t('famille.sous_titre_connexion', 'Suivez la scolarité de vos enfants : notes, absences, devoirs, paiements.')}</p>

        <form className="login-form" onSubmit={seConnecter}>
          <ChampEcole valeur={ecole} onChoix={setEcole} saisie={saisieEcole} onSaisie={setSaisieEcole} />
          <div className="field">
            <label className="field-label" htmlFor="tel">{t('famille.telephone', 'Votre numéro de téléphone')}</label>
            <input id="tel" type="tel" inputMode="tel" autoComplete="tel" className="input" dir="ltr"
              value={telephone} onChange={e => setTelephone(e.target.value)} placeholder="77 123 45 67" required />
            <p style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 4 }}>{t('famille.telephone_aide', 'Le numéro donné à l’école lors de l’inscription.')}</p>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="code">{t('famille.code', 'Code à 6 chiffres')}</label>
            <input id="code" className="input" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}"
              value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required
              style={{ fontSize: 22, letterSpacing: '0.4em', textAlign: 'center', fontFamily: 'var(--font-mono)' }} />
            <p style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 4 }}>{t('famille.code_aide', 'Le code est imprimé sur la fiche remise par l’école. Fiche perdue ou code expiré ? Le secrétariat vous en donne un nouveau.')}</p>
          </div>
          {erreur && <div className="login-error" role="alert" style={{ padding: '10px 14px', background: 'var(--danger-soft)', borderRadius: 'var(--r-md)', fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
          <button type="submit" disabled={chargement} className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: '10px 14px' }}>
            {chargement ? t('famille.verification', 'Vérification…') : t('famille.se_connecter', 'Se connecter')}
          </button>
        </form>
      </div>
    </div>
  );
}
