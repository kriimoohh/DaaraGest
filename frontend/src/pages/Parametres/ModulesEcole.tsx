import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Toggle } from '../../components/ui/Toggle';
import { useApi } from '../../hooks/useApi';
import { useAuthStore, type AuthUser } from '../../store/authStore';
import { toast } from '../../store/toastStore';

// Paramètres → Modules : l'école masque ce qu'elle n'utilise pas (menu, onglets, espaces famille et
// élève, notifications). Seuls les modules activés par la plateforme sont proposés. Masquer n'efface
// rien : réafficher retrouve tout.

interface ModuleEcole { cle: string; parent: string | null; masque: boolean }

export function ModulesEcoleParametres() {
  const { t } = useTranslation();
  const api = useApi();
  const login = useAuthStore(s => s.login);
  const [modules, setModules] = useState<ModuleEcole[] | null>(null);
  const [envoi, setEnvoi] = useState<string | null>(null);

  // useApi renvoie un nouvel objet à chaque rendu : jamais en dépendance d'effet.
  useEffect(() => {
    api.get<ModuleEcole[]>('/api/v1/parametres/modules').then(setModules).catch(e => toast.error((e as Error).message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const nom = (cle: string) => t(`modules.${cle}.nom`, { defaultValue: cle });

  async function basculer(m: ModuleEcole, affiche: boolean) {
    setEnvoi(m.cle);
    try {
      setModules(await api.put<ModuleEcole[]>(`/api/v1/parametres/modules/${m.cle}`, { masque: !affiche }));
      // Menu et onglets à jour tout de suite (sinon au prochain chargement de l'appli).
      const moi = await api.get<AuthUser>('/api/v1/auth/me');
      login({ ...moi, must_change_password: moi.must_change_password ?? false });
      toast.success(affiche ? t('modules.ok_affiche', { nom: nom(m.cle) }) : t('modules.ok_masque', { nom: nom(m.cle) }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEnvoi(null);
    }
  }

  const ligne = (m: ModuleEcole, parentMasque: boolean) => (
    <div key={m.cle} style={{ marginInlineStart: m.parent ? 24 : 0, opacity: envoi === m.cle || parentMasque ? 0.6 : 1 }}>
      <Toggle checked={!m.masque} label={nom(m.cle)}
        description={[t(`modules.${m.cle}.description`, { defaultValue: '' }), parentMasque ? t('modules.parent_masque') : ''].filter(Boolean).join(' — ') || undefined}
        onChange={v => { if (!envoi) void basculer(m, v); }} />
    </div>
  );

  return (
    <div className="card">
      <div className="card-hd"><h3>{t('modules.ecole_titre')}</h3></div>
      <div className="card-pad" style={{ display: 'grid', gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-3)' }}>{t('modules.ecole_aide')}</p>
        {!modules ? <div style={{ color: 'var(--ink-3)' }}>{t('portail_parent.chargement')}</div>
          : modules.filter(m => !m.parent).map(m => (
            <div key={m.cle} style={{ display: 'grid', gap: 8 }}>
              {ligne(m, false)}
              {modules.filter(s => s.parent === m.cle).map(s => ligne(s, m.masque))}
            </div>
          ))}
      </div>
    </div>
  );
}
