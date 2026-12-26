import { useTranslation } from 'react-i18next';
import { useState, useEffect } from 'react';
import { useApi } from '../../hooks/useApi';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/toastStore';
import { PageHeader } from '../../components/ui/PageHeader';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Badge } from '../../components/ui/Badge';
import { SearchInput } from '../../components/ui/SearchInput';
import { Pagination } from '../../components/ui/Pagination';
import { ConfirmModal } from '../../components/ui/ConfirmModal';

interface Role { id: string; libelle_fr: string; }
interface Utilisateur {
  id: string; identifiant: string; nom_fr: string;
  prenom_fr?: string; email?: string; langue: string;
  actif: boolean; role: { id: string; libelle_fr: string; };
}

const EMPTY_FORM = {
  identifiant: '', mot_de_passe: '', nom_fr: '', prenom_fr: '',
  email: '', role_id: '', langue: 'fr',
};

export function UtilisateursPage() {
  const { t } = useTranslation();
  const api = useApi();
  const currentUserId = useAuthStore((s) => s.user?.id);
  const [users, setUsers] = useState<Utilisateur[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [showInactifs, setShowInactifs] = useState(false);
  const [loading, setLoading] = useState(false);

  const [modal, setModal] = useState(false);
  const [edit, setEdit] = useState<Utilisateur | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [confirmRoleChange, setConfirmRoleChange] = useState<{ nextRoleLabel: string } | null>(null);

  const [resetModal, setResetModal] = useState<Utilisateur | null>(null);
  const [newPwd, setNewPwd] = useState('');
  const [resetting, setResetting] = useState(false);

  const [confirm, setConfirm] = useState<Utilisateur | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [hardConfirm, setHardConfirm] = useState<Utilisateur | null>(null);
  const [hardDeleting, setHardDeleting] = useState(false);
  const [reactivatingId, setReactivatingId] = useState<string | null>(null);

  useEffect(() => {
    api.get<Role[]>('/api/v1/utilisateurs/roles').then(setRoles).catch(() => {});
  }, []);

  const charger = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (search) params.set('search', search);
      if (roleFilter) params.set('role', roleFilter);
      if (showInactifs) params.set('inactifs', 'true');
      const res = await api.get<{ data: Utilisateur[]; total: number }>(
        `/api/v1/utilisateurs?${params}`
      );
      setUsers(res.data ?? []);
      setTotal(res.total ?? 0);
    } catch {
      toast.error(t('utilisateur.err_chargement'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { charger(); }, [page, search, roleFilter, showInactifs]);

  const openAdd = () => { setEdit(null); setForm(EMPTY_FORM); setModal(true); };
  const openEdit = (u: Utilisateur) => {
    setEdit(u);
    setForm({
      identifiant: u.identifiant, mot_de_passe: '',
      nom_fr: u.nom_fr, prenom_fr: u.prenom_fr ?? '',
      email: u.email ?? '', role_id: u.role.id, langue: u.langue,
    });
    setModal(true);
  };

  const persistSave = async () => {
    setSaving(true);
    try {
      const payload: Record<string, string> = {
        identifiant: form.identifiant, nom_fr: form.nom_fr, langue: form.langue,
      };
      if (form.prenom_fr) payload.prenom_fr = form.prenom_fr;
      if (form.email) payload.email = form.email;
      if (!edit && form.mot_de_passe) payload.mot_de_passe = form.mot_de_passe;
      if (form.role_id) payload.role_id = form.role_id;

      if (edit) {
        const updated = await api.put<Utilisateur>(`/api/v1/utilisateurs/${edit.id}`, payload);
        setUsers(prev => prev.map(u => u.id === edit.id ? updated : u));
        toast.success(t('utilisateur.ok_modifie'));
        setModal(false);
      } else {
        await api.post('/api/v1/utilisateurs', payload);
        toast.success(t('utilisateur.ok_cree'));
        setModal(false);
        charger();
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
      setConfirmRoleChange(null);
    }
  };

  const handleSave = async () => {
    if (!form.identifiant || !form.nom_fr) {
      toast.error(t('utilisateur.err_identifiant_nom'));
      return;
    }
    if (!edit && !form.mot_de_passe) {
      toast.error(t('utilisateur.err_mdp_requis'));
      return;
    }
    // Demande confirmation si on change le rôle d'un utilisateur existant
    if (edit && form.role_id && form.role_id !== edit.role.id) {
      const nextRole = roles.find((r) => r.id === form.role_id);
      const label = nextRole?.libelle_fr ?? '';
      setConfirmRoleChange({ nextRoleLabel: label.charAt(0).toUpperCase() + label.slice(1) });
      return;
    }
    await persistSave();
  };

  const handleReset = async () => {
    if (!resetModal || !newPwd) { toast.error(t('utilisateur.err_nouveau_mdp')); return; }
    setResetting(true);
    try {
      await api.put(`/api/v1/utilisateurs/${resetModal.id}/reset-password`, { nouveau_mot_de_passe: newPwd });
      toast.success(t('utilisateur.ok_mdp_reinit'));
      setResetModal(null);
      setNewPwd('');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setResetting(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm) return;
    setDeleting(true);
    try {
      await api.delete(`/api/v1/utilisateurs/${confirm.id}`);
      toast.success(t('utilisateur.ok_desactive'));
      setConfirm(null);
      charger();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  const handleReactivate = async (u: Utilisateur) => {
    setReactivatingId(u.id);
    try {
      await api.put(`/api/v1/utilisateurs/${u.id}/reactiver`, {});
      toast.success(t('utilisateur.ok_reactive'));
      charger();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setReactivatingId(null);
    }
  };

  const handleHardDelete = async () => {
    if (!hardConfirm) return;
    setHardDeleting(true);
    try {
      await api.delete(`/api/v1/utilisateurs/${hardConfirm.id}/definitif`);
      toast.success(t('utilisateur.ok_supprime_definitif'));
      setHardConfirm(null);
      charger();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setHardDeleting(false);
    }
  };

  const roleVariant = (r: string) => {
    const map: Record<string, 'success' | 'info' | 'warning' | 'neutral'> = {
      admin: 'success', directeur: 'info', 'conseiller pédagogique': 'info', gestionnaire: 'info', 'agent de scolarité': 'warning', professeur: 'neutral',
    };
    return map[r] ?? 'neutral';
  };

  return (
    <>
      <PageHeader
        eyebrow={t('utilisateur.administration')}
        title={t('utilisateur.titre')}
        subtitle={t('utilisateur.subtitle')}
        action={<Button onClick={openAdd}>{t('utilisateur.ajouter_btn')}</Button>}
      />

      <div className="filter-row">
        <div style={{ flex: 1, minWidth: 192 }}>
          <SearchInput value={search} onChange={setSearch} placeholder={t('utilisateur.rechercher')} />
        </div>
        <Select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          options={[
            { value: '', label: t('utilisateur.tous_roles') },
            ...roles.map((r) => ({ value: r.libelle_fr, label: r.libelle_fr.charAt(0).toUpperCase() + r.libelle_fr.slice(1) })),
          ]}
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--ink-2)', whiteSpace: 'nowrap', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showInactifs}
            onChange={(e) => { setPage(1); setShowInactifs(e.target.checked); }}
          />
          {t('utilisateur.afficher_desactives')}
        </label>
      </div>

      <div className="card">
        {loading ? (
          <div className="empty">{t('common.chargement')}</div>
        ) : users.length === 0 ? (
          <div className="empty" style={{ flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 36 }}>👥</span>
            <p>{t('utilisateur.aucun_trouve')}</p>
          </div>
        ) : (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('utilisateur.col_identifiant')}</th>
                  <th>{t('utilisateur.col_prenom')}</th>
                  <th>{t('utilisateur.col_nom')}</th>
                  <th>{t('utilisateur.role')}</th>
                  <th>{t('utilisateur.langue')}</th>
                  <th>{t('utilisateur.col_statut')}</th>
                  <th>{t('utilisateur.col_actions')}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{u.identifiant}</td>
                    <td>{u.prenom_fr ?? <span style={{ color: 'var(--ink-3)', fontStyle: 'italic' }}>—</span>}</td>
                    <td>{u.nom_fr}</td>
                    <td>
                      <Badge label={u.role.libelle_fr.charAt(0).toUpperCase() + u.role.libelle_fr.slice(1)} variant={roleVariant(u.role.libelle_fr)} />
                    </td>
                    <td>{u.langue.toUpperCase()}</td>
                    <td>
                      <Badge label={u.actif ? t('common.actif') : t('common.inactif')} variant={u.actif ? 'success' : 'neutral'} />
                    </td>
                    <td>
                      <div className="row">
                        {u.actif ? (
                          <>
                            <Button size="sm" variant="ghost" onClick={() => openEdit(u)}>{t('actions.modifier')}</Button>
                            <Button size="sm" variant="secondary" onClick={() => { setResetModal(u); setNewPwd(''); }}>{t('utilisateur.btn_mdp')}</Button>
                            <Button size="sm" variant="danger" onClick={() => setConfirm(u)}>{t('actions.desactiver')}</Button>
                          </>
                        ) : (
                          <>
                            <Button size="sm" variant="secondary" loading={reactivatingId === u.id} onClick={() => handleReactivate(u)}>{t('utilisateur.reactiver')}</Button>
                            <Button size="sm" variant="danger" onClick={() => setHardConfirm(u)}>{t('utilisateur.supprimer_definitif')}</Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <Pagination page={page} total={total} limit={20} onChange={setPage} />

      {/* Modal création/édition */}
      <Modal isOpen={modal} onClose={() => setModal(false)} title={edit ? t('utilisateur.modifier_titre') : t('utilisateur.nouveau_titre')} size="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="grid-2">
            <Input label={t('common.prenom_fr')} value={form.prenom_fr} onChange={(e) => setForm((f) => ({ ...f, prenom_fr: e.target.value }))} />
            <Input label={t('common.nom_fr')} value={form.nom_fr} onChange={(e) => setForm((f) => ({ ...f, nom_fr: e.target.value }))} />
          </div>
          <Input label={t('auth.identifiant')} value={form.identifiant} onChange={(e) => setForm((f) => ({ ...f, identifiant: e.target.value }))} />
          {!edit && (
            <div>
              <Input label={t('auth.password')} type="password" value={form.mot_de_passe} onChange={(e) => setForm((f) => ({ ...f, mot_de_passe: e.target.value }))} />
              <p style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6 }}>{t('profil.regles_mdp')}</p>
            </div>
          )}
          <div className="grid-2">
            <div>
              <Select
                label={t('utilisateur.role')}
                value={form.role_id}
                disabled={!!edit && edit.id === currentUserId}
                onChange={(e) => setForm((f) => ({ ...f, role_id: e.target.value }))}
                options={[{ value: '', label: t('common.selectionner') }, ...roles.map((r) => ({ value: r.id, label: r.libelle_fr.charAt(0).toUpperCase() + r.libelle_fr.slice(1) }))]}
              />
              {edit && edit.id === currentUserId && (
                <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 4 }}>
                  Vous ne pouvez pas modifier votre propre rôle.
                </div>
              )}
            </div>
            <Select
              label={t('utilisateur.langue')}
              value={form.langue}
              onChange={(e) => setForm((f) => ({ ...f, langue: e.target.value }))}
              options={[{ value: 'fr', label: t('utilisateur.francais') }, { value: 'ar', label: t('utilisateur.arabe') }, { value: 'en', label: 'English' }]}
            />
            <Input label={t('common.email')} type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
            <Button variant="secondary" onClick={() => setModal(false)}>{t('actions.annuler')}</Button>
            <Button onClick={handleSave} loading={saving}>{t('actions.enregistrer')}</Button>
          </div>
        </div>
      </Modal>

      {/* Modal reset password */}
      <Modal isOpen={!!resetModal} onClose={() => setResetModal(null)} title={t('utilisateur.reset_mdp')} size="sm">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>
            {t('utilisateur.nouveau_mdp_pour')} <strong>{resetModal?.identifiant}</strong>
          </p>
          <Input label={t('utilisateur.nouveau_mdp')} type="password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
            <Button variant="secondary" onClick={() => setResetModal(null)}>{t('actions.annuler')}</Button>
            <Button onClick={handleReset} loading={resetting}>{t('actions.reinitialiser')}</Button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        isOpen={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title={t('utilisateur.desactiver')}
        message={t('utilisateur.confirm_desactiver_msg', { id: confirm?.identifiant ?? '' })}
      />

      <ConfirmModal
        isOpen={!!hardConfirm}
        onClose={() => setHardConfirm(null)}
        onConfirm={handleHardDelete}
        loading={hardDeleting}
        title={t('utilisateur.supprimer_definitif')}
        message={t('utilisateur.confirm_supprimer_definitif_msg', { id: hardConfirm?.identifiant ?? '' })}
      />

      <ConfirmModal
        isOpen={!!confirmRoleChange}
        onClose={() => setConfirmRoleChange(null)}
        onConfirm={persistSave}
        loading={saving}
        title={t('utilisateur.changement_role_titre')}
        message={`Confirmer le changement de rôle de "${edit?.identifiant ?? ''}" — ancien : ${(edit?.role.libelle_fr ?? '').charAt(0).toUpperCase() + (edit?.role.libelle_fr ?? '').slice(1)}, nouveau : ${confirmRoleChange?.nextRoleLabel ?? ''} ?`}
      />
    </>
  );
}
