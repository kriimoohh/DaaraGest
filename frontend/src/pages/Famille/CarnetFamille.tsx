import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appelFamille, NonConnecteError } from './api';

interface Mot { id: string; objet: string; origine: 'ecole' | 'famille'; signature_requise: boolean; dernier_message_le: string; non_lu: boolean; a_signer: boolean; signe_le: string | null }
interface Detail { id: string; objet: string; origine: string; signature_requise: boolean; signe_le: string | null; messages: { id: string; auteur: 'ecole' | 'famille'; texte: string; created_at: string; moi: boolean }[] }

const champ: React.CSSProperties = { width: '100%', boxSizing: 'border-box' };

// Carnet de correspondance d'un enfant (espace famille) : mots de l'école et de la famille,
// « vu et signé », réponses, nouveau mot à la vie scolaire.
export function CarnetFamille({ eleveId, onDeconnecte, onNonLus }: { eleveId: string; onDeconnecte: () => void; onNonLus?: (n: number) => void }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [mots, setMots] = useState<Mot[] | null>(null);
  const [ouvert, setOuvert] = useState<Detail | null>(null);
  const [nouveau, setNouveau] = useState(false);
  const [objet, setObjet] = useState('');
  const [texte, setTexte] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const gerer = (e: unknown) => { if (e instanceof NonConnecteError) onDeconnecte(); else setErreur((e as Error).message); };
  const charger = () => appelFamille<Mot[]>(`/enfants/${eleveId}/carnet`).then(m => { setMots(m); onNonLus?.(m.filter(x => x.non_lu || x.a_signer).length); }).catch(gerer);
  useEffect(() => { setOuvert(null); setNouveau(false); void charger(); }, [eleveId]); // eslint-disable-line react-hooks/exhaustive-deps

  const quand = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  async function ouvrir(id: string) {
    setErreur(null);
    try { setOuvert(await appelFamille<Detail>(`/enfants/${eleveId}/carnet/${id}`)); setTexte(''); void charger(); } catch (e) { gerer(e); }
  }
  async function signer() {
    if (!ouvert) return;
    try { await appelFamille(`/enfants/${eleveId}/carnet/${ouvert.id}/signer`, { method: 'POST' }); await ouvrir(ouvert.id); } catch (e) { gerer(e); }
  }
  async function envoyer() {
    setEnvoi(true); setErreur(null);
    try {
      if (ouvert) {
        await appelFamille(`/enfants/${eleveId}/carnet/${ouvert.id}/messages`, { method: 'POST', body: JSON.stringify({ texte }) });
        await ouvrir(ouvert.id);
      } else {
        const r = await appelFamille<{ id: string }>(`/enfants/${eleveId}/carnet`, { method: 'POST', body: JSON.stringify({ objet, texte }) });
        setNouveau(false); setObjet(''); await ouvrir(r.id);
      }
      setTexte('');
    } catch (e) { gerer(e); } finally { setEnvoi(false); }
  }

  if (mots === null) return <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 32 }}>{t('portail_parent.chargement')}</div>;

  const formulaire = (
    <div style={{ display: 'grid', gap: 8 }}>
      {!ouvert && <input className="input" maxLength={150} placeholder={t('carnet.objet', 'Objet')} value={objet} onChange={e => setObjet(e.target.value)} style={champ} />}
      <textarea className="input" rows={3} maxLength={2000} placeholder={ouvert ? t('carnet.repondre_ph', 'Votre réponse…') : t('carnet.message', 'Message')}
        value={texte} onChange={e => setTexte(e.target.value)} style={{ ...champ, resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8 }} />
      {erreur && <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
      <div><button type="button" className="btn btn-primary btn-sm" disabled={envoi || !texte.trim() || (!ouvert && !objet.trim())} onClick={() => void envoyer()}>
        {envoi ? t('famille.envoi', 'Envoi…') : t('carnet.envoyer', 'Envoyer')}
      </button></div>
    </div>
  );

  if (ouvert) {
    return (
      <div className="card card-pad" style={{ display: 'grid', gap: 10 }}>
        <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => { setOuvert(null); setErreur(null); }}>
          {i18n.language.startsWith('ar') ? '→' : '←'} {t('carnet.retour', 'Tous les mots')}
        </button>
        <div style={{ fontSize: 15, fontWeight: 600 }}>{ouvert.objet}</div>
        {ouvert.messages.map(m => (
          <div key={m.id} style={{ justifySelf: m.auteur === 'famille' ? 'end' : 'start', maxWidth: '88%', padding: '8px 12px', borderRadius: 'var(--r-md)',
            background: m.auteur === 'famille' ? 'var(--paper-2)' : 'var(--info-soft, #eef1fb)' }}>
            <div style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{m.texte}</div>
            <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 4 }}>{m.auteur === 'ecole' ? t('carnet.l_ecole', 'L’école') : m.moi ? t('carnet.vous', 'Vous') : t('carnet.famille', 'Famille')} · {quand(m.created_at)}</div>
          </div>
        ))}
        {ouvert.signature_requise && ouvert.origine === 'ecole' && (ouvert.signe_le
          ? <div style={{ fontSize: 13, color: 'var(--success-text)' }}>✓ {t('carnet.signe_le', 'Vu et signé le {{date}}', { date: quand(ouvert.signe_le) })}</div>
          : <button type="button" className="btn btn-primary btn-sm" style={{ justifySelf: 'start' }} onClick={() => void signer()}>{t('carnet.signer', 'Vu et signé')}</button>)}
        {formulaire}
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--ink-3)', flex: '1 1 200px' }}>{t('carnet.aide_famille', 'Les mots de l’école et vos échanges avec la vie scolaire.')}</div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNouveau(n => !n)}>{t('carnet.ecrire', 'Écrire à l’école')}</button>
      </div>
      {nouveau && <div className="card card-pad">{formulaire}</div>}
      {mots.length === 0 ? <div className="empty">{t('carnet.vide_famille', 'Aucun mot pour l’instant.')}</div> : mots.map(m => (
        <button key={m.id} type="button" className="card" onClick={() => void ouvrir(m.id)}
          style={{ textAlign: 'start', padding: '12px 14px', cursor: 'pointer', display: 'grid', gap: 4, border: m.non_lu || m.a_signer ? '1px solid var(--terra)' : undefined }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {m.non_lu && <span className="badge badge-accent">{t('carnet.nouveau_badge', 'Nouveau')}</span>}
            {m.a_signer && <span className="badge badge-warning">{t('carnet.a_signer_badge', 'À signer')}</span>}
            <strong style={{ fontSize: 14 }}>{m.objet}</strong>
          </div>
          <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{m.origine === 'ecole' ? t('carnet.de_l_ecole', 'De l’école') : t('carnet.de_vous', 'Envoyé par la famille')} · {quand(m.dernier_message_le)}</span>
        </button>
      ))}
    </div>
  );
}
