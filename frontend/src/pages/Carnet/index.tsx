import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { PageHeader } from '../../components/ui/PageHeader';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Segmented } from '../../components/ui/Segmented';
import { Select } from '../../components/ui/Select';
import { OngletsFamilles } from '../../components/layout/OngletsFamilles';

interface Mot {
  id: string; objet: string; origine: 'ecole' | 'famille'; signature_requise: boolean; non_lu_ecole: boolean; dernier_message_le: string;
  eleve: { id: string; prenom_fr: string; nom_fr: string; matricule: string };
  signatures: number; parents_attendus: number; dernier: { auteur: string; extrait: string } | null;
}
interface Detail {
  id: string; objet: string; origine: string; signature_requise: boolean;
  eleve: { prenom_fr: string; nom_fr: string; matricule: string };
  messages: { id: string; auteur: 'ecole' | 'famille'; texte: string; created_at: string; signataire: string | null }[];
  signatures: { telephone: string; nom: string | null; signe_le: string }[];
}
interface Classe { id: string; nom_fr: string }
interface EleveTrouve { id: string; prenom_fr: string; nom_fr: string; matricule: string }

const champTexte: React.CSSProperties = { resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8, width: '100%', boxSizing: 'border-box' };

// Carnet de correspondance (vie scolaire) : échanges avec les familles au sujet d'un élève,
// « vu et signé », mots à un élève ou à toute une classe.
export function CarnetPage() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [filtre, setFiltre] = useState<'tous' | 'non_lus' | 'a_signer'>('tous');
  const [classeFiltre, setClasseFiltre] = useState('');
  const [mots, setMots] = useState<Mot[]>([]);
  const [classes, setClasses] = useState<Classe[]>([]);
  const [ouvert, setOuvert] = useState<Detail | null>(null);
  const [reponse, setReponse] = useState('');
  const [busy, setBusy] = useState(false);
  const [nouveau, setNouveau] = useState(false);

  const charger = () => {
    const q = new URLSearchParams({ filtre, ...(classeFiltre ? { classe_id: classeFiltre } : {}) });
    api.get<Mot[]>(`/api/v1/carnet?${q}`).then(setMots).catch(() => toast.error(t('common.erreur', 'Erreur de chargement')));
  };
  useEffect(charger, [filtre, classeFiltre]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.get<Classe[]>('/api/v1/classes').then(c => setClasses([...c].sort((a, b) => a.nom_fr.localeCompare(b.nom_fr)))).catch(() => undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function ouvrir(id: string) {
    try { setOuvert(await api.get<Detail>(`/api/v1/carnet/${id}`)); setReponse(''); charger(); }
    catch (err) { toast.error((err as Error).message); }
  }

  async function repondre() {
    if (!ouvert || !reponse.trim()) return;
    setBusy(true);
    try { await api.post(`/api/v1/carnet/${ouvert.id}/messages`, { texte: reponse }); await ouvrir(ouvert.id); }
    catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  const quand = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <>
      <OngletsFamilles />
      <PageHeader eyebrow={t('nav.groupe_familles')} title={t('carnet.titre', 'Carnet de correspondance')}
        subtitle={t('carnet.sous_titre', 'Échanges avec les familles au sujet d’un élève. Les parents lisent, répondent et signent dans l’espace famille.')}
        action={<Button onClick={() => setNouveau(true)}>{t('carnet.nouveau', 'Nouveau mot')}</Button>} />

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <Segmented variant="outline" ariaLabel={t('carnet.filtre', 'Filtre')} value={filtre} onChange={v => setFiltre(v as typeof filtre)}
          options={[
            { value: 'tous', label: t('carnet.tous', 'Tous') },
            { value: 'non_lus', label: t('carnet.non_lus', 'Non lus') },
            { value: 'a_signer', label: t('carnet.a_signer', 'Signatures en attente') },
          ]} />
        <select className="select" value={classeFiltre} onChange={e => setClasseFiltre(e.target.value)} style={{ width: 200 }} aria-label={t('carnet.classe', 'Classe')}>
          <option value="">{t('carnet.toutes_classes', 'Toutes les classes')}</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.nom_fr}</option>)}
        </select>
      </div>

      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: ouvert ? 'minmax(0, 1fr) minmax(0, 1.2fr)' : 'minmax(0, 1fr)' }}>
        <div className="card" style={{ overflow: 'hidden' }}>
          {mots.length === 0 ? <div className="empty" style={{ padding: 24 }}>{t('carnet.vide', 'Aucun mot pour l’instant.')}</div> : mots.map(m => (
            <button key={m.id} type="button" onClick={() => void ouvrir(m.id)}
              style={{ display: 'block', width: '100%', textAlign: 'start', padding: '12px 16px', border: 'none', borderBottom: '1px solid var(--rule)', cursor: 'pointer',
                background: ouvert?.id === m.id ? 'var(--paper-2)' : 'transparent' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {m.non_lu_ecole && <span aria-label={t('carnet.non_lu', 'Non lu')} style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--terra)' }} />}
                <strong style={{ fontSize: 14 }}>{m.eleve.prenom_fr} {m.eleve.nom_fr}</strong>
                <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{quand(m.dernier_message_le)}</span>
                {m.origine === 'famille' && <span className="badge badge-info">{t('carnet.de_la_famille', 'De la famille')}</span>}
                {m.signature_requise && <span className={`badge ${m.signatures >= Math.max(1, m.parents_attendus) ? 'badge-success' : 'badge-warning'}`}>{t('carnet.signatures', 'Signé {{n}}/{{total}}', { n: m.signatures, total: Math.max(1, m.parents_attendus) })}</span>}
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>{m.objet}</div>
              {m.dernier && <div style={{ fontSize: 12, color: 'var(--ink-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.dernier.auteur === 'famille' ? `${t('carnet.famille', 'Famille')} : ` : ''}{m.dernier.extrait}</div>}
            </button>
          ))}
        </div>

        {ouvert && (
          <div className="card card-pad" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{ouvert.objet}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{ouvert.eleve.prenom_fr} {ouvert.eleve.nom_fr} · {ouvert.eleve.matricule}</div>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOuvert(null)} aria-label={t('actions.fermer', 'Fermer')}>✕</button>
            </div>
            {ouvert.messages.map(m => (
              <div key={m.id} style={{ justifySelf: m.auteur === 'ecole' ? 'end' : 'start', maxWidth: '85%', padding: '8px 12px', borderRadius: 'var(--r-md)',
                background: m.auteur === 'ecole' ? 'var(--paper-2)' : 'var(--info-soft, #eef1fb)' }}>
                <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{m.texte}</div>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 4 }} dir="auto">{m.signataire ?? ''} · {quand(m.created_at)}</div>
              </div>
            ))}
            {ouvert.signature_requise && (
              <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                {ouvert.signatures.length === 0 ? t('carnet.pas_encore_signe', 'Pas encore signé par les parents.')
                  : ouvert.signatures.map(s => s.nom
                    ? t('carnet.signe_par_nom', 'Vu et signé par {{nom}} ({{tel}}) le {{date}}', { nom: s.nom, tel: s.telephone, date: quand(s.signe_le) })
                    : t('carnet.signe_par', 'Vu et signé par le {{tel}} le {{date}}', { tel: s.telephone, date: quand(s.signe_le) })).join(' · ')}
              </div>
            )}
            <textarea className="input" rows={3} maxLength={2000} value={reponse} onChange={e => setReponse(e.target.value)} placeholder={t('carnet.repondre_ph', 'Votre réponse…')} style={champTexte} />
            <div><Button onClick={() => void repondre()} loading={busy} disabled={!reponse.trim()}>{t('carnet.envoyer', 'Envoyer')}</Button></div>
          </div>
        )}
      </div>

      <NouveauMot isOpen={nouveau} onClose={() => setNouveau(false)} classes={classes} onCree={() => { setNouveau(false); charger(); }} />
    </>
  );
}

function NouveauMot({ isOpen, onClose, classes, onCree }: { isOpen: boolean; onClose: () => void; classes: Classe[]; onCree: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [cible, setCible] = useState<'classe' | 'eleve'>('classe');
  const [classeId, setClasseId] = useState('');
  const [recherche, setRecherche] = useState('');
  const [trouves, setTrouves] = useState<EleveTrouve[]>([]);
  const [eleve, setEleve] = useState<EleveTrouve | null>(null);
  const [objet, setObjet] = useState('');
  const [texte, setTexte] = useState('');
  const [signature, setSignature] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cible !== 'eleve' || recherche.trim().length < 2) { setTrouves([]); return; }
    const id = setTimeout(() => {
      api.get<{ data: EleveTrouve[] }>(`/api/v1/eleves?search=${encodeURIComponent(recherche.trim())}&limit=8`).then(r => setTrouves(r.data ?? [])).catch(() => setTrouves([]));
    }, 250);
    return () => clearTimeout(id);
  }, [recherche, cible]); // eslint-disable-line react-hooks/exhaustive-deps

  async function envoyer() {
    setBusy(true);
    try {
      const r = await api.post<{ crees: number }>('/api/v1/carnet', {
        ...(cible === 'classe' ? { classe_id: classeId } : { eleve_ids: eleve ? [eleve.id] : [] }), objet, texte, signature_requise: signature,
      });
      toast.success(t('carnet.envoye', '{{n}} mot(s) envoyé(s) aux familles.', { n: r.crees }));
      setObjet(''); setTexte(''); setSignature(false); setEleve(null); setRecherche('');
      onCree();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  const pret = objet.trim() && texte.trim() && (cible === 'classe' ? !!classeId : !!eleve);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('carnet.nouveau', 'Nouveau mot')} size="sm">
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <Segmented variant="outline" ariaLabel={t('carnet.destinataire', 'Destinataire')} value={cible} onChange={v => setCible(v as typeof cible)}
          options={[{ value: 'classe', label: t('carnet.une_classe', 'Toute une classe') }, { value: 'eleve', label: t('carnet.un_eleve', 'Un élève') }]} />
        {cible === 'classe' ? (
          <Select label={t('carnet.classe', 'Classe')} value={classeId} onChange={e => setClasseId(e.target.value)}
            options={[{ value: '', label: '—' }, ...classes.map(c => ({ value: c.id, label: c.nom_fr }))]} />
        ) : (
          <div className="field">
            <label className="field-label" htmlFor="carnet-eleve">{t('carnet.eleve', 'Élève')}</label>
            {eleve ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <strong style={{ fontSize: 14 }}>{eleve.prenom_fr} {eleve.nom_fr}</strong>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEleve(null)}>{t('carnet.changer', 'Changer')}</button>
              </div>
            ) : (<>
              <input id="carnet-eleve" className="input" value={recherche} onChange={e => setRecherche(e.target.value)} placeholder={t('carnet.rechercher', 'Nom ou matricule…')} style={{ width: '100%', boxSizing: 'border-box' }} />
              {trouves.map(e => (
                <button key={e.id} type="button" className="btn btn-ghost btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => { setEleve(e); setTrouves([]); }}>
                  {e.prenom_fr} {e.nom_fr} · {e.matricule}
                </button>
              ))}
            </>)}
          </div>
        )}
        <label className="field"><span className="field-label">{t('carnet.objet', 'Objet')}</span>
          <input className="input" maxLength={150} value={objet} onChange={e => setObjet(e.target.value)} style={{ width: '100%', boxSizing: 'border-box' }} /></label>
        <label className="field"><span className="field-label">{t('carnet.message', 'Message')}</span>
          <textarea className="input" rows={4} maxLength={2000} value={texte} onChange={e => setTexte(e.target.value)} style={champTexte} /></label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" checked={signature} onChange={e => setSignature(e.target.checked)} /> {t('carnet.demander_signature', 'Demander « vu et signé » aux parents')}
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="secondary" onClick={onClose}>{t('actions.annuler', 'Annuler')}</Button>
          <Button onClick={() => void envoyer()} loading={busy} disabled={!pret}>{t('carnet.envoyer', 'Envoyer')}</Button>
        </div>
      </div>
    </Modal>
  );
}
