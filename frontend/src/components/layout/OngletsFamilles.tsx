import { Navigate, NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../store/authStore';
import { ongletsFamilles } from '../../lib/famillesHub';

// Barre d'onglets de l'espace « Familles » (Annonces, Carnet, Rendez-vous, Accès des familles),
// affichée en haut de chacune de ces pages. Rien si l'utilisateur n'en voit qu'une.
export function OngletsFamilles() {
  const { t } = useTranslation();
  const user = useAuthStore(s => s.user);
  const onglets = ongletsFamilles(user);
  if (onglets.length < 2) return null;
  return (
    <nav aria-label={t('nav.familles')} className="seg seg-outline" style={{ marginBottom: 16 }}>
      {onglets.map(o => (
        <NavLink key={o.cle} to={o.chemin} className={({ isActive }) => `seg-pill${isActive ? ' active' : ''}`}
          style={{ textDecoration: 'none' }}>
          {t(`nav.${o.cle}`)}
        </NavLink>
      ))}
    </nav>
  );
}

/** /familles : ouvre le premier onglet que l'utilisateur peut voir. */
export function FamillesAccueil() {
  const user = useAuthStore(s => s.user);
  const premier = ongletsFamilles(user)[0];
  return <Navigate to={premier?.chemin ?? '/dashboard'} replace />;
}
