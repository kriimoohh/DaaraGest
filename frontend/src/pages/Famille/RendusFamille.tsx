import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui/Modal';
import { clientFamille, NonConnecteError, type ClientEspace } from './api';
import { compresserPhoto } from './JustificationsFamille';
import { confirmer } from '../../store/confirmStore';
import type { PortailData } from '../PortailParent';

// Devoirs rendus en photo (lot E) : « Rendre en photo » sur chaque devoir de l'onglet Devoirs,
// puis le commentaire du professeur. Le rendu appartient à l'enfant (tous ses parents le voient).

interface Rendu { id: string; devoir_id: string; commentaire_famille: string | null; commentaire_prof: string | null; commente_le: string | null; depose_le: string; photos: number }
type Devoir = PortailData['devoirs'][number];

const PHOTOS_MAX = 3;
const JOURS_APRES = 7;

const ouvert = (d: Devoir) => {
  const auj = new Date().toISOString().slice(0, 10);
  const limite = new Date(new Date(`${d.pour_le.slice(0, 10)}T00:00:00Z`).getTime() + JOURS_APRES * 86_400_000).toISOString().slice(0, 10);
  return d.donne_le.slice(0, 10) <= auj && auj <= limite;
};

export function useRendusFamille(eleveId: string | null, onDeconnecte: () => void, client?: ClientEspace) {
  const api = client ?? clientFamille(eleveId);
  const { t } = useTranslation();
  const [rendus, setRendus] = useState<Rendu[]>([]);
  const [devoir, setDevoir] = useState<Devoir | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [apercus, setApercus] = useState<string[]>([]); // photos déjà déposées (URL locales)
  const [commentaire, setCommentaire] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const gerer = (e: unknown) => { if (e instanceof NonConnecteError) onDeconnecte(); else setErreur((e as Error).message); };
  const charger = useCallback(() => {
    if (!eleveId) return;
    api.appel<Rendu[]>(`${api.prefixe}/rendus`).then(setRendus).catch(e => { if (e instanceof NonConnecteError) onDeconnecte(); });
  }, [eleveId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setRendus([]); charger(); }, [charger]);

  const renduDe = (d: Devoir) => rendus.find(r => r.devoir_id === d.id);

  async function ouvrir(d: Devoir) {
    setDevoir(d); setPhotos([]); setErreur(null);
    const r = renduDe(d);
    setCommentaire(r?.commentaire_famille ?? '');
    apercus.forEach(u => URL.revokeObjectURL(u));
    setApercus([]);
    if (r && eleveId) {
      try {
        const blobs = await Promise.all(Array.from({ length: r.photos }, (_, i) => api.fichier(`${api.prefixe}/devoirs/${d.id}/rendu/photos/${i}`)));
        setApercus(blobs.map(b => URL.createObjectURL(b)));
      } catch (e) { gerer(e); }
    }
  }
  const fermer = () => { apercus.forEach(u => URL.revokeObjectURL(u)); setApercus([]); setDevoir(null); };

  async function ajouterPhotos(fichiers: FileList | null) {
    if (!fichiers) return;
    setErreur(null);
    try {
      const nouvelles = await Promise.all([...fichiers].slice(0, PHOTOS_MAX - photos.length).map(compresserPhoto));
      setPhotos(p => [...p, ...nouvelles].slice(0, PHOTOS_MAX));
    } catch { setErreur(t('justifications.photo_trop_lourde', 'Photo trop lourde. Essayez une photo plus petite.')); }
  }

  async function envoyer() {
    if (!devoir || !eleveId) return;
    setEnvoi(true); setErreur(null);
    try {
      await api.appel(`${api.prefixe}/devoirs/${devoir.id}/rendu`, { method: 'PUT', body: JSON.stringify({ photos, commentaire: commentaire || undefined }) });
      fermer(); charger();
    } catch (e) { gerer(e); } finally { setEnvoi(false); }
  }

  async function retirer() {
    if (!devoir || !eleveId || !(await confirmer({ message: t('rendus.confirmer_retrait', 'Retirer ce devoir rendu ?'), danger: true }))) return;
    try { await api.appel(`${api.prefixe}/devoirs/${devoir.id}/rendu`, { method: 'DELETE' }); fermer(); charger(); } catch (e) { gerer(e); }
  }

  // Sous chaque devoir de l'onglet Devoirs.
  const action = (d: Devoir): ReactNode => {
    const r = renduDe(d);
    if (r?.commentaire_prof) {
      return (
        <div style={{ width: '100%', fontSize: 13, background: 'var(--success-soft, #e7f3ea)', borderRadius: 'var(--r-md)', padding: '6px 10px' }}>
          <strong>✓ {t('rendus.corrige', 'Corrigé')}</strong> — {r.commentaire_prof}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void ouvrir(d)} style={{ marginInlineStart: 6 }}>{t('rendus.voir', 'Voir')}</button>
        </div>
      );
    }
    if (r) return <button type="button" className="btn btn-ghost btn-sm" onClick={() => void ouvrir(d)}>✓ {t('rendus.rendu', 'Rendu')} · {t('rendus.modifier', 'modifier')}</button>;
    if (!ouvert(d)) return null;
    return <button type="button" className="btn btn-secondary btn-sm" onClick={() => void ouvrir(d)}>📷 {t('rendus.rendre', 'Rendre en photo')}</button>;
  };

  const r = devoir ? renduDe(devoir) : undefined;
  const fige = !!r?.commentaire_prof;
  const modale = (
    <Modal isOpen={!!devoir} onClose={fermer} title={t('rendus.titre', 'Devoir rendu')} size="sm">
      {devoir && (
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>{devoir.matiere.nom_fr} — {devoir.consigne}</div>
          {apercus.length > 0 && (
            <div>
              <div style={{ fontSize: 12, color: 'var(--ink-4)', marginBottom: 4 }}>{t('rendus.deposees', 'Photos déposées')}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{apercus.map((u, i) => <img key={i} src={u} alt="" style={{ width: 90, height: 90, objectFit: 'cover', borderRadius: 'var(--r-md)' }} />)}</div>
            </div>
          )}
          {r?.commentaire_prof && <div style={{ fontSize: 13, background: 'var(--paper-2)', padding: 8, borderRadius: 'var(--r-md)' }}><strong>{t('rendus.commentaire_prof', 'Le professeur :')}</strong> {r.commentaire_prof}</div>}
          {!fige && (<>
            <label className="field">
              <span className="field-label">{r ? t('rendus.remplacer', 'Remplacer par de nouvelles photos (3 au plus)') : t('rendus.photos', 'Photos du devoir (3 au plus)')}</span>
              <input type="file" accept="image/*" capture="environment" multiple disabled={photos.length >= PHOTOS_MAX} onChange={e => void ajouterPhotos(e.target.files)} />
            </label>
            {photos.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {photos.map((p, i) => (
                  <div key={i} style={{ position: 'relative' }}>
                    <img src={p} alt="" style={{ width: 90, height: 90, objectFit: 'cover', borderRadius: 'var(--r-md)' }} />
                    <button type="button" aria-label={t('rendus.enlever', 'Enlever')} onClick={() => setPhotos(ps => ps.filter((_, j) => j !== i))}
                      style={{ position: 'absolute', top: 2, insetInlineEnd: 2, border: 'none', borderRadius: 10, width: 20, height: 20, background: 'rgba(0,0,0,.6)', color: '#fff', cursor: 'pointer' }}>×</button>
                  </div>
                ))}
              </div>
            )}
            <label className="field"><span className="field-label">{t('rendus.mot', 'Un mot pour le professeur (facultatif)')}</span>
              <input className="input" maxLength={300} value={commentaire} onChange={e => setCommentaire(e.target.value)} style={{ width: '100%', boxSizing: 'border-box' }} /></label>
          </>)}
          {erreur && <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            {r && !fige ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void retirer()}>{t('rendus.retirer', 'Retirer')}</button> : <span />}
            {!fige && <button type="button" className="btn btn-primary btn-sm" disabled={envoi || photos.length === 0} onClick={() => void envoyer()}>{envoi ? t('famille.envoi', 'Envoi…') : t('rendus.envoyer', 'Envoyer au professeur')}</button>}
          </div>
        </div>
      )}
    </Modal>
  );

  return { action, modale };
}
