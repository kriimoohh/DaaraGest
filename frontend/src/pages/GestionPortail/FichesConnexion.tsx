import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../../hooks/useApi';
import { API_BASE } from '../../lib/api';
import { toast } from '../../store/toastStore';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';

interface ClasseOption { id: string; nom_fr: string }

// Fiches à imprimer et remettre aux parents : une par numéro de téléphone (frères et sœurs regroupés),
// avec un QR code qui ouvre la connexion à l'espace famille déjà remplie.
const TOUTE_ECOLE = '__ecole__';

export function FichesConnexion({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [classes, setClasses] = useState<ClasseOption[]>([]);
  const [classeId, setClasseId] = useState('');
  const [chargement, setChargement] = useState(false);
  const [bilan, setBilan] = useState<{ fiches: number; sans_numero: number } | null>(null);

  useEffect(() => {
    if (!isOpen || classes.length) return;
    api.get<ClasseOption[]>('/api/v1/classes').then(c => setClasses([...c].sort((a, b) => a.nom_fr.localeCompare(b.nom_fr)))).catch(() => undefined);
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  async function telecharger() {
    setChargement(true); setBilan(null);
    try {
      const res = await fetch(`${API_BASE}/api/v1/acces-familles/fiches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(classeId !== TOUTE_ECOLE ? { classe_id: classeId } : {}),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({ error: 'Erreur' })); throw new Error(e.error ?? 'Erreur'); }
      setBilan({ fiches: Number(res.headers.get('X-Fiches') ?? 0), sans_numero: Number(res.headers.get('X-Sans-Numero') ?? 0) });
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      const classe = classes.find(c => c.id === classeId)?.nom_fr;
      a.href = url; a.download = `fiches_espace_famille${classe ? `_${classe.replace(/[^\w-]+/g, '_')}` : ''}.pdf`; a.click();
      URL.revokeObjectURL(url);
    } catch (err) { toast.error((err as Error).message); } finally { setChargement(false); }
  }

  const fermer = () => { setBilan(null); onClose(); };

  return (
    <Modal isOpen={isOpen} onClose={fermer} title={t('acces_familles.fiches_titre', 'Fiches de connexion à imprimer')} size="sm">
      <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 12 }}>
        {t('acces_familles.fiches_aide')}
      </p>
      {/* Rien de préchoisi : « Toute l'école » par défaut imprimait des centaines de fiches et
          annulait les codes de toutes les familles quand on oubliait de choisir la classe. */}
      <Select
        label={t('acces_familles.fiches_classe', 'Classe')}
        value={classeId}
        onChange={e => setClasseId(e.target.value)}
        placeholder={t('acces_familles.fiches_choisir', '— Choisir une classe —')}
        options={[...classes.map(c => ({ value: c.id, label: c.nom_fr })), { value: TOUTE_ECOLE, label: t('acces_familles.fiches_toute_ecole', 'Toute l’école') }]}
      />
      {classeId === TOUTE_ECOLE && (
        <div role="note" style={{ fontSize: 12.5, marginTop: 8, color: 'var(--warning-text, #8a5a00)', background: 'var(--warning-soft, #fff4df)', borderRadius: 'var(--r-md)', padding: '6px 10px' }}>
          {t('acces_familles.fiches_toute_ecole_avert', 'Une fiche pour chaque famille de l’école. Les codes des fiches déjà imprimées et pas encore utilisés seront annulés.')}
        </div>
      )}
      {bilan && (
        <div role="status" style={{ fontSize: 13, marginTop: 12, color: 'var(--ink-2)' }}>
          {t('acces_familles.fiches_bilan', '{{n}} fiche(s) générée(s).', { n: bilan.fiches })}
          {bilan.sans_numero > 0 && ` ${t('acces_familles.fiches_sans_numero', '{{n}} élève(s) sans numéro utilisable : voir la dernière page.', { n: bilan.sans_numero })}`}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <Button variant="secondary" onClick={fermer}>{t('actions.fermer', 'Fermer')}</Button>
        <Button onClick={telecharger} loading={chargement} disabled={!classeId}>{t('acces_familles.fiches_telecharger', 'Télécharger le PDF')}</Button>
      </div>
    </Modal>
  );
}
