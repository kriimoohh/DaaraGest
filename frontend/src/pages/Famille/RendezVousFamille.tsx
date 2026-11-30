import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { confirmer } from '../../store/confirmStore';
import { appelFamille, NonConnecteError } from './api';

interface Professeur { id: string; nom: string; matieres: { fr: string; ar: string | null }[] }
interface RendezVous {
  id: string; origine: 'famille' | 'ecole'; interlocuteur: 'vie_scolaire' | 'direction' | 'professeur'; professeur: string | null;
  motif: string; disponibilites: string | null; statut: 'demande' | 'confirme' | 'refuse' | 'annule' | 'honore';
  date_heure: string | null; lieu: string | null; reponse_ecole: string | null; annule_par: 'famille' | 'ecole' | null;
  ma_presence: 'confirmee' | 'empechee' | null; mon_message: string | null;
}

const champ: React.CSSProperties = { width: '100%', boxSizing: 'border-box' };
const BADGE: Record<RendezVous['statut'], string> = { demande: 'badge-warning', confirme: 'badge-success', refuse: 'badge-danger', annule: 'badge-neutral', honore: 'badge-info' };

// Convocations à venir sans réponse de ce numéro (compteur de l'onglet).
export const convocationsSansReponse = (l: RendezVous[]) =>
  l.filter(r => r.origine === 'ecole' && r.statut === 'confirme' && !r.ma_presence && r.date_heure && new Date(r.date_heure) > new Date()).length;

// Rendez-vous d'un enfant (espace famille, lot C3) : demander un rendez-vous, suivre la réponse de
// l'école, répondre à une convocation (présent / empêché).
export function RendezVousFamille({ eleveId, onDeconnecte, onAFaire }: { eleveId: string; onDeconnecte: () => void; onAFaire?: (n: number) => void }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const locale = ar ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [donnees, setDonnees] = useState<{ rendez_vous: RendezVous[]; professeurs: Professeur[] } | null>(null);
  const [nouveau, setNouveau] = useState(false);
  const [avec, setAvec] = useState('vie_scolaire'); // vie_scolaire | direction | id d'un professeur
  const [motif, setMotif] = useState('');
  const [dispos, setDispos] = useState('');
  const [reponse, setReponse] = useState<{ id: string; presence: 'confirmee' | 'empechee'; message: string } | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const gerer = (e: unknown) => { if (e instanceof NonConnecteError) onDeconnecte(); else setErreur((e as Error).message); };
  const charger = () => appelFamille<{ rendez_vous: RendezVous[]; professeurs: Professeur[] }>(`/enfants/${eleveId}/rendez-vous`)
    .then(r => { setDonnees(r); onAFaire?.(convocationsSansReponse(r.rendez_vous)); }).catch(gerer);
  useEffect(() => { setNouveau(false); setReponse(null); void charger(); }, [eleveId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Heure de Dakar = UTC : affichage en UTC pour ne pas dépendre du fuseau du téléphone.
  const quand = (iso: string) => new Date(iso).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const interlocuteur = (r: RendezVous) => r.interlocuteur === 'professeur' ? (r.professeur ?? t('messages_famille.un_professeur', 'Un professeur'))
    : r.interlocuteur === 'direction' ? t('rdv_famille.direction', 'Direction') : t('messages_famille.vie_scolaire', 'Vie scolaire');

  async function demander() {
    setEnvoi(true); setErreur(null);
    try {
      const corps = ['vie_scolaire', 'direction'].includes(avec)
        ? { interlocuteur: avec, motif, disponibilites: dispos || undefined }
        : { interlocuteur: 'professeur', professeur_id: avec, motif, disponibilites: dispos || undefined };
      await appelFamille(`/enfants/${eleveId}/rendez-vous`, { method: 'POST', body: JSON.stringify(corps) });
      setNouveau(false); setMotif(''); setDispos(''); await charger();
    } catch (e) { gerer(e); } finally { setEnvoi(false); }
  }

  async function annuler(r: RendezVous) {
    if (!(await confirmer({ message: t('rdv_famille.confirmer_annulation', 'Annuler ce rendez-vous ?'), danger: true }))) return;
    setErreur(null);
    try { await appelFamille(`/enfants/${eleveId}/rendez-vous/${r.id}/annuler`, { method: 'POST' }); await charger(); } catch (e) { gerer(e); }
  }

  async function envoyerPresence() {
    if (!reponse) return;
    setEnvoi(true); setErreur(null);
    try {
      await appelFamille(`/enfants/${eleveId}/rendez-vous/${reponse.id}/presence`, { method: 'POST', body: JSON.stringify({ presence: reponse.presence, message: reponse.message || undefined }) });
      setReponse(null); await charger();
    } catch (e) { gerer(e); } finally { setEnvoi(false); }
  }

  if (donnees === null) return <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 32 }}>{t('portail_parent.chargement')}</div>;
  const aVenir = (r: RendezVous) => r.statut === 'confirme' && !!r.date_heure && new Date(r.date_heure) > new Date();

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--ink-3)', flex: '1 1 200px' }}>{t('rdv_famille.aide', 'Demandez un rendez-vous : l’école vous propose une date et une heure.')}</div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNouveau(n => !n)}>{t('rdv_famille.demander', 'Demander un rendez-vous')}</button>
      </div>

      {nouveau && (
        <div className="card card-pad" style={{ display: 'grid', gap: 8 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            {t('rdv_famille.avec', 'Avec')}
            <select className="input" value={avec} onChange={e => setAvec(e.target.value)} style={champ}>
              <option value="vie_scolaire">{t('messages_famille.vie_scolaire', 'Vie scolaire')}</option>
              <option value="direction">{t('rdv_famille.direction', 'Direction')}</option>
              {donnees.professeurs.map(p => <option key={p.id} value={p.id}>{p.nom} — {p.matieres.map(m => (ar && m.ar) || m.fr).join(', ')}</option>)}
            </select>
          </label>
          <textarea className="input" rows={2} maxLength={500} placeholder={t('rdv_famille.motif', 'Motif du rendez-vous')} value={motif} onChange={e => setMotif(e.target.value)}
            style={{ ...champ, resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8 }} />
          <input className="input" maxLength={500} placeholder={t('rdv_famille.disponibilites', 'Vos disponibilités (ex. : mardi après 16 h)')} value={dispos} onChange={e => setDispos(e.target.value)} style={champ} />
          {erreur && <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
          <div><button type="button" className="btn btn-primary btn-sm" disabled={envoi || !motif.trim()} onClick={() => void demander()}>{envoi ? t('famille.envoi', 'Envoi…') : t('rdv_famille.envoyer', 'Envoyer la demande')}</button></div>
        </div>
      )}

      {!nouveau && erreur && <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}

      {donnees.rendez_vous.length === 0 ? <div className="empty">{t('rdv_famille.vide', 'Aucun rendez-vous.')}</div> : donnees.rendez_vous.map(r => (
        <div key={r.id} className="card card-pad" style={{ display: 'grid', gap: 6, border: r.origine === 'ecole' && aVenir(r) && !r.ma_presence ? '1px solid var(--terra)' : undefined }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={`badge ${BADGE[r.statut]}`}>{t(`rdv_famille.statut_${r.statut}`)}</span>
            {r.origine === 'ecole' && <span className="badge badge-accent">{t('rdv_famille.convocation', 'Convocation')}</span>}
            <strong style={{ fontSize: 14 }}>{interlocuteur(r)}</strong>
          </div>
          {r.date_heure && r.statut !== 'refuse' && <div style={{ fontSize: 14, fontWeight: 600 }}>{quand(r.date_heure)}{r.lieu ? ` · ${r.lieu}` : ''}</div>}
          <div style={{ fontSize: 13, color: 'var(--ink-2)', whiteSpace: 'pre-wrap' }}>{r.motif}</div>
          {r.statut === 'demande' && r.disponibilites && <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{t('rdv_famille.vos_dispos', 'Vos disponibilités : {{d}}', { d: r.disponibilites })}</div>}
          {r.reponse_ecole && <div style={{ fontSize: 13, background: 'var(--paper-2)', borderRadius: 'var(--r-md)', padding: '6px 10px' }}>{t('rdv_famille.message_ecole', 'Message de l’école :')} {r.reponse_ecole}</div>}
          {r.statut === 'annule' && <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{r.annule_par === 'famille' ? t('rdv_famille.annule_par_vous', 'Annulé par vous.') : t('rdv_famille.annule_par_ecole', 'Annulé par l’école.')}</div>}

          {aVenir(r) && r.ma_presence && reponse?.id !== r.id && (
            <div style={{ fontSize: 13, color: r.ma_presence === 'confirmee' ? 'var(--success-text)' : 'var(--danger-text)' }}>
              {r.ma_presence === 'confirmee' ? `✓ ${t('rdv_famille.present', 'Je serai présent')}` : `✗ ${t('rdv_famille.empeche', 'Je ne pourrai pas venir')}`}{r.mon_message ? ` — ${r.mon_message}` : ''}
            </div>
          )}
          {aVenir(r) && r.ma_presence && reponse?.id !== r.id && (
            <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => setReponse({ id: r.id, presence: r.ma_presence!, message: r.mon_message ?? '' })}>{t('rdv_famille.modifier_reponse', 'Modifier ma réponse')}</button></div>
          )}
          {aVenir(r) && !r.ma_presence && reponse?.id !== r.id && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setReponse({ id: r.id, presence: 'confirmee', message: '' })}>{t('rdv_famille.present', 'Je serai présent')}</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReponse({ id: r.id, presence: 'empechee', message: '' })}>{t('rdv_famille.empeche', 'Je ne pourrai pas venir')}</button>
            </div>
          )}
          {reponse?.id === r.id && (
            <div style={{ display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', gap: 12, fontSize: 13 }}>
                {(['confirmee', 'empechee'] as const).map(v => (
                  <label key={v} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="radio" name={`presence-${r.id}`} checked={reponse.presence === v} onChange={() => setReponse({ ...reponse, presence: v })} />
                    {v === 'confirmee' ? t('rdv_famille.present', 'Je serai présent') : t('rdv_famille.empeche', 'Je ne pourrai pas venir')}
                  </label>
                ))}
              </div>
              <input className="input" maxLength={500} style={champ} value={reponse.message} onChange={e => setReponse({ ...reponse, message: e.target.value })}
                placeholder={reponse.presence === 'empechee' ? t('rdv_famille.message_empeche', 'Message à l’école (ex. : proposer un autre jour)') : t('rdv_famille.message_facultatif', 'Message (facultatif)')} />
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" disabled={envoi} onClick={() => void envoyerPresence()}>
                  {reponse.presence === 'confirmee' ? t('rdv_famille.confirmer_presence', 'Confirmer ma présence') : t('rdv_famille.prevenir', 'Prévenir l’école')}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReponse(null)}>{t('common.annuler', 'Annuler')}</button>
              </div>
            </div>
          )}
          {r.origine === 'famille' && ['demande', 'confirme'].includes(r.statut) && (
            <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => void annuler(r)}>{r.statut === 'demande' ? t('rdv_famille.retirer', 'Retirer la demande') : t('rdv_famille.annuler', 'Annuler le rendez-vous')}</button></div>
          )}
        </div>
      ))}
    </div>
  );
}
