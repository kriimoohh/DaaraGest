import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useAuthStore } from '../store/authStore';

// Démarrage guidé (tableau de bord de la direction) : les étapes de mise en route d'une nouvelle école,
// cochées d'après les données. Le serveur ne le propose qu'à une école récente et pas encore prête ;
// la direction peut aussi le masquer (mémorisé sur cet appareil).

interface Etape { cle: string; fait: boolean; nombre: number; lien: string }
interface Demarrage { afficher: boolean; etapes: Etape[] }

const cleMasque = (etab: string) => `daaragest-demarrage-masque:${etab}`;

export function DemarrageGuide() {
  const { t } = useTranslation();
  const etab = useAuthStore(s => s.user?.etablissement_id ?? '');
  const [d, setD] = useState<Demarrage | null>(null);
  const [masque, setMasque] = useState(() => {
    try { return localStorage.getItem(cleMasque(etab)) === '1'; } catch { return false; }
  });

  useEffect(() => {
    if (masque) return;
    api.get<Demarrage>('/api/v1/stats/demarrage').then(setD).catch(() => undefined);
  }, [masque]);

  if (masque || !d?.afficher) return null;
  const faits = d.etapes.filter(e => e.fait).length;
  const masquer = () => {
    try { localStorage.setItem(cleMasque(etab), '1'); } catch { /* stockage indisponible */ }
    setMasque(true);
  };

  return (
    <section className="card mb-4" aria-labelledby="demarrage-titre">
      <div className="card-hd" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <h3 id="demarrage-titre" style={{ flex: 1 }}>{t('demarrage.titre')}</h3>
        <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>{t('demarrage.progression', { faits, total: d.etapes.length })}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={masquer}>{t('demarrage.masquer')}</button>
      </div>
      <div className="card-pad" style={{ display: 'grid', gap: 10 }}>
        <div role="progressbar" aria-valuemin={0} aria-valuemax={d.etapes.length} aria-valuenow={faits} aria-label={t('demarrage.titre')}
          style={{ height: 6, background: 'var(--paper-2)', borderRadius: 3 }}>
          <div style={{ width: `${(faits / d.etapes.length) * 100}%`, height: 6, background: 'var(--terra)', borderRadius: 3 }} />
        </div>
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          {d.etapes.map((e, i) => (
            <li key={e.cle} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14 }}>
              <span aria-hidden style={{
                width: 22, height: 22, borderRadius: 11, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                fontSize: 12, fontWeight: 600,
                background: e.fait ? 'var(--success-soft)' : 'var(--paper-2)', color: e.fait ? 'var(--success-text)' : 'var(--ink-3)',
              }}>{e.fait ? '✓' : i + 1}</span>
              <span style={{ flex: 1, color: e.fait ? 'var(--ink-3)' : 'var(--ink)', textDecoration: e.fait ? 'line-through' : 'none' }}>
                {t(`demarrage.etape.${e.cle}`)}
                <span className="sr-only"> — {e.fait ? t('demarrage.fait') : t('demarrage.a_faire')}</span>
              </span>
              {e.fait
                ? (e.nombre > 1 && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{e.nombre}</span>)
                : <Link to={e.lien} className="btn btn-secondary btn-sm">{t('demarrage.y_aller')}</Link>}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
