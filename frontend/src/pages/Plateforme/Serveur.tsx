import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Segmented } from '../../components/ui/Segmented';
import { useApi } from '../../hooks/useApi';
import { fmtDate, fmtNumber } from '../../lib/dates';
import { BarresListe, ColonnesJour, CourbesJour } from './graphiques';
import { PERIODES, SEAUX_P95, joursPeriode, octets, remplir, type Capacite, type Performance, type Periode, type RouteMesuree } from './mesures';

// Tableau de bord « Serveur » de la plateforme (super-admin) : performance de l'API (routes lentes,
// très appelées, en erreur ; PDF ; mémoire et réactivité du processus) et capacité (taille de la base,
// projection, volume par école, notifications). Le processeur et le disque de la machine restent dans
// Coolify (Sentinel).

export function ServeurPlateforme({ onFicheEcole }: { onFicheEcole: (id: string) => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [periode, setPeriode] = useState<Periode>(30);
  const [perf, setPerf] = useState<Performance | null>(null);
  const [cap, setCap] = useState<Capacite | null>(null);
  const [erreur, setErreur] = useState(false);

  // useApi renvoie un nouvel objet à chaque rendu : jamais en dépendance d'effet.
  useEffect(() => {
    let actif = true;
    setErreur(false);
    Promise.all([
      api.get<Performance>(`/api/v1/plateforme/mesures/performance?jours=${periode}`),
      api.get<Capacite>(`/api/v1/plateforme/mesures/capacite?jours=${periode}`),
    ]).then(([p, c]) => { if (actif) { setPerf(p); setCap(c); } }).catch(() => { if (actif) setErreur(true); });
    return () => { actif = false; };
  }, [periode]); // eslint-disable-line react-hooks/exhaustive-deps

  const taille = (n: number) => { const o = octets(n); return `${fmtNumber(o.valeur)} ${t(`mesures.unite_${o.unite}`)}`; };
  const jours = joursPeriode(periode);

  if (erreur) return <div className="card card-pad" role="alert" style={{ color: 'var(--danger-text)' }}>{t('mesures.erreur_chargement')}</div>;

  const pdfTotal = perf?.pdf.reduce((a, p) => a + p.nb, 0) ?? 0;
  const pdfEchecs = perf?.pdf.reduce((a, p) => a + p.echecs, 0) ?? 0;
  const pdfMoy = pdfTotal ? Math.round((perf?.pdf.reduce((a, p) => a + p.duree_moy_ms * p.nb, 0) ?? 0) / pdfTotal) : 0;
  const taux5xx = perf && perf.total ? (perf.total_5xx / perf.total) * 100 : 0;
  const notif = cap?.notifications ?? {};
  const notifTotal = Object.values(notif).reduce((a, b) => a + b, 0);

  const tuiles = [
    perf && { cle: 'req', label: t('mesures.kpi_requetes'), valeur: fmtNumber(perf.total), pied: t('mesures.kpi_requetes_pied', { taux: fmtNumber(Math.round(taux5xx * 100) / 100), n: fmtNumber(perf.total_5xx) }) },
    perf && { cle: 'pdf', label: t('mesures.kpi_pdf'), valeur: fmtNumber(pdfTotal), pied: t('mesures.kpi_pdf_pied', { moy: fmtNumber(Math.round(pdfMoy / 100) / 10), echecs: fmtNumber(pdfEchecs) }) },
    cap && { cle: 'base', label: t('mesures.kpi_base'), valeur: cap.base.actuelle === null ? '—' : taille(cap.base.actuelle),
      pied: cap.base.croissance_jour === null ? t('mesures.kpi_base_pied_vide') : t('mesures.kpi_base_pied', { jour: taille(cap.base.croissance_jour), proj: taille(cap.base.projection_30j ?? 0) }) },
    cap && { cle: 'notif', label: t('mesures.kpi_notifications'), valeur: fmtNumber(notifTotal),
      pied: t('mesures.kpi_notifications_pied', { ok: fmtNumber(notif.envoyee ?? 0), echec: fmtNumber(notif.echec ?? 0), sans: fmtNumber(notif.aucun_appareil ?? 0) }) },
  ].filter(Boolean) as { cle: string; label: string; valeur: string; pied: string }[];

  const points = perf?.serveur.points ?? [];
  const formatT = (iso: string) => perf?.serveur.pas === 'hour'
    ? fmtDate(iso, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : fmtDate(iso, { day: 'numeric', month: 'short' });

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <Segmented ariaLabel={t('mesures.periode')} value={String(periode)} onChange={v => setPeriode(Number(v) as Periode)}
          options={PERIODES.map(p => ({ value: String(p), label: t('mesures.periode_jours', { n: p }) }))} />
        <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{t('mesures.coolify_aide')}</span>
      </div>

      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
        {tuiles.map(k => (
          <div key={k.cle} className="card stat">
            <div className="stat-label">{k.label}</div>
            <div className="stat-value font-display">{k.valeur}</div>
            <div className="stat-foot"><span className="muted">{k.pied}</span></div>
          </div>
        ))}
      </div>

      {perf && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <Carte titre={t('mesures.memoire_titre')} aide={t('mesures.memoire_aide')}>
            {points.length === 0 ? <Vide /> : (
              <CourbesJour jours={points.map(p => p.t)} formatX={formatT} formatY={v => `${fmtNumber(v)} ${t('mesures.unite_mo')}`}
                aria={t('mesures.memoire_titre')}
                series={[{ cle: 'rss', libelle: t('mesures.memoire_rss'), couleur: 'var(--serie-personnel)', valeurs: points.map(p => p.rss_mo) },
                  { cle: 'tas', libelle: t('mesures.memoire_tas'), couleur: 'var(--serie-famille)', valeurs: points.map(p => p.tas_mo) }]} />
            )}
          </Carte>
          <Carte titre={t('mesures.lag_titre')} aide={t('mesures.lag_aide')}>
            {points.length === 0 ? <Vide /> : (
              <CourbesJour jours={points.map(p => p.t)} formatX={formatT} formatY={v => `${fmtNumber(v)} ms`} aria={t('mesures.lag_titre')}
                series={[{ cle: 'lag', libelle: t('mesures.lag_serie'), couleur: 'var(--serie-eleve-cat)', valeurs: points.map(p => p.lag_p99_ms) }]} />
            )}
          </Carte>
        </div>
      )}

      {perf && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <Carte titre={t('mesures.lentes_titre')} aide={t('mesures.lentes_aide')}>
            <TableRoutes routes={perf.lentes} />
          </Carte>
          <Carte titre={t('mesures.pdf_titre')} aide={t('mesures.pdf_aide')}>
            <ColonnesJour jours={jours} couleur="var(--serie-personnel)" aria={t('mesures.pdf_titre')}
              valeurs={remplir(jours, perf.pdf, p => p.nb)}
              detail={i => {
                const p = perf.pdf.find(x => x.jour === jours[i]);
                return p ? t('mesures.pdf_detail', { moy: fmtNumber(Math.round(p.duree_moy_ms / 100) / 10), echecs: p.echecs }) : null;
              }} />
          </Carte>
        </div>
      )}

      {perf && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <Carte titre={t('mesures.appelees_titre')}><TableRoutes routes={perf.appelees} /></Carte>
          <Carte titre={t('mesures.erreurs_titre')}>
            {perf.erreurs.length === 0 ? <div style={{ color: 'var(--ink-3)' }}>{t('mesures.aucune_erreur')}</div> : <TableRoutes routes={perf.erreurs} erreurs />}
          </Carte>
        </div>
      )}

      {cap && (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <Carte titre={t('mesures.base_titre')} aide={t('mesures.base_aide')}>
            {cap.base.serie.length < 2 ? <Vide /> : (
              <CourbesJour jours={cap.base.serie.map(b => b.jour)} aria={t('mesures.base_titre')}
                // Tracée en Mo : graduations rondes (en octets bruts, elles tombaient sur 191 Mo, 381 Mo…).
                formatY={v => `${fmtNumber(v)} ${t('mesures.unite_mo')}`}
                series={[{ cle: 'base', libelle: t('mesures.base_serie'), couleur: 'var(--serie-famille)', valeurs: cap.base.serie.map(b => Math.round(b.octets / 1_048_576)) }]} />
            )}
          </Carte>
          <Carte titre={t('mesures.tables_titre')}>
            {cap.tables.length === 0 ? <Vide /> : (
              <BarresListe couleur="var(--serie-famille)" items={cap.tables.map(x => ({ cle: x.table, libelle: x.table, valeur: x.octets, texteValeur: taille(x.octets) }))} />
            )}
          </Carte>
        </div>
      )}

      {cap && (
        <div className="card">
          <div className="card-hd"><h3>{t('mesures.ecoles_volume_titre')}</h3></div>
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('mesures.col_ecole')}</th>
                  <th className="num">{t('mesures.col_photos')}</th>
                  <th className="num">{t('mesures.col_eleves')}</th>
                  <th className="num">{t('mesures.col_notes')}</th>
                  <th className="num">{t('mesures.col_absences')}</th>
                  <th className="num">{t('mesures.col_notifications')}</th>
                  <th className="num">{t('mesures.col_messages')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {cap.ecoles.map(e => (
                  <tr key={e.id}>
                    <td><strong>{e.nom_fr}</strong> <span className="mono" style={{ color: 'var(--ink-3)' }}>{e.code}</span></td>
                    <td className="num">{taille(e.photos_octets)}</td>
                    <td className="num">{fmtNumber(e.nb_eleves)}</td>
                    <td className="num">{fmtNumber(e.nb_notes)}</td>
                    <td className="num">{fmtNumber(e.nb_absences)}</td>
                    <td className="num">{fmtNumber(e.nb_notifications)}</td>
                    <td className="num">{fmtNumber(e.nb_messages)}</td>
                    <td><button type="button" className="btn btn-ghost btn-sm" onClick={() => onFicheEcole(e.id)}>{t('mesures.voir_fiche')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function Carte({ titre, aide, children }: { titre: string; aide?: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <div className="card-hd"><h3>{titre}</h3></div>
      <div className="card-pad">
        {aide && <p style={{ margin: '0 0 10px', fontSize: 12.5, color: 'var(--ink-3)' }}>{aide}</p>}
        {children}
      </div>
    </div>
  );
}

function Vide() {
  const { t } = useTranslation();
  return <div style={{ color: 'var(--ink-3)' }}>{t('mesures.aucune_donnee')}</div>;
}

function TableRoutes({ routes, erreurs = false }: { routes: RouteMesuree[]; erreurs?: boolean }) {
  const { t } = useTranslation();
  if (routes.length === 0) return <Vide />;
  return (
    <div style={{ overflowX: 'auto', margin: '0 -16px' }}>
      <table className="tbl">
        <thead>
          <tr>
            <th>{t('mesures.col_route')}</th>
            <th className="num">{t('mesures.col_appels')}</th>
            {erreurs
              ? <th className="num">{t('mesures.col_erreurs')}</th>
              : <><th className="num">{t('mesures.col_moyenne')}</th><th className="num">{t('mesures.col_p95')}</th></>}
          </tr>
        </thead>
        <tbody>
          {routes.map(r => (
            <tr key={`${r.methode} ${r.route}`}>
              <td className="mono" dir="ltr" style={{ fontSize: 12, wordBreak: 'break-all' }}>{r.methode} {r.route.replace(/^\/api\/v1/, '')}</td>
              <td className="num">{fmtNumber(r.nb)}</td>
              {erreurs
                ? <td className="num">{fmtNumber(r.nb_5xx)}</td>
                : <><td className="num">{fmtNumber(r.duree_moy_ms)} ms</td><td className="num" dir="ltr">{SEAUX_P95[r.p95_seau]}</td></>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
