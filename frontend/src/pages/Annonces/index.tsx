import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/toastStore';
import { PageHeader } from '../../components/ui/PageHeader';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { OngletsFamilles } from '../../components/layout/OngletsFamilles';

interface Sondage { question: string; choix: string[]; multiple: boolean }
interface Annonce {
  id: string; titre: string; texte: string; cible: 'ecole' | 'niveau' | 'classe'; cible_id: string | null; publiee_le: string; auteur: string | null;
  sondage: Sondage | null; familles: number; lectures: number; reponses: number; resultats: number[] | null;
}
interface Detail { id: string; titre: string; familles: { telephone: string; lu_le: string | null; choix: number[] | null }[] }
interface Option { id: string; nom_fr?: string; libelle?: string }

const champ: React.CSSProperties = { width: '100%', boxSizing: 'border-box' };

// Annonces aux familles (et sondages) : la direction et la vie scolaire publient partout, un
// professeur pour ses classes. Accusés de lecture et résultats visibles ici.
export function AnnoncesPage() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const estProf = useAuthStore(s => s.user?.role === 'professeur');
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [annonces, setAnnonces] = useState<Annonce[]>([]);
  const [classes, setClasses] = useState<Option[]>([]);
  const [niveaux, setNiveaux] = useState<Option[]>([]);
  const [form, setForm] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [aSupprimer, setASupprimer] = useState<Annonce | null>(null);

  const charger = () => api.get<Annonce[]>('/api/v1/annonces').then(setAnnonces).catch(() => toast.error(t('common.erreur', 'Erreur de chargement')));
  useEffect(() => {
    void charger();
    api.get<Option[]>('/api/v1/classes').then(c => setClasses([...c].sort((a, b) => (a.nom_fr ?? '').localeCompare(b.nom_fr ?? '')))).catch(() => undefined);
    if (!estProf) api.get<Option[]>('/api/v1/niveaux').then(setNiveaux).catch(() => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const nomCible = (a: Annonce) => a.cible === 'ecole' ? t('annonces.toute_ecole', 'Toute l’école')
    : a.cible === 'classe' ? classes.find(c => c.id === a.cible_id)?.nom_fr ?? t('annonces.une_classe', 'Une classe')
    : niveaux.find(n => n.id === a.cible_id)?.libelle ?? t('annonces.un_niveau', 'Un niveau');

  async function supprimer() {
    if (!aSupprimer) return;
    try { await api.delete(`/api/v1/annonces/${aSupprimer.id}`); toast.success(t('annonces.supprimee', 'Annonce retirée des espaces famille.')); setASupprimer(null); void charger(); }
    catch (err) { toast.error((err as Error).message); }
  }

  return (
    <>
      <OngletsFamilles />
      <PageHeader eyebrow={t('nav.groupe_familles')} title={t('annonces.titre', 'Annonces aux familles')}
        subtitle={estProf ? t('annonces.sous_titre_prof', 'Publiez une annonce (et un sondage) pour les familles de vos classes.') : t('annonces.sous_titre', 'Publiez une annonce (et un sondage) pour toute l’école, un niveau ou une classe. Les parents la reçoivent en notification.')}
        action={<Button onClick={() => setForm(true)}>{t('annonces.nouvelle', 'Nouvelle annonce')}</Button>} />

      {annonces.length === 0 ? <div className="card card-pad empty">{t('annonces.vide', 'Aucune annonce publiée.')}</div> : (
        <div style={{ display: 'grid', gap: 12 }}>
          {annonces.map(a => (
            <div key={a.id} className="card card-pad" style={{ display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 15 }}>{a.titre}</strong>
                <span className="badge badge-neutral">{nomCible(a)}</span>
                {a.sondage && <span className="badge badge-info">{t('annonces.sondage', 'Sondage')}</span>}
                <span style={{ fontSize: 12, color: 'var(--ink-4)', marginInlineStart: 'auto' }}>
                  {new Date(a.publiee_le).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}{a.auteur ? ` · ${a.auteur}` : ''}
                </span>
              </div>
              <div style={{ fontSize: 13, color: 'var(--ink-2)', whiteSpace: 'pre-wrap' }}>{a.texte}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                {t('annonces.lue_par', 'Lue par {{n}} famille(s) sur {{total}}', { n: a.lectures, total: a.familles })}
                {a.sondage && ` · ${t('annonces.reponses', '{{n}} réponse(s)', { n: a.reponses })}`}
              </div>
              {a.sondage && a.resultats && (
                <div style={{ display: 'grid', gap: 4, marginTop: 4 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{a.sondage.question}</div>
                  {a.sondage.choix.map((c, i) => {
                    const total = Math.max(1, a.reponses);
                    const pct = Math.round(((a.resultats![i] ?? 0) / total) * 100);
                    return (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(80px, 160px) 1fr 70px', gap: 8, alignItems: 'center', fontSize: 12 }}>
                        <span>{c}</span>
                        <div style={{ height: 8, background: 'var(--paper-3)', borderRadius: 4 }}><div style={{ width: `${pct}%`, height: 8, background: 'var(--terra)', borderRadius: 4 }} /></div>
                        <span style={{ textAlign: 'end' }}>{a.resultats![i] ?? 0} · {pct} %</span>
                      </div>
                    );
                  })}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <Button size="sm" variant="ghost" onClick={() => api.get<Detail>(`/api/v1/annonces/${a.id}`).then(setDetail).catch(e => toast.error((e as Error).message))}>{t('annonces.detail', 'Qui a lu ?')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setASupprimer(a)}>{t('annonces.retirer', 'Retirer')}</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <NouvelleAnnonce isOpen={form} onClose={() => setForm(false)} classes={classes} niveaux={niveaux} estProf={estProf} onPubliee={() => { setForm(false); void charger(); }} />

      <Modal isOpen={detail !== null} onClose={() => setDetail(null)} title={detail?.titre ?? ''} size="sm">
        {detail && (
          <div className="tbl-wrap" style={{ maxHeight: 400, overflow: 'auto' }}>
            <table className="tbl tbl-compact">
              <thead><tr><th>{t('acces_familles.numero', 'Numéro')}</th><th>{t('annonces.lecture', 'Lecture')}</th></tr></thead>
              <tbody>
                {detail.familles.map(f => (
                  <tr key={f.telephone}>
                    <td className="mono" dir="ltr">{f.telephone}</td>
                    <td>{f.lu_le ? `✓ ${new Date(f.lu_le).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      <ConfirmModal isOpen={aSupprimer !== null} onClose={() => setASupprimer(null)} onConfirm={() => void supprimer()}
        title={t('annonces.retirer_titre', 'Retirer l’annonce ?')}
        message={t('annonces.retirer_msg', 'Elle disparaît des espaces famille. Les lectures et les réponses au sondage sont effacées.')}
        confirmLabel={t('annonces.retirer', 'Retirer')} />
    </>
  );
}

function NouvelleAnnonce({ isOpen, onClose, classes, niveaux, estProf, onPubliee }: { isOpen: boolean; onClose: () => void; classes: Option[]; niveaux: Option[]; estProf: boolean; onPubliee: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [titre, setTitre] = useState('');
  const [texte, setTexte] = useState('');
  // Aucune cible par défaut pour la vie scolaire : « Toute l'école » préchoisi faisait notifier
  // toutes les familles quand on oubliait de choisir la classe (rapport de test du 30/11).
  const [cible, setCible] = useState<'' | 'ecole' | 'niveau' | 'classe'>(estProf ? 'classe' : '');
  const [cibleId, setCibleId] = useState('');
  const [avecSondage, setAvecSondage] = useState(false);
  const [question, setQuestion] = useState('');
  const [choix, setChoix] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [busy, setBusy] = useState(false);

  async function publier() {
    setBusy(true);
    try {
      await api.post('/api/v1/annonces', {
        titre, texte, cible, ...(cible !== 'ecole' ? { cible_id: cibleId } : {}),
        ...(avecSondage ? { sondage: { question, choix: choix.map(c => c.trim()).filter(Boolean), multiple } } : {}),
      });
      toast.success(t('annonces.publiee', 'Annonce publiée : les familles concernées sont notifiées.'));
      setTitre(''); setTexte(''); setCible(estProf ? 'classe' : ''); setCibleId(''); setAvecSondage(false); setQuestion(''); setChoix(['', '']);
      onPubliee();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  }

  const sondageOk = !avecSondage || (question.trim() && choix.filter(c => c.trim()).length >= 2);
  const pret = titre.trim() && texte.trim() && cible && (cible === 'ecole' || cibleId) && sondageOk;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('annonces.nouvelle', 'Nouvelle annonce')}>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <label className="field"><span className="field-label">{t('annonces.titre_champ', 'Titre')}</span>
          <input className="input" maxLength={150} value={titre} onChange={e => setTitre(e.target.value)} style={champ} /></label>
        <label className="field"><span className="field-label">{t('annonces.texte', 'Texte')}</span>
          <textarea className="input" rows={4} maxLength={4000} value={texte} onChange={e => setTexte(e.target.value)} style={{ ...champ, resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8 }} /></label>
        <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
          <label className="field"><span className="field-label">{t('annonces.pour', 'Pour')}</span>
            <select className="select" value={cible} onChange={e => { setCible(e.target.value as typeof cible); setCibleId(''); }} disabled={estProf} style={champ}>
              {!estProf && <option value="" disabled>{t('annonces.choisir_cible', '— Choisir —')}</option>}
              {!estProf && <option value="ecole">{t('annonces.toute_ecole', 'Toute l’école')}</option>}
              {!estProf && <option value="niveau">{t('annonces.un_niveau', 'Un niveau')}</option>}
              <option value="classe">{t('annonces.une_classe', 'Une classe')}</option>
            </select></label>
          {(cible === 'classe' || cible === 'niveau') && (
            <label className="field"><span className="field-label">{cible === 'classe' ? t('annonces.classe', 'Classe') : t('annonces.niveau', 'Niveau')}</span>
              <select className="select" value={cibleId} onChange={e => setCibleId(e.target.value)} style={champ}>
                <option value="">—</option>
                {(cible === 'classe' ? classes : niveaux).map(o => <option key={o.id} value={o.id}>{o.nom_fr ?? o.libelle}</option>)}
              </select></label>
          )}
        </div>
        {cible === 'ecole' && (
          <div role="note" style={{ fontSize: 12.5, color: 'var(--warning-text, #8a5a00)', background: 'var(--warning-soft, #fff4df)', borderRadius: 'var(--r-md)', padding: '6px 10px' }}>
            {t('annonces.toute_ecole_avert', 'Toutes les familles de l’école recevront cette annonce et une notification.')}
          </div>
        )}
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" checked={avecSondage} onChange={e => setAvecSondage(e.target.checked)} /> {t('annonces.ajouter_sondage', 'Ajouter un sondage')}
        </label>
        {avecSondage && (
          <div style={{ display: 'grid', gap: 8, padding: 12, background: 'var(--paper-2)', borderRadius: 'var(--r-md)' }}>
            <input className="input" placeholder={t('annonces.question', 'Question')} maxLength={300} value={question} onChange={e => setQuestion(e.target.value)} style={champ} />
            {choix.map((c, i) => (
              <input key={i} className="input" placeholder={t('annonces.choix_n', 'Choix {{n}}', { n: i + 1 })} maxLength={120} value={c}
                onChange={e => setChoix(cs => cs.map((x, j) => (j === i ? e.target.value : x)))} style={champ} />
            ))}
            {choix.length < 10 && <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => setChoix(cs => [...cs, ''])}>+ {t('annonces.ajouter_choix', 'Ajouter un choix')}</button>}
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={multiple} onChange={e => setMultiple(e.target.checked)} /> {t('annonces.multiple', 'Plusieurs réponses possibles')}
            </label>
            <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{t('annonces.sondage_aide', 'Une réponse par parent, définitive. Seule l’école voit les résultats.')}</div>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="secondary" onClick={onClose}>{t('actions.annuler', 'Annuler')}</Button>
          <Button onClick={() => void publier()} loading={busy} disabled={!pret}>{t('annonces.publier', 'Publier')}</Button>
        </div>
      </div>
    </Modal>
  );
}
