import { useState, type MouseEvent } from 'react';
import { fmtDate, fmtNumber } from '../../lib/dates';
import { graduations } from './mesures';

// Petits graphiques SVG du tableau de bord de la plateforme (pas de bibliothèque : même approche que
// les graphiques de l'espace famille). Traits fins, grille discrète, info-bulle au survol, nom de
// chaque série au bout de sa courbe (l'identité ne repose jamais sur la seule couleur).
// Les SVG restent en sens gauche → droite (axe du temps) même en arabe : sinon text-anchor s'inverse.

export interface Serie { cle: string; libelle: string; couleur: string; valeurs: number[] }

const H = 180, HAUT = 10, BAS = 22, GAUCHE = 36, DROITE_LIBELLES = 86;
const jourCourt = (iso: string) => fmtDate(`${iso}T12:00:00Z`, { day: 'numeric', month: 'short' });

// `pct` : position horizontale du point survolé, en % de la largeur du graphique (le SVG s'adapte à
// son conteneur ; l'info-bulle est donc placée en %).
function Infobulle({ pct, titre, lignes }: { pct: number; titre: string; lignes: { couleur?: string; texte: string }[] }) {
  // À côté du trait de lecture (jamais dessus) : à droite dans la moitié gauche, à gauche sinon.
  const aDroite = pct < 50;
  return (
    <div role="status" style={{
      position: 'absolute', top: 0, left: `${pct}%`, transform: aDroite ? 'translateX(12px)' : 'translateX(calc(-100% - 12px))', width: 170, pointerEvents: 'none',
      background: 'var(--card)', border: '1px solid var(--rule)', borderRadius: 8, padding: '6px 8px',
      fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)', zIndex: 1,
    }}>
      <div style={{ color: 'var(--ink-3)', marginBottom: 2 }}>{titre}</div>
      {lignes.map(l => (
        <div key={l.texte} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {l.couleur && <span aria-hidden style={{ width: 10, height: 2, background: l.couleur, display: 'inline-block' }} />}
          <span>{l.texte}</span>
        </div>
      ))}
    </div>
  );
}

/** Une ou plusieurs courbes sur les jours de la période. */
// `jours` : abscisses (jours ISO par défaut) ; `formatX` les met en forme (heures, par exemple).
export function CourbesJour({ jours, series, aria, formatX = jourCourt, formatY = fmtNumber }: {
  jours: string[]; series: Serie[]; aria: string; formatX?: (v: string) => string; formatY?: (v: number) => string;
}) {
  const [survol, setSurvol] = useState<number | null>(null);
  const larg = 640;
  const zone = larg - GAUCHE - DROITE_LIBELLES;
  const ticks = graduations(Math.max(1, ...series.flatMap(s => s.valeurs)));
  const max = ticks[ticks.length - 1];
  const x = (i: number) => GAUCHE + (jours.length <= 1 ? zone / 2 : (i / (jours.length - 1)) * zone);
  const y = (v: number) => HAUT + H - (v / max) * H;

  const surMouvement = (e: MouseEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * zone;
    setSurvol(Math.max(0, Math.min(jours.length - 1, Math.round((px / zone) * (jours.length - 1)))));
  };

  // Noms au bout des courbes, écartés verticalement s'ils se chevauchent.
  const fins = series.map(s => ({ s, y: y(s.valeurs[s.valeurs.length - 1] ?? 0) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < fins.length; i++) if (fins[i].y - fins[i - 1].y < 13) fins[i].y = fins[i - 1].y + 13;

  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${larg} ${H + HAUT + BAS}`} width="100%" role="img" aria-label={aria} style={{ display: 'block', overflow: 'visible', direction: 'ltr' }}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={GAUCHE} x2={GAUCHE + zone} y1={y(t)} y2={y(t)} stroke="var(--rule)" strokeWidth={1} />
            <text x={GAUCHE - 6} y={y(t) + 4} textAnchor="end" fontSize={10} fill="var(--ink-3)">{formatY(t)}</text>
          </g>
        ))}
        {[0, Math.floor((jours.length - 1) / 2), jours.length - 1].filter((v, i, a) => a.indexOf(v) === i && jours[v]).map(i => (
          <text key={i} x={x(i)} y={HAUT + H + 16} textAnchor={i === 0 ? 'start' : i === jours.length - 1 ? 'end' : 'middle'} fontSize={10} fill="var(--ink-3)">{formatX(jours[i])}</text>
        ))}
        {survol !== null && <line x1={x(survol)} x2={x(survol)} y1={HAUT} y2={HAUT + H} stroke="var(--ink-3)" strokeWidth={1} strokeDasharray="3 3" />}
        {series.map(s => (
          <g key={s.cle}>
            <polyline points={s.valeurs.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={s.couleur} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {survol !== null && <circle cx={x(survol)} cy={y(s.valeurs[survol] ?? 0)} r={4} fill={s.couleur} stroke="var(--card)" strokeWidth={2} />}
          </g>
        ))}
        {fins.map(({ s, y: yy }) => (
          <text key={s.cle} x={GAUCHE + zone + 6} y={yy + 4} fontSize={11} fill="var(--ink-2)">{s.libelle}</text>
        ))}
        <rect x={GAUCHE} y={HAUT} width={zone} height={H} fill="transparent" onMouseMove={surMouvement} onMouseLeave={() => setSurvol(null)} />
      </svg>
      {survol !== null && (
        <Infobulle pct={(x(survol) / larg) * 100} titre={formatX(jours[survol])}
          lignes={series.map(s => ({ couleur: s.couleur, texte: `${s.libelle} : ${formatY(s.valeurs[survol] ?? 0)}` }))} />
      )}
    </div>
  );
}

/** Colonnes fines, une par jour (une seule série). */
export function ColonnesJour({ jours, valeurs, couleur, aria, detail }: {
  jours: string[]; valeurs: number[]; couleur: string; aria: string; detail?: (i: number) => string | null;
}) {
  const [survol, setSurvol] = useState<number | null>(null);
  const larg = 640, zone = larg - GAUCHE - 8, h = 120;
  const ticks = graduations(Math.max(1, ...valeurs));
  const max = ticks[ticks.length - 1];
  const pas = zone / Math.max(1, jours.length);
  const barre = Math.max(2, Math.min(14, pas - 2));
  const y = (v: number) => HAUT + h - (v / max) * h;
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${larg} ${h + HAUT + BAS}`} width="100%" role="img" aria-label={aria} style={{ display: 'block', direction: 'ltr' }}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={GAUCHE} x2={GAUCHE + zone} y1={y(t)} y2={y(t)} stroke="var(--rule)" strokeWidth={1} />
            <text x={GAUCHE - 6} y={y(t) + 4} textAnchor="end" fontSize={10} fill="var(--ink-3)">{fmtNumber(t)}</text>
          </g>
        ))}
        {valeurs.map((v, i) => {
          const cx = GAUCHE + i * pas + pas / 2;
          const hauteur = Math.max(v > 0 ? 1 : 0, HAUT + h - y(v));
          return (
            <g key={jours[i]} onMouseEnter={() => setSurvol(i)} onMouseLeave={() => setSurvol(null)}>
              <rect x={GAUCHE + i * pas} y={HAUT} width={pas} height={h} fill="transparent" />
              <rect x={cx - barre / 2} y={HAUT + h - hauteur} width={barre} height={hauteur} rx={Math.min(2, barre / 2)}
                fill={couleur} opacity={survol === null || survol === i ? 1 : 0.55} />
            </g>
          );
        })}
        {[0, jours.length - 1].filter((v, i, a) => a.indexOf(v) === i && jours[v]).map(i => (
          <text key={i} x={GAUCHE + i * pas + pas / 2} y={HAUT + h + 16} textAnchor={i === 0 ? 'start' : 'end'} fontSize={10} fill="var(--ink-3)">{jourCourt(jours[i])}</text>
        ))}
      </svg>
      {survol !== null && (
        <Infobulle pct={((GAUCHE + survol * pas + pas / 2) / larg) * 100} titre={jourCourt(jours[survol])}
          lignes={[{ couleur, texte: fmtNumber(valeurs[survol]) }, ...(detail?.(survol) ? [{ texte: detail(survol)! }] : [])]} />
      )}
    </div>
  );
}

/** Classement horizontal : une barre fine par élément, valeur et détail en texte. */
export function BarresListe({ items, couleur = 'var(--serie-personnel)' }: {
  items: { cle: string; libelle: string; valeur: number; texteValeur: string; detail?: string }[]; couleur?: string;
}) {
  const max = Math.max(1, ...items.map(i => i.valeur));
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {items.map(i => (
        <div key={i.cle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, marginBottom: 4 }}>
            <span style={{ fontWeight: 600 }}>{i.libelle}</span>
            <span style={{ color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{i.texteValeur}</span>
          </div>
          <div style={{ height: 8, background: 'var(--paper)', borderRadius: 4 }} title={i.detail}>
            <div style={{ width: `${(i.valeur / max) * 100}%`, minWidth: i.valeur > 0 ? 4 : 0, height: 8, background: couleur, borderRadius: 4 }} />
          </div>
          {i.detail && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 3 }}>{i.detail}</div>}
        </div>
      ))}
    </div>
  );
}
