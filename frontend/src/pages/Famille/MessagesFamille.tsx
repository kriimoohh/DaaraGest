import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appelFamille, NonConnecteError } from './api';

interface Professeur { id: string; nom: string; matieres: { fr: string; ar: string | null }[] }
interface Conversation { id: string; sujet: string; origine: 'ecole' | 'famille'; interlocuteur: 'vie_scolaire' | 'professeur'; professeur: string | null; dernier_message_le: string; non_lu: boolean }
interface Detail {
  id: string; sujet: string; interlocuteur: 'vie_scolaire' | 'professeur'; professeur: string | null; peut_repondre: boolean;
  messages: { id: string; auteur: 'ecole' | 'famille'; texte: string; created_at: string }[];
}

const champ: React.CSSProperties = { width: '100%', boxSizing: 'border-box' };

// Messagerie d'un enfant (espace famille, lot C2) : échanges libres avec la vie scolaire ou un
// professeur de l'enfant. Chaque parent (numéro) a ses propres conversations.
export function MessagesFamille({ eleveId, onDeconnecte, onNonLus }: { eleveId: string; onDeconnecte: () => void; onNonLus?: (n: number) => void }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const locale = ar ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [liste, setListe] = useState<{ conversations: Conversation[]; professeurs: Professeur[] } | null>(null);
  const [ouverte, setOuverte] = useState<Detail | null>(null);
  const [nouveau, setNouveau] = useState(false);
  const [destinataire, setDestinataire] = useState('vie_scolaire'); // 'vie_scolaire' ou l'id d'un professeur
  const [sujet, setSujet] = useState('');
  const [texte, setTexte] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const gerer = (e: unknown) => { if (e instanceof NonConnecteError) onDeconnecte(); else setErreur((e as Error).message); };
  const charger = () => appelFamille<{ conversations: Conversation[]; professeurs: Professeur[] }>(`/enfants/${eleveId}/messages`)
    .then(r => { setListe(r); onNonLus?.(r.conversations.filter(c => c.non_lu).length); }).catch(gerer);
  useEffect(() => { setOuverte(null); setNouveau(false); void charger(); }, [eleveId]); // eslint-disable-line react-hooks/exhaustive-deps

  const quand = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const interlocuteur = (c: { interlocuteur: string; professeur: string | null }) =>
    c.interlocuteur === 'professeur' ? (c.professeur ?? t('messages_famille.un_professeur', 'Un professeur')) : t('messages_famille.vie_scolaire', 'Vie scolaire');

  async function ouvrir(id: string) {
    setErreur(null);
    try { setOuverte(await appelFamille<Detail>(`/enfants/${eleveId}/messages/${id}`)); setTexte(''); void charger(); } catch (e) { gerer(e); }
  }

  async function envoyer() {
    setEnvoi(true); setErreur(null);
    try {
      if (ouverte) {
        await appelFamille(`/enfants/${eleveId}/messages/${ouverte.id}`, { method: 'POST', body: JSON.stringify({ texte }) });
        await ouvrir(ouverte.id);
      } else {
        const corps = destinataire === 'vie_scolaire'
          ? { interlocuteur: 'vie_scolaire', sujet, texte }
          : { interlocuteur: 'professeur', professeur_id: destinataire, sujet, texte };
        const r = await appelFamille<{ id: string }>(`/enfants/${eleveId}/messages`, { method: 'POST', body: JSON.stringify(corps) });
        setNouveau(false); setSujet(''); await ouvrir(r.id);
      }
      setTexte('');
    } catch (e) { gerer(e); } finally { setEnvoi(false); }
  }

  if (liste === null) return <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 32 }}>{t('portail_parent.chargement')}</div>;

  const zoneTexte = (
    <textarea className="input" rows={3} maxLength={2000} placeholder={ouverte ? t('messages_famille.repondre_ph', 'Votre réponse…') : t('messages_famille.message', 'Message')}
      value={texte} onChange={e => setTexte(e.target.value)} style={{ ...champ, resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8 }} />
  );
  const boutonEnvoyer = (pret: boolean) => (
    <div><button type="button" className="btn btn-primary btn-sm" disabled={envoi || !pret} onClick={() => void envoyer()}>
      {envoi ? t('famille.envoi', 'Envoi…') : t('messages_famille.envoyer', 'Envoyer')}
    </button></div>
  );
  const message = erreur && <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>;

  if (ouverte) {
    return (
      <div className="card card-pad" style={{ display: 'grid', gap: 10 }}>
        <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => { setOuverte(null); setErreur(null); }}>
          {ar ? '→' : '←'} {t('messages_famille.retour', 'Toutes les conversations')}
        </button>
        <div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{ouverte.sujet}</div>
          <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{t('messages_famille.avec', 'Avec : {{nom}}', { nom: interlocuteur(ouverte) })}</div>
        </div>
        {ouverte.messages.map(m => (
          <div key={m.id} style={{ justifySelf: m.auteur === 'famille' ? 'end' : 'start', maxWidth: '88%', padding: '8px 12px', borderRadius: 'var(--r-md)',
            background: m.auteur === 'famille' ? 'var(--paper-2)' : 'var(--info-soft, #eef1fb)' }}>
            <div style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{m.texte}</div>
            <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 4 }}>{m.auteur === 'ecole' ? interlocuteur(ouverte) : t('messages_famille.vous', 'Vous')} · {quand(m.created_at)}</div>
          </div>
        ))}
        {ouverte.peut_repondre ? (<>{zoneTexte}{message}{boutonEnvoyer(!!texte.trim())}</>) : (
          <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>{t('messages_famille.prof_parti', 'Ce professeur n’enseigne plus à votre enfant. Pour continuer, écrivez à la vie scolaire.')}</div>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--ink-3)', flex: '1 1 200px' }}>{t('messages_famille.aide', 'Écrivez à la vie scolaire ou à un professeur de votre enfant.')}</div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNouveau(n => !n)}>{t('messages_famille.nouveau', 'Nouveau message')}</button>
      </div>
      {nouveau && (
        <div className="card card-pad" style={{ display: 'grid', gap: 8 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            {t('messages_famille.destinataire', 'Destinataire')}
            <select className="input" value={destinataire} onChange={e => setDestinataire(e.target.value)} style={champ}>
              <option value="vie_scolaire">{t('messages_famille.vie_scolaire', 'Vie scolaire')}</option>
              {liste.professeurs.map(p => (
                <option key={p.id} value={p.id}>{p.nom} — {p.matieres.map(m => (ar && m.ar) || m.fr).join(', ')}</option>
              ))}
            </select>
          </label>
          <input className="input" maxLength={150} placeholder={t('messages_famille.sujet', 'Sujet')} value={sujet} onChange={e => setSujet(e.target.value)} style={champ} />
          {zoneTexte}
          {message}
          {boutonEnvoyer(!!texte.trim() && !!sujet.trim())}
        </div>
      )}
      {liste.conversations.length === 0 ? <div className="empty">{t('messages_famille.vide', 'Aucun message pour l’instant.')}</div> : liste.conversations.map(c => (
        <button key={c.id} type="button" className="card" onClick={() => void ouvrir(c.id)}
          style={{ textAlign: 'start', padding: '12px 14px', cursor: 'pointer', display: 'grid', gap: 4, border: c.non_lu ? '1px solid var(--terra)' : undefined }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {c.non_lu && <span className="badge badge-accent">{t('messages_famille.nouveau_badge', 'Nouveau')}</span>}
            <strong style={{ fontSize: 14 }}>{c.sujet}</strong>
          </div>
          <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{interlocuteur(c)} · {quand(c.dernier_message_le)}</span>
        </button>
      ))}
    </div>
  );
}
