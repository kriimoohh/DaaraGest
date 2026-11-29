import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appelFamille, NonConnecteError } from './api';

interface Annonce {
  id: string; titre: string; texte: string; publiee_le: string; lu: boolean; ma_reponse: number[] | null;
  sondage: { question: string; choix: string[]; multiple: boolean } | null;
}

// Annonces de l'école pour les enfants du numéro (en tête de l'espace famille) : ouvrir = lu ;
// sondage : une réponse, définitive.
export function AnnoncesFamille({ onDeconnecte }: { onDeconnecte: () => void }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [annonces, setAnnonces] = useState<Annonce[]>([]);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [choix, setChoix] = useState<number[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [toutes, setToutes] = useState(false);

  const gerer = (e: unknown) => { if (e instanceof NonConnecteError) onDeconnecte(); else setErreur((e as Error).message); };
  const charger = () => appelFamille<Annonce[]>('/annonces').then(setAnnonces).catch(gerer);
  useEffect(() => { void charger(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function ouvrir(a: Annonce) {
    setErreur(null);
    setChoix([]);
    setOuverte(o => (o === a.id ? null : a.id));
    if (!a.lu) {
      try { await appelFamille(`/annonces/${a.id}/lu`, { method: 'POST' }); setAnnonces(l => l.map(x => (x.id === a.id ? { ...x, lu: true } : x))); } catch (e) { gerer(e); }
    }
  }

  async function repondre(a: Annonce) {
    try { await appelFamille(`/annonces/${a.id}/reponse`, { method: 'POST', body: JSON.stringify({ choix }) }); await charger(); } catch (e) { gerer(e); }
  }

  if (annonces.length === 0) return null;
  const nonLues = annonces.filter(a => !a.lu).length;
  const affichees = toutes ? annonces : annonces.slice(0, 3);

  return (
    <section className="card card-pad" style={{ marginBottom: 16, display: 'grid', gap: 8 }} aria-label={t('annonces.titre_famille', 'Annonces de l’école')}>
      <h2 style={{ fontSize: 14, fontWeight: 600, display: 'flex', gap: 8, alignItems: 'center' }}>
        {t('annonces.titre_famille', 'Annonces de l’école')}
        {nonLues > 0 && <span className="badge badge-accent">{t('annonces.nouvelles', '{{n}} nouvelle(s)', { n: nonLues })}</span>}
      </h2>
      {affichees.map(a => (
        <div key={a.id} style={{ borderTop: '1px solid var(--rule)', paddingTop: 8 }}>
          <button type="button" onClick={() => void ouvrir(a)} style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: 8, alignItems: 'center', width: '100%', flexWrap: 'wrap' }}>
            {!a.lu && <span aria-label={t('annonces.non_lue', 'Non lue')} style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--terra)' }} />}
            <strong style={{ fontSize: 14 }}>{a.titre}</strong>
            {a.sondage && !a.ma_reponse && <span className="badge badge-info">{t('annonces.a_repondre', 'Sondage à répondre')}</span>}
            <span style={{ fontSize: 12, color: 'var(--ink-4)', marginInlineStart: 'auto' }}>{new Date(a.publiee_le).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</span>
          </button>
          {ouverte === a.id && (
            <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
              <div style={{ fontSize: 14, whiteSpace: 'pre-wrap', color: 'var(--ink-2)' }}>{a.texte}</div>
              {a.sondage && (
                <div style={{ background: 'var(--paper-2)', borderRadius: 'var(--r-md)', padding: 10, display: 'grid', gap: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{a.sondage.question}</div>
                  {a.ma_reponse ? (
                    <div style={{ fontSize: 13, color: 'var(--success-text)' }}>✓ {t('annonces.votre_reponse', 'Votre réponse :')} {a.ma_reponse.map(i => a.sondage!.choix[i]).join(', ')}</div>
                  ) : (<>
                    {a.sondage.choix.map((c, i) => (
                      <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
                        <input type={a.sondage!.multiple ? 'checkbox' : 'radio'} name={`sondage-${a.id}`} checked={choix.includes(i)}
                          onChange={e => setChoix(cs => (a.sondage!.multiple ? (e.target.checked ? [...cs, i] : cs.filter(x => x !== i)) : [i]))} />
                        {c}
                      </label>
                    ))}
                    <button type="button" className="btn btn-primary btn-sm" style={{ justifySelf: 'start' }} disabled={choix.length === 0} onClick={() => void repondre(a)}>{t('annonces.repondre', 'Répondre')}</button>
                  </>)}
                </div>
              )}
              {erreur && <div role="alert" style={{ fontSize: 13, color: 'var(--danger-text)' }}>{erreur}</div>}
            </div>
          )}
        </div>
      ))}
      {annonces.length > 3 && <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => setToutes(x => !x)}>{toutes ? t('annonces.moins', 'Voir moins') : t('annonces.toutes', 'Voir toutes les annonces ({{n}})', { n: annonces.length })}</button>}
    </section>
  );
}
