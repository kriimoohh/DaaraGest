import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui/Modal';
import { appelFamille, NonConnecteError } from './api';
import type { PortailData } from '../PortailParent';

// Justification d'absence (lot B2) : « Justifier » une absence relevée, « Prévenir d'une absence »
// à venir, et suivi des demandes. La vie scolaire accepte ou refuse ; la décision s'affiche ici.

export interface Demande {
  id: string; type: 'justification' | 'prevision'; absence_id: string | null; date_debut: string; date_fin: string;
  motif: string; commentaire: string | null; statut: 'en_attente' | 'acceptee' | 'refusee'; motif_refus: string | null; photo: boolean; created_at: string;
}
type Absence = PortailData['absences'][number];

const MOTIFS = ['maladie', 'famille', 'transport', 'autre'] as const;
const JOURS_RETRO = 30;
const PHOTO_MAX = 600 * 1024;

// Réduit la photo sur le téléphone (1600 px, JPEG) pour rester sous 600 Ko.
export async function compresserPhoto(fichier: File): Promise<string> {
  const image = await createImageBitmap(fichier);
  const echelle = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * echelle), height: Math.round(image.height * echelle) });
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const qualite of [0.8, 0.65, 0.5, 0.35]) {
    const url = canvas.toDataURL('image/jpeg', qualite);
    if ((url.length - url.indexOf(',') - 1) * 0.75 <= PHOTO_MAX) return url;
  }
  throw new Error('photo_trop_lourde');
}

function justifiable(a: Absence): boolean {
  if (a.justifiee || (a.statut !== 'absent' && a.statut !== 'retard')) return false;
  const ecart = (Date.now() - new Date(a.date).getTime()) / 86_400_000;
  return ecart >= -1 && ecart <= JOURS_RETRO + 1;
}

export function useJustificationsFamille(eleveId: string | null, onDeconnecte: () => void) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [demandes, setDemandes] = useState<Demande[]>([]);
  const [formulaire, setFormulaire] = useState<null | { type: 'justification'; absence: Absence } | { type: 'prevision' }>(null);
  const [motif, setMotif] = useState<(typeof MOTIFS)[number]>('maladie');
  const [commentaire, setCommentaire] = useState('');
  const [debut, setDebut] = useState('');
  const [fin, setFin] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(() => {
    if (!eleveId) return;
    appelFamille<Demande[]>(`/enfants/${eleveId}/justifications`).then(setDemandes)
      .catch(e => { if (e instanceof NonConnecteError) onDeconnecte(); });
  }, [eleveId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDemandes([]); charger(); }, [charger]);

  const ouvrir = (f: NonNullable<typeof formulaire>) => {
    setFormulaire(f); setMotif('maladie'); setCommentaire(''); setPhoto(null); setErreur(null);
    const demain = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    setDebut(demain); setFin(demain);
  };

  async function choisirPhoto(fichier: File | undefined) {
    setErreur(null);
    if (!fichier) { setPhoto(null); return; }
    try { setPhoto(await compresserPhoto(fichier)); } catch { setErreur(t('justif.photo_trop_lourde', 'Photo trop lourde : prenez-la de plus près ou en plus petit.')); }
  }

  async function envoyer() {
    if (!eleveId || !formulaire) return;
    setEnvoi(true); setErreur(null);
    try {
      const corps = formulaire.type === 'justification'
        ? { type: 'justification', absence_id: formulaire.absence.id }
        : { type: 'prevision', date_debut: debut, date_fin: fin || debut };
      await appelFamille(`/enfants/${eleveId}/justifications`, { method: 'POST', body: JSON.stringify({ ...corps, motif, commentaire: commentaire.trim() || undefined, photo: photo ?? undefined }) });
      setFormulaire(null);
      charger();
    } catch (e) {
      if (e instanceof NonConnecteError) onDeconnecte(); else setErreur((e as Error).message);
    } finally { setEnvoi(false); }
  }

  const date = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const periode = (d: Demande) => (d.date_debut === d.date_fin ? date(d.date_debut) : `${date(d.date_debut)} → ${date(d.date_fin)}`);
  const enAttente = new Set(demandes.filter(d => d.statut === 'en_attente' && d.absence_id).map(d => d.absence_id));
  const VARIANTE = { en_attente: 'badge-warning', acceptee: 'badge-success', refusee: 'badge-danger' } as const;

  // Bouton à droite de chaque absence de l'onglet Absences.
  const actionAbsence = (a: Absence): ReactNode => {
    if (enAttente.has(a.id)) return <span className="badge badge-warning">{t('justif.statut.en_attente', 'Justification en attente')}</span>;
    if (!justifiable(a)) return null;
    return <button type="button" className="btn btn-secondary btn-sm" onClick={() => ouvrir({ type: 'justification', absence: a })}>{t('justif.justifier', 'Justifier')}</button>;
  };

  const enTete: ReactNode = (
    <div className="card card-pad" style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--ink-3)', flex: '1 1 220px' }}>{t('justif.aide', 'Justifiez une absence relevée par l’école, ou prévenez-la d’une absence à venir. La vie scolaire valide votre demande.')}</div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => ouvrir({ type: 'prevision' })}>{t('justif.prevenir', 'Prévenir d’une absence')}</button>
      </div>
      {demandes.length > 0 && (
        <div style={{ display: 'grid', gap: 6 }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-4)' }}>{t('justif.mes_demandes', 'Demandes envoyées')}</div>
          {demandes.slice(0, 10).map(d => (
            <div key={d.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, borderTop: '1px solid var(--rule)', paddingTop: 6 }}>
              <span style={{ fontWeight: 600 }}>{periode(d)}</span>
              <span style={{ color: 'var(--ink-3)' }}>{d.type === 'prevision' ? t('justif.type_prevision', 'absence prévue') : t('justif.type_justification', 'justification')} · {t(`justif.motifs.${d.motif}`)}</span>
              <span className={`badge ${VARIANTE[d.statut]}`}>{t(`justif.statut.${d.statut}`)}</span>
              {d.statut === 'refusee' && d.motif_refus && <span style={{ width: '100%', color: 'var(--danger-text)', fontSize: 12 }}>{t('justif.motif_refus', 'Motif :')} {d.motif_refus}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const modale: ReactNode = (
    <Modal isOpen={formulaire !== null} onClose={() => setFormulaire(null)} size="sm"
      title={formulaire?.type === 'prevision' ? t('justif.prevenir', 'Prévenir d’une absence') : t('justif.titre_justifier', 'Justifier l’absence')}>
      {formulaire?.type === 'justification' && (
        <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 12 }}>
          {formulaire.absence.statut === 'retard' ? t('justif.retard_du', 'Retard du {{date}}', { date: date(formulaire.absence.date.slice(0, 10)) }) : t('justif.absence_du', 'Absence du {{date}}', { date: date(formulaire.absence.date.slice(0, 10)) })}
        </p>
      )}
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr)' }}>
        {formulaire?.type === 'prevision' && (
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
            <label className="field"><span className="field-label">{t('justif.du', 'Du')}</span>
              <input className="input" type="date" style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }} value={debut} onChange={e => { setDebut(e.target.value); if (!fin || fin < e.target.value) setFin(e.target.value); }} /></label>
            <label className="field"><span className="field-label">{t('justif.au', 'Au')}</span>
              <input className="input" type="date" style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }} value={fin} min={debut} onChange={e => setFin(e.target.value)} /></label>
          </div>
        )}
        <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
          <legend className="field-label" style={{ marginBottom: 4 }}>{t('justif.motif', 'Motif')}</legend>
          {MOTIFS.map(m => (
            <label key={m} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
              <input type="radio" name="motif" checked={motif === m} onChange={() => setMotif(m)} /> {t(`justif.motifs.${m}`)}
            </label>
          ))}
        </fieldset>
        <label className="field"><span className="field-label">{t('justif.commentaire', 'Commentaire (facultatif)')}</span>
          <textarea className="input" rows={2} maxLength={500} value={commentaire} onChange={e => setCommentaire(e.target.value)} style={{ resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8, width: '100%', boxSizing: 'border-box' }} /></label>
        <label className="field"><span className="field-label">{t('justif.photo', 'Photo du certificat ou du mot (facultatif)')}</span>
          <input type="file" accept="image/*" capture="environment" onChange={e => void choisirPhoto(e.target.files?.[0])} style={{ maxWidth: '100%', minWidth: 0 }} /></label>
        {photo && <img src={photo} alt="" style={{ maxHeight: 120, maxWidth: '100%', objectFit: 'contain', borderRadius: 'var(--r-md)', border: '1px solid var(--rule)' }} />}
        {erreur && <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={() => setFormulaire(null)}>{t('actions.annuler', 'Annuler')}</button>
          <button type="button" className="btn btn-primary" onClick={() => void envoyer()} disabled={envoi || (formulaire?.type === 'prevision' && !debut)}>
            {envoi ? t('famille.envoi', 'Envoi…') : t('justif.envoyer', 'Envoyer')}
          </button>
        </div>
      </div>
    </Modal>
  );

  return { enTete, actionAbsence, modale };
}
