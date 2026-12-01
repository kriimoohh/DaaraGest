import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Segmented } from '../../components/ui/Segmented';
import { useApi } from '../../hooks/useApi';
import { fmtDate, fmtNumber } from '../../lib/dates';
import { BarresListe, ColonnesJour, CourbesJour } from './graphiques';
import {
  CATEGORIES, COULEUR_CATEGORIE, PERIODES, cleModule, clePage, joursCouverts, joursPeriode, remplir, tendance,
  type Apercu, type Categorie, type Fonctionnalites, type Periode,
} from './mesures';

// Tableau de bord « Usage » de la plateforme (super-admin) : personnes actives, fonctionnalités et pages
// les plus utilisées, adoption par école. Chiffres agrégés uniquement.

export function UsagePlateforme({ onFicheEcole }: { onFicheEcole: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const [periode, setPeriode] = useState<Periode>(30);
  const [categorie, setCategorie] = useState<Categorie | 'tous'>('tous');
  const [apercu, setApercu] = useState<Apercu | null>(null);
  const [fonctions, setFonctions] = useState<Fonctionnalites | null>(null);
  const [erreur, setErreur] = useState(false);

  // useApi renvoie un nouvel objet à chaque rendu : jamais en dépendance d'effet.
  useEffect(() => {
    let actif = true;
    setErreur(false);
    api.get<Apercu>(`/api/v1/plateforme/mesures/apercu?jours=${periode}`)
      .then(a => { if (actif) setApercu(a); }).catch(() => { if (actif) setErreur(true); });
    return () => { actif = false; };
  }, [periode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let actif = true;
    const cat = categorie === 'tous' ? '' : `&categorie=${categorie}`;
    api.get<Fonctionnalites>(`/api/v1/plateforme/mesures/fonctionnalites?jours=${periode}${cat}`)
      .then(f => { if (actif) setFonctions(f); }).catch(() => { if (actif) setErreur(true); });
    return () => { actif = false; };
  }, [periode, categorie]); // eslint-disable-line react-hooks/exhaustive-deps

  const jours = useMemo(() => joursPeriode(periode), [periode]);
  const couverts = apercu ? joursCouverts(apercu.collecte_depuis, jours) : null;
  const libCat = (c: Categorie) => t(`mesures.cat_${c}`);
  const libModule = (m: string) => t(`mesures.module.${cleModule(m)}`, { defaultValue: m });
  const libPage = (p: string) => {
    const cle = clePage(p);
    return t(`nav.${cle}`, { defaultValue: '' }) || t(`mesures.page.${cle}`, { defaultValue: p });
  };

  if (erreur) return <div className="card card-pad" role="alert" style={{ color: 'var(--danger-text)' }}>{t('mesures.erreur_chargement')}</div>;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <Segmented ariaLabel={t('mesures.periode')} value={String(periode)} onChange={v => setPeriode(Number(v) as Periode)}
          options={PERIODES.map(p => ({ value: String(p), label: t('mesures.periode_jours', { n: p }) }))} />
        {couverts !== null && apercu?.collecte_depuis && (
          <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
            {t('mesures.collecte', { date: fmtDate(`${apercu.collecte_depuis}T12:00:00Z`, { day: 'numeric', month: 'long' }), n: couverts })}
          </span>
        )}
      </div>

      {apercu && <Indicateurs apercu={apercu} libCat={libCat} />}

      {apercu && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="card-hd"><h3>{t('mesures.graphe_actifs')}</h3></div>
            <div className="card-pad">
              <p style={{ margin: '0 0 8px', fontSize: 12.5, color: 'var(--ink-3)' }}>{t('mesures.graphe_actifs_aide')}</p>
              <Legende items={CATEGORIES.map(c => ({ couleur: COULEUR_CATEGORIE[c], libelle: libCat(c) }))} />
              <CourbesJour jours={jours} aria={t('mesures.graphe_actifs')}
                series={CATEGORIES.map(c => ({
                  cle: c, libelle: libCat(c), couleur: COULEUR_CATEGORIE[c],
                  valeurs: remplir(jours, apercu.serie_actifs.filter(s => s.categorie === c), s => s.actifs),
                }))} />
            </div>
          </div>
          <div className="card">
            <div className="card-hd"><h3>{t('mesures.graphe_requetes')}</h3></div>
            <div className="card-pad">
              <p style={{ margin: '0 0 8px', fontSize: 12.5, color: 'var(--ink-3)' }}>{t('mesures.graphe_requetes_aide')}</p>
              <ColonnesJour jours={jours} couleur="var(--serie-famille)" aria={t('mesures.graphe_requetes')}
                valeurs={remplir(jours, apercu.serie_requetes, r => r.nb)}
                detail={i => {
                  const e = apercu.serie_requetes.find(r => r.jour === jours[i])?.nb_5xx ?? 0;
                  return e > 0 ? t('mesures.erreurs_serveur', { n: e }) : null;
                }} />
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
        <Segmented variant="neutral" size="sm" ariaLabel={t('mesures.cat_tous')} value={categorie} onChange={v => setCategorie(v as Categorie | 'tous')}
          options={[{ value: 'tous', label: t('mesures.cat_tous') }, ...CATEGORIES.map(c => ({ value: c, label: libCat(c) }))]} />
      </div>

      {fonctions && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="card-hd"><h3>{t('mesures.modules_titre')}</h3></div>
            <div className="card-pad">
              <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--ink-3)' }}>{t('mesures.modules_aide')}</p>
              {fonctions.modules.length === 0
                ? <div style={{ color: 'var(--ink-3)' }}>{t('mesures.aucune_donnee')}</div>
                : <BarresListe items={fonctions.modules.slice(0, 15).map(m => ({
                    cle: m.module, libelle: libModule(m.module), valeur: m.jours_ecole,
                    texteValeur: t('mesures.jours_ecole', { n: m.jours_ecole }),
                    detail: t('mesures.detail_module', { ecoles: m.ecoles, nb: fmtNumber(m.nb) }),
                  }))} />}
            </div>
          </div>
          <div className="card">
            <div className="card-hd"><h3>{t('mesures.pages_titre')}</h3></div>
            <div className="card-pad">
              {fonctions.pages.length === 0
                ? <div style={{ color: 'var(--ink-3)' }}>{t('mesures.aucune_donnee')}</div>
                : <BarresListe couleur="var(--serie-famille)" items={fonctions.pages.slice(0, 15).map(p => ({
                    cle: p.page, libelle: libPage(p.page), valeur: p.nb,
                    texteValeur: t('mesures.ouvertures', { n: fmtNumber(p.nb) }),
                    detail: `${p.page} · ${t('mesures.detail_page', { ecoles: p.ecoles })}`,
                  }))} />}
            </div>
          </div>
        </div>
      )}

      {fonctions && fonctions.modules.length > 0 && fonctions.ecoles.length > 0 && (
        <Matrice fonctions={fonctions} libModule={libModule} rtl={i18n.dir() === 'rtl'} onFicheEcole={onFicheEcole} />
      )}
    </div>
  );
}

function Legende({ items }: { items: { couleur: string; libelle: string }[] }) {
  return (
    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, color: 'var(--ink-2)', marginBottom: 6 }}>
      {items.map(i => (
        <span key={i.libelle} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span aria-hidden style={{ width: 14, height: 2, background: i.couleur, display: 'inline-block' }} />{i.libelle}
        </span>
      ))}
    </div>
  );
}

function Indicateurs({ apercu, libCat }: { apercu: Apercu; libCat: (c: Categorie) => string }) {
  const { t } = useTranslation();
  const texteTendance = (actuel: number, prec: number) => {
    const tt = tendance(actuel, prec);
    if (tt.sens === 'aucune') return null;
    if (tt.sens === 'nouveau') return t('mesures.tendance_nouveau');
    if (tt.sens === 'stable') return t('mesures.tendance_stable');
    return t(`mesures.tendance_${tt.sens}`, { p: tt.p });
  };
  const tuiles = [
    ...apercu.actifs.map(a => ({
      cle: a.categorie, label: t(`mesures.kpi_${a.categorie}`), valeur: fmtNumber(a.j7), couleur: COULEUR_CATEGORIE[a.categorie],
      pied: t('mesures.kpi_pied', { jour: fmtNumber(a.jour), j30: fmtNumber(a.j30) }), tendance: texteTendance(a.j7, a.j7_prec),
      aria: libCat(a.categorie),
    })),
    { cle: 'ecoles', label: t('mesures.kpi_ecoles'), valeur: fmtNumber(apercu.ecoles.actives_7j), couleur: undefined,
      pied: t('mesures.kpi_ecoles_pied', { total: apercu.ecoles.total }), tendance: null, aria: '' },
    { cle: 'comptes', label: t('mesures.kpi_comptes'), valeur: fmtNumber(apercu.famille.comptes), couleur: undefined,
      pied: t('mesures.kpi_comptes_pied', { actives: fmtNumber(apercu.famille.actives_30j), eleves: fmtNumber(apercu.famille.eleves) }), tendance: null, aria: '' },
  ];
  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
      {tuiles.map(k => (
        <div key={k.cle} className="card stat">
          <div className="stat-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {k.couleur && <span aria-hidden style={{ width: 8, height: 8, borderRadius: 4, background: k.couleur, display: 'inline-block' }} />}
            {k.label}
          </div>
          <div className="stat-value font-display">{k.valeur}</div>
          <div className="stat-foot" style={{ display: 'grid', gap: 2 }}>
            <span className="muted">{k.pied}</span>
            {k.tendance && <span className="muted" style={{ fontSize: 11.5 }}>{k.tendance}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function Matrice({ fonctions, libModule, rtl, onFicheEcole }: { fonctions: Fonctionnalites; libModule: (m: string) => string; rtl: boolean; onFicheEcole: (id: string) => void }) {
  const { t } = useTranslation();
  const cellules = new Map(fonctions.matrice.map(c => [`${c.etablissement_id}|${c.module}`, c]));
  const debut = rtl ? 'right' : 'left';
  return (
    <div className="card">
      <div className="card-hd"><h3>{t('mesures.matrice_titre')}</h3></div>
      <div className="card-pad" style={{ paddingBottom: 0 }}>
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-3)' }}>{t('mesures.matrice_aide')}</p>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tbl" style={{ minWidth: 360 + fonctions.ecoles.length * 90 }}>
          <thead>
            <tr>
              <th style={{ textAlign: debut }}>{t('mesures.matrice_module')}</th>
              {fonctions.ecoles.map(e => (
                <th key={e.id} style={{ textAlign: 'center' }}>
                  <button type="button" className="btn btn-ghost btn-sm" title={t('mesures.fiche_titre', { nom: e.nom_fr })} onClick={() => onFicheEcole(e.id)}>{e.code}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fonctions.modules.map(m => (
              <tr key={m.module}>
                <td style={{ textAlign: debut, fontWeight: 600 }}>{libModule(m.module)}</td>
                {fonctions.ecoles.map(e => {
                  const c = cellules.get(`${e.id}|${m.module}`);
                  return (
                    <td key={e.id} style={{ textAlign: 'center', color: c ? 'var(--ink)' : 'var(--ink-4)' }}
                      title={c ? `${e.nom_fr} · ${fmtNumber(c.nb)}` : e.nom_fr}>
                      {c ? fmtNumber(c.jours) : t('mesures.jamais')}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
