import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui/Modal';
import { Toggle } from '../../components/ui/Toggle';
import { useApi } from '../../hooks/useApi';
import { confirmer } from '../../store/confirmStore';
import { toast } from '../../store/toastStore';

// Modules d'une école (console plateforme, phase 3) : la plateforme autorise ou coupe chaque module
// optionnel. Le socle (élèves, classes, notes, bulletins…) n'apparaît pas : il est toujours actif.
// Couper un module masque ses pages et l'API le refuse ; les données sont conservées.

export interface EtatModule { cle: string; parent: string | null; dependances: string[]; autorise: boolean; masque: boolean; actif: boolean }

export function ModulesEcoleModal({ ecole, onClose }: { ecole: { id: string; nom_fr: string } | null; onClose: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [modules, setModules] = useState<EtatModule[] | null>(null);
  const [envoi, setEnvoi] = useState<string | null>(null);

  // useApi renvoie un nouvel objet à chaque rendu : jamais en dépendance d'effet.
  useEffect(() => {
    setModules(null);
    if (!ecole) return;
    let actif = true;
    api.get<EtatModule[]>(`/api/v1/plateforme/etablissements/${ecole.id}/modules`)
      .then(m => { if (actif) setModules(m); })
      .catch(e => toast.error((e as Error).message));
    return () => { actif = false; };
  }, [ecole?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const nom = (cle: string) => t(`modules.${cle}.nom`, { defaultValue: cle });

  async function basculer(m: EtatModule, autorise: boolean) {
    if (!ecole) return;
    if (!autorise) {
      const ok = await confirmer({
        titre: t('modules.couper_titre', { nom: nom(m.cle) }),
        message: t('modules.couper_message', { nom: nom(m.cle), ecole: ecole.nom_fr }),
        bouton: t('modules.couper'), danger: true,
      });
      if (!ok) return;
    }
    setEnvoi(m.cle);
    try {
      setModules(await api.put<EtatModule[]>(`/api/v1/plateforme/etablissements/${ecole.id}/modules/${m.cle}`, { autorise }));
      toast.success(autorise ? t('modules.ok_active', { nom: nom(m.cle) }) : t('modules.ok_coupe', { nom: nom(m.cle) }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEnvoi(null);
    }
  }

  // Raison pour laquelle un module autorisé reste inactif (parent ou dépendance coupés).
  const raison = (m: EtatModule, tous: EtatModule[]) => {
    if (!m.autorise || m.actif) return null;
    const parent = m.parent ? tous.find(x => x.cle === m.parent) : null;
    if (parent && !parent.actif) return t('modules.inactif_parent', { nom: nom(parent.cle) });
    const manquantes = m.dependances.filter(d => !tous.find(x => x.cle === d)?.actif).map(nom);
    return manquantes.length ? t('modules.inactif_dependance', { liste: manquantes.join(', ') }) : null;
  };

  const ligne = (m: EtatModule, tous: EtatModule[]) => {
    const r = raison(m, tous);
    const desc = [t(`modules.${m.cle}.description`, { defaultValue: '' }), r].filter(Boolean).join(' — ');
    return (
      <div key={m.cle} style={{ opacity: envoi === m.cle ? 0.6 : 1, marginInlineStart: m.parent ? 24 : 0 }}>
        <Toggle checked={m.autorise} label={nom(m.cle)} description={desc || undefined}
          onChange={v => { if (!envoi) void basculer(m, v); }} />
      </div>
    );
  };

  return (
    <Modal isOpen={!!ecole} onClose={onClose} title={ecole ? t('modules.titre', { nom: ecole.nom_fr }) : ''} size="lg">
      <div style={{ display: 'grid', gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-3)' }}>{t('modules.aide')}</p>
        <div style={{ fontSize: 13, padding: '10px 14px', background: 'var(--paper-2)', borderRadius: 'var(--r-md)' }}>
          <strong>{t('modules.socle_titre')}</strong> — {t('modules.socle_liste')}
        </div>
        {!modules ? <div style={{ color: 'var(--ink-3)' }}>{t('portail_parent.chargement')}</div>
          : modules.filter(m => !m.parent).map(m => (
            <div key={m.cle} style={{ display: 'grid', gap: 8 }}>
              {ligne(m, modules)}
              {modules.filter(s => s.parent === m.cle).map(s => ligne(s, modules))}
            </div>
          ))}
      </div>
    </Modal>
  );
}
