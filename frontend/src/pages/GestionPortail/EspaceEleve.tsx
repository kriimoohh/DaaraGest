import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { useAuthStore } from '../../store/authStore';
import { API_BASE } from '../../lib/api';
import { toast } from '../../store/toastStore';
import { Button } from '../../components/ui/Button';
import { confirmer } from '../../store/confirmStore';
import { Select } from '../../components/ui/Select';

interface Niveau { id: string; libelle: string; espace_eleve: boolean }
type Etat = 'non_eligible' | 'aucun' | 'a_activer' | 'actif' | 'desactive';
interface EleveCompte { id: string; prenom_fr: string; nom_fr: string; matricule: string; etat: Etat; derniere_connexion: string | null }
interface Classe { id: string; nom_fr: string }

const BADGE: Record<Etat, string> = { non_eligible: 'badge-neutral', aucun: 'badge-warning', a_activer: 'badge-info', actif: 'badge-success', desactive: 'badge-danger' };
const ROLES_NIVEAUX = ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire'];

// Télécharge un PDF produit par une route POST (cookies de session du personnel).
async function telechargerPdf(chemin: string, corps: object | undefined, nom: string): Promise<number | null> {
  const res = await fetch(`${API_BASE}${chemin}`, { method: 'POST', headers: corps ? { 'Content-Type': 'application/json' } : {}, credentials: 'include', body: corps ? JSON.stringify(corps) : undefined });
  if (!res.ok) { const e = await res.json().catch(() => ({ error: 'Erreur' })); throw new Error(e.error ?? 'Erreur'); }
  const n = res.headers.get('X-Fiches');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = nom; a.click();
  URL.revokeObjectURL(url);
  return n ? Number(n) : null;
}

// Onglet « Espace élève » (lot F) : niveaux ouverts, comptes par classe, fiches de connexion.
// Le mot de passe donné par l'école n'existe en clair que sur la fiche imprimée.
export function EspaceEleve() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const role = useAuthStore(s => s.user?.role ?? '');
  const locale = i18n.language.startsWith('ar') ? 'ar-SN' : 'fr-FR';
  const [niveaux, setNiveaux] = useState<Niveau[]>([]);
  const [classes, setClasses] = useState<Classe[]>([]);
  const [classeId, setClasseId] = useState('');
  const [eleves, setEleves] = useState<EleveCompte[] | null>(null);
  const [classeOuverte, setClasseOuverte] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const peutNiveaux = ROLES_NIVEAUX.includes(role);

  useEffect(() => {
    api.get<Niveau[]>('/api/v1/acces-eleves/niveaux').then(setNiveaux).catch(() => undefined);
    api.get<Classe[]>('/api/v1/classes').then(c => setClasses([...c].sort((a, b) => a.nom_fr.localeCompare(b.nom_fr)))).catch(() => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const chargerClasse = async (id = classeId) => {
    if (!id) { setEleves(null); return; }
    try {
      const r = await api.get<{ classe: { ouvert: boolean }; eleves: EleveCompte[] }>(`/api/v1/acces-eleves/classes/${id}`);
      setEleves(r.eleves); setClasseOuverte(r.classe.ouvert);
    } catch (err) { toast.error((err as Error).message); }
  };
  useEffect(() => { void chargerClasse(); }, [classeId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function basculerNiveau(n: Niveau) {
    const ids = niveaux.filter(x => (x.id === n.id ? !x.espace_eleve : x.espace_eleve)).map(x => x.id);
    try { setNiveaux(await api.put<Niveau[]>('/api/v1/acces-eleves/niveaux', { niveau_ids: ids })); await chargerClasse(); }
    catch (err) { toast.error((err as Error).message); }
  }

  async function fiches(tous: boolean) {
    if (tous && !(await confirmer({ message: t('espace_eleve.confirmer_tous', 'Tous les mots de passe de la classe vont changer, et les élèves déjà connectés seront déconnectés. Continuer ?'), danger: true }))) return;
    setBusy('fiches');
    try {
      const classe = classes.find(c => c.id === classeId)?.nom_fr ?? 'classe';
      const n = await telechargerPdf('/api/v1/acces-eleves/fiches', { classe_id: classeId, tous }, `fiches_espace_eleve_${classe.replace(/[^\w-]+/g, '_')}.pdf`);
      toast.success(t('espace_eleve.fiches_ok', '{{n}} fiche(s) prête(s) à imprimer.', { n: n ?? 0 }));
      await chargerClasse();
    } catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  async function reinitialiser(e: EleveCompte) {
    if (!(await confirmer({ message: t('espace_eleve.confirmer_reinit', 'Nouveau mot de passe pour {{nom}} ? Ses appareils seront déconnectés.', { nom: `${e.prenom_fr} ${e.nom_fr}` }), danger: true }))) return;
    setBusy(e.id);
    try { await telechargerPdf(`/api/v1/acces-eleves/eleves/${e.id}/reinitialiser`, undefined, `fiche_eleve_${e.matricule}.pdf`); await chargerClasse(); }
    catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  async function activer(e: EleveCompte, actif: boolean) {
    setBusy(e.id);
    try { await api.patch(`/api/v1/acces-eleves/eleves/${e.id}`, { actif }); await chargerClasse(); }
    catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
  }

  const sansCompte = eleves?.filter(e => e.etat === 'aucun').length ?? 0;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card card-pad">
        <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>{t('espace_eleve.niveaux_titre', 'Niveaux ouverts à l’espace élève')}</h3>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 10 }}>{t('espace_eleve.niveaux_aide', 'Les élèves de ces niveaux peuvent se connecter avec leur matricule et un mot de passe remis par l’école. Les parents ne peuvent pas couper cet accès.')}</p>
        {niveaux.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>{t('espace_eleve.aucun_niveau', 'Aucun niveau défini. Créez les niveaux dans Paramètres.')}</div> : (
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            {niveaux.map(n => (
              <label key={n.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
                <input type="checkbox" checked={n.espace_eleve} disabled={!peutNiveaux} onChange={() => void basculerNiveau(n)} /> {n.libelle}
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="card card-pad" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
          <div style={{ minWidth: 220 }}>
            <Select label={t('espace_eleve.classe', 'Classe')} value={classeId} onChange={e => setClasseId(e.target.value)}
              options={[{ value: '', label: '—' }, ...classes.map(c => ({ value: c.id, label: c.nom_fr }))]} />
          </div>
          {classeId && classeOuverte && (<>
            <Button loading={busy === 'fiches'} disabled={sansCompte === 0} onClick={() => void fiches(false)}>
              {t('espace_eleve.imprimer_nouveaux', 'Imprimer les fiches ({{n}} sans compte)', { n: sansCompte })}
            </Button>
            <Button variant="secondary" disabled={busy === 'fiches'} onClick={() => void fiches(true)}>{t('espace_eleve.imprimer_tous', 'Réimprimer toute la classe')}</Button>
          </>)}
        </div>
        {classeId && !classeOuverte && eleves && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>{t('espace_eleve.classe_fermee', 'Le niveau de cette classe n’est pas ouvert à l’espace élève.')}</div>}
        {eleves && eleves.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl tbl-compact">
              <thead><tr><th>{t('espace_eleve.eleve', 'Élève')}</th><th>{t('espace_eleve.matricule', 'Matricule')}</th><th>{t('espace_eleve.etat', 'État')}</th><th>{t('espace_eleve.derniere', 'Dernière connexion')}</th><th /></tr></thead>
              <tbody>
                {eleves.map(e => (
                  <tr key={e.id}>
                    <td>{e.prenom_fr} {e.nom_fr}</td>
                    <td className="mono" dir="ltr">{e.matricule}</td>
                    <td><span className={`badge ${BADGE[e.etat]}`}>{t(`espace_eleve.etat_${e.etat}`)}</span></td>
                    <td style={{ fontSize: 12, color: 'var(--ink-3)' }}>{e.derniere_connexion ? new Date(e.derniere_connexion).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '—'}</td>
                    <td style={{ textAlign: 'end', whiteSpace: 'nowrap' }}>
                      {e.etat !== 'non_eligible' && <Button size="sm" variant="ghost" loading={busy === e.id} onClick={() => void reinitialiser(e)}>{e.etat === 'aucun' ? t('espace_eleve.creer', 'Créer et imprimer') : t('espace_eleve.reinitialiser', 'Nouveau mot de passe')}</Button>}
                      {(e.etat === 'actif' || e.etat === 'a_activer') && <Button size="sm" variant="ghost" onClick={() => void activer(e, false)}>{t('espace_eleve.desactiver', 'Couper')}</Button>}
                      {e.etat === 'desactive' && <Button size="sm" variant="ghost" onClick={() => void activer(e, true)}>{t('espace_eleve.reactiver', 'Rétablir')}</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
