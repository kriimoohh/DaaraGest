import { useState, useEffect } from 'react';
import { Segmented } from '../../components/ui/Segmented';
import { ChangementsCours } from './ChangementsCours';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../../components/ui/PageHeader';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { useApi } from '../../hooks/useApi';
import { toast } from '../../store/toastStore';
import { useAnneeScolaire } from '../../store/anneeStore';
import { confirmer } from '../../store/confirmStore';
import { useAuthStore } from '../../store/authStore';

// ── Types ─────────────────────────────────────────────────────────────────────

interface AnneeScolaire { id: string; libelle: string; active: boolean }
interface Classe { id: string; nom_fr: string; filiere: string }
interface Matiere { id: string; nom_fr: string; nom_ar: string; filiere: string }
// GET /api/v1/personnel renvoie des Utilisateur avec leur fiche Personnel imbriquée.
interface PersonnelRow {
  id: string;
  nom_fr: string;
  prenom_fr: string;
  personnel: { id: string } | null;
}
interface Creneau {
  id: string;
  jour: string;
  heure_debut: string;
  heure_fin: string;
  salle: string | null;
  classe: { id: string; nom_fr: string; filiere: string };
  matiere: { id: string; nom_fr: string; nom_ar: string };
  personnel: { id: string; utilisateur: { nom_fr: string; prenom_fr: string } } | null;
}

// ── Constantes ────────────────────────────────────────────────────────────────

const TOUS_LES_JOURS = [
  { value: 'lundi',    label: 'emploi_du_temps.jour_lundi' },
  { value: 'mardi',    label: 'emploi_du_temps.jour_mardi' },
  { value: 'mercredi', label: 'emploi_du_temps.jour_mercredi' },
  { value: 'jeudi',    label: 'emploi_du_temps.jour_jeudi' },
  { value: 'vendredi', label: 'emploi_du_temps.jour_vendredi' },
  { value: 'samedi',   label: 'emploi_du_temps.jour_samedi' },
];

const ROLES_EDIT = ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire'];
// Changements de cours (annulé / remplacé un jour donné) : vie scolaire et direction (lot D1).
const ROLES_CHANGEMENTS = [...ROLES_EDIT, 'agent de scolarité'];

function getCreneauColor(filiere: string) {
  // Tokens daara : FR → indigo (cachet officiel), AR → sahel (or, mention)
  if (filiere === 'FR') return { bg: 'var(--indigo-soft)', border: 'var(--info-border)', text: 'var(--indigo-ink)' };
  if (filiere === 'AR') return { bg: 'var(--sahel-soft)', border: 'var(--warning-border)', text: 'var(--sahel-ink)' };
  return { bg: 'var(--paper-2)', border: 'var(--rule)', text: 'var(--ink)' };
}

// ── Composant créneau card ─────────────────────────────────────────────────────

function CreneauCard({
  creneau,
  canEdit,
  onDelete,
}: {
  creneau: Creneau;
  canEdit: boolean;
  onDelete: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const colors = getCreneauColor(creneau.classe.filiere);
  const profName = creneau.personnel
    ? `${creneau.personnel.utilisateur.prenom_fr} ${creneau.personnel.utilisateur.nom_fr}`
    : '—';

  return (
    <div
      onClick={() => setExpanded(v => !v)}
      style={{
        background: colors.bg,
        border: `1px solid ${colors.border}`,
        borderRadius: 8,
        padding: '8px 10px',
        cursor: 'pointer',
        transition: 'box-shadow 0.15s',
        position: 'relative',
      }}
    >
      <div style={{ fontWeight: 600, fontSize: 13, color: colors.text, marginBottom: 2 }}>
        {creneau.matiere.nom_fr}
      </div>
      <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
        {creneau.heure_debut.slice(0, 5)} – {creneau.heure_fin.slice(0, 5)}
      </div>
      <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 2 }}>{profName}</div>
      {creneau.salle && (
        <div style={{ fontSize: 11, color: 'var(--ink-4)' }}>{t('emploi_du_temps.salle_label')} {creneau.salle}</div>
      )}
      {expanded && canEdit && (
        <div
          onClick={e => { e.stopPropagation(); onDelete(creneau.id); }}
          style={{ marginTop: 8 }}
        >
          <button
            style={{
              fontSize: 11,
              padding: '3px 10px',
              borderRadius: 99,
              border: 'none',
              cursor: 'pointer',
              background: 'var(--danger)',
              color: '#fff',
              fontWeight: 500,
            }}
          >
            Supprimer
          </button>
        </div>
      )}
    </div>
  );
}

const LIBELLES_CHAMPS = {
  jour: 'emploi_du_temps.jour', heure_debut: 'emploi_du_temps.heure_debut', heure_fin: 'emploi_du_temps.heure_fin',
  classe_id: 'emploi_du_temps.classe', matiere_id: 'emploi_du_temps.matiere', personnel_id: 'emploi_du_temps.professeur',
};
type ChampRequis = keyof typeof LIBELLES_CHAMPS;
const CHAMPS_REQUIS = Object.keys(LIBELLES_CHAMPS) as ChampRequis[];

// ── Page principale ───────────────────────────────────────────────────────────

export function EmploiDuTempsPage() {
  const { t } = useTranslation();
  const api = useApi();
  const { user } = useAuthStore();
  const canEdit = ROLES_EDIT.includes(user?.role ?? '');
  const canChanger = ROLES_CHANGEMENTS.includes(user?.role ?? '');
  const [vue, setVue] = useState<'semaine' | 'changements'>('semaine');

  const [annees, setAnnees] = useState<AnneeScolaire[]>([]);
  const [classes, setClasses] = useState<Classe[]>([]);
  const [matieres, setMatieres] = useState<Matiere[]>([]);
  const [professeurs, setProfesseurs] = useState<PersonnelRow[]>([]);
  const [creneaux, setCreneaux] = useState<Creneau[]>([]);
  const [joursActifs, setJoursActifs] = useState<string[]>(['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi']);
  const [anneeId, setAnneeId] = useAnneeScolaire();
  const [classeId, setClasseId] = useState('');
  const [loading, setLoading] = useState(false);

  // Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    jour: '',
    heure_debut: '',
    heure_fin: '',
    classe_id: '',
    matiere_id: '',
    personnel_id: '',
    salle: '',
  });

  // Champs obligatoires laissés vides au dernier essai : signalés sous le champ jusqu'à ce qu'il soit rempli.
  const [manquants, setManquants] = useState<ChampRequis[]>([]);
  const erreur = (c: ChampRequis) => (manquants.includes(c) && !form[c] ? t('emploi_du_temps.champ_obligatoire') : undefined);

  // Load années scolaires + jours actifs depuis les paramètres
  useEffect(() => {
    api.get<AnneeScolaire[]>('/api/v1/annees-scolaires').then(r => {
      const list = r ?? [];
      setAnnees(list);
      /* année courante gérée par le store global */
    }).catch(() => {});

    api.get<{ jours_cours?: string[] }>('/api/v1/parametres/notes/politique').then(r => {
      const jours = r?.jours_cours;
      if (Array.isArray(jours) && jours.length > 0) setJoursActifs(jours);
    }).catch(() => {});
  }, []);

  // Load classes when annee changes
  useEffect(() => {
    if (!anneeId) return;
    setClasseId('');
    api.get<Classe[]>(`/api/v1/classes?annee_scolaire_id=${anneeId}&limit=100`)
      .then(r => setClasses(r ?? []))
      .catch(() => {});
  }, [anneeId]);

  // Load matieres & professeurs for modal
  useEffect(() => {
    if (!canEdit) return;
    api.get<Matiere[]>('/api/v1/matieres?limit=200').then(r => setMatieres(r ?? [])).catch(() => {});
    api.get<{ data: PersonnelRow[] }>('/api/v1/personnel?limit=200').then(r => setProfesseurs(r?.data ?? [])).catch(() => {});
  }, [canEdit]);

  // Load emploi du temps
  const chargerEmploi = async () => {
    if (!anneeId || !classeId) return;
    setLoading(true);
    try {
      const data = await api.get<Creneau[]>(`/api/v1/emploi-du-temps?annee_scolaire_id=${anneeId}&classe_id=${classeId}`);
      setCreneaux(data ?? []);
    } catch (err) {
      toast.error((err as Error).message || t('common.chargement'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    chargerEmploi();
  }, [anneeId, classeId]);

  // Delete créneau
  const handleDelete = async (id: string) => {
    if (!(await confirmer({ message: t('emploi_du_temps.confirm_suppression'), danger: true }))) return;
    try {
      await api.delete(`/api/v1/emploi-du-temps/${id}`);
      toast.success(t('emploi_du_temps.creneau_supprime'));
      setCreneaux(prev => prev.filter(c => c.id !== id));
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  // Add créneau
  const handleAdd = async () => {
    const vides = CHAMPS_REQUIS.filter(c => !form[c]);
    setManquants(vides);
    if (vides.length) {
      toast.error(t('emploi_du_temps.champs_manquants', { champs: vides.map(c => t(LIBELLES_CHAMPS[c])).join(', ') }));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        jour: form.jour,
        heure_debut: form.heure_debut,
        heure_fin: form.heure_fin,
        classe_id: form.classe_id,
        matiere_id: form.matiere_id,
        personnel_id: form.personnel_id,
        salle: form.salle || undefined,
        annee_scolaire_id: anneeId,
      };
      await api.post('/api/v1/emploi-du-temps', payload);
      toast.success(t('emploi_du_temps.creneau_ajoute'));
      setModalOpen(false);
      setForm({ jour: '', heure_debut: '', heure_fin: '', classe_id: classeId, matiere_id: '', personnel_id: '', salle: '' });
      chargerEmploi();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openModal = () => {
    setForm({ jour: '', heure_debut: '', heure_fin: '', classe_id: classeId, matiere_id: '', personnel_id: '', salle: '' });
    setManquants([]);
    setModalOpen(true);
  };

  // Filtered matieres by selected classe filiere
  const selectedClasse = classes.find(c => c.id === form.classe_id) ?? classes.find(c => c.id === classeId);
  const filteredMatieres = selectedClasse
    ? matieres.filter(m => m.filiere === selectedClasse.filiere)
    : matieres;

  // Jours visibles (filtrés selon la config établissement)
  const JOURS = TOUS_LES_JOURS.filter(j => joursActifs.includes(j.value));

  // Group creneaux by jour
  const byJour: Record<string, Creneau[]> = {};
  for (const jour of joursActifs) byJour[jour] = [];
  for (const c of creneaux) {
    if (byJour[c.jour]) {
      byJour[c.jour].push(c);
      byJour[c.jour].sort((a, b) => a.heure_debut.localeCompare(b.heure_debut));
    }
  }

  return (
    <>
      <PageHeader
        title={t('emploi_du_temps.titre')}
        action={
          canEdit ? (
            <Button onClick={openModal} disabled={!classeId}>
              <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" style={{ marginInlineEnd: 6 }}>
                <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
              </svg>
              Ajouter un créneau
            </Button>
          ) : undefined
        }
      />

      {/* Filtres */}
      <div className="filter-row" style={{ marginBottom: 20 }}>
        <Select
          value={anneeId}
          onChange={e => setAnneeId(e.target.value)}
          options={annees.map(a => ({ value: a.id, label: a.libelle }))}
          placeholder={t('emploi_du_temps.annee_placeholder')}
        />
        <Select
          value={classeId}
          onChange={e => setClasseId(e.target.value)}
          options={classes.map(c => ({ value: c.id, label: c.nom_fr }))}
          placeholder={t('emploi_du_temps.classe_placeholder')}
        />
        {/* Filière legend */}
        <div style={{ display: 'flex', gap: 12, marginInlineStart: 'auto', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ width: 12, height: 12, borderRadius: 3, background: 'var(--indigo-soft)', border: '1px solid var(--info-border)' }} />
            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{t('emploi_du_temps.filiere_fr')}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ width: 12, height: 12, borderRadius: 3, background: 'var(--sahel-soft)', border: '1px solid var(--warning-border)' }} />
            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{t('emploi_du_temps.filiere_ar')}</span>
          </div>
        </div>
      </div>

      {canChanger && classeId && (
        <div style={{ marginBottom: 16 }}>
          <Segmented value={vue} onChange={v => setVue(v as typeof vue)} ariaLabel={t('emploi_du_temps.titre')} options={[
            { value: 'semaine', label: t('changements_cours.vue_semaine', 'Semaine type') },
            { value: 'changements', label: t('changements_cours.vue_changements', 'Changements (annulés, remplacés)') },
          ]} />
        </div>
      )}

      {/* Grille hebdomadaire */}
      {canChanger && classeId && vue === 'changements' ? (
        <ChangementsCours classeId={classeId} remplacants={professeurs.filter(p => p.personnel).map(p => ({ id: p.personnel!.id, nom: `${p.prenom_fr} ${p.nom_fr}` }))} />
      ) : !classeId ? (
        <div className="card empty" style={{ flexDirection: 'column', gap: 8, padding: 48 }}>
          <svg width={48} height={48} viewBox="0 0 24 24" fill="currentColor" style={{ color: 'var(--ink-4)' }}>
            <path d="M17 12h-5v5h5v-5zM16 1v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-1V1h-2zm3 18H5V8h14v11z" />
          </svg>
          <p style={{ color: 'var(--ink-3)' }}>{t('emploi_du_temps.selectionner_classe')}</p>
        </div>
      ) : loading ? (
        <div className="card empty">{t('emploi_du_temps.chargement')}</div>
      ) : (
        <div
          className="edt-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${JOURS.length}, 1fr)`,
            gap: 12,
          }}
        >
          {JOURS.map(jour => (
            <div key={jour.value}>
              {/* Jour header */}
              <div
                style={{
                  textAlign: 'center',
                  fontWeight: 600,
                  fontSize: 13,
                  padding: '8px 4px',
                  background: 'var(--paper-2)',
                  border: '1px solid var(--rule)',
                  borderRadius: '8px 8px 0 0',
                  color: 'var(--ink-2)',
                  marginBottom: 8,
                }}
              >
                {t(jour.label)}
              </div>
              {/* Créneaux */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 80 }}>
                {byJour[jour.value].length === 0 ? (
                  <div
                    style={{
                      padding: '12px 8px',
                      textAlign: 'center',
                      fontSize: 12,
                      color: 'var(--ink-4)',
                      border: '1px dashed var(--rule)',
                      borderRadius: 8,
                    }}
                  >
                    —
                  </div>
                ) : (
                  byJour[jour.value].map(c => (
                    <CreneauCard
                      key={c.id}
                      creneau={c}
                      canEdit={canEdit}
                      onDelete={handleDelete}
                    />
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal ajout créneau */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={t('emploi_du_temps.ajouter_creneau')}
        size="md"
        footer={
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>{t('actions.annuler')}</Button>
            <Button onClick={handleAdd} loading={saving}>{t('actions.ajouter')}</Button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Select
            label={t('emploi_du_temps.jour')}
            value={form.jour}
            error={erreur('jour')}
            onChange={e => setForm(f => ({ ...f, jour: e.target.value }))}
            options={JOURS.map(j => ({ value: j.value, label: t(j.label) }))}
            placeholder={t('emploi_du_temps.jour_placeholder')}
          />
          <div className="grid-stack" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Input
              label={t('emploi_du_temps.heure_debut')}
              type="time"
              value={form.heure_debut}
            error={erreur('heure_debut')}
              onChange={e => setForm(f => ({ ...f, heure_debut: e.target.value }))}
            />
            <Input
              label={t('emploi_du_temps.heure_fin')}
              type="time"
              value={form.heure_fin}
            error={erreur('heure_fin')}
              onChange={e => setForm(f => ({ ...f, heure_fin: e.target.value }))}
            />
          </div>
          <Select
            label={t('emploi_du_temps.classe')}
            value={form.classe_id}
            error={erreur('classe_id')}
            onChange={e => setForm(f => ({ ...f, classe_id: e.target.value, matiere_id: '' }))}
            options={classes.map(c => ({ value: c.id, label: c.nom_fr }))}
            placeholder={t('emploi_du_temps.classe_select_placeholder')}
          />
          <Select
            label={t('emploi_du_temps.matiere')}
            value={form.matiere_id}
            error={erreur('matiere_id')}
            onChange={e => setForm(f => ({ ...f, matiere_id: e.target.value }))}
            options={filteredMatieres.map(m => ({ value: m.id, label: m.nom_fr }))}
            placeholder={t('emploi_du_temps.matiere_placeholder')}
          />
          <Select
            label={t('emploi_du_temps.professeur')}
            value={form.personnel_id}
            error={erreur('personnel_id')}
            onChange={e => setForm(f => ({ ...f, personnel_id: e.target.value }))}
            options={professeurs.filter(p => p.personnel).map(p => ({
              value: p.personnel!.id,
              label: `${p.prenom_fr} ${p.nom_fr}`,
            }))}
            placeholder={t('emploi_du_temps.professeur_placeholder')}
          />
          <Input
            label={t('emploi_du_temps.salle')}
            value={form.salle}
            onChange={e => setForm(f => ({ ...f, salle: e.target.value }))}
            placeholder={t('emploi_du_temps.salle_placeholder')}
          />
        </div>
      </Modal>
    </>
  );
}
