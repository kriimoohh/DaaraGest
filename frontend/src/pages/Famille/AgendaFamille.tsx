import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { clientFamille, NonConnecteError, type ClientEspace } from './api';

interface Changement { type: 'annule' | 'remplace'; remplacant: string | null; salle: string | null; commentaire: string | null }
interface Cours { heure_debut: string; heure_fin: string; matiere: string; matiere_ar: string | null; professeur: string | null; salle: string | null; changement?: Changement | null }
interface Devoir { id: string; matiere: string; matiere_ar: string | null; type: string; consigne: string }
interface Evenement { id: string; titre: string; type: string; description: string | null; date_debut: string; date_fin: string }
interface RdvAgenda { id: string; heure: string; lieu: string | null; motif: string; convocation: boolean }
interface Jour { date: string; jour: string; cours_annules: boolean; cours: Cours[]; devoirs: Devoir[]; evenements: Evenement[]; rendez_vous?: RdvAgenda[] }
export interface Agenda { debut: string; fin: string; precedente: string; suivante: string; jours: Jour[] }

const COULEUR_EVENEMENT: Record<string, string> = {
  vacances: 'var(--success)', fermeture: 'var(--danger)', examen: 'var(--warning)', reunion: 'var(--info)', evenement: 'var(--terra)',
};

// Agenda de la semaine d'un enfant : cours (emploi du temps de ses classes), devoirs à rendre,
// événements de l'école, rendez-vous confirmés pour ce numéro. Jours sans rien (dimanche…) masqués.
export function AgendaFamille({ eleveId, onDeconnecte, client }: { eleveId: string; onDeconnecte: () => void; client?: ClientEspace }) {
  const api = client ?? clientFamille(eleveId);
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const locale = ar ? 'ar-SN' : i18n.language.startsWith('en') ? 'en-GB' : 'fr-FR';
  const [semaine, setSemaine] = useState<string | null>(null); // null = semaine en cours
  const [agenda, setAgenda] = useState<Agenda | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    setErreur(null);
    api.appel<Agenda>(`${api.prefixe}/agenda${semaine ? `?semaine=${semaine}` : ''}`)
      .then(setAgenda)
      .catch(e => { if (e instanceof NonConnecteError) onDeconnecte(); else setErreur((e as Error).message); });
  }, [eleveId, semaine]); // eslint-disable-line react-hooks/exhaustive-deps

  if (erreur) return <div role="alert" className="card card-pad" style={{ color: 'var(--danger-text)' }}>{erreur}</div>;
  if (!agenda) return <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 32 }}>{t('portail_parent.chargement')}</div>;

  const aujourdhui = new Date().toISOString().slice(0, 10);
  const dateLongue = (iso: string) => {
    const d = new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    return d.charAt(0).toUpperCase() + d.slice(1); // « Lundi 23 novembre » (pas de majuscule au mois)
  };
  const dateCourte = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const matiere = (x: { matiere: string; matiere_ar: string | null }) => (ar && x.matiere_ar) || x.matiere;
  const jours = agenda.jours.filter(j => j.cours.length || j.devoirs.length || j.evenements.length || j.rendez_vous?.length || j.date === aujourdhui);
  const contientAujourdhui = agenda.debut <= aujourdhui && aujourdhui <= agenda.fin;

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSemaine(agenda.precedente)} aria-label={t('famille.agenda_precedente', 'Semaine précédente')}>
          {ar ? '→' : '←'} {t('famille.agenda_precedente', 'Semaine précédente')}
        </button>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
          {t('famille.agenda_semaine', 'Semaine du {{debut}} au {{fin}}', { debut: dateCourte(agenda.debut), fin: dateCourte(agenda.fin) })}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSemaine(agenda.suivante)} aria-label={t('famille.agenda_suivante', 'Semaine suivante')}>
          {t('famille.agenda_suivante', 'Semaine suivante')} {ar ? '←' : '→'}
        </button>
      </div>
      {!contientAujourdhui && (
        <div style={{ textAlign: 'center' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSemaine(null)}>{t('famille.agenda_cette_semaine', 'Revenir à cette semaine')}</button>
        </div>
      )}

      {jours.length === 0 && <div className="empty">{t('famille.agenda_vide', 'Rien de prévu cette semaine.')}</div>}

      {jours.map(j => (
        <section key={j.date} className="card card-pad" aria-label={dateLongue(j.date)}
          style={j.date === aujourdhui ? { borderColor: 'var(--terra)', boxShadow: '0 0 0 1px var(--terra)' } : undefined}>
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
            {dateLongue(j.date)}
            {j.date === aujourdhui && <span className="badge badge-accent">{t('famille.agenda_aujourdhui', 'Aujourd’hui')}</span>}
          </h3>

          {j.rendez_vous?.map(r => (
            <div key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, marginBottom: 6, padding: '6px 8px', borderRadius: 'var(--r-md)', background: 'var(--terra-soft)' }}>
              <span dir="ltr" style={{ fontWeight: 600, flexShrink: 0 }}>{r.heure}</span>
              <div>
                <strong>{r.convocation ? t('rdv_famille.convocation', 'Convocation') : t('rdv_famille.rendez_vous', 'Rendez-vous')}</strong>
                {r.lieu && <span style={{ color: 'var(--ink-3)' }}> · {r.lieu}</span>}
                <div style={{ color: 'var(--ink-3)' }}>{r.motif}</div>
              </div>
            </div>
          ))}
          {j.evenements.map(e => (
            <div key={e.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, marginBottom: 6 }}>
              <span aria-hidden style={{ width: 8, height: 8, borderRadius: 4, marginTop: 5, flexShrink: 0, background: COULEUR_EVENEMENT[e.type] ?? 'var(--ink-3)' }} />
              <div>
                <strong>{e.titre}</strong>
                {e.date_debut !== e.date_fin && <span style={{ color: 'var(--ink-4)' }}> · {t('famille.agenda_du_au', 'du {{debut}} au {{fin}}', { debut: dateCourte(e.date_debut), fin: dateCourte(e.date_fin) })}</span>}
                {e.description && <div style={{ color: 'var(--ink-3)' }}>{e.description}</div>}
              </div>
            </div>
          ))}
          {j.cours_annules && <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 6 }}>{t('famille.agenda_pas_de_cours', 'Pas de cours ce jour-là.')}</div>}

          {j.cours.length > 0 && (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
              {j.cours.map((c, i) => (
                <li key={i} style={{ display: 'flex', gap: 10, fontSize: 13 }}>
                  <span className="mono" dir="ltr" style={{ color: 'var(--ink-3)', minWidth: 92 }}>{c.heure_debut}–{c.heure_fin}</span>
                  <span>
                    <strong style={{ textDecoration: c.changement?.type === 'annule' ? 'line-through' : undefined, color: c.changement?.type === 'annule' ? 'var(--ink-4)' : undefined }}>{matiere(c)}</strong>
                    {c.changement?.type === 'annule' ? (
                      <span className="badge badge-danger" style={{ marginInlineStart: 6 }}>{t('changements_cours.cours_annule', 'Cours annulé')}</span>
                    ) : c.changement?.type === 'remplace' ? (
                      <span style={{ color: 'var(--ink-3)' }}> · {t('changements_cours.remplace_par', 'Remplacé par {{nom}}', { nom: c.changement.remplacant ?? '—' })}
                        {(c.changement.salle || c.salle) && ` · ${t('famille.agenda_salle', 'salle {{salle}}', { salle: c.changement.salle || c.salle })}`}</span>
                    ) : (c.professeur || c.salle) && <span style={{ color: 'var(--ink-4)' }}> · {[c.professeur, c.salle && t('famille.agenda_salle', 'salle {{salle}}', { salle: c.salle })].filter(Boolean).join(' · ')}</span>}
                    {c.changement?.commentaire && <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)' }}>{c.changement.commentaire}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {j.devoirs.length > 0 && (
            <div style={{ marginTop: 10, borderTop: '1px solid var(--rule)', paddingTop: 8 }}>
              <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ink-4)', marginBottom: 4 }}>{t('famille.agenda_a_rendre', 'À faire pour ce jour')}</div>
              {j.devoirs.map(d => (
                <div key={d.id} style={{ fontSize: 13, marginBottom: 4 }}>
                  <strong>{matiere(d)}</strong> — {d.consigne}
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
