import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui/Modal';
import { Badge } from '../../components/ui/Badge';
import { Segmented } from '../../components/ui/Segmented';
import { useApi } from '../../hooks/useApi';
import { fmtDate, fmtNumber } from '../../lib/dates';
import { BarresListe } from './graphiques';
import { PERIODES, cleModule, octets, type FicheEcole as Fiche, type Periode } from './mesures';

// Fiche santé d'une école (console plateforme) : dernière activité, points d'attention, personnes
// actives par rôle, fonctionnalités utilisées et volume de données. Chiffres agrégés uniquement.

export function FicheEcoleModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [periode, setPeriode] = useState<Periode>(30);
  const [fiche, setFiche] = useState<Fiche | null>(null);
  const [erreur, setErreur] = useState(false);

  // useApi renvoie un nouvel objet à chaque rendu : jamais en dépendance d'effet.
  useEffect(() => {
    if (!id) { setFiche(null); return; }
    let actif = true;
    setErreur(false);
    api.get<Fiche>(`/api/v1/plateforme/mesures/ecoles/${encodeURIComponent(id)}?jours=${periode}`)
      .then(f => { if (actif) setFiche(f); }).catch(() => { if (actif) setErreur(true); });
    return () => { actif = false; };
  }, [id, periode]); // eslint-disable-line react-hooks/exhaustive-deps

  const taille = (n: number) => { const o = octets(n); return `${fmtNumber(o.valeur)} ${t(`mesures.unite_${o.unite}`)}`; };
  // « conseiller pédagogique » → conseiller_pedagogique (clé sans accents ni espaces).
  const libProfil = (p: string) => t(`mesures.profil.${p.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '_')}`, { defaultValue: p });
  const titre = fiche && fiche.ecole.id === id ? t('mesures.fiche_titre', { nom: fiche.ecole.nom_fr }) : t('mesures.fiche_titre_court');

  return (
    <Modal isOpen={!!id} onClose={onClose} title={titre} size="lg">
      {erreur ? <div role="alert" style={{ color: 'var(--danger-text)' }}>{t('mesures.erreur_chargement')}</div>
        : !fiche || fiche.ecole.id !== id ? <div style={{ color: 'var(--ink-3)' }}>{t('portail_parent.chargement')}</div>
        : (
          <div style={{ display: 'grid', gap: 18 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <Segmented size="sm" ariaLabel={t('mesures.periode')} value={String(periode)} onChange={v => setPeriode(Number(v) as Periode)}
                options={PERIODES.map(p => ({ value: String(p), label: t('mesures.periode_jours', { n: p }) }))} />
              <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>
                {fiche.derniere_activite
                  ? t('mesures.derniere_activite', { date: fmtDate(`${fiche.derniere_activite}T12:00:00Z`, { day: 'numeric', month: 'long', year: 'numeric' }) })
                  : t('mesures.jamais_activite')}
              </span>
            </div>

            <section>
              <h4 style={{ margin: '0 0 8px', fontSize: 14 }}>{t('mesures.attention_titre')}</h4>
              {fiche.alertes.length === 0
                ? <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>{t('mesures.attention_rien')}</div>
                : <div style={{ display: 'grid', gap: 6 }}>
                    {fiche.alertes.map(a => (
                      <div key={a.code} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                        <Badge variant={a.niveau} label={t(`mesures.niveau_${a.niveau}`)} />
                        <span>{t(`mesures.alerte.${a.code}`, { n: a.n ?? 0 })}</span>
                      </div>
                    ))}
                  </div>}
            </section>

            <div className="grid-2" style={{ alignItems: 'start', gap: 18 }}>
              <section>
                <h4 style={{ margin: '0 0 8px', fontSize: 14 }}>{t('mesures.actifs_par_role')}</h4>
                {fiche.actifs.length === 0 ? <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>{t('mesures.aucune_donnee')}</div>
                  : <BarresListe items={fiche.actifs.map(a => ({ cle: a.profil, libelle: libProfil(a.profil), valeur: a.nb, texteValeur: fmtNumber(a.nb) }))} />}
              </section>
              <section>
                <h4 style={{ margin: '0 0 8px', fontSize: 14 }}>{t('mesures.volume_titre')}</h4>
                <dl style={{ display: 'grid', gridTemplateColumns: 'auto auto', gap: '4px 16px', margin: 0, fontSize: 13 }}>
                  <dt style={{ color: 'var(--ink-3)' }}>{t('mesures.col_eleves')}</dt><dd style={{ margin: 0 }}>{fmtNumber(fiche.chiffres.eleves)}</dd>
                  <dt style={{ color: 'var(--ink-3)' }}>{t('mesures.comptes_famille')}</dt><dd style={{ margin: 0 }}>{fmtNumber(fiche.chiffres.comptes_famille)}</dd>
                  {fiche.taille && <>
                    <dt style={{ color: 'var(--ink-3)' }}>{t('mesures.col_photos')}</dt><dd style={{ margin: 0 }}>{taille(fiche.taille.photos_octets)}</dd>
                    <dt style={{ color: 'var(--ink-3)' }}>{t('mesures.col_notes')}</dt><dd style={{ margin: 0 }}>{fmtNumber(fiche.taille.nb_notes)}</dd>
                    <dt style={{ color: 'var(--ink-3)' }}>{t('mesures.col_absences')}</dt><dd style={{ margin: 0 }}>{fmtNumber(fiche.taille.nb_absences)}</dd>
                    <dt style={{ color: 'var(--ink-3)' }}>{t('mesures.col_messages')}</dt><dd style={{ margin: 0 }}>{fmtNumber(fiche.taille.nb_messages)}</dd>
                  </>}
                </dl>
              </section>
            </div>

            <section>
              <h4 style={{ margin: '0 0 8px', fontSize: 14 }}>{t('mesures.modules_ecole')}</h4>
              {fiche.modules.length === 0 ? <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>{t('mesures.aucune_donnee')}</div>
                : <BarresListe items={fiche.modules.map(m => ({
                    cle: m.module, libelle: t(`mesures.module.${cleModule(m.module)}`, { defaultValue: m.module }), valeur: m.jours,
                    texteValeur: t('mesures.jours_usage', { n: m.jours }), detail: t('mesures.appels', { n: fmtNumber(m.nb) }),
                  }))} />}
            </section>
          </div>
        )}
    </Modal>
  );
}
