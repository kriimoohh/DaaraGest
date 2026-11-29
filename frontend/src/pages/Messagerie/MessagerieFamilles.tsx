import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Segmented } from '../../components/ui/Segmented';

interface ConversationFamille {
  id: string; sujet: string; origine: 'ecole' | 'famille'; telephone: string; non_lu: boolean; dernier_message_le: string;
  eleve: { id: string; prenom_fr: string; nom_fr: string; matricule: string };
  parent: { nom: string | null; lien: string | null };
  dernier: { auteur: 'ecole' | 'famille'; extrait: string } | null;
}
interface Detail {
  id: string; sujet: string; telephone: string;
  eleve: { prenom_fr: string; nom_fr: string; matricule: string };
  parent: { nom: string | null; lien: string | null };
  messages: { id: string; auteur: 'ecole' | 'famille'; texte: string; created_at: string; signataire: string | null }[];
}
interface EleveTrouve { id: string; prenom_fr: string; nom_fr: string; matricule: string; parents: { nom_fr: string; lien: string; telephone_norm: string | null }[] }

const champTexte: React.CSSProperties = { resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8, width: '100%', boxSizing: 'border-box' };

// Onglet « Familles » de la Messagerie (lot C2) : conversations avec les parents. La vie scolaire
// voit celles adressées à la vie scolaire ; un professeur, uniquement les siennes (filtré par l'API).
export function MessagerieFamilles({ onNonLues }: { onNonLues?: (n: number) => void }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [filtre, setFiltre] = useState<'toutes' | 'non_lues'>('toutes');
  const [liste, setListe] = useState<ConversationFamille[]>([]);
  const [chargement, setChargement] = useState(false);
  const [ouverte, setOuverte] = useState<Detail | null>(null);
  const [reponse, setReponse] = useState('');
  const [busy, setBusy] = useState(false);
  const [nouveau, setNouveau] = useState(false);
  const fil = useRef<HTMLDivElement>(null);

  const quand = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const libelleParent = (p: { nom: string | null; lien: string | null }, tel: string) => [p.nom, p.lien && `(${p.lien})`].filter(Boolean).join(' ') || tel;

  const charger = async () => {
    setChargement(true);
    try {
      const l = await api.get<ConversationFamille[]>(`/api/v1/messagerie-familles?filtre=${filtre}`);
      setListe(l ?? []);
      const n = await api.get<{ count: number }>('/api/v1/messagerie-familles/non-lues');
      onNonLues?.(n.count);
    } catch (err) { toast.error((err as Error).message); } finally { setChargement(false); }
  };
  useEffect(() => { void charger(); }, [filtre]); // eslint-disable-line react-hooks/exhaustive-deps
  // Défile le fil (et lui seul, pas la page) jusqu'au dernier message.
  useEffect(() => { if (fil.current) fil.current.scrollTop = fil.current.scrollHeight; }, [ouverte?.id, ouverte?.messages.length]);

  async function ouvrir(id: string) {
    try { setOuverte(await api.get<Detail>(`/api/v1/messagerie-familles/${id}`)); setReponse(''); void charger(); }
    catch (err) { toast.error((err as Error).message); }
  }

  async function repondre() {
    if (!ouverte || !reponse.trim()) return;
    setBusy(true);
    try {
      await api.post(`/api/v1/messagerie-familles/${ouverte.id}/messages`, { texte: reponse.trim() });
      await ouvrir(ouverte.id);
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <div style={{ display: 'flex', height: 'calc(100vh - 210px)', background: 'var(--card)', border: '1px solid var(--rule)', borderRadius: 'var(--r-lg)', overflow: 'hidden' }}>
      <NouvelleConversationFamille isOpen={nouveau} onClose={() => setNouveau(false)} onCree={id => { setNouveau(false); void ouvrir(id); }} />

      <div style={{ width: 320, flexShrink: 0, display: 'flex', flexDirection: 'column', borderInlineEnd: '1px solid var(--rule)' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--rule)' }}>
          <Segmented size="sm" variant="neutral" value={filtre} onChange={v => setFiltre(v as typeof filtre)} ariaLabel={t('messages_famille.filtre', 'Filtre')}
            options={[{ value: 'toutes', label: t('messages_famille.toutes', 'Toutes') }, { value: 'non_lues', label: t('messages_famille.non_lues', 'Non lues') }]} />
        </div>
        <div style={{ flex: 1, overflowY: 'auto' }}>
          {chargement && liste.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--ink-4)' }}>{t('messagerie.chargement')}</div>
          ) : liste.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--ink-4)' }}>{t('messages_famille.vide_ecole', 'Aucune conversation avec les familles.')}</div>
          ) : liste.map(c => (
            <button key={c.id} type="button" onClick={() => void ouvrir(c.id)}
              style={{ width: '100%', textAlign: 'start', padding: '12px 16px', border: 'none', borderBottom: '1px solid var(--rule)', cursor: 'pointer', background: ouverte?.id === c.id ? 'var(--terra-soft)' : 'transparent' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {c.non_lu && <span aria-label={t('messages_famille.non_lue', 'Non lue')} style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--terra)', flexShrink: 0 }} />}
                <span style={{ fontSize: 13, fontWeight: c.non_lu ? 700 : 500, color: 'var(--ink)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.sujet}</span>
                <span style={{ fontSize: 11, color: 'var(--ink-4)', flexShrink: 0 }}>{quand(c.dernier_message_le)}</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>{c.eleve.prenom_fr} {c.eleve.nom_fr} · {libelleParent(c.parent, c.telephone)}</div>
              {c.dernier && <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontStyle: 'italic' }}>{c.dernier.extrait}</div>}
            </button>
          ))}
        </div>
        <div style={{ padding: '12px 16px', borderTop: '1px solid var(--rule)' }}>
          <Button onClick={() => setNouveau(true)} style={{ width: '100%' }} icon={<span style={{ fontWeight: 700 }}>+</span>}>{t('messages_famille.ecrire_famille', 'Écrire à une famille')}</Button>
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        {!ouverte ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, fontSize: 14, color: 'var(--ink-4)', textAlign: 'center' }}>
            {t('messages_famille.choisir', 'Choisissez une conversation, ou écrivez à une famille.')}
          </div>
        ) : (<>
          <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--rule)' }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink)', marginBottom: 4 }}>{ouverte.sujet}</h3>
            <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>
              {ouverte.eleve.prenom_fr} {ouverte.eleve.nom_fr} ({ouverte.eleve.matricule}) · {libelleParent(ouverte.parent, ouverte.telephone)} · <span dir="ltr">{ouverte.telephone}</span>
            </div>
          </div>
          <div ref={fil} style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {ouverte.messages.map(m => {
              const ecole = m.auteur === 'ecole';
              return (
                <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: ecole ? 'flex-end' : 'flex-start', gap: 4 }}>
                  <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>{ecole ? (m.signataire ?? t('carnet.l_ecole', 'L’école')) : t('messages_famille.parent', 'Parent')} · {quand(m.created_at)}</span>
                  <div style={{ maxWidth: '72%', padding: '10px 14px', borderRadius: 14, fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                    background: ecole ? 'var(--terra)' : 'var(--paper-2)', color: ecole ? '#fff' : 'var(--ink)' }}>{m.texte}</div>
                </div>
              );
            })}
          </div>
          <div style={{ padding: '12px 16px', borderTop: '1px solid var(--rule)', display: 'flex', gap: 10, alignItems: 'flex-end' }}>
            <textarea className="input" rows={2} maxLength={2000} value={reponse} onChange={e => setReponse(e.target.value)} placeholder={t('messagerie.ecrire_ph')}
              onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void repondre(); } }}
              style={{ flex: 1, resize: 'none', fontFamily: 'inherit', fontSize: 13 }} />
            <Button onClick={() => void repondre()} loading={busy} disabled={!reponse.trim()}>{t('messages_famille.envoyer', 'Envoyer')}</Button>
          </div>
        </>)}
      </div>
    </div>
  );
}

// Écrire aux parents d'un élève : tous ses numéros (un fil par parent) ou un seul.
function NouvelleConversationFamille({ isOpen, onClose, onCree }: { isOpen: boolean; onClose: () => void; onCree: (id: string) => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [recherche, setRecherche] = useState('');
  const [trouves, setTrouves] = useState<EleveTrouve[]>([]);
  const [eleve, setEleve] = useState<EleveTrouve | null>(null);
  const [numero, setNumero] = useState(''); // '' = tous les parents
  const [sujet, setSujet] = useState('');
  const [texte, setTexte] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (isOpen) { setRecherche(''); setTrouves([]); setEleve(null); setNumero(''); setSujet(''); setTexte(''); } }, [isOpen]);
  useEffect(() => {
    if (eleve || recherche.trim().length < 2) { setTrouves([]); return; }
    const id = setTimeout(() => {
      api.get<{ data: EleveTrouve[] }>(`/api/v1/eleves?search=${encodeURIComponent(recherche.trim())}&limit=8&actif=true`).then(r => setTrouves(r.data ?? [])).catch(() => setTrouves([]));
    }, 250);
    return () => clearTimeout(id);
  }, [recherche, eleve]); // eslint-disable-line react-hooks/exhaustive-deps

  const numeros = eleve ? eleve.parents.filter(p => p.telephone_norm) : [];

  async function envoyer() {
    if (!eleve) return;
    setBusy(true);
    try {
      const r = await api.post<{ crees: number; ids: string[] }>('/api/v1/messagerie-familles', {
        eleve_id: eleve.id, sujet, texte, ...(numero ? { telephones: [numero] } : {}),
      });
      toast.success(t('messages_famille.envoye', 'Message envoyé à {{n}} parent(s).', { n: r.crees }));
      onCree(r.ids[0]);
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('messages_famille.ecrire_famille', 'Écrire à une famille')} size="sm">
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="field">
          <label className="field-label" htmlFor="mf-eleve">{t('carnet.eleve', 'Élève')}</label>
          {eleve ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <strong style={{ fontSize: 14 }}>{eleve.prenom_fr} {eleve.nom_fr}</strong>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEleve(null); setNumero(''); }}>{t('carnet.changer', 'Changer')}</button>
            </div>
          ) : (<>
            <input id="mf-eleve" className="input" value={recherche} onChange={e => setRecherche(e.target.value)} placeholder={t('carnet.rechercher', 'Nom ou matricule…')} style={{ width: '100%', boxSizing: 'border-box' }} />
            {trouves.map(e => (
              <button key={e.id} type="button" className="btn btn-ghost btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => setEleve(e)}>
                {e.prenom_fr} {e.nom_fr} · {e.matricule}
              </button>
            ))}
          </>)}
        </div>
        {eleve && (numeros.length === 0
          ? <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{t('messages_famille.aucun_numero', 'Aucun numéro de parent enregistré pour cet élève.')}</div>
          : (
            <label className="field"><span className="field-label">{t('messages_famille.parents', 'Parents')}</span>
              <select className="input" value={numero} onChange={e => setNumero(e.target.value)} style={{ width: '100%', boxSizing: 'border-box' }}>
                {numeros.length > 1 && <option value="">{t('messages_famille.tous_parents', 'Tous les parents ({{n}})', { n: numeros.length })}</option>}
                {numeros.map(p => <option key={p.telephone_norm!} value={numeros.length > 1 ? p.telephone_norm! : ''}>{p.nom_fr} ({p.lien}) · {p.telephone_norm}</option>)}
              </select>
            </label>
          ))}
        <label className="field"><span className="field-label">{t('messages_famille.sujet', 'Sujet')}</span>
          <input className="input" maxLength={150} value={sujet} onChange={e => setSujet(e.target.value)} style={{ width: '100%', boxSizing: 'border-box' }} /></label>
        <label className="field"><span className="field-label">{t('messages_famille.message', 'Message')}</span>
          <textarea className="input" rows={4} maxLength={2000} value={texte} onChange={e => setTexte(e.target.value)} style={champTexte} /></label>
        <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{t('messages_famille.aide_ecole', 'Chaque parent reçoit une notification et répond dans son espace famille.')}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="secondary" onClick={onClose}>{t('common.annuler', 'Annuler')}</Button>
          <Button onClick={() => void envoyer()} loading={busy} disabled={!eleve || numeros.length === 0 || !sujet.trim() || !texte.trim()}>{t('messages_famille.envoyer', 'Envoyer')}</Button>
        </div>
      </div>
    </Modal>
  );
}
