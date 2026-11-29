import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '../../lib/api';
import { toast } from '../../store/toastStore';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Segmented } from '../../components/ui/Segmented';

interface Demande {
  id: string; type: 'justification' | 'prevision'; date_debut: string; date_fin: string; motif: string; commentaire: string | null;
  statut: 'en_attente' | 'acceptee' | 'refusee'; motif_refus: string | null; photo: boolean; created_at: string; traite_le: string | null;
  telephone: string;
  eleve: { id: string; prenom_fr: string; nom_fr: string; matricule: string; classes: string[] };
}
type Api = { get: <T>(p: string) => Promise<T>; post: <T>(p: string, b: unknown) => Promise<T> };

// File des justifications d'absence envoyées par les familles (lot B2) : accepter (l'absence passe
// à « justifiée », ou les jours prévus sont saisis d'avance) ou refuser avec un motif.
export function Justifications({ api, onCompteur }: { api: Api; onCompteur: (n: number) => void }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [vue, setVue] = useState<'en_attente' | 'traitees'>('en_attente');
  const [demandes, setDemandes] = useState<Demande[]>([]);
  const [chargement, setChargement] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ url: string; nom: string } | null>(null);
  const [refus, setRefus] = useState<Demande | null>(null);
  const [motifRefus, setMotifRefus] = useState('');

  const charger = () => {
    setChargement(true);
    api.get<Demande[]>(`/api/v1/justifications${vue === 'traitees' ? '?statut=traitees' : ''}`)
      .then(d => { setDemandes(d); if (vue === 'en_attente') onCompteur(d.length); })
      .catch(() => toast.error(t('common.erreur', 'Erreur de chargement')))
      .finally(() => setChargement(false));
  };
  useEffect(charger, [vue]); // eslint-disable-line react-hooks/exhaustive-deps

  const date = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const periode = (d: Demande) => (d.date_debut === d.date_fin ? date(d.date_debut) : `${date(d.date_debut)} → ${date(d.date_fin)}`);

  async function voirPhoto(d: Demande) {
    try {
      const r = await fetch(`${API_BASE}/api/v1/justifications/${d.id}/photo`, { credentials: 'include' });
      if (!r.ok) throw new Error();
      setPhoto({ url: URL.createObjectURL(await r.blob()), nom: `${d.eleve.prenom_fr} ${d.eleve.nom_fr}` });
    } catch { toast.error(t('justif.photo_indisponible', 'Photo indisponible')); }
  }

  async function accepter(d: Demande) {
    setBusy(d.id);
    try {
      const r = await api.post<{ fiches: number }>(`/api/v1/justifications/${d.id}/accepter`, {});
      toast.success(d.type === 'prevision'
        ? t('justif.acceptee_prevision', 'Acceptée : {{n}} journée(s) saisie(s) comme absence justifiée.', { n: r.fiches })
        : t('justif.acceptee', 'Acceptée : l’absence est justifiée.'));
      charger();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  async function refuser() {
    if (!refus) return;
    setBusy(refus.id);
    try {
      await api.post(`/api/v1/justifications/${refus.id}/refuser`, { motif_refus: motifRefus });
      toast.success(t('justif.refusee', 'Demande refusée : la famille voit votre motif.'));
      setRefus(null); setMotifRefus('');
      charger();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  const VARIANTE = { en_attente: 'badge-warning', acceptee: 'badge-success', refusee: 'badge-danger' } as const;

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Segmented variant="outline" ariaLabel={t('justif.vue', 'Vue')} value={vue} onChange={v => setVue(v as typeof vue)}
        options={[{ value: 'en_attente', label: t('justif.a_traiter', 'À traiter') }, { value: 'traitees', label: t('justif.traitees', 'Traitées') }]} />

      {chargement ? <div className="empty">{t('common.chargement', 'Chargement…')}</div>
        : demandes.length === 0 ? <div className="card card-pad empty">{vue === 'en_attente' ? t('justif.rien_a_traiter', 'Aucune demande à traiter.') : t('justif.aucune_traitee', 'Aucune demande traitée.')}</div>
        : demandes.map(d => (
          <div key={d.id} className="card card-pad" style={{ display: 'grid', gap: 6 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 14 }}>{d.eleve.prenom_fr} {d.eleve.nom_fr}</strong>
              <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{d.eleve.matricule}{d.eleve.classes.length ? ` · ${d.eleve.classes.join(', ')}` : ''}</span>
              <span className={`badge ${d.type === 'prevision' ? 'badge-info' : 'badge-neutral'}`}>{d.type === 'prevision' ? t('justif.type_prevision_court', 'Absence prévue') : t('justif.type_justification_court', 'Justification')}</span>
              {vue === 'traitees' && <span className={`badge ${VARIANTE[d.statut]}`}>{t(`justif.statut.${d.statut}`)}</span>}
            </div>
            <div style={{ fontSize: 13 }}>
              <strong>{periode(d)}</strong> · {t(`justif.motifs.${d.motif}`)}
              {d.commentaire && <span style={{ color: 'var(--ink-3)' }}> — « {d.commentaire} »</span>}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-4)' }} dir="auto">
              {t('justif.envoyee_par', 'Envoyée le {{date}} par le {{tel}}', { date: new Date(d.created_at).toLocaleDateString(locale, { day: 'numeric', month: 'short' }), tel: d.telephone })}
            </div>
            {d.statut === 'refusee' && d.motif_refus && <div style={{ fontSize: 12, color: 'var(--danger-text)' }}>{t('justif.motif_refus', 'Motif :')} {d.motif_refus}</div>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              {d.photo && <Button variant="ghost" size="sm" onClick={() => void voirPhoto(d)}>{t('justif.voir_photo', 'Voir la photo')}</Button>}
              {d.statut === 'en_attente' && <>
                <Button size="sm" onClick={() => void accepter(d)} loading={busy === d.id}>{t('justif.accepter', 'Accepter')}</Button>
                <Button size="sm" variant="secondary" onClick={() => { setRefus(d); setMotifRefus(''); }}>{t('justif.refuser', 'Refuser')}</Button>
              </>}
            </div>
          </div>
        ))}

      <Modal isOpen={refus !== null} onClose={() => setRefus(null)} title={t('justif.refuser_titre', 'Refuser la demande')} size="sm">
        <label className="field">
          <span className="field-label">{t('justif.motif_refus_label', 'Motif du refus (la famille le verra)')}</span>
          <textarea className="input" rows={3} maxLength={500} value={motifRefus} onChange={e => setMotifRefus(e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8, width: '100%', boxSizing: 'border-box' }} />
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <Button variant="secondary" onClick={() => setRefus(null)}>{t('actions.annuler', 'Annuler')}</Button>
          <Button onClick={() => void refuser()} disabled={!motifRefus.trim()} loading={busy === refus?.id}>{t('justif.refuser', 'Refuser')}</Button>
        </div>
      </Modal>

      <Modal isOpen={photo !== null} onClose={() => { if (photo) URL.revokeObjectURL(photo.url); setPhoto(null); }} title={photo?.nom ?? ''}>
        {photo && <img src={photo.url} alt="" style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', display: 'block', margin: '0 auto' }} />}
      </Modal>
    </div>
  );
}
