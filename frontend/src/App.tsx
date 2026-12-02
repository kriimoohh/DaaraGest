import { lazy, Suspense, ComponentType, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { demarrerSuiviPages, noterPage } from './lib/mesurePages';
import { Login } from './pages/Login';
import { LandingPage } from './pages/LandingPage';
import { Dashboard } from './pages/Dashboard';
import { Layout } from './components/layout/Layout';
import { ProtectedRoute } from './components/ui/ProtectedRoute';
import { ConfirmHost } from './components/ui/ConfirmHost';
import './i18n';
import { FamillesAccueil } from './components/layout/OngletsFamilles';

// Quand un nouveau déploiement renomme les chunks, l'ancien index-*.js
// gardé en cache fait un dynamic import vers un fichier disparu → 404.
// On recharge la page une fois pour récupérer le nouveau bundle racine.
function lazyWithReload<T extends ComponentType<unknown>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      const msg = (err as Error)?.message ?? '';
      const looksLikeStaleChunk =
        msg.includes('Failed to fetch dynamically imported module') ||
        msg.includes('error loading dynamically imported module') ||
        msg.includes('Importing a module script failed');
      if (looksLikeStaleChunk) {
        const last = Number(sessionStorage.getItem('chunk-reload-at') ?? 0);
        if (Date.now() - last > 10_000) {
          sessionStorage.setItem('chunk-reload-at', String(Date.now()));
          window.location.reload();
        }
      }
      throw err;
    }
  });
}

// Code-splitting : pages lourdes ou peu utilisées → chunks séparés.
// Tableau de bord et Login restent en eager pour TTI initial.
const ElevesPage         = lazyWithReload(() => import('./pages/Eleves').then(m => ({ default: m.ElevesPage })));
const PersonnelPage      = lazyWithReload(() => import('./pages/Personnel').then(m => ({ default: m.PersonnelPage })));
const ClassesPage        = lazyWithReload(() => import('./pages/Classes').then(m => ({ default: m.ClassesPage })));
const NotesPage          = lazyWithReload(() => import('./pages/Notes').then(m => ({ default: m.NotesPage })));
const EvaluationsPage    = lazyWithReload(() => import('./pages/Evaluations').then(m => ({ default: m.EvaluationsPage })));
const CahierTextePage    = lazyWithReload(() => import('./pages/CahierTexte').then(m => ({ default: m.CahierTextePage })));
const ProgressionPage    = lazyWithReload(() => import('./pages/Progression').then(m => ({ default: m.ProgressionPage })));
const BulletinsPage      = lazyWithReload(() => import('./pages/Bulletins').then(m => ({ default: m.BulletinsPage })));
const FinancesPage       = lazyWithReload(() => import('./pages/Finances').then(m => ({ default: m.FinancesPage })));
const ParametresPage     = lazyWithReload(() => import('./pages/Parametres').then(m => ({ default: m.ParametresPage })));
const AnneeScolairesPage = lazyWithReload(() => import('./pages/AnneeScolaires').then(m => ({ default: m.AnneeScolairesPage })));
const MatieresPage       = lazyWithReload(() => import('./pages/Matieres').then(m => ({ default: m.MatieresPage })));
const DomainesPage       = lazyWithReload(() => import('./pages/Domaines').then(m => ({ default: m.DomainesPage })));
const UtilisateursPage   = lazyWithReload(() => import('./pages/Utilisateurs').then(m => ({ default: m.UtilisateursPage })));
const PointagePage       = lazyWithReload(() => import('./pages/Pointage').then(m => ({ default: m.PointagePage })));
const ScannerPage        = lazyWithReload(() => import('./pages/Pointage/Scanner').then(m => ({ default: m.ScannerPage })));
const AbsencesPage       = lazyWithReload(() => import('./pages/Absences').then(m => ({ default: m.AbsencesPage })));
const EmploiDuTempsPage  = lazyWithReload(() => import('./pages/EmploiDuTemps').then(m => ({ default: m.EmploiDuTempsPage })));
const CalendrierPage     = lazyWithReload(() => import('./pages/Calendrier').then(m => ({ default: m.CalendrierPage })));
const MessageriePage     = lazyWithReload(() => import('./pages/Messagerie').then(m => ({ default: m.MessageriePage })));
const ActivitesPage      = lazyWithReload(() => import('./pages/Activites').then(m => ({ default: m.ActivitesPage })));
const DocumentsPage      = lazyWithReload(() => import('./pages/Documents').then(m => ({ default: m.DocumentsPage })));
const PortailParentPage  = lazyWithReload(() => import('./pages/PortailParent').then(m => ({ default: m.PortailParentPage })));
const FamilleConnexionPage = lazyWithReload(() => import('./pages/Famille/FamilleConnexion').then(m => ({ default: m.FamilleConnexionPage })));
const FamilleEspacePage    = lazyWithReload(() => import('./pages/Famille/FamilleEspace').then(m => ({ default: m.FamilleEspacePage })));
const EleveConnexionPage   = lazyWithReload(() => import('./pages/Eleve/EleveConnexion').then(m => ({ default: m.EleveConnexionPage })));
const EleveEspacePage      = lazyWithReload(() => import('./pages/Eleve/EleveEspace').then(m => ({ default: m.EleveEspacePage })));
const RapportsPage       = lazyWithReload(() => import('./pages/Rapports').then(m => ({ default: m.RapportsPage })));
const AuditPage          = lazyWithReload(() => import('./pages/Audit').then(m => ({ default: m.AuditPage })));
const GestionPortailPage = lazyWithReload(() => import('./pages/GestionPortail').then(m => ({ default: m.GestionPortailPage })));
const BibliothequeePage  = lazyWithReload(() => import('./pages/Bibliotheque').then(m => ({ default: m.BibliothequeePage })));
const PlateformePage     = lazyWithReload(() => import('./pages/Plateforme').then(m => ({ default: m.PlateformePage })));
const AnnoncesPage = lazyWithReload(() => import('./pages/Annonces').then(m => ({ default: m.AnnoncesPage })));
const RendezVousPage = lazyWithReload(() => import('./pages/RendezVous').then(m => ({ default: m.RendezVousPage })));
const CarnetPage = lazyWithReload(() => import('./pages/Carnet').then(m => ({ default: m.CarnetPage })));
const DemandesAbsencePersonnelPage = lazyWithReload(() => import('./pages/DemandesAbsencePersonnel').then(m => ({ default: m.DemandesAbsencePersonnelPage })));

// Mêmes listes que la Sidebar — source de vérité unique côté frontend
const ROLES = {
  gestion:    ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'agent de scolarité'],
  lecture:    ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'agent de scolarité', 'professeur', 'pointeur'],
  academique: ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'professeur'],
  finances:   ['admin', 'gestionnaire', 'agent de scolarité'],
  pointage:   ['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'pointeur'],
  adminOnly:  ['admin'],
};

function PageFallback() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '40vh' }}>
      <div style={{ width: 32, height: 32, border: '3px solid var(--rule)', borderTopColor: 'var(--terra)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
    </div>
  );
}

// Mesure d'usage agrégée (console plateforme) : compte les pages ouvertes.
function SuiviPages() {
  const { pathname } = useLocation();
  useEffect(() => { demarrerSuiviPages(); }, []);
  useEffect(() => { noterPage(pathname); }, [pathname]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <SuiviPages />
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/guide" element={<LandingPage />} />
          <Route path="/login" element={<Login />} />
          <Route path="/portail/:token" element={<PortailParentPage />} />
          <Route path="/famille/connexion" element={<FamilleConnexionPage />} />
          <Route path="/famille" element={<FamilleEspacePage />} />
          <Route path="/eleve/connexion" element={<EleveConnexionPage />} />
          <Route path="/eleve" element={<EleveEspacePage />} />
          <Route path="/scanner" element={<ScannerPage />} />
          <Route element={<Layout />}>
            <Route path="/dashboard" element={<Dashboard />} />

            <Route path="/eleves" element={
              <ProtectedRoute roles={ROLES.gestion}><ElevesPage /></ProtectedRoute>
            } />
            <Route path="/personnel" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire']}><PersonnelPage /></ProtectedRoute>
            } />
            <Route path="/classes" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'professeur']}><ClassesPage /></ProtectedRoute>
            } />
            <Route path="/annees-scolaires" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire']}><AnneeScolairesPage /></ProtectedRoute>
            } />
            <Route path="/matieres" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire']}><MatieresPage /></ProtectedRoute>
            } />
            <Route path="/domaines" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire']}><DomainesPage /></ProtectedRoute>
            } />
            <Route path="/notes" element={
              <ProtectedRoute roles={ROLES.academique}><NotesPage /></ProtectedRoute>
            } />
            <Route path="/cahier-texte" element={
              <ProtectedRoute roles={ROLES.academique}><CahierTextePage /></ProtectedRoute>
            } />
            <Route path="/evaluations" element={
              <ProtectedRoute roles={ROLES.academique}><EvaluationsPage /></ProtectedRoute>
            } />
            <Route path="/progression" element={
              <ProtectedRoute roles={ROLES.gestion}><ProgressionPage /></ProtectedRoute>
            } />
            <Route path="/activites" element={
              <ProtectedRoute roles={ROLES.academique}><ActivitesPage /></ProtectedRoute>
            } />
            <Route path="/documents" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire']}><DocumentsPage /></ProtectedRoute>
            } />
            <Route path="/bulletins" element={
              <ProtectedRoute roles={ROLES.academique}><BulletinsPage /></ProtectedRoute>
            } />
            <Route path="/absences" element={
              <ProtectedRoute roles={ROLES.lecture}><AbsencesPage /></ProtectedRoute>
            } />
            <Route path="/emploi-du-temps" element={
              <ProtectedRoute roles={ROLES.lecture}><EmploiDuTempsPage /></ProtectedRoute>
            } />
            <Route path="/calendrier" element={
              <ProtectedRoute roles={ROLES.lecture}><CalendrierPage /></ProtectedRoute>
            } />
            <Route path="/messagerie" element={
              <ProtectedRoute roles={ROLES.lecture}><MessageriePage /></ProtectedRoute>
            } />
            <Route path="/pointage" element={
              <ProtectedRoute roles={ROLES.pointage}><PointagePage /></ProtectedRoute>
            } />
            <Route path="/finances" element={
              <ProtectedRoute roles={ROLES.finances}><FinancesPage /></ProtectedRoute>
            } />
            <Route path="/rapports" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire']}><RapportsPage /></ProtectedRoute>
            } />
            <Route path="/audit" element={
              <ProtectedRoute roles={['admin', 'gestionnaire']}><AuditPage /></ProtectedRoute>
            } />
            {/* Rôles alignés sur le back (ROLE_GROUPS.GESTION) et la nav : PAS
                d'agent de scolarité (ROLES.gestion l'inclut, à tort ici). */}
            <Route path="/liens-portail" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire']}><GestionPortailPage /></ProtectedRoute>
            } />
            <Route path="/bibliotheque" element={
              <ProtectedRoute roles={ROLES.gestion}><BibliothequeePage /></ProtectedRoute>
            } />
            <Route path="/rendez-vous" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'agent de scolarité', 'professeur']}><RendezVousPage /></ProtectedRoute>
            } />
            <Route path="/annonces" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'professeur']}><AnnoncesPage /></ProtectedRoute>
            } />
            <Route path="/carnet" element={
              <ProtectedRoute roles={['admin', 'directeur', 'conseiller pédagogique', 'gestionnaire', 'agent de scolarité']}><CarnetPage /></ProtectedRoute>
            } />
            <Route path="/demandes-absence-personnel" element={
              <ProtectedRoute roles={ROLES.gestion}><DemandesAbsencePersonnelPage /></ProtectedRoute>
            } />
            <Route path="/utilisateurs" element={
              <ProtectedRoute roles={ROLES.adminOnly}><UtilisateursPage /></ProtectedRoute>
            } />
            <Route path="/parametres" element={
              <ProtectedRoute roles={ROLES.adminOnly}><ParametresPage /></ProtectedRoute>
            } />

            {/* Super-admin plateforme : contrôle par drapeau dans la page (l'API le revérifie). */}
            <Route path="/plateforme" element={<PlateformePage />} />
            <Route path="/plateforme/ecoles" element={<PlateformePage />} />
            <Route path="/plateforme/journal" element={<PlateformePage />} />
            <Route path="/plateforme/usage" element={<PlateformePage />} />
            {/* Espace « Familles » du menu : ouvre le premier onglet visible (Annonces, Carnet…). */}
            <Route path="/familles" element={<FamillesAccueil />} />
            <Route path="/plateforme/serveur" element={<PlateformePage />} />

            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Routes>
      </Suspense>
      <ConfirmHost />
    </BrowserRouter>
  );
}
