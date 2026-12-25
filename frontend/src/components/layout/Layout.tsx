import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, Navigate, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Topbar } from './Header';
import { ToastContainer } from '../ui/Toast';
import { useAuthStore, AuthUser } from '../../store/authStore';
import { useTheme } from '../../hooks/useTheme';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { api } from '../../lib/api';
import { toast } from '../../store/toastStore';
import i18nInstance from '../../i18n';
import { applyDocumentLang, currentLang, type AppLang } from '../ui/LanguageSelect';
import { etatPage } from '../../lib/modules';

function MustChangePasswordModal() {
  const { t } = useTranslation();
  const { user, login } = useAuthStore();
  const [ancien, setAncien] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirmer, setConfirmer] = useState('');
  const [saving, setSaving] = useState(false);
  const [erreur, setErreur] = useState('');

  // Mêmes règles que le serveur (passwordPolicy) : on les vérifie ici pour dire CLAIREMENT
  // ce qui manque, au lieu d'un simple champ en couleur.
  const regleManquante = (m: string) =>
    m.length < 8 || !/[A-Z]/.test(m) || !/[a-z]/.test(m) || !/[0-9]/.test(m) || !/[^A-Za-z0-9]/.test(m);

  const handleSave = async () => {
    setErreur('');
    if (!ancien || !nouveau) { setErreur(t('profil.err_champs_requis')); return; }
    if (nouveau !== confirmer) { setErreur(t('profil.err_mdp_differents')); return; }
    if (nouveau === ancien) { setErreur(t('profil.err_mdp_identique')); return; }
    if (regleManquante(nouveau)) { setErreur(t('profil.err_mdp_faible')); return; }
    setSaving(true);
    try {
      await api.put<{ message: string }>('/api/v1/auth/change-password', {
        ancien_mot_de_passe: ancien,
        nouveau_mot_de_passe: nouveau,
      });
      toast.success(t('profil.ok_mdp_modifie_succes'));
      if (user) {
        login({ ...user, must_change_password: false });
      }
    } catch (err) {
      setErreur((err as Error).message || t('common.erreur_generique'));
    } finally { setSaving(false); }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 440 }}>
        <div className="modal-hd">
          <h2>{t('profil.changement_force_titre')}</h2>
        </div>
        <div className="modal-body">
          <div style={{ padding: '12px 14px', background: 'var(--warning-soft)', borderRadius: 'var(--r-md)', fontSize: 13, color: 'var(--warning-text)', marginBottom: 16 }}>
            {t('profil.changement_force_msg')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Input label={t('profil.mdp_actuel')} type="password" value={ancien} onChange={e => setAncien(e.target.value)} />
            <Input label={t('profil.nouveau_mdp')} type="password" value={nouveau} onChange={e => setNouveau(e.target.value)} placeholder={t('profil.mdp_min')} />
            <Input label={t('profil.confirmer_mdp')} type="password" value={confirmer} onChange={e => setConfirmer(e.target.value)} />
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 10, lineHeight: 1.5 }}>{t('profil.regles_mdp')}</p>
          {erreur && (
            <div role="alert" style={{ marginTop: 10, padding: '10px 12px', background: 'var(--danger-soft)', color: 'var(--danger-text)', borderRadius: 'var(--r-md)', fontSize: 13 }}>
              {erreur}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <Button onClick={handleSave} loading={saving}>{t('profil.changer_mdp')}</Button>
        </div>
      </div>
    </div>
  );
}

export function Layout() {
  const { isAuthenticated, user, login } = useAuthStore();
  const location = useLocation();
  useTheme();

  // Applique la langue préférée de l'utilisateur au démarrage (i18next boote
  // en fr) — sinon la préférence n'était honorée qu'après bascule manuelle.
  const userLang = user?.langue;
  useEffect(() => {
    if (userLang && currentLang(i18nInstance.language) !== userLang) {
      i18nInstance.changeLanguage(userLang);
      applyDocumentLang(userLang as AppLang);
    }
  }, [userLang]);

  useEffect(() => {
    api.get<AuthUser>('/api/v1/auth/me')
      .then((freshUser) => {
        // /auth/me expose l'obligation de changer le mot de passe ; on la conserve pour que le
        // modal reste affiché (sans cela, ce rafraîchissement l'effaçait juste après la connexion).
        if (freshUser) login({ ...freshUser, must_change_password: freshUser.must_change_password ?? false });
      })
      // Session finie : lib/api a déjà déconnecté, la redirection ci-dessous suit. Toute autre erreur
      // (réseau coupé, serveur en panne) laisse la personne sur sa page.
      .catch(() => undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // Compte de la PLATEFORME : même coquille que l'application (menu + barre du haut), limitée aux pages
  // de la console — il n'appartient à aucune école (l'API lui refuse le reste).
  if (user?.compte_plateforme && !location.pathname.startsWith('/plateforme')) {
    return <Navigate to="/plateforme" replace />;
  }

  const toggleMobileSidebar = () => {
    document.querySelector('.sidebar')?.classList.toggle('is-open');
    document.getElementById('sb-backdrop')?.classList.toggle('is-open');
  };

  return (
    <div className="app">
      <div
        className="sb-backdrop"
        id="sb-backdrop"
        onClick={() => {
          document.querySelector('.sidebar')?.classList.remove('is-open');
          document.getElementById('sb-backdrop')?.classList.remove('is-open');
        }}
      />
      <Sidebar />
      <div className="main">
        <Topbar onMenuClick={toggleMobileSidebar} />
        <main className="content">
          {/* Page d'un module coupé par la plateforme ou masqué par l'école (lien direct, favori) :
              message au lieu de la page. */}
          {etatPage(user, location.pathname) === 'visible' ? <Outlet /> : <ModuleInactif masque={etatPage(user, location.pathname) === 'masquee'} />}
        </main>
      </div>
      <ToastContainer />
      {user?.must_change_password && <MustChangePasswordModal />}
    </div>
  );
}

function ModuleInactif({ masque }: { masque: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="card card-pad" role="status" style={{ maxWidth: 560, margin: '48px auto', textAlign: 'center' }}>
      <h2 style={{ fontSize: 18, margin: '0 0 8px' }}>{t(masque ? 'modules.masque_titre' : 'modules.inactif_titre')}</h2>
      <p style={{ margin: 0, color: 'var(--ink-3)' }}>{t(masque ? 'modules.masque_message' : 'modules.inactif_message')}</p>
    </div>
  );
}
