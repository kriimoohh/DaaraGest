import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { Button } from '../../components/ui/Button';

interface CoursJour {
  creneau_id: string; heure_debut: string; heure_fin: string; salle: string | null; matiere: string; professeur: string | null;
  changement: { id: string; type: 'annule' | 'remplace'; salle: string | null; commentaire: string | null; remplacant_id: string | null; remplacant: string | null } | null;
}
interface ChangementAVenir {
  id: string; date: string; type: 'annule' | 'remplace'; salle: string | null; commentaire: string | null; remplacant: string | null;
  heure_debut: string; heure_fin: string; matiere: string; professeur: string | null;
}
interface Edition { creneau_id: string; type: 'annule' | 'remplace'; remplacant_id: string; salle: string; commentaire: string }

const champ: React.CSSProperties = { width: '100%', boxSizing: 'border-box' };
const demain = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };

// Onglet « Changements » de l'emploi du temps (lot D1) : annuler un cours un jour donné, indiquer
// un remplaçant, ou rétablir. Les familles le voient dans l'agenda ; une annulation proche les notifie.
export function ChangementsCours({ classeId, remplacants }: { classeId: string; remplacants: { id: string; nom: string }[] }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [date, setDate] = useState(demain());
  const [cours, setCours] = useState<CoursJour[] | null>(null);
  const [aVenir, setAVenir] = useState<ChangementAVenir[]>([]);
  const [edition, setEdition] = useState<Edition | null>(null);
  const [busy, setBusy] = useState(false);

  const jourLong = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

  const charger = async () => {
    try {
      const [c, l] = await Promise.all([
        api.get<CoursJour[]>(`/api/v1/changements-cours/jour?classe_id=${classeId}&date=${date}`),
        api.get<ChangementAVenir[]>(`/api/v1/changements-cours?classe_id=${classeId}`),
      ]);
      setCours(c ?? []); setAVenir(l ?? []);
    } catch (err) { toast.error((err as Error).message); }
  };
  useEffect(() => { setEdition(null); void charger(); }, [classeId, date]); // eslint-disable-line react-hooks/exhaustive-deps

  async function enregistrer() {
    if (!edition) return;
    setBusy(true);
    try {
      await api.post('/api/v1/changements-cours', {
        creneau_id: edition.creneau_id, date, type: edition.type,
        ...(edition.type === 'remplace' ? { remplacant_id: edition.remplacant_id } : {}),
        salle: edition.salle || undefined, commentaire: edition.commentaire || undefined,
      });
      toast.success(edition.type === 'annule' ? t('changements_cours.annule_ok', 'Cours annulé. Les familles le voient dans l’agenda.') : t('changements_cours.remplace_ok', 'Remplacement enregistré.'));
      setEdition(null); await charger();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  async function retablir(id: string) {
    try { await api.delete(`/api/v1/changements-cours/${id}`); toast.success(t('changements_cours.retabli_ok', 'Cours rétabli.')); await charger(); }
    catch (err) { toast.error((err as Error).message); }
  }

  const ouvrir = (c: CoursJour, type: 'annule' | 'remplace') => setEdition({
    creneau_id: c.creneau_id, type,
    remplacant_id: c.changement?.remplacant_id ?? '', salle: c.changement?.salle ?? '', commentaire: c.changement?.commentaire ?? '',
  });

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card card-pad" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
          <label className="field" style={{ minWidth: 200 }}><span className="field-label">{t('changements_cours.jour', 'Jour')}</span>
            <input type="date" className="input" value={date} min={new Date().toISOString().slice(0, 10)} onChange={e => setDate(e.target.value)} style={champ} /></label>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', flex: '1 1 260px' }}>{t('changements_cours.aide', 'Une annulation d’ici 7 jours prévient les parents de la classe. Un remplacement ne les dérange pas.')}</div>
        </div>
        {cours === null ? <div className="empty">{t('emploi_du_temps.chargement')}</div>
          : cours.length === 0 ? <div className="empty">{t('changements_cours.aucun_cours', 'Pas de cours pour cette classe ce jour-là.')}</div>
          : cours.map(c => (
            <div key={c.creneau_id} style={{ borderTop: '1px solid var(--rule)', paddingTop: 10, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <span dir="ltr" style={{ fontWeight: 600, fontSize: 13 }}>{c.heure_debut}–{c.heure_fin}</span>
                <strong style={{ fontSize: 14, textDecoration: c.changement?.type === 'annule' ? 'line-through' : undefined }}>{c.matiere}</strong>
                <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{c.professeur}{c.salle ? ` · ${c.salle}` : ''}</span>
                {c.changement?.type === 'annule' && <span className="badge badge-danger">{t('changements_cours.annule', 'Annulé')}</span>}
                {c.changement?.type === 'remplace' && <span className="badge badge-info">{t('changements_cours.remplace_par', 'Remplacé par {{nom}}', { nom: c.changement.remplacant ?? '—' })}{c.changement.salle ? ` · ${c.changement.salle}` : ''}</span>}
                <div style={{ marginInlineStart: 'auto', display: 'flex', gap: 6 }}>
                  {c.changement?.type !== 'annule' && <Button size="sm" variant="secondary" onClick={() => ouvrir(c, 'annule')}>{t('changements_cours.annuler', 'Annuler le cours')}</Button>}
                  <Button size="sm" variant="secondary" onClick={() => ouvrir(c, 'remplace')}>{t('changements_cours.remplacant', 'Remplaçant')}</Button>
                  {c.changement && <Button size="sm" variant="ghost" onClick={() => void retablir(c.changement!.id)}>{t('changements_cours.retablir', 'Rétablir')}</Button>}
                </div>
              </div>
              {c.changement?.commentaire && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{c.changement.commentaire}</div>}
              {edition?.creneau_id === c.creneau_id && (
                <div style={{ display: 'grid', gap: 8, background: 'var(--paper-2)', padding: 12, borderRadius: 'var(--r-md)' }}>
                  {edition.type === 'remplace' && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: 8 }}>
                      <label className="field"><span className="field-label">{t('changements_cours.remplacant', 'Remplaçant')}</span>
                        <select className="input" value={edition.remplacant_id} onChange={e => setEdition({ ...edition, remplacant_id: e.target.value })} style={champ}>
                          <option value="">—</option>
                          {remplacants.map(r => <option key={r.id} value={r.id}>{r.nom}</option>)}
                        </select></label>
                      <label className="field"><span className="field-label">{t('changements_cours.salle', 'Salle (si elle change)')}</span>
                        <input className="input" maxLength={60} value={edition.salle} onChange={e => setEdition({ ...edition, salle: e.target.value })} style={champ} /></label>
                    </div>
                  )}
                  <label className="field"><span className="field-label">{t('changements_cours.commentaire', 'Mot pour les familles (facultatif)')}</span>
                    <input className="input" maxLength={300} value={edition.commentaire} onChange={e => setEdition({ ...edition, commentaire: e.target.value })} style={champ}
                      placeholder={edition.type === 'annule' ? t('changements_cours.commentaire_ph', 'Ex. : les élèves sortent à 10 h') : ''} /></label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Button size="sm" variant={edition.type === 'annule' ? 'danger' : 'primary'} loading={busy} disabled={edition.type === 'remplace' && !edition.remplacant_id} onClick={() => void enregistrer()}>
                      {edition.type === 'annule' ? t('changements_cours.confirmer_annulation', 'Annuler ce cours le {{jour}}', { jour: jourLong(date) }) : t('changements_cours.enregistrer', 'Enregistrer')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEdition(null)}>{t('common.annuler', 'Annuler')}</Button>
                  </div>
                </div>
              )}
            </div>
          ))}
      </div>

      <div className="card card-pad">
        <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>{t('changements_cours.a_venir', 'Changements à venir pour cette classe')}</h3>
        {aVenir.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>{t('changements_cours.aucun', 'Aucun changement prévu.')}</div> : aVenir.map(c => (
          <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0', borderTop: '1px solid var(--rule)', fontSize: 13 }}>
            <span style={{ minWidth: 170 }}>{jourLong(c.date)}</span>
            <span dir="ltr">{c.heure_debut}</span>
            <strong>{c.matiere}</strong>
            {c.type === 'annule' ? <span className="badge badge-danger">{t('changements_cours.annule', 'Annulé')}</span>
              : <span className="badge badge-info">{t('changements_cours.remplace_par', 'Remplacé par {{nom}}', { nom: c.remplacant ?? '—' })}</span>}
            {c.commentaire && <span style={{ color: 'var(--ink-3)' }}>{c.commentaire}</span>}
            <Button size="sm" variant="ghost" style={{ marginInlineStart: 'auto' }} onClick={() => void retablir(c.id)}>{t('changements_cours.retablir', 'Rétablir')}</Button>
          </div>
        ))}
      </div>
    </div>
  );
}
