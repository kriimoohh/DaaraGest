import { useEffect, useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChampEcole, ecoleMemorisee, memoriserEcole, type EcoleChoisie } from '../../components/auth/ChampEcole';
import { LogoMark } from '../../components/ui/LogoMark';
import { LanguageSelect } from '../../components/ui/LanguageSelect';
import { appelFamille } from './api';
import { activerAppliFamille } from './pwa';

// Connexion d'un parent : école + numéro → code à 6 chiffres reçu sur WhatsApp (ou donné par le
// secrétariat) → espace famille. La fiche QR remise par l'école ouvre cette page avec ?ecole=&tel=.
export function FamilleConnexionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const ecoleQr = params.get('ecole');
  const [ecole, setEcole] = useState<EcoleChoisie | null>(() => (ecoleQr ? { code: ecoleQr, nom: ecoleQr } : ecoleMemorisee()));
  const [saisieEcole, setSaisieEcole] = useState('');
  const [telephone, setTelephone] = useState(params.get('tel') ?? '');
  const [etape, setEtape] = useState<'numero' | 'code'>('numero');
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);

  const codeEcole = ecole?.code ?? saisieEcole.trim();

  useEffect(() => { activerAppliFamille(); }, []);

  async function demander(e?: FormEvent) {
    e?.preventDefault();
    setErreur(null);
    if (!codeEcole || telephone.trim().length < 6) { setErreur(t('famille.err_champs', 'Choisissez votre école et saisissez votre numéro.')); return; }
    setChargement(true);
    try {
      await appelFamille('/code', { method: 'POST', body: JSON.stringify({ ecole: codeEcole, telephone }) });
      setInfo(t('famille.code_envoye', 'Si ce numéro figure sur la fiche de votre enfant, vous allez recevoir un code sur WhatsApp. Rien reçu après quelques minutes ? Demandez un code au secrétariat de l’école.'));
      setEtape('code');
    } catch (err) {
      setErreur((err as Error).message);
    } finally { setChargement(false); }
  }

  async function verifier(e: FormEvent) {
    e.preventDefault();
    setErreur(null);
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

        {etape === 'numero' ? (
          <form className="login-form" onSubmit={demander}>
            <ChampEcole valeur={ecole} onChoix={setEcole} saisie={saisieEcole} onSaisie={setSaisieEcole} />
            <div className="field">
              <label className="field-label" htmlFor="tel">{t('famille.telephone', 'Votre numéro de téléphone')}</label>
              <input id="tel" type="tel" inputMode="tel" autoComplete="tel" className="input" dir="ltr"
                value={telephone} onChange={e => setTelephone(e.target.value)} placeholder="77 123 45 67" required />
              <p style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 4 }}>{t('famille.telephone_aide', 'Le numéro donné à l’école lors de l’inscription.')}</p>
            </div>
            {erreur && <div className="login-error" role="alert" style={{ padding: '10px 14px', background: 'var(--danger-soft)', borderRadius: 'var(--r-md)', fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
            <button type="submit" disabled={chargement} className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: '10px 14px' }}>
              {chargement ? t('famille.envoi', 'Envoi…') : t('famille.recevoir_code', 'Recevoir mon code')}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'center' }} onClick={() => { setInfo(null); setEtape('code'); }}>
              {t('famille.deja_code', 'J’ai déjà un code')}
            </button>
          </form>
        ) : (
          <form className="login-form" onSubmit={verifier}>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: 0 }}>
              {t('famille.code_pour', { defaultValue: 'Code pour le {{tel}}', tel: telephone })}{ecole?.nom ? ` · ${ecole.nom}` : ''}
            </p>
            {info && <div role="status" style={{ padding: '10px 14px', background: 'var(--success-soft)', borderRadius: 'var(--r-md)', fontSize: 13, color: 'var(--success-text)' }}>{info}</div>}
            <div className="field">
              <label className="field-label" htmlFor="code">{t('famille.code', 'Code à 6 chiffres')}</label>
              <input id="code" className="input" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}"
                value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required
                style={{ fontSize: 22, letterSpacing: '0.4em', textAlign: 'center', fontFamily: 'var(--font-mono)' }} />
            </div>
            {erreur && <div role="alert" style={{ padding: '10px 14px', background: 'var(--danger-soft)', borderRadius: 'var(--r-md)', fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
            <button type="submit" disabled={chargement || code.length !== 6} className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: '10px 14px' }}>
              {chargement ? t('famille.verification', 'Vérification…') : t('famille.se_connecter', 'Se connecter')}
            </button>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEtape('numero'); setCode(''); setErreur(null); }}>
                {t('famille.changer_numero', 'Changer de numéro')}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={chargement} onClick={() => demander()}>
                {t('famille.renvoyer', 'Renvoyer un code')}
              </button>
            </div>
          </form>
        )}

        <div className="divider" style={{ marginTop: 24 }} />
        <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-4)' }}>{t('famille.sans_whatsapp', 'Pas de WhatsApp ? Le secrétariat de l’école peut vous donner un code.')}</p>
      </div>
    </div>
  );
}
