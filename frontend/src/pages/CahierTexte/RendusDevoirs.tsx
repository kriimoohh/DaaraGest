import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { API_BASE } from '../../lib/api';
import { toast } from '../../store/toastStore';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

interface DevoirRendus { id: string; consigne: string; type: string; donne_le: string; pour_le: string; classe: string; matiere: string; rendus: number; a_voir: number }
interface Rendu {
  id: string; eleve: { id: string; prenom_fr: string; nom_fr: string; matricule: string };
  commentaire_famille: string | null; commentaire_prof: string | null; commente_le: string | null; depose_le: string; photos: number[]; depose_par?: 'eleve' | 'famille';
}
interface Detail { devoir: { id: string; consigne: string; pour_le: string; classe: string; matiere: string }; rendus: Rendu[] }

// Photo protégée (cookie de session) : chargée en blob puis affichée.
function PhotoRendu({ renduId, ordre, onAgrandir }: { renduId: string; ordre: number; onAgrandir: (url: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let lien: string | null = null;
    fetch(`${API_BASE}/api/v1/rendus-devoirs/${renduId}/photos/${ordre}`, { credentials: 'include' })
      .then(r => (r.ok ? r.blob() : null)).then(b => { if (b) { lien = URL.createObjectURL(b); setUrl(lien); } }).catch(() => undefined);
    return () => { if (lien) URL.revokeObjectURL(lien); };
  }, [renduId, ordre]);
  if (!url) return <div style={{ width: 110, height: 110, borderRadius: 'var(--r-md)', background: 'var(--paper-2)' }} />;
  return (
    <button type="button" onClick={() => onAgrandir(url)} style={{ border: 'none', padding: 0, background: 'none', cursor: 'zoom-in' }}>
      <img src={url} alt="" style={{ width: 110, height: 110, objectFit: 'cover', borderRadius: 'var(--r-md)', display: 'block' }} />
    </button>
  );
}

// Onglet « Devoirs rendus » du cahier de texte (lot E) : les photos déposées par les familles,
// à voir et à commenter. Le professeur voit ses devoirs (et ceux de ses classes × matières) ;
// la direction voit tout.
export function RendusDevoirs({ onAVoir }: { onAVoir?: (n: number) => void }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : 'fr-FR';
  const [liste, setListe] = useState<DevoirRendus[] | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [brouillons, setBrouillons] = useState<Record<string, string>>({});
  const [envoi, setEnvoi] = useState<string | null>(null);
  const [grande, setGrande] = useState<string | null>(null);

  const jour = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

  const charger = async () => {
    try {
      const l = await api.get<DevoirRendus[]>('/api/v1/rendus-devoirs');
      setListe(l ?? []);
      onAVoir?.((l ?? []).reduce((s, d) => s + d.a_voir, 0));
    } catch (err) { toast.error((err as Error).message); }
  };
  useEffect(() => { void charger(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function ouvrir(id: string) {
    try {
      const d = await api.get<Detail>(`/api/v1/rendus-devoirs/devoirs/${id}`);
      setDetail(d);
      setBrouillons(Object.fromEntries(d.rendus.map(r => [r.id, r.commentaire_prof ?? ''])));
    } catch (err) { toast.error((err as Error).message); }
  }

  async function commenter(r: Rendu) {
    const texte = brouillons[r.id]?.trim();
    if (!texte || !detail) return;
    setEnvoi(r.id);
    try {
      await api.post(`/api/v1/rendus-devoirs/${r.id}/commentaire`, { commentaire: texte });
      toast.success(t('rendus.commentaire_envoye', 'Commentaire envoyé à la famille.'));
      await ouvrir(detail.devoir.id); await charger();
    } catch (err) { toast.error((err as Error).message); } finally { setEnvoi(null); }
  }

  if (liste === null) return <div className="card empty">{t('cahier.chargement', 'Chargement…')}</div>;

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {!detail ? (
        liste.length === 0 ? <div className="card empty">{t('rendus.aucun_ecole', 'Aucun devoir rendu pour l’instant. Les familles déposent les photos depuis leur espace.')}</div> : (
          <div className="card" style={{ overflow: 'hidden' }}>
            {liste.map(d => (
              <button key={d.id} type="button" onClick={() => void ouvrir(d.id)}
                style={{ display: 'flex', gap: 10, alignItems: 'center', width: '100%', textAlign: 'start', padding: '12px 16px', border: 'none', borderBottom: '1px solid var(--rule)', background: 'transparent', cursor: 'pointer', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--ink-4)', minWidth: 90 }}>{t('rendus.pour_le', 'pour le')} {jour(d.pour_le)}</span>
                <strong style={{ fontSize: 13 }}>{d.classe} · {d.matiere}</strong>
                <span style={{ fontSize: 13, color: 'var(--ink-3)', flex: 1, minWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.consigne}</span>
                <span className="badge badge-neutral">{t('rendus.n_rendus', '{{n}} rendu(s)', { n: d.rendus })}</span>
                {d.a_voir > 0 && <span className="badge badge-accent">{t('rendus.n_a_voir', '{{n}} à voir', { n: d.a_voir })}</span>}
              </button>
            ))}
          </div>
        )
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button size="sm" variant="ghost" onClick={() => setDetail(null)}>{i18n.language.startsWith('ar') ? '→' : '←'} {t('rendus.tous', 'Tous les devoirs rendus')}</Button>
            <strong style={{ fontSize: 14 }}>{detail.devoir.classe} · {detail.devoir.matiere}</strong>
            <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>{detail.devoir.consigne} — {t('rendus.pour_le', 'pour le')} {jour(detail.devoir.pour_le)}</span>
          </div>
          {detail.rendus.map(r => (
            <div key={r.id} className="card card-pad" style={{ display: 'grid', gap: 8, borderColor: r.commentaire_prof ? undefined : 'var(--terra)' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 14 }}>{r.eleve.prenom_fr} {r.eleve.nom_fr}</strong>
                <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{r.eleve.matricule} · {t('rendus.depose_le', 'déposé le')} {new Date(r.depose_le).toLocaleDateString(locale, { day: 'numeric', month: 'short' })} · {r.depose_par === 'eleve' ? t('rendus.par_eleve', 'par l’élève') : t('rendus.par_famille', 'par la famille')}</span>
                {r.commentaire_prof ? <span className="badge badge-success">{t('rendus.vu', 'Commenté')}</span> : <span className="badge badge-accent">{t('rendus.a_voir', 'À voir')}</span>}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{r.photos.map(o => <PhotoRendu key={o} renduId={r.id} ordre={o} onAgrandir={setGrande} />)}</div>
              {r.commentaire_famille && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>{r.depose_par === 'eleve' ? t('rendus.mot_eleve', 'Mot de l’élève :') : t('rendus.mot_famille', 'Mot de la famille :')} « {r.commentaire_famille} »</div>}
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <textarea className="input" rows={2} maxLength={1000} value={brouillons[r.id] ?? ''} placeholder={t('rendus.commentaire_ph', 'Votre commentaire pour l’élève et sa famille…')}
                  onChange={e => setBrouillons(b => ({ ...b, [r.id]: e.target.value }))} style={{ flex: 1, resize: 'vertical', fontFamily: 'inherit', height: 'auto', paddingBlock: 8 }} />
                <Button size="sm" loading={envoi === r.id} disabled={!brouillons[r.id]?.trim() || brouillons[r.id]?.trim() === r.commentaire_prof} onClick={() => void commenter(r)}>
                  {r.commentaire_prof ? t('rendus.mettre_a_jour', 'Mettre à jour') : t('rendus.commenter', 'Commenter')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      <Modal isOpen={!!grande} onClose={() => setGrande(null)} title={t('rendus.photo', 'Photo du devoir')} size="lg">
        {grande && <img src={grande} alt="" style={{ maxWidth: '100%', maxHeight: '75vh', objectFit: 'contain', display: 'block', margin: '0 auto' }} />}
      </Modal>
    </div>
  );
}
