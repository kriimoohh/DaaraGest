import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { clientFamille, NonConnecteError, type ClientEspace } from './api';
import { Segmented } from '../../components/ui/Segmented';

interface Stats { moyenne: number; min: number; max: number; n: number }
interface Point { periode: number; eleve: number | null; classe: Stats | null }
interface Matiere { id: string; nom_fr: string; nom_ar: string | null; points: Point[] }
interface Filiere { code: string; classe: string; generale: Point[]; matieres: Matiere[] }
interface Graphiques { echelle: number; periodes: number[]; filieres: Filiere[] }

const ELEVE = 'var(--serie-eleve)';
const CLASSE = 'var(--serie-classe)';
const fmt = (v: number) => (Math.round(v * 100) / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 });

// Graphiques de notes (espace famille, lot D2) : l'enfant comparé à sa classe — moyenne générale
// par période, notes par matière, évolution d'une matière. Statistiques de classe seulement
// (rien sous 3 notes). SVG simple, couleurs de série validées pour le daltonisme.
export function GraphiquesFamille({ eleveId, onDeconnecte, periodeLabels, client }: { eleveId: string; onDeconnecte: () => void; periodeLabels?: string[]; client?: ClientEspace }) {
  const api = client ?? clientFamille(eleveId);
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const [g, setG] = useState<Graphiques | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [periode, setPeriode] = useState(1);
  const [matiereId, setMatiereId] = useState('');
  const [tableau, setTableau] = useState(false);

  useEffect(() => {
    setG(null); setErreur(null);
    api.appel<Graphiques>(`${api.prefixe}/graphiques`).then(r => {
      setG(r);
      const f = r.filieres[0];
      setCode(f?.code ?? '');
      // Période par défaut : la dernière où l'enfant a une note.
      const avecNote = r.periodes.filter(p => f?.matieres.some(m => m.points.find(pt => pt.periode === p)?.eleve != null));
      setPeriode(avecNote[avecNote.length - 1] ?? 1);
      setMatiereId(f?.matieres[0]?.id ?? '');
    }).catch(e => { if (e instanceof NonConnecteError) onDeconnecte(); else setErreur((e as Error).message); });
  }, [eleveId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (erreur) return <div role="alert" className="card card-pad" style={{ color: 'var(--danger-text)' }}>{erreur}</div>;
  if (!g) return <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 32 }}>{t('portail_parent.chargement')}</div>;
  const f = g.filieres.find(x => x.code === code) ?? g.filieres[0];
  if (!f || f.matieres.length === 0) return <div className="empty">{t('graphiques.vide', 'Pas encore de notes à afficher.')}</div>;

  const libelle = (p: number) => periodeLabels?.[p - 1] ?? `P${p}`;
  // Borne des axes : l'échelle, ou plus si une donnée la dépasse (barème mal saisi) — jamais de marque hors du cadre.
  const valeurs = [...f.generale, ...f.matieres.flatMap(m => m.points)].flatMap(pt => [pt.eleve, pt.classe?.max]).filter((v): v is number => v != null);
  const depasse = Math.max(g.echelle, ...valeurs);
  const borne = depasse > g.echelle ? Math.ceil(depasse / 5) * 5 : g.echelle; // valeur ronde
  const nomMatiere = (m: Matiere) => (ar && m.nom_ar) || m.nom_fr;
  const matiere = f.matieres.find(m => m.id === matiereId) ?? f.matieres[0];

  const legende = (
    <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--ink-3)', flexWrap: 'wrap' }}>
      <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span aria-hidden style={{ width: 10, height: 10, borderRadius: 5, background: ELEVE }} />{t('graphiques.enfant', 'Votre enfant')}</span>
      <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span aria-hidden style={{ width: 10, height: 10, borderRadius: 5, background: CLASSE }} />{t('graphiques.classe', 'Moyenne de la classe')}</span>
    </div>
  );

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {g.filieres.length > 1 && (
        <Segmented value={f.code} onChange={setCode} ariaLabel={t('graphiques.filiere', 'Filière')}
          options={g.filieres.map(x => ({ value: x.code, label: `${x.code} · ${x.classe}` }))} />
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {legende}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTableau(x => !x)}>{tableau ? t('graphiques.voir_graphiques', 'Voir les graphiques') : t('graphiques.voir_tableau', 'Voir en tableau')}</button>
      </div>
      <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: 0 }}>{t('graphiques.aide', 'Notes sur {{e}}. La moyenne de la classe s’affiche à partir de 3 notes.', { e: g.echelle })}</p>

      {tableau ? <Tableau f={f} periodes={g.periodes} libelle={libelle} nomMatiere={nomMatiere} /> : (<>
        <section className="card card-pad" aria-label={t('graphiques.generale', 'Moyenne générale par période')}>
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>{t('graphiques.generale', 'Moyenne générale par période')}</h3>
          {f.generale.some(p => p.eleve != null)
            ? <BarresPeriodes points={f.generale} echelle={borne} libelle={libelle} t={t} />
            : <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>{t('graphiques.pas_de_bulletin', 'Pas encore de bulletin.')}</div>}
        </section>

        <section className="card card-pad" aria-label={t('graphiques.par_matiere', 'Par matière')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <h3 style={{ fontSize: 14, fontWeight: 600 }}>{t('graphiques.par_matiere', 'Par matière')}</h3>
            <Segmented size="sm" variant="neutral" value={String(periode)} onChange={v => setPeriode(Number(v))} ariaLabel={t('graphiques.periode', 'Période')}
              options={g.periodes.map(p => ({ value: String(p), label: libelle(p) }))} />
          </div>
          <PointsMatieres matieres={f.matieres} periode={periode} echelle={borne} nomMatiere={nomMatiere} t={t} />
        </section>

        <section className="card card-pad" aria-label={t('graphiques.evolution', 'Évolution')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <h3 style={{ fontSize: 14, fontWeight: 600 }}>{t('graphiques.evolution', 'Évolution')}</h3>
            <select className="input" value={matiere.id} onChange={e => setMatiereId(e.target.value)} aria-label={t('graphiques.matiere', 'Matière')} style={{ maxWidth: 220 }}>
              {f.matieres.map(m => <option key={m.id} value={m.id}>{nomMatiere(m)}</option>)}
            </select>
          </div>
          <Evolution points={matiere.points} echelle={borne} libelle={libelle} t={t} />
        </section>
      </>)}
    </div>
  );
}

type T = TFunction;

// Barres groupées enfant / classe par période (une seule échelle verticale 0 → échelle).
function BarresPeriodes({ points, echelle, libelle, t }: { points: Point[]; echelle: number; libelle: (p: number) => string; t: T }) {
  const H = 150, larg = 300, pas = larg / points.length, barre = Math.min(26, pas / 3.2), haut = 18;
  const y = (v: number) => haut + H - (v / echelle) * H;
  return (
    <svg viewBox={`0 0 ${larg} ${H + haut + 28}`} width="100%" role="img" aria-label={t('graphiques.generale', 'Moyenne générale par période')} style={{ maxWidth: 520, display: 'block', direction: 'ltr' }}>
      {[0, 0.5, 1].map(k => (
        <g key={k}>
          <line x1={0} x2={larg} y1={y(echelle * k)} y2={y(echelle * k)} stroke="var(--rule)" strokeWidth={1} />
          <text x={2} y={y(echelle * k) - 3} fontSize={9} fill="var(--ink-4)">{fmt(echelle * k)}</text>
        </g>
      ))}
      {points.map((p, i) => {
        const cx = pas * i + pas / 2;
        const barres: [number | null, string, string][] = [[p.eleve, ELEVE, t('graphiques.enfant', 'Votre enfant')], [p.classe?.moyenne ?? null, CLASSE, t('graphiques.classe', 'Moyenne de la classe')]];
        return (
          <g key={p.periode}>
            {barres.map(([v, couleur, nom], j) => v == null ? null : (
              <g key={j}>
                <path d={barreArrondie(cx + (j === 0 ? -barre - 1 : 1), y(v), barre, haut + H - y(v))} fill={couleur}>
                  <title>{`${libelle(p.periode)} — ${nom} : ${fmt(v)}`}</title>
                </path>
                <text x={cx + (j === 0 ? -barre / 2 - 1 : barre / 2 + 1)} y={y(v) - 4} fontSize={10} textAnchor="middle" fill="var(--ink-2)">{fmt(v)}</text>
              </g>
            ))}
            <text x={cx} y={haut + H + 16} fontSize={10} textAnchor="middle" fill="var(--ink-3)">{libelle(p.periode)}</text>
          </g>
        );
      })}
    </svg>
  );
}

// Barre aux extrémités hautes arrondies (4 px), ancrée sur la ligne de base.
function barreArrondie(x: number, y: number, l: number, h: number) {
  const r = Math.min(4, h, l / 2);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + l - r} Q${x + l},${y} ${x + l},${y + r} V${y + h} Z`;
}

// Une ligne par matière : la plage min–max de la classe, la moyenne de la classe (trait), l'enfant (point).
function PointsMatieres({ matieres, periode, echelle, nomMatiere, t }: { matieres: Matiere[]; periode: number; echelle: number; nomMatiere: (m: Matiere) => string; t: T }) {
  const lignes = matieres.map(m => ({ m, p: m.points.find(x => x.periode === periode)! })).filter(l => l.p && (l.p.eleve != null || l.p.classe));
  if (lignes.length === 0) return <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>{t('graphiques.pas_de_note_periode', 'Pas de note pour cette période.')}</div>;
  const pct = (v: number) => `${(v / echelle) * 100}%`;
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {lignes.map(({ m, p }) => (
        <div key={m.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 30%) 1fr auto', gap: 10, alignItems: 'center', fontSize: 13 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={nomMatiere(m)}>{nomMatiere(m)}</span>
          <div style={{ position: 'relative', height: 18 }} role="img"
            aria-label={`${nomMatiere(m)} : ${p.eleve != null ? fmt(p.eleve) : '—'}${p.classe ? `, ${t('graphiques.classe', 'Moyenne de la classe')} ${fmt(p.classe.moyenne)}` : ''}`}>
            <div style={{ position: 'absolute', insetInline: 0, top: 8, height: 2, background: 'var(--rule)', borderRadius: 1 }} />
            {p.classe && <>
              <div title={`${t('graphiques.plage', 'De {{min}} à {{max}} dans la classe', { min: fmt(p.classe.min), max: fmt(p.classe.max) })}`}
                style={{ position: 'absolute', insetInlineStart: pct(p.classe.min), width: `calc(${pct(p.classe.max)} - ${pct(p.classe.min)})`, top: 5, height: 8, borderRadius: 4, background: CLASSE, opacity: 0.22 }} />
              <div title={`${t('graphiques.classe', 'Moyenne de la classe')} : ${fmt(p.classe.moyenne)}`}
                style={{ position: 'absolute', insetInlineStart: `calc(${pct(p.classe.moyenne)} - 1px)`, top: 1, width: 2, height: 16, borderRadius: 1, background: CLASSE }} />
            </>}
            {p.eleve != null && (
              <div title={`${t('graphiques.enfant', 'Votre enfant')} : ${fmt(p.eleve)}`}
                style={{ position: 'absolute', insetInlineStart: `calc(${pct(p.eleve)} - 6px)`, top: 3, width: 12, height: 12, borderRadius: 6, background: ELEVE, boxShadow: '0 0 0 2px var(--card)' }} />
            )}
          </div>
          <span className="mono" dir="ltr" style={{ fontSize: 12, color: 'var(--ink-2)', minWidth: 74, textAlign: 'end' }}>
            {p.eleve != null ? fmt(p.eleve) : '—'}{p.classe ? <span style={{ color: 'var(--ink-4)' }}> · {fmt(p.classe.moyenne)}</span> : null}
          </span>
        </div>
      ))}
      <div style={{ fontSize: 11, color: 'var(--ink-4)' }}>{t('graphiques.lecture', 'Point : votre enfant · trait : moyenne de la classe · bande : de la plus basse à la plus haute note de la classe.')}</div>
    </div>
  );
}

// Courbes enfant / classe d'une matière au fil des périodes.
function Evolution({ points, echelle, libelle, t }: { points: Point[]; echelle: number; libelle: (p: number) => string; t: T }) {
  const H = 130, larg = 300, haut = 12, marge = 48;
  const x = (i: number) => marge + (points.length === 1 ? (larg - 2 * marge) / 2 : (i * (larg - 2 * marge)) / (points.length - 1));
  const y = (v: number) => haut + H - (v / echelle) * H;
  const series: [string, string, (p: Point) => number | null][] = [
    [t('graphiques.classe', 'Moyenne de la classe'), CLASSE, p => p.classe?.moyenne ?? null],
    [t('graphiques.enfant', 'Votre enfant'), ELEVE, p => p.eleve],
  ];
  return (
    <svg viewBox={`0 0 ${larg} ${H + haut + 26}`} width="100%" role="img" aria-label={t('graphiques.evolution', 'Évolution')} style={{ maxWidth: 460, display: 'block', direction: 'ltr' }}>
      {[0, 0.5, 1].map(k => (
        <g key={k}>
          <line x1={28} x2={larg - 8} y1={y(echelle * k)} y2={y(echelle * k)} stroke="var(--rule)" strokeWidth={1} />
          <text x={2} y={y(echelle * k) + 3} fontSize={9} fill="var(--ink-4)">{fmt(echelle * k)}</text>
        </g>
      ))}
      {series.map(([nom, couleur, val]) => {
        const pts = points.map((p, i) => ({ i, v: val(p), p })).filter(q => q.v != null) as { i: number; v: number; p: Point }[];
        return (
          <g key={nom}>
            {pts.length > 1 && <polyline points={pts.map(q => `${x(q.i)},${y(q.v)}`).join(' ')} fill="none" stroke={couleur} strokeWidth={2} strokeLinejoin="round" />}
            {pts.map(q => (
              <circle key={q.i} cx={x(q.i)} cy={y(q.v)} r={4.5} fill={couleur} stroke="var(--card)" strokeWidth={2}>
                <title>{`${libelle(q.p.periode)} — ${nom} : ${fmt(q.v)}`}</title>
              </circle>
            ))}
          </g>
        );
      })}
      {points.map((p, i) => <text key={p.periode} x={x(i)} y={haut + H + 16} fontSize={9} textAnchor="middle" fill="var(--ink-3)">{libelle(p.periode)}</text>)}
    </svg>
  );
}

// Vue tableau (accessibilité, impression) : mêmes données que les graphiques.
function Tableau({ f, periodes, libelle, nomMatiere }: { f: Filiere; periodes: number[]; libelle: (p: number) => string; nomMatiere: (m: Matiere) => string }) {
  const { t } = useTranslation();
  // « 12,5 (10,2 · 6–15) » : la note, puis la moyenne et la plage de la classe (sinon visibles seulement au survol).
  const cellule = (p?: Point) => p ? `${p.eleve != null ? fmt(p.eleve) : '—'}${p.classe ? ` (${fmt(p.classe.moyenne)} · ${fmt(p.classe.min)}–${fmt(p.classe.max)})` : ''}` : '—';
  return (
    <div className="card" style={{ overflowX: 'auto' }}>
      <table className="table" style={{ width: '100%', fontSize: 13 }}>
        <caption style={{ textAlign: 'start', padding: 8, fontSize: 12, color: 'var(--ink-4)' }}>{t('graphiques.legende_tableau', 'Note de votre enfant (moyenne de la classe · note la plus basse–la plus haute)')}</caption>
        <thead><tr><th style={{ textAlign: 'start' }}>{t('graphiques.matiere', 'Matière')}</th>{periodes.map(p => <th key={p}>{libelle(p)}</th>)}</tr></thead>
        <tbody>
          <tr><td><strong>{t('graphiques.generale_court', 'Moyenne générale')}</strong></td>{periodes.map(p => <td key={p} className="num" style={{ textAlign: 'center' }}>{cellule(f.generale.find(x => x.periode === p))}</td>)}</tr>
          {f.matieres.map(m => <tr key={m.id}><td>{nomMatiere(m)}</td>{periodes.map(p => <td key={p} className="num" style={{ textAlign: 'center' }}>{cellule(m.points.find(x => x.periode === p))}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
