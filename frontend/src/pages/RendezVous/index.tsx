import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/toastStore';
import { PageHeader } from '../../components/ui/PageHeader';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Segmented } from '../../components/ui/Segmented';
import { OngletsFamilles } from '../../components/layout/OngletsFamilles';

type Statut = 'demande' | 'confirme' | 'refuse' | 'annule' | 'honore';
interface Rdv {
  id: string; origine: 'famille' | 'ecole'; interlocuteur: 'vie_scolaire' | 'direction' | 'professeur'; professeur: string | null;
  motif: string; disponibilites: string | null; statut: Statut; date_heure: string | null; lieu: string | null; reponse_ecole: string | null;
  annule_par: 'famille' | 'ecole' | null; created_at: string;
  eleve: { id: string; prenom_fr: string; nom_fr: string; matricule: string };
  parents: { telephone: string; nom: string | null; lien: string | null; presence: 'confirmee' | 'empechee' | null; message: string | null }[];
}
interface EleveTrouve { id: string; prenom_fr: string; nom_fr: string; matricule: string; parents: { nom_fr: string; lien: string; telephone_norm: string | null }[] }
type Filtre = 'a_traiter' | 'a_venir' | 'passes';

const champ: React.CSSProperties = { width: '100%', boxSizing: 'border-box' };
const BADGE: Record<Statut, string> = { demande: 'badge-warning', confirme: 'badge-success', refuse: 'badge-danger', annule: 'badge-neutral', honore: 'badge-info' };
// Heure de Dakar = UTC : on saisit et on affiche en UTC (indépendant du fuseau du poste).
const versChamp = (iso: string | null) => (iso ? iso.slice(0, 16) : '');

// Rendez-vous avec les familles (lot C3) : demandes à traiter, agenda, historique, convocations.
export function RendezVousPage() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const role = useAuthStore(s => s.user?.role ?? '');
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [filtre, setFiltre] = useState<Filtre>('a_traiter');
  const [liste, setListe] = useState<Rdv[]>([]);
  const [aTraiter, setATraiter] = useState(0);
  const [chargement, setChargement] = useState(false);
  const [action, setAction] = useState<{ rdv: Rdv; type: 'confirmer' | 'refuser' | 'annuler' } | null>(null);
  const [convoquer, setConvoquer] = useState(false);

  const quand = (iso: string) => new Date(iso).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const avec = (r: Rdv) => r.interlocuteur === 'professeur' ? (r.professeur ?? t('messages_famille.un_professeur', 'Un professeur'))
    : r.interlocuteur === 'direction' ? t('rdv_famille.direction', 'Direction') : t('messages_famille.vie_scolaire', 'Vie scolaire');

  const charger = async () => {
    setChargement(true);
    try {
      setListe(await api.get<Rdv[]>(`/api/v1/rendez-vous?filtre=${filtre}`) ?? []);
      setATraiter((await api.get<{ count: number }>('/api/v1/rendez-vous/a-traiter')).count);
    } catch (err) { toast.error((err as Error).message); } finally { setChargement(false); }
  };
  useEffect(() => { void charger(); }, [filtre]); // eslint-disable-line react-hooks/exhaustive-deps

  async function honore(r: Rdv) {
    try { await api.post(`/api/v1/rendez-vous/${r.id}/honore`, {}); toast.success(t('rdv.honore_ok', 'Rendez-vous marqué comme honoré.')); await charger(); }
    catch (err) { toast.error((err as Error).message); }
  }

  return (
    <>
      <OngletsFamilles />
      <PageHeader eyebrow={t('nav.groupe_familles')} title={t('nav.rendez_vous', 'Rendez-vous')}
        subtitle={role === 'professeur' ? t('rdv.aide_prof', 'Les rendez-vous demandés avec vous, et vos convocations.') : t('rdv.aide', 'Les demandes des parents à traiter, les rendez-vous à venir et l’historique.')}
        action={<Button onClick={() => setConvoquer(true)} icon={<span style={{ fontWeight: 700 }}>+</span>}>{t('rdv.convoquer', 'Convoquer un parent')}</Button>} />
      <div style={{ marginBottom: 12 }}>
        <Segmented value={filtre} onChange={v => setFiltre(v as Filtre)} ariaLabel={t('rdv.filtre', 'Filtre')} options={[
          { value: 'a_traiter', label: aTraiter ? `${t('rdv.a_traiter', 'À traiter')} (${aTraiter})` : t('rdv.a_traiter', 'À traiter') },
          { value: 'a_venir', label: t('rdv.a_venir', 'À venir') },
          { value: 'passes', label: t('rdv.passes', 'Passés et clos') },
        ]} />
      </div>

      {chargement && liste.length === 0 ? <div className="empty">{t('messagerie.chargement')}</div>
        : liste.length === 0 ? <div className="empty">{filtre === 'a_traiter' ? t('rdv.vide_a_traiter', 'Aucune demande en attente.') : t('rdv.vide', 'Aucun rendez-vous.')}</div>
        : (
          <div style={{ display: 'grid', gap: 10 }}>
            {liste.map(r => {
              const passe = !!r.date_heure && new Date(r.date_heure).getTime() < Date.now();
              return (
                <div key={r.id} className="card card-pad" style={{ display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={`badge ${BADGE[r.statut]}`}>{t(`rdv_famille.statut_${r.statut}`)}</span>
                    {r.origine === 'ecole' && <span className="badge badge-accent">{t('rdv_famille.convocation', 'Convocation')}</span>}
                    <strong style={{ fontSize: 14 }}>{r.eleve.prenom_fr} {r.eleve.nom_fr}</strong>
                    <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{r.eleve.matricule} · {t('rdv.avec', 'avec')} {avec(r)}</span>
                  </div>
                  {r.date_heure && r.statut !== 'refuse' && <div style={{ fontSize: 14, fontWeight: 600 }}>{quand(r.date_heure)}{r.lieu ? ` · ${r.lieu}` : ''}</div>}
                  <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{r.motif}</div>
                  {r.disponibilites && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{t('rdv.dispos', 'Disponibilités du parent :')} {r.disponibilites}</div>}
                  {r.reponse_ecole && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{t('rdv.message_envoye', 'Message à la famille :')} {r.reponse_ecole}</div>}
                  {r.statut === 'annule' && <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{r.annule_par === 'famille' ? t('rdv.annule_famille', 'Annulé par la famille.') : t('rdv.annule_ecole', 'Annulé par l’école.')}</div>}
                  <div style={{ display: 'grid', gap: 2 }}>
                    {r.parents.map(p => (
                      <div key={p.telephone} style={{ fontSize: 12, color: 'var(--ink-3)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <span>{[p.nom, p.lien && `(${p.lien})`].filter(Boolean).join(' ')} <span dir="ltr">{p.telephone}</span></span>
                        {r.statut === 'confirme' && (p.presence === 'confirmee' ? <span style={{ color: 'var(--success-text)' }}>✓ {t('rdv.presence_ok', 'sera présent')}</span>
                          : p.presence === 'empechee' ? <span style={{ color: 'var(--danger-text)' }}>✗ {t('rdv.presence_ko', 'empêché')}</span>
                          : <span>· {t('rdv.sans_reponse', 'pas encore de réponse')}</span>)}
                        {p.message && <span>— « {p.message} »</span>}
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                    {r.statut === 'demande' && <Button size="sm" onClick={() => setAction({ rdv: r, type: 'confirmer' })}>{t('rdv.fixer', 'Fixer la date')}</Button>}
                    {r.statut === 'demande' && <Button size="sm" variant="secondary" onClick={() => setAction({ rdv: r, type: 'refuser' })}>{t('rdv.refuser', 'Refuser')}</Button>}
                    {r.statut === 'confirme' && !passe && <Button size="sm" variant="secondary" onClick={() => setAction({ rdv: r, type: 'confirmer' })}>{t('rdv.reprogrammer', 'Changer la date')}</Button>}
                    {r.statut === 'confirme' && passe && <Button size="sm" onClick={() => void honore(r)}>{t('rdv.marquer_honore', 'Marquer honoré')}</Button>}
                    {['demande', 'confirme'].includes(r.statut) && <Button size="sm" variant="ghost" onClick={() => setAction({ rdv: r, type: 'annuler' })}>{t('rdv.annuler', 'Annuler')}</Button>}
                  </div>
                </div>
              );
            })}
          </div>
        )}

      <ActionRdv action={action} onClose={() => setAction(null)} onFait={() => { setAction(null); void charger(); }} />
      <ConvocationModal isOpen={convoquer} prof={role === 'professeur'} onClose={() => setConvoquer(false)} onFait={() => { setConvoquer(false); setFiltre('a_venir'); void charger(); }} />
    </>
  );
}

function ActionRdv({ action, onClose, onFait }: { action: { rdv: Rdv; type: 'confirmer' | 'refuser' | 'annuler' } | null; onClose: () => void; onFait: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [dateHeure, setDateHeure] = useState('');
  const [lieu, setLieu] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!action) return;
    setDateHeure(versChamp(action.rdv.date_heure)); setLieu(action.rdv.lieu ?? ''); setMessage('');
  }, [action]);
  if (!action) return null;
  const { rdv, type } = action;

  async function valider() {
    setBusy(true);
    try {
      if (type === 'confirmer') await api.post(`/api/v1/rendez-vous/${rdv.id}/confirmer`, { date_heure: dateHeure, lieu, message: message || undefined });
      else if (type === 'refuser') await api.post(`/api/v1/rendez-vous/${rdv.id}/refuser`, { message });
      else await api.post(`/api/v1/rendez-vous/${rdv.id}/annuler`, { message: message || undefined });
      toast.success(t('rdv.famille_prevenue', 'C’est fait. La famille est prévenue.'));
      onFait();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  const titre = type === 'confirmer' ? (rdv.statut === 'confirme' ? t('rdv.reprogrammer', 'Changer la date') : t('rdv.fixer', 'Fixer la date'))
    : type === 'refuser' ? t('rdv.refuser', 'Refuser') : t('rdv.annuler', 'Annuler');
  const pret = type === 'confirmer' ? !!dateHeure && !!lieu.trim() : type === 'refuser' ? !!message.trim() : true;

  return (
    <Modal isOpen onClose={onClose} title={`${titre} — ${rdv.eleve.prenom_fr} ${rdv.eleve.nom_fr}`} size="sm">
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>{rdv.motif}{rdv.disponibilites ? ` — ${t('rdv.dispos', 'Disponibilités du parent :')} ${rdv.disponibilites}` : ''}</div>
        {type === 'confirmer' && (<>
          <label className="field"><span className="field-label">{t('rdv.date_heure', 'Date et heure')}</span>
            <input type="datetime-local" className="input" value={dateHeure} onChange={e => setDateHeure(e.target.value)} style={champ} /></label>
          <label className="field"><span className="field-label">{t('rdv.lieu', 'Lieu')}</span>
            <input className="input" maxLength={150} value={lieu} onChange={e => setLieu(e.target.value)} placeholder={t('rdv.lieu_ph', 'Ex. : bureau de la vie scolaire')} style={champ} /></label>
        </>)}
        <label className="field"><span className="field-label">{type === 'refuser' ? t('rdv.message_obligatoire', 'Message à la famille') : t('rdv.message_facultatif', 'Message à la famille (facultatif)')}</span>
          <textarea className="input" rows={3} maxLength={500} value={message} onChange={e => setMessage(e.target.value)} style={{ ...champ, resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8 }} /></label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="secondary" onClick={onClose}>{t('common.annuler', 'Annuler')}</Button>
          <Button onClick={() => void valider()} loading={busy} disabled={!pret} variant={type === 'confirmer' ? 'primary' : 'danger'}>{t('rdv.valider', 'Valider et prévenir la famille')}</Button>
        </div>
      </div>
    </Modal>
  );
}

function ConvocationModal({ isOpen, prof, onClose, onFait }: { isOpen: boolean; prof: boolean; onClose: () => void; onFait: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [recherche, setRecherche] = useState('');
  const [trouves, setTrouves] = useState<EleveTrouve[]>([]);
  const [eleve, setEleve] = useState<EleveTrouve | null>(null);
  const [numero, setNumero] = useState('');
  const [avec, setAvec] = useState<'vie_scolaire' | 'direction'>('vie_scolaire');
  const [motif, setMotif] = useState('');
  const [dateHeure, setDateHeure] = useState('');
  const [lieu, setLieu] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (isOpen) { setRecherche(''); setTrouves([]); setEleve(null); setNumero(''); setMotif(''); setDateHeure(''); setLieu(''); setAvec('vie_scolaire'); } }, [isOpen]);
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
      const r = await api.post<{ parents: number }>('/api/v1/rendez-vous', {
        eleve_id: eleve.id, motif, date_heure: dateHeure, lieu, ...(prof ? {} : { interlocuteur: avec }), ...(numero ? { telephones: [numero] } : {}),
      });
      toast.success(t('rdv.convocation_envoyee', 'Convocation envoyée à {{n}} parent(s).', { n: r.parents }));
      onFait();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('rdv.convoquer', 'Convoquer un parent')} size="sm">
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="field">
          <label className="field-label" htmlFor="rdv-eleve">{t('carnet.eleve', 'Élève')}</label>
          {eleve ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <strong style={{ fontSize: 14 }}>{eleve.prenom_fr} {eleve.nom_fr}</strong>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEleve(null); setNumero(''); }}>{t('carnet.changer', 'Changer')}</button>
            </div>
          ) : (<>
            <input id="rdv-eleve" className="input" value={recherche} onChange={e => setRecherche(e.target.value)} placeholder={t('carnet.rechercher', 'Nom ou matricule…')} style={champ} />
            {trouves.map(e => (
              <button key={e.id} type="button" className="btn btn-ghost btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => setEleve(e)}>{e.prenom_fr} {e.nom_fr} · {e.matricule}</button>
            ))}
          </>)}
        </div>
        {eleve && (numeros.length === 0
          ? <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{t('messages_famille.aucun_numero', 'Aucun numéro de parent enregistré pour cet élève.')}</div>
          : (
            <label className="field"><span className="field-label">{t('messages_famille.parents', 'Parents')}</span>
              <select className="input" value={numero} onChange={e => setNumero(e.target.value)} style={champ}>
                {numeros.length > 1 && <option value="">{t('messages_famille.tous_parents', 'Tous les parents ({{n}})', { n: numeros.length })}</option>}
                {numeros.map(p => <option key={p.telephone_norm!} value={numeros.length > 1 ? p.telephone_norm! : ''}>{p.nom_fr} ({p.lien}) · {p.telephone_norm}</option>)}
              </select>
            </label>
          ))}
        {!prof && (
          <label className="field"><span className="field-label">{t('rdv_famille.avec', 'Avec')}</span>
            <select className="input" value={avec} onChange={e => setAvec(e.target.value as typeof avec)} style={champ}>
              <option value="vie_scolaire">{t('messages_famille.vie_scolaire', 'Vie scolaire')}</option>
              <option value="direction">{t('rdv_famille.direction', 'Direction')}</option>
            </select>
          </label>
        )}
        <label className="field"><span className="field-label">{t('rdv_famille.motif', 'Motif du rendez-vous')}</span>
          <textarea className="input" rows={2} maxLength={500} value={motif} onChange={e => setMotif(e.target.value)} style={{ ...champ, resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8 }} /></label>
        <label className="field"><span className="field-label">{t('rdv.date_heure', 'Date et heure')}</span>
          <input type="datetime-local" className="input" value={dateHeure} onChange={e => setDateHeure(e.target.value)} style={champ} /></label>
        <label className="field"><span className="field-label">{t('rdv.lieu', 'Lieu')}</span>
          <input className="input" maxLength={150} value={lieu} onChange={e => setLieu(e.target.value)} placeholder={t('rdv.lieu_ph', 'Ex. : bureau de la vie scolaire')} style={champ} /></label>
        <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{t('rdv.aide_convocation', 'Chaque parent reçoit une notification et répond « présent » ou « empêché » dans son espace famille.')}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="secondary" onClick={onClose}>{t('common.annuler', 'Annuler')}</Button>
          <Button onClick={() => void envoyer()} loading={busy} disabled={!eleve || numeros.length === 0 || !motif.trim() || !dateHeure || !lieu.trim()}>{t('rdv.envoyer_convocation', 'Envoyer la convocation')}</Button>
        </div>
      </div>
    </Modal>
  );
}
