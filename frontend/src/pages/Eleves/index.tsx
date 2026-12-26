import { useTranslation } from 'react-i18next';
import { fmtNumber } from '../../lib/dates';
import { useState, useEffect, useCallback, useRef } from 'react';
import Papa from 'papaparse';
import { useApi } from '../../hooks/useApi';
import { useFilieres } from '../../hooks/useFilieres';
import { nomBilingue } from '../../lib/noms';
import { useAuthStore } from '../../store/authStore';
import { useNoteMax } from '../../store/noteScaleStore';
import { useAnneeCourante } from '../../store/anneeStore';
import { toast } from '../../store/toastStore';
import { API_BASE } from '../../lib/api';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { PageHeader } from '../../components/ui/PageHeader';
import { SearchInput } from '../../components/ui/SearchInput';
import { Table, Column } from '../../components/ui/Table';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Pagination } from '../../components/ui/Pagination';
import { ActionMenu } from '../../components/ui/ActionMenu';
import { erreursParents, lienCanonique, lignesParents, parentsAEnvoyer, PARENT_VIDE, PARENTS_MAX, type ParentLigne } from './parentsForm';
import { confirmer } from '../../store/confirmStore';
import { PhotoPicker } from '../../components/ui/PhotoPicker';

// ── Types ──────────────────────────────────────────────────────────────────────

interface Parent {
  id?: string;
  nom_fr: string;
  lien: string;
  telephone: string;
  email?: string;
  adresse?: string;
}

interface EleveInscription {
  classe_fr?: { nom_fr: string };
  classe_ar?: { nom_fr: string };
  annee_scolaire?: { libelle: string };
}

interface Eleve {
  id: string;
  matricule: string;
  nom_fr: string;
  prenom_fr: string;
  date_naissance: string;
  lieu_naissance?: string;
  sexe: 'M' | 'F';
  actif: boolean;
  photo_url?: string;
  parents: Parent[];
  inscriptions?: EleveInscription[];
}

interface Inscription {
  id: string;
  statut: string;
  annee_scolaire: { libelle: string };
  classe_fr?: { nom_fr: string };
  classe_ar?: { nom_fr: string };
}

interface EleveFiche extends Eleve {
  inscriptions: Inscription[];
}

interface ProgressionDecision {
  decision: string; decision_auto: string | null;
  note_directeur: string | null; validee: boolean; validee_le: string | null;
}
interface ProgressionAnnee {
  annee_scolaire: { id: string; libelle: string };
  classe_fr: { nom_fr: string } | null;
  classe_ar: { nom_fr: string } | null;
  bulletins: Array<{ filiere: string; moyenne: number | null; rang: number | null; appreciation: string | null }>;
  absences: { absents: number; presents: number };
  progression_decision: ProgressionDecision | null;
  total_paiements: number;
}

interface ProgressionData {
  eleve: { id: string; nom_fr: string; prenom_fr: string; matricule: string };
  progression: ProgressionAnnee[];
}

interface ElevesResponse {
  data: Eleve[];
  total: number;
  page: number;
}

interface EleveFormData {
  matricule: string;
  nom_fr: string;
  prenom_fr: string;
  date_naissance: string;
  lieu_naissance: string;
  sexe: string;
  parents: ParentLigne[];
}

// Clés des champs, plus `parent_<champ>_<index>` pour les lignes de parents.
type FormErrors = Partial<Record<string, string>>;

// ── Constants ──────────────────────────────────────────────────────────────────

const EMPTY_FORM: EleveFormData = {
  matricule: '',
  nom_fr: '',
  prenom_fr: '',
  date_naissance: '',
  lieu_naissance: '',
  sexe: '',
  parents: [PARENT_VIDE],
};

const PAGE_SIZE_OPTIONS = [
  { value: '10', label: '10' },
  { value: '20', label: '20' },
  { value: '50', label: '50' },
];

// ── Helpers ────────────────────────────────────────────────────────────────────

function validate(form: EleveFormData, isEdit: boolean, t: (key: string) => string): FormErrors {
  const errors: FormErrors = {};
  if (isEdit && !form.matricule.trim()) errors.matricule = t('eleve.err_matricule_req');
  if (!form.nom_fr.trim()) errors.nom_fr = t('eleve.err_nom_req');
  if (!form.prenom_fr.trim()) errors.prenom_fr = t('eleve.err_prenom_req');
  if (!form.sexe) errors.sexe = t('eleve.err_sexe_req');
  if (!form.date_naissance) errors.date_naissance = t('eleve.err_date_naissance_req');
  else if (form.date_naissance > new Date().toISOString().slice(0, 10) || form.date_naissance < '1950-01-01') errors.date_naissance = t('eleve.err_date_naissance_invalide');
  return { ...errors, ...erreursParents(form.parents, t) };
}

function formatDate(iso: string | undefined, locale: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(locale);
}

// ── QR Code modal (élève) ──────────────────────────────────────────────────────

interface EleveQRData { dataUrl: string; token: string; matricule: string; nom: string }

function QRCodeEleveModal({ eleveId, nom, onClose, api }: {
  eleveId: string; nom: string; onClose: () => void;
  api: ReturnType<typeof useApi>;
}) {
  const { t } = useTranslation();
  const [qrData, setQrData] = useState<EleveQRData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<EleveQRData>(`/api/v1/eleves/${eleveId}/qr`)
      .then(setQrData)
      .catch(() => toast.error(t('eleve.qr_err_impossible')))
      .finally(() => setLoading(false));
  }, [eleveId]);

  function handleDownload() {
    if (!qrData) return;
    const a = document.createElement('a');
    a.href = qrData.dataUrl;
    a.download = `qr-${nom.replace(/\s+/g, '-').toLowerCase()}.png`;
    a.click();
  }

  function handlePrint() {
    if (!qrData) return;
    const win = window.open('', '_blank');
    if (!win) return;
    win.document.write(`
      <html><head><title>QR Code — ${qrData.nom}</title>
      <style>body{font-family:sans-serif;text-align:center;padding:40px}h2{margin-top:12px;font-size:18px}p{color:#555;font-size:13px}</style>
      </head><body>
        <img src="${qrData.dataUrl}" alt="QR Code" style="width:240px;height:240px;display:block;margin:0 auto;" />
        <h2>${qrData.nom}</h2>
        <p>${qrData.matricule}</p>
        <script>window.onload=()=>{window.print()}</script>
      </body></html>`);
    win.document.close();
  }

  return (
    <Modal isOpen onClose={onClose} title={t('eleve.qr_titre', { nom })} size="sm">
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
        {loading ? (
          <div style={{ padding: 40, color: 'var(--ink-3)' }}>{t('eleve.qr_chargement')}</div>
        ) : qrData ? (
          <>
            <div style={{ padding: 12, background: 'var(--card)', borderRadius: 12, border: '1px solid var(--rule)', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
              {/* QR code reste sur fond blanc même en dark mode : le scanner caméra
                  nécessite un contraste élevé du QR pour la détection. */}
              <img src={qrData.dataUrl} alt="QR Code" style={{ width: 220, height: 220, display: 'block' }} />
            </div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontWeight: 600, fontSize: 15 }}>{qrData.nom}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>{qrData.matricule}</div>
              <div style={{ marginTop: 6, fontSize: 11, color: 'var(--ink-4)', background: 'var(--paper-2)', borderRadius: 6, padding: '4px 10px', display: 'inline-block' }}>
                {t('eleve.qr_identification')}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="secondary" size="sm" onClick={handleDownload}>{t('eleve.qr_telecharger')}</Button>
              <Button variant="secondary" size="sm" onClick={handlePrint}>{t('eleve.qr_imprimer')}</Button>
            </div>
          </>
        ) : <div style={{ color: 'var(--danger-text)' }}>{t('eleve.qr_err_load')}</div>}
      </div>
    </Modal>
  );
}

// ── Sub-component ──────────────────────────────────────────────────────────────

function FicheRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt style={{ fontSize: 12, color: 'var(--ink-4)' }}>{label}</dt>
      <dd style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-2)', marginTop: 2 }}>{value ?? '—'}</dd>
    </div>
  );
}

// ── Component ──────────────────────────────────────────────────────────────────

export function ElevesPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'ar' ? 'ar-SN' : 'fr-FR';
  const { currentId: anneeCouranteId } = useAnneeCourante();
  const isAdmin = useAuthStore(s => s.user?.role === 'admin');
  const isGestion = useAuthStore(s => ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'agent de scolarité'].includes(s.user?.role ?? ''));
  const canInscrire = useAuthStore(s => ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'agent de scolarité'].includes(s.user?.role ?? ''));
  const canPortail = useAuthStore(s => ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire'].includes(s.user?.role ?? ''));
  const SEXE_OPTIONS = [
    { value: 'M', label: t('eleve.masculin') },
    { value: 'F', label: t('eleve.feminin') },
  ];
  const LIEN_OPTIONS = [
    { value: 'pere', label: t('eleve.pere') },
    { value: 'mere', label: t('eleve.mere') },
    { value: 'tuteur', label: t('eleve.tuteur') },
  ];
  const api = useApi();
  const noteMax = useNoteMax();
  const { actives: filieresActives } = useFilieres();

  // List state
  const [eleves, setEleves] = useState<Eleve[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  // ?q=… pré-remplit la recherche (lien « Corriger » depuis la liste des familles injoignables).
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sort & filter state
  const [sortBy, setSortBy] = useState('nom_fr');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [filterSexe, setFilterSexe] = useState('');
  // Par défaut on n'affiche que les élèves ACTIFS : un élève désactivé (archivé) ou
  // supprimé ne doit pas encombrer la liste. Le filtre permet de voir inactifs/tous.
  const [filterStatut, setFilterStatut] = useState('actif');
  const [filterClasse, setFilterClasse] = useState('');
  const [limit, setLimit] = useState(20);
  const [allClasses, setAllClasses] = useState<{ id: string; nom_fr: string; filiere: string; annee_scolaire_id: string }[]>([]);

  // Edit/Create modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Eleve | null>(null);
  const [form, setForm] = useState<EleveFormData>(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [submitting, setSubmitting] = useState(false);

  // Fiche complète modal
  const [ficheModal, setFicheModal] = useState<EleveFiche | null>(null);
  const [ficheLoading, setFicheLoading] = useState<string | null>(null);
  const [photoSaving, setPhotoSaving] = useState(false);

  // Progression
  const [progression, setProgression] = useState<ProgressionData | null>(null);
  const [progressionLoading, setProgressionLoading] = useState(false);
  const [showProgression, setShowProgression] = useState(false);

  // Delete
  const [confirmDelete, setConfirmDelete] = useState<Eleve | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Sélection multiple
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [confirmBulkSupprimer, setConfirmBulkSupprimer] = useState(false);
  const [bulkSupprimant, setBulkSupprimant] = useState(false);
  const [bulkInscModal, setBulkInscModal] = useState(false);
  const [bulkInscForm, setBulkInscForm] = useState<{ annee_scolaire_id: string; classes: Record<string, string> }>({ annee_scolaire_id: '', classes: {} });
  const [bulkInscSaving, setBulkInscSaving] = useState(false);
  const [bulkAnnees, setBulkAnnees] = useState<{ id: string; libelle: string }[]>([]);
  const [bulkClasses, setBulkClasses] = useState<{ id: string; nom_fr: string; filiere: string; annee_scolaire_id: string }[]>([]);

  // Portail parent
  const [portailModal, setPortailModal] = useState<Eleve | null>(null);
  const [portailUrl, setPortailUrl] = useState<string | null>(null);
  const [portailLoading, setPortailLoading] = useState(false);
  const [portailCopied, setPortailCopied] = useState(false);

  // Import CSV
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importModal, setImportModal] = useState(false);
  const [importRows, setImportRows] = useState<Record<string, string>[]>([]);
  const [importResult, setImportResult] = useState<{ created: number; errors: { ligne: number; message: string }[] } | null>(null);
  const [importing, setImporting] = useState(false);

  // QR Code élève
  const [qrTarget, setQrTarget] = useState<Eleve | null>(null);

  // Génération cartes ID
  const [carteLotModal, setCarteLotModal] = useState(false);
  const [carteLotClasseId, setCarteLotClasseId] = useState('');
  const [carteLotGenerating, setCarteLotGenerating] = useState(false);
  const [carteLotErreurs, setCarteLotErreurs] = useState<{ id: string; message: string }[]>([]);
  const [carteUniqueLoading, setCarteUniqueLoading] = useState<string | null>(null);

  // Inscription
  const [inscModal, setInscModal] = useState<Eleve | null>(null);
  const [annees, setAnnees] = useState<{ id: string; libelle: string }[]>([]);
  const [classesDisp, setClassesDisp] = useState<{ id: string; nom_fr: string; filiere: string; annee_scolaire_id: string }[]>([]);
  // classes : classe choisie par code de filière (FR/AR/EN…).
  const [inscForm, setInscForm] = useState<{ annee_scolaire_id: string; classes: Record<string, string> }>({ annee_scolaire_id: '', classes: {} });
  const [inscSaving, setInscSaving] = useState(false);

  // Transfert (changement de classe en cours d'année, une filière à la fois)
  const [transfertModal, setTransfertModal] = useState<Eleve | null>(null);
  const [transfertForm, setTransfertForm] = useState<{ annee_scolaire_id: string; filiere: string; nouvelle_classe_id: string }>({ annee_scolaire_id: '', filiere: 'FR', nouvelle_classe_id: '' });
  const [transfertSaving, setTransfertSaving] = useState(false);

  // ── Fetch ──────────────────────────────────────────────────────────────────

  useEffect(() => {
    api.get<{ id: string; nom_fr: string; filiere: string; annee_scolaire_id: string }[]>('/api/v1/classes?limit=200')
      .then(res => setAllClasses(Array.isArray(res) ? res : []))
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchEleves = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        sortBy,
        sortDir,
      });
      if (search) params.set('search', search);
      if (filterSexe) params.set('sexe', filterSexe);
      if (filterStatut === 'actif') params.set('actif', 'true');
      if (filterStatut === 'inactif') params.set('actif', 'false');
      if (filterClasse) params.set('classe_id', filterClasse);
      const res = await api.get<ElevesResponse>(`/api/v1/eleves?${params}`);
      setEleves(res.data);
      setTotal(res.total);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('eleve.err_chargement');
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [page, search, limit, sortBy, sortDir, filterSexe, filterStatut, filterClasse]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { fetchEleves(); }, [fetchEleves]);

  // Reset to page 1 when any filter/sort changes
  useEffect(() => { setPage(1); }, [search, filterSexe, filterStatut, filterClasse, limit, sortBy, sortDir]);

  // ── Sort handler ───────────────────────────────────────────────────────────

  function handleSort(key: string) {
    if (sortBy === key) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(key);
      setSortDir('asc');
    }
  }

  // ── Sélection ─────────────────────────────────────────────────────────────

  function toggleSelect(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    const allIds = eleves.map(e => e.id);
    const allSelected = allIds.every(id => selectedIds.has(id));
    if (allSelected) {
      setSelectedIds(prev => { const next = new Set(prev); allIds.forEach(id => next.delete(id)); return next; });
    } else {
      setSelectedIds(prev => { const next = new Set(prev); allIds.forEach(id => next.add(id)); return next; });
    }
  }

  async function handleBulkDelete() {
    setBulkDeleting(true);
    try {
      const res = await api.post<{ count: number }>('/api/v1/eleves/bulk-desactiver', { ids: [...selectedIds] });
      toast.success(t('eleve.bulk_desactives', { count: res.count }));
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
      fetchEleves();
    } catch (err) {
      toast.error((err as Error).message || t('eleve.err_desactivation'));
    } finally {
      setBulkDeleting(false);
    }
  }

  async function handleBulkSupprimer() {
    setBulkSupprimant(true);
    try {
      const res = await api.post<{ count: number }>('/api/v1/eleves/bulk-supprimer', { ids: [...selectedIds] });
      toast.success(t('eleve.bulk_supprimes', { count: res.count }));
      setSelectedIds(new Set());
      setConfirmBulkSupprimer(false);
      fetchEleves();
    } catch (err) {
      toast.error((err as Error).message || t('eleve.err_suppression'));
    } finally {
      setBulkSupprimant(false);
    }
  }

  async function openBulkInscription() {
    try {
      const [ans, cls] = await Promise.all([
        api.get<{ id: string; libelle: string }[]>('/api/v1/annees-scolaires'),
        api.get<{ id: string; nom_fr: string; filiere: string; annee_scolaire_id: string }[]>('/api/v1/classes'),
      ]);
      setBulkAnnees(ans);
      setBulkClasses(cls);
    } catch { /**/ }
    setBulkInscForm({ annee_scolaire_id: '', classes: {} });
    setBulkInscModal(true);
  }

  async function handleBulkInscrire() {
    if (!bulkInscForm.annee_scolaire_id) { toast.error(t('eleve.err_annee_requise')); return; }
    setBulkInscSaving(true);
    try {
      const classes = Object.entries(bulkInscForm.classes)
        .filter(([, classe_id]) => classe_id)
        .map(([filiere_code, classe_id]) => ({ filiere_code, classe_id }));
      const res = await api.post<{ count: number }>('/api/v1/eleves/bulk-inscrire', {
        ids: [...selectedIds],
        annee_scolaire_id: bulkInscForm.annee_scolaire_id,
        classes,
      });
      toast.success(`${res.count} élève(s) inscrit(s) avec succès`);
      setSelectedIds(new Set());
      setBulkInscModal(false);
      fetchEleves();
    } catch (err) {
      toast.error((err as Error).message || t('eleve.err_inscription'));
    } finally {
      setBulkInscSaving(false);
    }
  }

  // ── Fiche ──────────────────────────────────────────────────────────────────

  function closeFiche() {
    setFicheModal(null);
    setShowProgression(false);
    setProgression(null);
  }

  async function openFiche(eleve: Eleve) {
    setFicheLoading(eleve.id);
    try {
      const data = await api.get<EleveFiche>(`/api/v1/eleves/${eleve.id}`);
      setFicheModal(data);
    } catch {
      toast.error(t('eleve.fiche_err'));
    } finally {
      setFicheLoading(null);
    }
  }

  async function loadProgression(eleveId: string) {
    setProgressionLoading(true);
    setShowProgression(true);
    try {
      const data = await api.get<ProgressionData>(`/api/v1/eleves/${eleveId}/progression`);
      setProgression(data);
    } catch {
      toast.error(t('eleve.progression_err'));
    } finally {
      setProgressionLoading(false);
    }
  }

  // ── Toggle actif ───────────────────────────────────────────────────────────

  const [toggleLoading, setToggleLoading] = useState<string | null>(null);

  async function handleToggleActif(eleve: Eleve) {
    setToggleLoading(eleve.id);
    try {
      await api.patch(`/api/v1/eleves/${eleve.id}/toggle-actif`, {});
      toast.success(eleve.actif ? t('eleve.ok_desactive') : t('eleve.ok_reactive'));
      fetchEleves();
      if (ficheModal?.id === eleve.id) {
        const updated = await api.get<EleveFiche>(`/api/v1/eleves/${eleve.id}`);
        setFicheModal(updated);
      }
    } catch {
      toast.error(t('eleve.err_statut'));
    } finally {
      setToggleLoading(null);
    }
  }

  // ── CRUD ───────────────────────────────────────────────────────────────────

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/api/v1/eleves/${confirmDelete.id}`);
      toast.success(t('eleve.ok_supprime_def'));
      setConfirmDelete(null);
      fetchEleves();
    } catch (err) {
      toast.error((err as Error).message || t('eleve.err_suppression'));
    } finally {
      setDeleting(false);
    }
  };

  const openInscription = async (eleve: Eleve) => {
    setInscModal(eleve);
    setInscForm({ annee_scolaire_id: '', classes: {} });
    try {
      const [ans, cls] = await Promise.all([
        api.get<{ id: string; libelle: string }[]>('/api/v1/annees-scolaires'),
        api.get<{ id: string; nom_fr: string; filiere: string; annee_scolaire_id: string }[]>('/api/v1/classes'),
      ]);
      setAnnees(ans);
      setClassesDisp(cls);
    } catch { /**/ }
  };

  const handleInscrire = async () => {
    if (!inscModal || !inscForm.annee_scolaire_id) {
      toast.error(t('eleve.err_annee_requise'));
      return;
    }
    setInscSaving(true);
    try {
      const classes = Object.entries(inscForm.classes)
        .filter(([, classe_id]) => classe_id)
        .map(([filiere_code, classe_id]) => ({ filiere_code, classe_id }));
      await api.post(`/api/v1/eleves/${inscModal.id}/inscrire`, { annee_scolaire_id: inscForm.annee_scolaire_id, classes });
      toast.success(t('eleve.ok_inscrit'));
      setInscModal(null);
      fetchEleves(); // la classe apparaît tout de suite dans la liste
    } catch (err) {
      toast.error((err as Error).message || t('eleve.err_inscription'));
    } finally {
      setInscSaving(false);
    }
  };

  const openTransfert = async (eleve: Eleve) => {
    setTransfertModal(eleve);
    // Défaut = première filière active (robuste pour une école sans FR).
    setTransfertForm({ annee_scolaire_id: '', filiere: filieresActives[0]?.code ?? 'FR', nouvelle_classe_id: '' });
    try {
      const [ans, cls] = await Promise.all([
        api.get<{ id: string; libelle: string }[]>('/api/v1/annees-scolaires'),
        api.get<{ id: string; nom_fr: string; filiere: string; annee_scolaire_id: string }[]>('/api/v1/classes'),
      ]);
      setAnnees(ans);
      setClassesDisp(cls);
    } catch { /**/ }
  };

  const handleTransfert = async () => {
    if (!transfertModal || !transfertForm.annee_scolaire_id || !transfertForm.nouvelle_classe_id) {
      toast.error(t('eleve.transfert_champs_requis'));
      return;
    }
    setTransfertSaving(true);
    try {
      await api.patch(`/api/v1/eleves/${transfertModal.id}/transferer`, transfertForm);
      toast.success(t('eleve.transfert_ok'));
      setTransfertModal(null);
      fetchEleves();
    } catch (err) {
      toast.error((err as Error).message || t('eleve.transfert_err'));
    } finally {
      setTransfertSaving(false);
    }
  };

  const openPortail = async (eleve: Eleve) => {
    setPortailModal(eleve);
    setPortailUrl(null);
    setPortailCopied(false);
    setPortailLoading(true);
    try {
      const res = await api.post<{ token: string }>('/api/v1/portail-parent/generer', { eleve_id: eleve.id });
      setPortailUrl(`${window.location.origin}/portail/${res.token}`);
    } catch (err) {
      toast.error((err as Error).message || t('eleve.err_portail'));
      setPortailModal(null);
    } finally {
      setPortailLoading(false);
    }
  };

  function openAdd() {
    setEditTarget(null);
    setForm(EMPTY_FORM);
    setFormErrors({});
    setModalOpen(true);
  }

  function openEdit(eleve: Eleve) {
    setEditTarget(eleve);
    setForm({
      matricule: eleve.matricule,
      nom_fr: eleve.nom_fr,
      prenom_fr: eleve.prenom_fr,
      date_naissance: eleve.date_naissance ? eleve.date_naissance.slice(0, 10) : '',
      lieu_naissance: eleve.lieu_naissance ?? '',
      sexe: eleve.sexe,
      parents: lignesParents(eleve.parents),
    });
    setFormErrors({});
    setModalOpen(true);
  }

  function setField<K extends keyof EleveFormData>(key: K, value: EleveFormData[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setFormErrors((e) => ({ ...e, [key]: undefined }));
  }

  function setParent(i: number, champ: 'nom_fr' | 'lien' | 'telephone', valeur: string) {
    setForm((f) => ({ ...f, parents: f.parents.map((p, j) => (j === i ? { ...p, [champ]: valeur } : p)) }));
    setFormErrors((e) => ({ ...e, [`parent_${champ}_${i}`]: undefined }));
  }
  function ajouterParent() {
    setForm((f) => (f.parents.length >= PARENTS_MAX ? f : { ...f, parents: [...f.parents, { ...PARENT_VIDE }] }));
  }
  function retirerParent(i: number) {
    setForm((f) => ({ ...f, parents: f.parents.length === 1 ? [{ ...PARENT_VIDE }] : f.parents.filter((_, j) => j !== i) }));
    // Les erreurs sont indexées par ligne : on les efface plutôt que de les décaler.
    setFormErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith('parent_'))));
  }

  async function handleSubmit() {
    const errors = validate(form, !!editTarget, t);
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        ...(form.matricule ? { matricule: form.matricule } : {}),
        nom_fr: form.nom_fr,
        prenom_fr: form.prenom_fr,
        date_naissance: form.date_naissance,
        lieu_naissance: form.lieu_naissance || undefined,
        sexe: form.sexe,
        parents: parentsAEnvoyer(form.parents),
      };
      if (editTarget) {
        await api.put(`/api/v1/eleves/${editTarget.id}`, payload);
      } else {
        await api.post('/api/v1/eleves', payload);
      }
      toast.success(editTarget ? t('eleve.ok_modifie') : t('eleve.ok_cree'));
      setModalOpen(false);
      fetchEleves();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'enregistrement");
    } finally {
      setSubmitting(false);
    }
  }

  // ── Columns ────────────────────────────────────────────────────────────────

  const allPageSelected = eleves.length > 0 && eleves.every(e => selectedIds.has(e.id));
  const somePageSelected = eleves.some(e => selectedIds.has(e.id));

  const columns: Column<Record<string, unknown>>[] = [
    {
      key: 'select',
      header: '',
      width: '44px',
      headerRender: () => (
        <input
          type="checkbox"
          checked={allPageSelected}
          ref={el => { if (el) el.indeterminate = somePageSelected && !allPageSelected; }}
          onChange={toggleSelectAll}
          style={{ cursor: 'pointer' }}
        />
      ),
      render: (row) => {
        const e = row as unknown as Eleve;
        return (
          <input
            type="checkbox"
            checked={selectedIds.has(e.id)}
            onChange={() => toggleSelect(e.id)}
            onClick={ev => ev.stopPropagation()}
            style={{ cursor: 'pointer' }}
          />
        );
      },
    },
    { key: 'matricule', header: t('eleve.matricule'), width: '140px', sortable: true },
    { key: 'nom_fr', header: t('eleve.nom'), sortable: true },
    { key: 'prenom_fr', header: t('eleve.prenom'), sortable: true },
    {
      key: 'sexe',
      header: t('eleve.sexe'),
      width: '90px',
      sortable: true,
      render: (row) => {
        const e = row as unknown as Eleve;
        return (
          <Badge
            label={e.sexe === 'M' ? t('eleve.masculin') : t('eleve.feminin')}
            variant={e.sexe === 'M' ? 'info' : 'warning'}
          />
        );
      },
    },
    {
      key: 'date_naissance',
      header: t('eleve.date_naissance'),
      sortable: true,
      render: (row) => formatDate((row as unknown as Eleve).date_naissance, locale),
    },
    {
      key: 'classe_fr',
      header: t('eleve.classe_fr_bulk'),
      render: (row) => {
        const e = row as unknown as Eleve;
        return e.inscriptions?.[0]?.classe_fr?.nom_fr ?? '—';
      },
    },
    {
      key: 'classe_ar',
      header: t('eleve.classe_ar_bulk'),
      render: (row) => {
        const e = row as unknown as Eleve;
        return e.inscriptions?.[0]?.classe_ar?.nom_fr ?? '—';
      },
    },
    {
      key: 'actions',
      header: t('eleve.col_actions'),
      width: '80px',
      render: (row) => {
        const e = row as unknown as Eleve;
        const menuItems = [
          {
            label: t('actions.modifier'),
            icon: <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>,
            onClick: () => openEdit(e),
          },
          {
            label: carteUniqueLoading === e.id
              ? t('eleve.carte_generation')
              : e.photo_url ? t('eleve.carte_id_label') : t('eleve.carte_id_photo'),
            icon: <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><rect x={2} y={5} width={20} height={14} rx={2}/><line x1={2} y1={10} x2={22} y2={10}/></svg>,
            onClick: () => handleCarteUnique(e.id),
            disabled: !e.photo_url || carteUniqueLoading === e.id,
          },
          {
            label: t('eleve.voir_qr'),
            icon: <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><rect x={3} y={3} width={7} height={7}/><rect x={14} y={3} width={7} height={7}/><rect x={3} y={14} width={7} height={7}/><path d="M14 14h3v3m0-3h3v3m-3 3h3"/></svg>,
            onClick: () => setQrTarget(e),
          },
          ...(canInscrire ? [{
            label: t('actions.inscrire'),
            icon: <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx={9} cy={7} r={4}/><line x1={19} y1={8} x2={19} y2={14}/><line x1={22} y1={11} x2={16} y2={11}/></svg>,
            onClick: () => openInscription(e),
          }] : []),
          ...(canInscrire ? [{
            label: t('actions.transferer'),
            icon: <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 014-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 01-4 4H3"/></svg>,
            onClick: () => openTransfert(e),
          }] : []),
          ...(canPortail ? [{
            label: t('eleve.portail_parent_label'),
            icon: <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>,
            onClick: () => openPortail(e),
          }] : []),
          ...(isGestion ? [{
            label: e.actif ? t('eleve.desactiver_action') : t('eleve.reactiver'),
            icon: e.actif
              ? <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><circle cx={12} cy={12} r={10}/><line x1={8} y1={12} x2={16} y2={12}/></svg>
              : <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><circle cx={12} cy={12} r={10}/><line x1={12} y1={8} x2={12} y2={16}/><line x1={8} y1={12} x2={16} y2={12}/></svg>,
            onClick: () => handleToggleActif(e),
            variant: e.actif ? 'danger' as const : undefined,
            disabled: toggleLoading === e.id,
          }] : []),
          ...(isAdmin ? [{
            label: t('actions.supprimer'),
            icon: <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>,
            onClick: () => setConfirmDelete(e),
            variant: 'danger' as const,
          }] : []),
        ];
        return (
          <div className="row">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => openFiche(e)}
              loading={ficheLoading === e.id}
              icon={ficheLoading !== e.id ? <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M1 12S5 4 12 4s11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx={12} cy={12} r={3}/></svg> : undefined}
              title={t('eleve.fiche_apercu')}
            />
            <ActionMenu items={menuItems} />
          </div>
        );
      },
    },
  ];

  // ── CSV Import helpers ─────────────────────────────────────────────────────

  const handleCsvFile = (file: File) => {
    setImportResult(null);
    Papa.parse<Record<string, string>>(file, {
      header: true, skipEmptyLines: true,
      encoding: 'UTF-8',
      complete: (result) => { setImportRows(result.data); setImportModal(true); },
      error: () => toast.error(t('eleve.import_csv_invalide')),
    });
  };

  const convertDate = (d: string): string => {
    if (!d) return '';
    const parts = d.trim().split('/');
    if (parts.length === 3 && parts[2].length === 4) {
      return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
    return d;
  };

  const col = (r: Record<string, string>, ...keys: string[]): string => {
    for (const k of keys) {
      const found = Object.keys(r).find(rk => rk.trim().toLowerCase() === k.toLowerCase());
      if (found && r[found]?.trim()) return r[found].trim();
    }
    return '';
  };

  const handleImport = async () => {
    if (importRows.length === 0) return;
    setImporting(true);
    try {
      const rows = importRows.map(r => ({
        nom_fr:           col(r, 'NOM', 'nom_fr', 'Nom'),
        prenom_fr:        col(r, 'PRENOM(S)', 'PRENOMS', 'prenom_fr', 'Prénom', 'PRENOM'),
        date_naissance:   convertDate(col(r, 'DATE_NAISSANCE', 'date_naissance', 'Date de naissance', 'DATE NAISSANCE')),
        sexe:             (col(r, 'SEXE', 'sexe', 'Sexe') || 'M') as 'M' | 'F',
        lieu_naissance:   col(r, 'LIEU_NAISSANCE', 'lieu_naissance', 'Lieu de naissance', 'LIEU NAISSANCE') || undefined,
        parent_nom_fr:    col(r, 'parent_nom_fr', 'Parent', 'PARENT', 'NOM_PARENT') || undefined,
        parent_lien:      col(r, 'parent_lien', 'LIEN', 'lien') || 'pere',
        parent_telephone: col(r, 'parent_telephone', 'Téléphone', 'TELEPHONE', 'TEL') || undefined,
      }));
      const result = await api.post<{ created: number; errors: { ligne: number; message: string }[] }>(
        '/api/v1/eleves/import', { rows }
      );
      setImportResult(result);
      if (result.created > 0) fetchEleves();
      toast.success(`${result.created} élève(s) importé(s)`);
    } catch (err) {
      toast.error((err as Error).message || "Erreur lors de l'import");
    } finally {
      setImporting(false);
    }
  };

  // ── Photo upload / delete ──────────────────────────────────────────────────

  const handlePhotoUpload = async (dataUrl: string) => {
    if (!ficheModal || !dataUrl) return;
    setPhotoSaving(true);
    const prevPhoto = ficheModal.photo_url;
    try {
      await api.put(`/api/v1/eleves/${ficheModal.id}`, { photo_url: dataUrl });
      setFicheModal(f => f ? { ...f, photo_url: dataUrl } : f);
      toast.success(t('eleve.photo_ok'));
      fetchEleves();
    } catch (err) {
      setFicheModal(f => f ? { ...f, photo_url: prevPhoto } : f);
      toast.error((err as Error).message || t('eleve.photo_err_upload'));
    } finally { setPhotoSaving(false); }
  };

  const handlePhotoDelete = async () => {
    if (!ficheModal) return;
    if (!(await confirmer({ message: t('eleve.photo_supprimer_confirm', { prenom: ficheModal.prenom_fr, nom: ficheModal.nom_fr }), danger: true }))) return;
    setPhotoSaving(true);
    try {
      await api.put(`/api/v1/eleves/${ficheModal.id}`, { photo_url: null });
      setFicheModal(f => f ? { ...f, photo_url: undefined } : f);
      toast.success(t('eleve.photo_supprimee'));
      fetchEleves();
    } catch (err) {
      toast.error((err as Error).message || t('eleve.photo_err_suppression'));
    } finally { setPhotoSaving(false); }
  };

  // ── Génération cartes ──────────────────────────────────────────────────────

  async function handleCarteUnique(eleveId: string) {
    setCarteUniqueLoading(eleveId);
    try {
      const res = await fetch(`${API_BASE}/api/v1/documents/generer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ type: 'CARTE_ELEVE', destinataire_type: 'eleve', destinataire_id: eleveId }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({ error: 'Erreur' })); throw new Error(e.error ?? 'Erreur'); }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'carte_eleve.pdf'; a.click();
      URL.revokeObjectURL(url);
      toast.success(t('eleve.carte_generee'));
    } catch (err) { toast.error((err as Error).message); }
    finally { setCarteUniqueLoading(null); }
  }

  async function handleCarteLot() {
    if (!carteLotClasseId) return;
    setCarteLotGenerating(true);
    setCarteLotErreurs([]);
    try {
      const inscRes = await api.get<{ data: Eleve[] }>(`/api/v1/eleves?classe_id=${carteLotClasseId}&limit=200`);
      const ids = (inscRes.data ?? []).map(e => e.id);
      if (!ids.length) { toast.error(t('eleve.carte_lot_aucun')); return; }
      const res = await fetch(`${API_BASE}/api/v1/documents/generer-lot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ type: 'CARTE_ELEVE', ids }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({ error: 'Erreur' })); throw new Error(e.error ?? 'Erreur'); }
      const errsHeader = res.headers.get('X-Cartes-Erreurs');
      if (errsHeader) setCarteLotErreurs(JSON.parse(errsHeader));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'cartes_eleves_lot.pdf'; a.click();
      URL.revokeObjectURL(url);
      toast.success(`PDF généré — ${ids.length} carte(s)`);
    } catch (err) { toast.error((err as Error).message); }
    finally { setCarteLotGenerating(false); }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <>
      <PageHeader
          eyebrow={t('eleve.inscription_eyebrow')}
          title={t('eleve.titre')}
          subtitle={t('eleve.subtitle')}
          action={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <input ref={fileInputRef} type="file" accept=".csv" style={{ display: 'none' }}
                onChange={e => { if (e.target.files?.[0]) handleCsvFile(e.target.files[0]); e.target.value = ''; }} />
              <Button variant="secondary" onClick={() => { setCarteLotClasseId(''); setCarteLotErreurs([]); setCarteLotModal(true); }}>
                {t('eleve.cartes_en_lot')}
              </Button>
              <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
                {t('eleve.importer_csv')}
              </Button>
              <Button variant="secondary" onClick={async () => {
                try {
                  const params = new URLSearchParams();
                  if (search) params.set('search', search);
                  const resp = await fetch(
                    `${import.meta.env.VITE_API_URL ?? 'http://localhost:3000'}/api/v1/eleves/export-excel?${params}`,
                    { credentials: 'include' }
                  );
                  if (!resp.ok) throw new Error('Erreur export');
                  const blob = await resp.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a'); a.href = url; a.download = 'eleves.xlsx'; a.click();
                  URL.revokeObjectURL(url);
                  toast.success(t('eleve.export_ok'));
                } catch { toast.error(t('eleve.err_export')); }
              }}>
                {t('eleve.export_excel')}
              </Button>
              <Button onClick={openAdd} icon={<span>+</span>}>
                {t('eleve.ajouter')}
              </Button>
            </div>
          }
        />

        {error && (
          <div style={{ padding: '12px 14px', background: 'var(--danger-soft)', borderRadius: 'var(--r-md)', fontSize: 13, color: 'var(--danger-text)', marginBottom: 16 }}>
            {error}
          </div>
        )}

        {/* Barre de recherche, filtres et taille de page */}
        <div className="filter-row">
          <div style={{ flex: 1, minWidth: 200, maxWidth: 384 }}>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={t('eleve.rechercher_ph', 'Rechercher par nom ou matricule…')}
            />
          </div>

          <div style={{ width: 144 }}>
            <Select
              label={t('eleve.sexe')}
              value={filterSexe}
              onChange={e => setFilterSexe(e.target.value)}
              options={[
                { value: '', label: t('eleve.tous') },
                { value: 'M', label: t('eleve.masculin') },
                { value: 'F', label: t('eleve.feminin') },
              ]}
            />
          </div>

          <div style={{ width: 144 }}>
            <Select
              label={t('eleve.statut_label')}
              value={filterStatut}
              onChange={e => setFilterStatut(e.target.value)}
              options={[
                { value: '', label: t('eleve.tous') },
                { value: 'actif', label: t('eleve.actif') },
                { value: 'inactif', label: t('eleve.inactif') },
              ]}
            />
          </div>

          <div style={{ width: 192 }}>
            <Select
              label={t('eleve.classe')}
              value={filterClasse}
              onChange={e => setFilterClasse(e.target.value)}
              options={[
                { value: '', label: t('eleve.toutes_classes') },
                ...allClasses.filter(c => !anneeCouranteId || c.annee_scolaire_id === anneeCouranteId).map(c => ({ value: c.id, label: `${c.nom_fr} (${c.filiere})` })),
              ]}
            />
          </div>

          <div style={{ width: 112 }}>
            <Select
              label={t('eleve.par_page')}
              value={String(limit)}
              onChange={e => setLimit(Number(e.target.value))}
              options={PAGE_SIZE_OPTIONS}
            />
          </div>

          <span style={{ fontSize: 12, color: 'var(--ink-3)', whiteSpace: 'nowrap', marginInlineStart: 'auto' }}>
            {t('eleve.resultats', { count: total })}
          </span>

          {(filterSexe || filterStatut || filterClasse || search) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { setSearch(''); setFilterSexe(''); setFilterStatut(''); setFilterClasse(''); }}
            >
              {t('eleve.reinitialiser')}
            </Button>
          )}
        </div>

        <Table
          columns={columns}
          data={eleves as unknown as Record<string, unknown>[]}
          loading={loading}
          emptyMessage={t('eleve.aucun_trouve')}
          sortKey={sortBy}
          sortDir={sortDir}
          onSort={handleSort}
        />

        <Pagination page={page} total={total} limit={limit} onChange={setPage} />

      {/* ── Modal Ajouter / Modifier ─────────────────────────────────────────── */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editTarget ? t('eleve.modifier_titre') : t('eleve.ajouter')}
        size="lg"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {editTarget && (
            <Input
              label={t('eleve.matricule')}
              value={form.matricule}
              onChange={(e) => setField('matricule', e.target.value)}
              error={formErrors.matricule}
            />
          )}
          {!editTarget && (
            <p style={{ fontSize: 12, color: 'var(--ink-3)', fontStyle: 'italic', background: 'var(--paper-2)', padding: '8px 12px', borderRadius: 'var(--r-md)' }}>
              Le matricule sera généré automatiquement (format CODE-E-AA-NNN, ex : FIC-E-26-001).
            </p>
          )}
          <Select
            label={t('eleve.sexe')}
            value={form.sexe}
            onChange={(e) => setField('sexe', e.target.value)}
            error={formErrors.sexe}
            options={SEXE_OPTIONS}
            placeholder={t('eleve.choisir')}
          />
          <div className="grid-2">
            <Input
              label={t('common.nom_fr')}
              value={form.nom_fr}
              onChange={(e) => setField('nom_fr', e.target.value)}
              error={formErrors.nom_fr}
            />
            <Input
              label={t('common.prenom_fr')}
              value={form.prenom_fr}
              onChange={(e) => setField('prenom_fr', e.target.value)}
              error={formErrors.prenom_fr}
            />
          </div>
          <div className="grid-2">
            <Input
              label={t('eleve.date_naissance')}
              type="date"
              value={form.date_naissance}
              onChange={(e) => setField('date_naissance', e.target.value)}
              error={formErrors.date_naissance}
            />
            <Input
              label="Lieu de naissance"
              value={form.lieu_naissance}
              onChange={(e) => setField('lieu_naissance', e.target.value)}
              placeholder={t('eleve.lieu_naissance_ph')}
            />
          </div>
          <div className="divider" />
          <h3 style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginBottom: 8 }}>{t('eleve.parent')}</h3>
          {form.parents.map((p, i) => (
            <div key={i} style={{ display: 'grid', gap: 8, paddingBottom: 8, ...(i > 0 ? { borderTop: '1px dashed var(--rule)', paddingTop: 10 } : {}) }}>
              {form.parents.length > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{t('eleve.parent_n', { n: i + 1 })}</span>
                  <Button variant="ghost" size="sm" onClick={() => retirerParent(i)}>{t('eleve.retirer_parent')}</Button>
                </div>
              )}
              <div className="grid-2">
                <Input
                  id={`parent-nom_fr-${i}`}
                  label={t('common.nom_fr')}
                  value={p.nom_fr}
                  onChange={(e) => setParent(i, 'nom_fr', e.target.value)}
                  error={formErrors[`parent_nom_fr_${i}`]}
                />
                <Select
                  id={`parent-lien-${i}`}
                  label={t('eleve.lien')}
                  value={p.lien}
                  onChange={(e) => setParent(i, 'lien', e.target.value)}
                  options={LIEN_OPTIONS}
                  placeholder={t('eleve.choisir')}
                  error={formErrors[`parent_lien_${i}`]}
                />
              </div>
              <Input
                id={`parent-telephone-${i}`}
                label={t('common.telephone')}
                type="tel"
                value={p.telephone}
                onChange={(e) => setParent(i, 'telephone', e.target.value)}
                placeholder="77 000 00 00"
                error={formErrors[`parent_telephone_${i}`]}
              />
            </div>
          ))}
          {form.parents.length < PARENTS_MAX && (
            <div>
              <Button variant="secondary" size="sm" onClick={ajouterParent}>+ {t('eleve.ajouter_parent')}</Button>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, paddingTop: 8 }}>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>{t('actions.annuler')}</Button>
            <Button onClick={handleSubmit} loading={submitting}>
              {editTarget ? t('actions.modifier') : t('actions.ajouter')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Modal Fiche complète ─────────────────────────────────────────────── */}
      {ficheModal && (
        <Modal
          isOpen={!!ficheModal}
          onClose={closeFiche}
          title=""
          size="lg"
        >
          <div>
            {/* ── En-tête identité ── */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, paddingBottom: 20, borderBottom: '1px solid var(--rule)' }}>
              {/* Avatar cliquable */}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <PhotoPicker onFile={handlePhotoUpload} onError={(m) => toast.error(m)} disabled={photoSaving}>
                  {(openPicker) => (
                    <button type="button" onClick={openPicker} disabled={photoSaving}
                      aria-label={t('eleve.photo_aria')}
                      style={{ position: 'relative', width: 80, height: 80, borderRadius: 16, overflow: 'hidden', border: '2px solid var(--rule)', cursor: 'pointer', padding: 0, background: 'transparent' }}>
                      {ficheModal.photo_url
                        ? <img src={ficheModal.photo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : <div style={{ width: '100%', height: '100%', background: 'var(--terra)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 700, color: '#fff' }}>
                            {ficheModal.prenom_fr[0]}{ficheModal.nom_fr[0]}
                          </div>
                      }
                      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <span style={{ color: '#fff', fontSize: 12 }}>{photoSaving ? '…' : '📷'}</span>
                      </div>
                    </button>
                  )}
                </PhotoPicker>
                {ficheModal.photo_url && isAdmin && (
                  <button
                    type="button"
                    onClick={handlePhotoDelete}
                    disabled={photoSaving}
                    style={{ fontSize: 11, color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 6px', borderRadius: 4 }}
                  >
                    ✕ Supprimer
                  </button>
                )}
              </div>

              {/* Nom + badges */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--ink)', lineHeight: 1.2 }}>
                  {ficheModal.prenom_fr} <span style={{ textTransform: 'uppercase' }}>{ficheModal.nom_fr}</span>
                </h2>
                <p style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--ink-4)', marginTop: 2 }}>{ficheModal.matricule}</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                  <Badge label={ficheModal.actif ? t('eleve.actif') : t('eleve.inactif')} variant={ficheModal.actif ? 'success' : 'neutral'} />
                  <Badge label={ficheModal.sexe === 'M' ? 'Masculin' : 'Féminin'} variant={ficheModal.sexe === 'M' ? 'info' : 'warning'} />
                </div>
              </div>

              {/* QR code inline */}
              <button
                title={t('eleve.qr_aria_voir')}
                onClick={() => setQrTarget(ficheModal)}
                style={{ flexShrink: 0, padding: 6, borderRadius: 10, border: '1px solid var(--rule)', background: 'var(--paper-2)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke="var(--ink-3)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                  <rect x={3} y={3} width={7} height={7}/><rect x={14} y={3} width={7} height={7}/>
                  <rect x={3} y={14} width={7} height={7}/><path d="M14 14h3v3m0-3h3v3m-3 3h3"/>
                </svg>
              </button>
            </div>

            {/* ── Informations personnelles ── */}
            <div style={{ padding: '20px 0', borderBottom: '1px solid var(--rule)' }}>
              <p style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 12 }}>
                Informations personnelles
              </p>
              <div className="grid-stack" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 24, rowGap: 12 }}>
                <FicheRow label="Nom" value={ficheModal.nom_fr} />
                <FicheRow label="Prénom" value={ficheModal.prenom_fr} />
                <FicheRow label={t('eleve.date_naissance')} value={formatDate(ficheModal.date_naissance, locale)} />
                <FicheRow label="Lieu de naissance" value={ficheModal.lieu_naissance || '—'} />
                <FicheRow label={t('eleve.sexe')} value={ficheModal.sexe === 'M' ? 'Masculin' : 'Féminin'} />
                <FicheRow label={t('eleve.matricule')} value={<span className="font-mono text-sm">{ficheModal.matricule}</span>} />
              </div>
            </div>

            {/* ── Parent(s) / Tuteur(s) ── */}
            {ficheModal.parents.length > 0 && (
              <div style={{ padding: '20px 0', borderBottom: '1px solid var(--rule)' }}>
                <p style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 12 }}>
                  Parent{ficheModal.parents.length > 1 ? 's' : ''} / Tuteur{ficheModal.parents.length > 1 ? 's' : ''}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {ficheModal.parents.map((p, i) => (
                    <div key={i} style={{ borderRadius: 'var(--r-lg)', background: 'var(--paper-2)', padding: 16 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{p.nom_fr}</span>
                        <span style={{ padding: '1px 8px', borderRadius: 999, fontSize: 12, fontWeight: 500, background: 'var(--success-soft)', color: 'var(--success-text)', textTransform: 'capitalize' }}>{lienCanonique(p.lien) ? t(`eleve.${lienCanonique(p.lien)}`) : p.lien}</span>
                      </div>
                      <div className="grid-stack" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 24, rowGap: 8 }}>
                        <FicheRow label="Téléphone" value={p.telephone || '—'} />
                        <FicheRow label={t('eleve.email')} value={p.email || '—'} />
                        {p.adresse && <FicheRow label={t('eleve.adresse')} value={p.adresse} />}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {ficheModal.parents.length === 0 && (
              <div style={{ padding: '20px 0', borderBottom: '1px solid var(--rule)' }}>
                <p style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 8 }}>{t('eleve.parent')}</p>
                <p style={{ fontSize: 13, color: 'var(--ink-4)', fontStyle: 'italic' }}>{t('eleve.aucun_parent')}</p>
              </div>
            )}

            {/* ── Scolarité (inscriptions) ── */}
            <div style={{ padding: '20px 0' }}>
              <p style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 12 }}>{t('eleve.scolarite')}</p>
              {ficheModal.inscriptions?.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {ficheModal.inscriptions.map(insc => (
                    <div key={insc.id}
                      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 16px', borderRadius: 'var(--r-lg)', background: 'var(--paper-2)', fontSize: 13 }}>
                      <span style={{ fontWeight: 600, color: 'var(--ink)', minWidth: 100 }}>{insc.annee_scolaire.libelle}</span>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, flex: 1 }}>
                        {insc.classe_fr && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 10px', borderRadius: 'var(--r-md)', fontSize: 12, fontWeight: 500, background: 'var(--indigo-soft)', color: 'var(--indigo-ink)' }}>
                            FR — {insc.classe_fr.nom_fr}
                          </span>
                        )}
                        {insc.classe_ar && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 10px', borderRadius: 'var(--r-md)', fontSize: 12, fontWeight: 500, background: 'var(--success-soft)', color: 'var(--success-text)' }}>
                            AR — {insc.classe_ar.nom_fr}
                          </span>
                        )}
                        {!insc.classe_fr && !insc.classe_ar && (
                          <span style={{ fontSize: 12, color: 'var(--ink-4)', fontStyle: 'italic' }}>{t('eleve.aucune_classe_assignee')}</span>
                        )}
                      </div>
                      <Badge label={insc.statut} variant={insc.statut === 'actif' ? 'success' : 'neutral'} />
                    </div>
                  ))}
                </div>
              ) : (
                <p style={{ fontSize: 13, color: 'var(--ink-4)', fontStyle: 'italic' }}>{t('eleve.aucune_inscription')}</p>
              )}
            </div>

            {/* ── Progression pluriannuelle ── */}
            <div style={{ padding: '20px 0', borderTop: '1px solid var(--rule)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <p style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Progression pluriannuelle
                </p>
                <Button size="sm" variant="secondary"
                  loading={progressionLoading}
                  onClick={() => {
                    if (showProgression) { setShowProgression(false); setProgression(null); }
                    else loadProgression(ficheModal.id);
                  }}>
                  {showProgression ? t('eleve.masquer') : t('eleve.afficher_progression')}
                </Button>
              </div>
              {showProgression && progression && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {progression.progression.length === 0 ? (
                    <p style={{ fontSize: 13, color: 'var(--ink-4)', fontStyle: 'italic' }}>{t('eleve.aucune_progression')}</p>
                  ) : progression.progression.map((p, i) => (
                    <div key={i} style={{ borderRadius: 'var(--r-lg)', background: 'var(--paper-2)', padding: 16 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                        <span style={{ fontWeight: 600, color: 'var(--ink)', fontSize: 13 }}>{p.annee_scolaire.libelle}</span>
                        <div style={{ display: 'flex', gap: 8, fontSize: 12 }}>
                          {p.classe_fr && <span style={{ padding: '1px 8px', borderRadius: 999, background: 'var(--indigo-soft)', color: 'var(--indigo-ink)' }}>FR — {p.classe_fr.nom_fr}</span>}
                          {p.classe_ar && <span style={{ padding: '1px 8px', borderRadius: 999, background: 'var(--sahel-soft)', color: 'var(--sahel-ink)' }}>AR — {p.classe_ar.nom_fr}</span>}
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: 'var(--ink-3)' }}>
                        {p.bulletins.map((b, j) => (
                          <div key={j} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <span style={{ fontWeight: 500 }}>{b.filiere} :</span>
                            <span style={{ fontWeight: 700, color: b.moyenne !== null && b.moyenne >= noteMax * 0.5 ? 'var(--success)' : 'var(--danger)' }}>
                              {b.moyenne !== null ? Number(b.moyenne).toFixed(2) : '—'}/{noteMax}
                            </span>
                            {b.rang && <span style={{ color: 'var(--ink-4)' }}>(rang {b.rang})</span>}
                          </div>
                        ))}
                        {p.bulletins.length === 0 && <span style={{ fontStyle: 'italic', color: 'var(--ink-4)' }}>{t('eleve.aucun_bulletin_annuel')}</span>}
                        {p.absences.absents > 0 && (
                          <span style={{ color: 'var(--warning)', marginInlineStart: 'auto' }}>⚠ {p.absences.absents} abs.</span>
                        )}
                        {p.total_paiements > 0 && (
                          <span style={{ color: 'var(--success-text)' }}>{fmtNumber(p.total_paiements)} FCFA</span>
                        )}
                        {p.progression_decision && (
                          <span style={{
                            padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600,
                            background: p.progression_decision.decision === 'admis' ? 'var(--success-soft)' : p.progression_decision.decision === 'redoublant' ? 'var(--danger-soft)' : 'var(--warning-soft)',
                            color: p.progression_decision.decision === 'admis' ? 'var(--success-text)' : p.progression_decision.decision === 'redoublant' ? 'var(--danger-text)' : 'var(--warning)',
                            border: `1px solid ${p.progression_decision.decision === 'admis' ? 'var(--success-border)' : p.progression_decision.decision === 'redoublant' ? 'var(--danger-border, var(--danger))' : 'var(--warning-border)'}`,
                          }}>
                            {t(`eleve.decision_${p.progression_decision.decision}`, p.progression_decision.decision)}
                            {!p.progression_decision.validee && ' ·'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* ── Actions ── */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 12, borderTop: '1px solid var(--rule)' }}>
              {isGestion && (
                <Button variant={ficheModal.actif ? 'danger' : 'primary'}
                  loading={toggleLoading === ficheModal.id}
                  onClick={() => handleToggleActif(ficheModal)}>
                  {ficheModal.actif ? t('eleve.desactiver_eleve') : t('eleve.reactiver_eleve')}
                </Button>
              )}
              <div style={{ display: 'flex', gap: 8, marginInlineStart: 'auto' }}>
                {isGestion && (
                  <Button variant="secondary" onClick={() => { closeFiche(); openEdit(ficheModal); }}>
                    Modifier
                  </Button>
                )}
                <Button variant="secondary" onClick={closeFiche}>{t('eleve.fermer')}</Button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Modal Inscription ────────────────────────────────────────────────── */}
      {inscModal && (
        <Modal isOpen={!!inscModal} onClose={() => setInscModal(null)}
          title={`Inscrire ${inscModal.prenom_fr} ${inscModal.nom_fr}`} size="md">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Select label={t('classe.annee_scolaire')} value={inscForm.annee_scolaire_id}
              onChange={(e) => setInscForm(f => ({ ...f, annee_scolaire_id: e.target.value, classes: {} }))}
              options={[{ value: '', label: t('common.selectionner') }, ...annees.map(a => ({ value: a.id, label: a.libelle }))]} />
            {filieresActives.map(fil => (
              <Select key={fil.id} label={nomBilingue(fil)} value={inscForm.classes[fil.code] ?? ''} disabled={!inscForm.annee_scolaire_id}
                onChange={(e) => setInscForm(f => ({ ...f, classes: { ...f.classes, [fil.code]: e.target.value } }))}
                options={[{ value: '', label: t('common.aucune') }, ...classesDisp.filter(cl => cl.filiere === fil.code && cl.annee_scolaire_id === inscForm.annee_scolaire_id).map(cl => ({ value: cl.id, label: cl.nom_fr }))]} />
            ))}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, paddingTop: 8 }}>
              <Button variant="secondary" onClick={() => setInscModal(null)}>{t('actions.annuler')}</Button>
              <Button onClick={handleInscrire} loading={inscSaving}>{t('actions.inscrire')}</Button>
            </div>
          </div>
        </Modal>
      )}

      {transfertModal && (
        <Modal isOpen={!!transfertModal} onClose={() => setTransfertModal(null)}
          title={`${t('actions.transferer')} — ${transfertModal.prenom_fr} ${transfertModal.nom_fr}`} size="md">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: 0 }}>{t('eleve.transfert_info')}</p>
            <Select label={t('classe.annee_scolaire')} value={transfertForm.annee_scolaire_id}
              onChange={(e) => setTransfertForm(f => ({ ...f, annee_scolaire_id: e.target.value, nouvelle_classe_id: '' }))}
              options={[{ value: '', label: t('common.selectionner') }, ...annees.map(a => ({ value: a.id, label: a.libelle }))]} />
            <Select label={t('eleve.filiere')} value={transfertForm.filiere}
              onChange={(e) => setTransfertForm(f => ({ ...f, filiere: e.target.value, nouvelle_classe_id: '' }))}
              options={filieresActives.map(fil => ({ value: fil.code, label: nomBilingue(fil) }))} />
            <Select label={t('eleve.transfert_nouvelle_classe')} value={transfertForm.nouvelle_classe_id}
              disabled={!transfertForm.annee_scolaire_id}
              onChange={(e) => setTransfertForm(f => ({ ...f, nouvelle_classe_id: e.target.value }))}
              options={[{ value: '', label: t('common.selectionner') }, ...classesDisp.filter(cl => cl.filiere === transfertForm.filiere && cl.annee_scolaire_id === transfertForm.annee_scolaire_id).map(cl => ({ value: cl.id, label: cl.nom_fr }))]} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, paddingTop: 8 }}>
              <Button variant="secondary" onClick={() => setTransfertModal(null)}>{t('actions.annuler')}</Button>
              <Button onClick={handleTransfert} loading={transfertSaving}>{t('actions.transferer')}</Button>
            </div>
          </div>
        </Modal>
      )}

      <ConfirmModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title={t('eleve.supprimer_def_titre')}
        confirmLabel={t('eleve.supprimer_def_action')}
        message={t('eleve.confirm_suppr_def_msg', { prenom: confirmDelete?.prenom_fr ?? '', nom: confirmDelete?.nom_fr ?? '' })}
      />

      {/* ── Confirmation désactivation bulk ─────────────────────────────────── */}
      <ConfirmModal
        isOpen={confirmBulkDelete}
        onClose={() => setConfirmBulkDelete(false)}
        onConfirm={handleBulkDelete}
        loading={bulkDeleting}
        message={`Désactiver ${selectedIds.size} élève(s) sélectionné(s) ?`}
      />

      {/* ── Confirmation suppression définitive bulk ────────────────────────── */}
      <ConfirmModal
        isOpen={confirmBulkSupprimer}
        onClose={() => setConfirmBulkSupprimer(false)}
        onConfirm={handleBulkSupprimer}
        loading={bulkSupprimant}
        title={t('eleve.suppression_def_titre')}
        message={`Supprimer définitivement ${selectedIds.size} élève(s) ? Cette action est irréversible et effacera toutes leurs données (inscriptions, paiements, notes, bulletins).`}
      />

      {/* ── Modal inscription bulk ───────────────────────────────────────────── */}
      <Modal
        isOpen={bulkInscModal}
        onClose={() => setBulkInscModal(false)}
        title={`Inscrire ${selectedIds.size} élève(s)`}
        size="md"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>
            Les {selectedIds.size} élèves sélectionnés seront inscrits dans les mêmes classes.
          </p>
          <Select
            label={t('eleve.annee_scolaire')}
            value={bulkInscForm.annee_scolaire_id}
            onChange={e => setBulkInscForm(f => ({ ...f, annee_scolaire_id: e.target.value, classes: {} }))}
            options={[{ value: '', label: t('common.selectionner') }, ...bulkAnnees.map(a => ({ value: a.id, label: a.libelle }))]}
          />
          {filieresActives.map(fil => (
            <Select
              key={fil.id}
              label={nomBilingue(fil)}
              value={bulkInscForm.classes[fil.code] ?? ''}
              disabled={!bulkInscForm.annee_scolaire_id}
              onChange={e => setBulkInscForm(f => ({ ...f, classes: { ...f.classes, [fil.code]: e.target.value } }))}
              options={[{ value: '', label: t('eleve.aucune') }, ...bulkClasses.filter(c => c.filiere === fil.code && c.annee_scolaire_id === bulkInscForm.annee_scolaire_id).map(c => ({ value: c.id, label: c.nom_fr }))]}
            />
          ))}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, paddingTop: 8 }}>
            <Button variant="secondary" onClick={() => setBulkInscModal(false)}>{t('actions.annuler')}</Button>
            <Button onClick={handleBulkInscrire} loading={bulkInscSaving}>
              Inscrire {selectedIds.size} élève(s)
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Barre d'actions flottante ────────────────────────────────────────── */}
      {selectedIds.size > 0 && (
        <div style={{ position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)', zIndex: 50, display: 'flex', alignItems: 'center', gap: 12, background: 'var(--card)', border: '1px solid var(--rule)', borderRadius: 16, boxShadow: '0 8px 32px rgba(0,0,0,0.2)', padding: '12px 20px' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', whiteSpace: 'nowrap' }}>
            {selectedIds.size} élève{selectedIds.size > 1 ? 's' : ''} sélectionné{selectedIds.size > 1 ? 's' : ''}
          </span>
          <div style={{ width: 1, height: 20, background: 'var(--rule)' }} />
          {canInscrire && (
            <Button size="sm" variant="secondary" onClick={openBulkInscription}>
              Inscrire
            </Button>
          )}
          {isAdmin && (
            <>
              <Button size="sm" variant="danger" onClick={() => setConfirmBulkDelete(true)}>
                Désactiver
              </Button>
              <Button size="sm" variant="danger" onClick={() => setConfirmBulkSupprimer(true)}>
                Supprimer définitivement
              </Button>
            </>
          )}
          <div style={{ width: 1, height: 20, background: 'var(--rule)' }} />
          <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
            Annuler
          </Button>
        </div>
      )}

      {/* ── Modal Portail parent ─────────────────────────────────────────────── */}
      {portailModal && (
        <Modal
          isOpen={!!portailModal}
          onClose={() => { setPortailModal(null); setPortailUrl(null); setPortailCopied(false); }}
          title={`Portail parent — ${portailModal.prenom_fr} ${portailModal.nom_fr}`}
          size="md"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {portailLoading ? (
              <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--ink-4)' }}>{t('eleve.portail_generation')}</div>
            ) : portailUrl ? (
              <>
                <div style={{ padding: '12px 14px', background: 'var(--indigo-soft)', border: '1px solid var(--indigo)', borderRadius: 'var(--r-md)', fontSize: 12, color: 'var(--indigo-ink)' }}>
                  Partagez ce lien avec le parent ou tuteur de l'élève. Le lien donne accès aux notes, paiements et absences sans connexion requise.
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="text"
                    readOnly
                    value={portailUrl}
                    className="input"
                    style={{ flex: 1, fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--ink-3)' }}
                    onClick={e => (e.target as HTMLInputElement).select()}
                  />
                  <Button
                    variant="secondary"
                    onClick={async () => {
                      await navigator.clipboard.writeText(portailUrl);
                      setPortailCopied(true);
                      setTimeout(() => setPortailCopied(false), 2000);
                    }}
                  >
                    {portailCopied ? t('eleve.copie_btn') : t('eleve.copier_btn')}
                  </Button>
                </div>
              </>
            ) : null}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button variant="secondary" onClick={() => { setPortailModal(null); setPortailUrl(null); setPortailCopied(false); }}>{t('eleve.fermer')}</Button>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Modal Import CSV ─────────────────────────────────────────────────── */}
      <Modal
        isOpen={importModal}
        onClose={() => { setImportModal(false); setImportRows([]); setImportResult(null); }}
        title={t('eleve.import_titre')}
        size="lg"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {!importResult ? (
            <>
              <div style={{ padding: 12, background: 'var(--indigo-soft)', border: '1px solid var(--indigo)', borderRadius: 'var(--r-md)', fontSize: 13, color: 'var(--indigo-ink)' }}>
                <p style={{ fontWeight: 600, marginBottom: 4 }}>{t('eleve.import_format')}</p>
                <code style={{ fontSize: 11, display: 'block', background: 'var(--indigo-soft)', padding: 8, borderRadius: 'var(--r-sm)', marginTop: 4 }}>
                  nom_fr, prenom_fr, date_naissance, sexe, lieu_naissance, parent_nom_fr, parent_lien, parent_telephone
                </code>
                <p style={{ marginTop: 8, fontSize: 11, opacity: 0.8 }}>sexe: M ou F · parent_lien: pere, mere ou tuteur · date_naissance: YYYY-MM-DD · lieu_naissance: optionnel</p>
              </div>
              <div className="card tbl-wrap" style={{ maxHeight: 256 }}>
                <table className="tbl" style={{ fontSize: 12 }}>
                  <thead>
                    <tr>{importRows[0] && Object.keys(importRows[0]).map(k => (
                      <th key={k}>{k}</th>
                    ))}</tr>
                  </thead>
                  <tbody>
                    {importRows.slice(0, 10).map((row, i) => (
                      <tr key={i}>
                        {Object.values(row).map((v, j) => (
                          <td key={j}>{v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>{importRows.length} ligne(s) détectée(s){importRows.length > 10 ? ' (aperçu 10 premières)' : ''}.</p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
                <Button variant="secondary" onClick={() => { setImportModal(false); setImportRows([]); }}>{t('actions.annuler')}</Button>
                <Button onClick={handleImport} loading={importing}>{t('eleve.import_n', { count: importRows.length })}</Button>
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 16, background: 'var(--success-soft)', borderRadius: 'var(--r-lg)', border: '1px solid var(--success-border)' }}>
                <span style={{ fontSize: 28 }}>✅</span>
                <div>
                  <p style={{ fontWeight: 600, color: 'var(--success-text)' }}>{importResult.created} élève(s) importé(s) avec succès</p>
                  {importResult.errors.length > 0 && (
                    <p style={{ fontSize: 13, color: 'var(--warning)' }}>{importResult.errors.length} ligne(s) ignorée(s)</p>
                  )}
                </div>
              </div>
              {importResult.errors.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 160, overflowY: 'auto' }}>
                  {importResult.errors.map((e, i) => (
                    <div key={i} style={{ fontSize: 12, color: 'var(--danger-text)', padding: '4px 12px', background: 'var(--danger-soft)', borderRadius: 'var(--r-sm)' }}>
                      Ligne {e.ligne} : {e.message}
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button onClick={() => { setImportModal(false); setImportRows([]); setImportResult(null); }}>Fermer</Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* ── Modal QR Code élève ──────────────────────────────────────────────── */}
      {qrTarget && (
        <QRCodeEleveModal
          eleveId={qrTarget.id}
          nom={`${qrTarget.prenom_fr} ${qrTarget.nom_fr}`.trim()}
          onClose={() => setQrTarget(null)}
          api={api}
        />
      )}

      {/* ── Modal Génération cartes en lot ──────────────────────────────────── */}
      <Modal isOpen={carteLotModal} onClose={() => setCarteLotModal(false)} title={t('eleve.carte_lot_titre')} size="sm">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ padding: '10px 14px', background: 'var(--info-soft)', borderRadius: 8, fontSize: 13, color: 'var(--info-text)' }}>
            <span dangerouslySetInnerHTML={{ __html: t('eleve.carte_lot_desc') }} />
          </div>
          <div className="field">
            <label className="field-label">{t('eleve.classe_label')}</label>
            <select className="input" value={carteLotClasseId} onChange={e => setCarteLotClasseId(e.target.value)}>
              <option value="">{t('eleve.carte_lot_classe_ph')}</option>
              {allClasses.filter(c => !anneeCouranteId || c.annee_scolaire_id === anneeCouranteId).map(c => <option key={c.id} value={c.id}>{c.nom_fr} ({c.filiere})</option>)}
            </select>
          </div>
          {carteLotErreurs.length > 0 && (
            <div style={{ background: 'var(--warning-soft)', border: '1px solid var(--warning-border)', borderRadius: 8, padding: '10px 14px', fontSize: 12 }}>
              <strong style={{ color: 'var(--warning-text)' }}>⚠ {carteLotErreurs.length} élève(s) sans photo ignoré(s) :</strong>
              <ul style={{ margin: '6px 0 0', paddingInlineStart: 16, color: 'var(--warning-text)' }}>
                {carteLotErreurs.map(e => <li key={e.id}>{e.message}</li>)}
              </ul>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setCarteLotModal(false)}>Annuler</Button>
            <Button onClick={handleCarteLot} loading={carteLotGenerating} disabled={!carteLotClasseId}>
              Générer PDF
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
