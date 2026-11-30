import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import prisma, { horsIsolation } from '../../config/database';
import { ecoleParCode, hacherJeton } from '../famille/famille.service';

// Espace élève (lot F) : comptes élèves (matricule + mot de passe remis par l'école), sessions par
// appareil, niveaux ouverts par l'école. Conception : docs/superpowers/specs/2026-11-30-espace-eleve-lot-f-design.md

export const SESSION_ELEVE_DUREE_MS = 90 * 24 * 60 * 60 * 1000;
export const ACCES_ELEVE_DUREE = '1h';
export const ECHECS_MAX = 5;
export const BLOCAGE_MS = 15 * 60 * 1000;
export const MDP_MIN = 8;

export class EspaceEleveError extends Error {
  constructor(message: string, public statusCode = 400, public code?: string) { super(message); }
}

const INVALIDE = () => new EspaceEleveError('Matricule ou mot de passe incorrect.', 401);
// Comparé quand le matricule n'a pas de compte : la réponse prend le même temps qu'un vrai essai.
const HASH_FACTICE = bcrypt.hashSync('compte-inexistant', 10);

// Mot de passe donné par l'école : lisible et facile à recopier (pas de 0/O, 1/l/I), ex. « kabo-4827 ».
export function motDePasseAleatoire(): string {
  const consonnes = 'bcdfghjkmnprstvz', voyelles = 'aeiou';
  const c = () => consonnes[crypto.randomInt(consonnes.length)], v = () => voyelles[crypto.randomInt(voyelles.length)];
  return `${c()}${v()}${c()}${v()}-${String(crypto.randomInt(2000, 10000))}`;
}

// ─── Éligibilité ────────────────────────────────────────────────────────────

// Élève actif, inscrit (actif) cette année dans au moins une classe d'un niveau ouvert.
export async function elevesEligibles(etablissement_id: string, eleve_ids: string[]): Promise<Set<string>> {
  if (eleve_ids.length === 0) return new Set();
  const ok = await prisma.inscription.findMany({
    where: {
      eleve_id: { in: eleve_ids }, statut: 'actif', annee_scolaire: { etablissement_id, active: true },
      eleve: { actif: true }, classes: { some: { classe: { niveau: { espace_eleve: true } } } },
    },
    select: { eleve_id: true },
  });
  return new Set(ok.map(i => i.eleve_id));
}

const eligible = async (etablissement_id: string, eleve_id: string) => (await elevesEligibles(etablissement_id, [eleve_id])).has(eleve_id);

// ─── Connexion et sessions ──────────────────────────────────────────────────

export interface SessionEleveOuverte { compte: { id: string; eleve_id: string; etablissement_id: string; langue: string; doit_changer: boolean }; session_id: string; refresh: string }

async function ouvrirSession(compte_eleve_id: string, etablissement_id: string, appareil?: string) {
  const refresh = crypto.randomBytes(32).toString('base64url');
  const s = await prisma.sessionEleve.create({
    data: { etablissement_id, compte_eleve_id, refresh_hash: hacherJeton(refresh), appareil: appareil?.slice(0, 120) || null, expires_at: new Date(Date.now() + SESSION_ELEVE_DUREE_MS) },
  });
  return { session_id: s.id, refresh };
}

// Même réponse pour un matricule inconnu, un mauvais mot de passe, un compte désactivé ou un élève
// non éligible. Seul un compte verrouillé (5 échecs) le dit, pour que l'élève sache attendre.
export async function connecter(ecole: string, matricule: string, mot_de_passe: string, appareil?: string): Promise<SessionEleveOuverte> {
  const etab = await ecoleParCode(ecole);
  if (!etab || !matricule.trim() || !mot_de_passe) throw INVALIDE();
  return horsIsolation(async () => {
    const eleve = await prisma.eleve.findFirst({
      where: { etablissement_id: etab.id, matricule: { equals: matricule.trim(), mode: 'insensitive' } },
      select: { id: true, compte_eleve: true },
    });
    const compte = eleve?.compte_eleve;
    if (!compte) {
      await bcrypt.compare(mot_de_passe, HASH_FACTICE);
      throw INVALIDE();
    }
    if (compte.bloque_jusqua && compte.bloque_jusqua > new Date()) {
      throw new EspaceEleveError('Trop d\'essais. Réessayez dans 15 minutes.', 429);
    }
    if (!(await bcrypt.compare(mot_de_passe, compte.mot_de_passe))) {
      const echecs = compte.echecs + 1;
      await prisma.compteEleve.update({
        where: { id: compte.id },
        data: echecs >= ECHECS_MAX ? { echecs: 0, bloque_jusqua: new Date(Date.now() + BLOCAGE_MS) } : { echecs },
      });
      throw INVALIDE();
    }
    // Mot de passe CORRECT : on peut dire pourquoi l'accès est fermé sans rien révéler à un inconnu
    // (seul l'élève connaît son mot de passe). Avant, il lisait « incorrect » et redemandait une fiche.
    if (!compte.actif) throw new EspaceEleveError('Ton accès à l\'espace élève a été suspendu par l\'école. Adresse-toi à ton école.', 403, 'ACCES_SUSPENDU');
    if (!(await eligible(etab.id, compte.eleve_id))) throw new EspaceEleveError('L\'espace élève n\'est pas ouvert pour ta classe en ce moment. Adresse-toi à ton école.', 403, 'NON_OUVERT');
    const maj = await prisma.compteEleve.update({ where: { id: compte.id }, data: { echecs: 0, bloque_jusqua: null, derniere_connexion: new Date() } });
    const { session_id, refresh } = await ouvrirSession(compte.id, etab.id, appareil);
    return { compte: { id: maj.id, eleve_id: maj.eleve_id, etablissement_id: etab.id, langue: maj.langue, doit_changer: maj.doit_changer }, session_id, refresh };
  });
}

export async function renouvelerSession(refresh: string): Promise<SessionEleveOuverte> {
  return horsIsolation(async () => {
    const s = await prisma.sessionEleve.findUnique({
      where: { refresh_hash: hacherJeton(refresh) },
      include: { compte: true, etablissement: { select: { actif: true } } },
    });
    if (!s || s.revoked_at || s.expires_at < new Date() || !s.compte.actif || !s.etablissement.actif || !(await eligible(s.etablissement_id, s.compte.eleve_id))) {
      throw new EspaceEleveError('Session expirée. Reconnectez-vous.', 401);
    }
    const nouveau = crypto.randomBytes(32).toString('base64url');
    const { count } = await prisma.sessionEleve.updateMany({
      where: { id: s.id, refresh_hash: s.refresh_hash, revoked_at: null },
      data: { refresh_hash: hacherJeton(nouveau), expires_at: new Date(Date.now() + SESSION_ELEVE_DUREE_MS), derniere_activite: new Date() },
    });
    if (count === 0) throw new EspaceEleveError('Session expirée. Reconnectez-vous.', 401);
    const c = s.compte;
    return { compte: { id: c.id, eleve_id: c.eleve_id, etablissement_id: s.etablissement_id, langue: c.langue, doit_changer: c.doit_changer }, session_id: s.id, refresh: nouveau };
  });
}

export async function fermerSessionParRefresh(refresh: string): Promise<void> {
  await horsIsolation(() => prisma.sessionEleve.updateMany({ where: { refresh_hash: hacherJeton(refresh), revoked_at: null }, data: { revoked_at: new Date() } }));
}

// État lu à chaque requête (cache 15 s) : session, compte, école, niveau toujours ouvert.
interface EtatSessionEleve { valide: boolean; doit_changer: boolean }
const CACHE_MS = 15_000;
const cache = new Map<string, { etat: EtatSessionEleve; exp: number }>();

export async function etatSessionEleve(session_id: string): Promise<EtatSessionEleve> {
  const hit = cache.get(session_id);
  if (hit && hit.exp > Date.now()) return hit.etat;
  const etat = await horsIsolation(async () => {
    const s = await prisma.sessionEleve.findUnique({
      where: { id: session_id },
      select: { revoked_at: true, expires_at: true, etablissement_id: true, compte: { select: { actif: true, doit_changer: true, eleve_id: true } }, etablissement: { select: { actif: true } } },
    });
    const valide = !!s && !s.revoked_at && s.expires_at > new Date() && s.compte.actif && s.etablissement.actif && await eligible(s.etablissement_id, s.compte.eleve_id);
    return { valide, doit_changer: !!s?.compte.doit_changer };
  });
  cache.set(session_id, { etat, exp: Date.now() + CACHE_MS });
  return etat;
}

export function invaliderEtatSessionEleve(session_id?: string): void {
  if (session_id) cache.delete(session_id); else cache.clear();
}

export async function changerMotDePasse(compte_eleve_id: string, session_id: string, actuel: string, nouveau: string) {
  const compte = await prisma.compteEleve.findUnique({ where: { id: compte_eleve_id } });
  if (!compte || !(await bcrypt.compare(actuel, compte.mot_de_passe))) throw new EspaceEleveError('Mot de passe actuel incorrect.', 400);
  if (nouveau.length < MDP_MIN) throw new EspaceEleveError(`Choisissez au moins ${MDP_MIN} caractères.`);
  if (nouveau === actuel) throw new EspaceEleveError('Choisissez un mot de passe différent de celui de la fiche.');
  await prisma.compteEleve.update({ where: { id: compte.id }, data: { mot_de_passe: await bcrypt.hash(nouveau, 10), doit_changer: false } });
  // Les autres appareils sont déconnectés ; celui-ci reste connecté.
  await prisma.sessionEleve.updateMany({ where: { compte_eleve_id, id: { not: session_id }, revoked_at: null }, data: { revoked_at: new Date() } });
  invaliderEtatSessionEleve();
  return { ok: true };
}

// ─── Côté école ─────────────────────────────────────────────────────────────

export async function niveaux(etablissement_id: string) {
  return prisma.niveau.findMany({ where: { etablissement_id }, select: { id: true, libelle: true, espace_eleve: true }, orderBy: [{ ordre: 'asc' }, { libelle: 'asc' }] });
}

export async function ouvrirNiveaux(etablissement_id: string, niveau_ids: string[]) {
  await prisma.$transaction([
    prisma.niveau.updateMany({ where: { etablissement_id, id: { in: niveau_ids } }, data: { espace_eleve: true } }),
    prisma.niveau.updateMany({ where: { etablissement_id, id: { notIn: niveau_ids } }, data: { espace_eleve: false } }),
  ]);
  invaliderEtatSessionEleve();
  return niveaux(etablissement_id);
}

export type EtatCompte = 'non_eligible' | 'aucun' | 'a_activer' | 'actif' | 'desactive';

// Élèves inscrits cette année dans la classe, avec l'état de leur compte.
export async function elevesDeLaClasse(etablissement_id: string, classe_id: string) {
  const classe = await prisma.classe.findFirst({ where: { id: classe_id, etablissement_id }, select: { id: true, nom_fr: true, niveau: { select: { libelle: true, espace_eleve: true } } } });
  if (!classe) throw new EspaceEleveError('Classe introuvable', 404);
  const inscrits = await prisma.inscription.findMany({
    where: { statut: 'actif', annee_scolaire: { etablissement_id, active: true }, classes: { some: { classe_id } }, eleve: { actif: true } },
    select: { eleve: { select: { id: true, prenom_fr: true, nom_fr: true, matricule: true, compte_eleve: { select: { actif: true, doit_changer: true, derniere_connexion: true } } } } },
    orderBy: [{ eleve: { nom_fr: 'asc' } }, { eleve: { prenom_fr: 'asc' } }],
  });
  const ok = await elevesEligibles(etablissement_id, inscrits.map(i => i.eleve.id));
  return {
    classe: { id: classe.id, nom_fr: classe.nom_fr, niveau: classe.niveau?.libelle ?? null, ouvert: !!classe.niveau?.espace_eleve },
    eleves: inscrits.map(({ eleve: e }) => {
      const c = e.compte_eleve;
      const etat: EtatCompte = !ok.has(e.id) ? 'non_eligible' : !c ? 'aucun' : !c.actif ? 'desactive' : c.doit_changer ? 'a_activer' : 'actif';
      return { id: e.id, prenom_fr: e.prenom_fr, nom_fr: e.nom_fr, matricule: e.matricule, etat, derniere_connexion: c?.derniere_connexion ?? null };
    }),
  };
}

export interface IdentifiantsEleve { eleve_id: string; prenom_fr: string; nom_fr: string; matricule: string; classe: string; mot_de_passe: string }

async function poserMotDePasse(etablissement_id: string, eleve_id: string, mdp: string) {
  const hash = await bcrypt.hash(mdp, 10);
  const compte = await prisma.compteEleve.upsert({
    where: { eleve_id },
    create: { etablissement_id, eleve_id, mot_de_passe: hash, doit_changer: true },
    update: { mot_de_passe: hash, doit_changer: true, echecs: 0, bloque_jusqua: null },
  });
  // Un nouveau mot de passe déconnecte tous les appareils de l'élève.
  await prisma.sessionEleve.updateMany({ where: { compte_eleve_id: compte.id, revoked_at: null }, data: { revoked_at: new Date() } });
  invaliderEtatSessionEleve();
}

// Comptes d'une classe : seulement les élèves éligibles ; par défaut ceux qui n'ont pas encore de
// compte (`tous` = réinitialiser aussi les comptes existants). Renvoie les mots de passe en clair
// UNE fois, pour la fiche imprimée : ils ne sont stockés que hachés.
export async function genererComptesClasse(etablissement_id: string, classe_id: string, tous: boolean): Promise<{ classe: string; identifiants: IdentifiantsEleve[] }> {
  const { classe, eleves } = await elevesDeLaClasse(etablissement_id, classe_id);
  if (!classe.ouvert) throw new EspaceEleveError('Le niveau de cette classe n\'est pas ouvert à l\'espace élève.', 409);
  const cibles = eleves.filter(e => e.etat !== 'non_eligible' && (tous || e.etat === 'aucun'));
  const identifiants: IdentifiantsEleve[] = [];
  for (const e of cibles) {
    const mdp = motDePasseAleatoire();
    await poserMotDePasse(etablissement_id, e.id, mdp);
    identifiants.push({ eleve_id: e.id, prenom_fr: e.prenom_fr, nom_fr: e.nom_fr, matricule: e.matricule, classe: classe.nom_fr, mot_de_passe: mdp });
  }
  return { classe: classe.nom_fr, identifiants };
}

export async function reinitialiser(etablissement_id: string, eleve_id: string): Promise<IdentifiantsEleve> {
  const eleve = await prisma.eleve.findFirst({ where: { id: eleve_id, etablissement_id }, select: { id: true, prenom_fr: true, nom_fr: true, matricule: true } });
  if (!eleve) throw new EspaceEleveError('Élève introuvable', 404);
  if (!(await eligible(etablissement_id, eleve_id))) throw new EspaceEleveError('Cet élève n\'est pas dans un niveau ouvert à l\'espace élève.', 409);
  const insc = await prisma.inscription.findFirst({
    where: { eleve_id, statut: 'actif', annee_scolaire: { etablissement_id, active: true } },
    select: { classes: { select: { classe: { select: { nom_fr: true } } } } },
  });
  const mdp = motDePasseAleatoire();
  await poserMotDePasse(etablissement_id, eleve_id, mdp);
  return { eleve_id, prenom_fr: eleve.prenom_fr, nom_fr: eleve.nom_fr, matricule: eleve.matricule, classe: insc?.classes.map(c => c.classe.nom_fr).join(' / ') ?? '', mot_de_passe: mdp };
}

export async function activer(etablissement_id: string, eleve_id: string, actif: boolean) {
  const compte = await prisma.compteEleve.findFirst({ where: { eleve_id, etablissement_id }, select: { id: true, eleve: { select: { prenom_fr: true, nom_fr: true, matricule: true } } } });
  if (!compte) throw new EspaceEleveError('Cet élève n\'a pas encore de compte.', 404);
  await prisma.compteEleve.update({ where: { id: compte.id }, data: { actif } });
  if (!actif) await prisma.sessionEleve.updateMany({ where: { compte_eleve_id: compte.id, revoked_at: null }, data: { revoked_at: new Date() } });
  invaliderEtatSessionEleve();
  return compte.eleve;
}
