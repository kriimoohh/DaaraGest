import bcrypt from 'bcryptjs';
import prisma from '../../config/database';
import { JwtPayload } from '../../utils/jwt';
import { assertMotDePasseValide } from '../../utils/passwordPolicy';
import { NotFoundError } from '../../utils/errors';
import { revoquerSessions } from '../../utils/sessions';
import { modulesPourInterface } from '../modules-ecole/modules.service';

// ─── Verrouillage anti brute-force ──────────────────────────────────────────────
// Persisté en base (et non en mémoire process) pour rester efficace même quand
// le backend tourne en plusieurs réplicas derrière le proxy Railway : le store
// mémoire du rate-limit s'éparpille alors sur plusieurs buckets et ne plafonne
// jamais réellement les tentatives. Le compteur en base est partagé par tous.
export const MAX_TENTATIVES = 5;

// Verrouillage PROGRESSIF (DG-AUTH-003) : avant, 5 échecs = 15 min de blocage dur, ce qui permettait à
// n'importe qui de bloquer le compte d'un autre (dont l'admin) en répétant des échecs. Le délai croît
// maintenant avec les échecs CONSÉCUTIFS (remis à zéro à la première connexion réussie ou quand
// l'administrateur réinitialise le mot de passe) et plafonne à 1 h.
export const PALIERS_VERROU: ReadonlyArray<{ echecs: number; minutes: number }> = [
  { echecs: 5, minutes: 1 }, { echecs: 8, minutes: 5 }, { echecs: 11, minutes: 15 }, { echecs: 15, minutes: 60 },
];

export class CompteVerrouilleError extends Error {
  constructor(public minutesRestantes: number) {
    super(`Trop de tentatives de connexion. Réessayez dans ${minutesRestantes} minute${minutesRestantes > 1 ? 's' : ''}.`);
    this.name = 'CompteVerrouilleError';
  }
}

/** Le compte est-il verrouillé à l'instant `maintenant` ? */
export function estVerrouille(verrouille_jusqu: Date | null, maintenant: Date = new Date()): boolean {
  return verrouille_jusqu !== null && verrouille_jusqu.getTime() > maintenant.getTime();
}

/** Date de fin de verrou si le seuil est atteint après cet échec, sinon null. */
export function calculerVerrou(tentativesApresEchec: number, maintenant: Date = new Date()): Date | null {
  let minutes = 0;
  for (const p of PALIERS_VERROU) if (tentativesApresEchec >= p.echecs) minutes = p.minutes;
  return minutes > 0 ? new Date(maintenant.getTime() + minutes * 60_000) : null;
}

/** Le même identifiant existe dans plusieurs établissements : il faut le code de l'école. */
export class CodeEtablissementRequisError extends Error {
  constructor() {
    super("Choisissez votre école pour vous connecter.");
    this.name = 'CodeEtablissementRequisError';
  }
}

/**
 * Connexion. L'identifiant est unique PAR établissement : l'école est désignée par son code
 * (ex. « FIC »). Sans code, la connexion reste possible tant que l'identifiant n'existe que dans
 * un seul établissement (comptes antérieurs au multi-établissement) ; sinon le code est exigé.
 */
export async function login(identifiant: string, mot_de_passe: string, code_etablissement?: string | null) {
  const code = code_etablissement?.trim() || null;
  const candidats = await prisma.utilisateur.findMany({
    where: { identifiant, ...(code ? { etablissement: { code: { equals: code, mode: 'insensitive' } } } : {}) },
    include: { role: true, etablissement: { select: { actif: true, code: true, nom_fr: true, est_plateforme: true } } },
    take: 2,
  });
  if (!code && candidats.length > 1) throw new CodeEtablissementRequisError();
  const utilisateur = candidats[0];

  if (!utilisateur || !utilisateur.actif) {
    throw new Error('Identifiants incorrects');
  }

  if (estVerrouille(utilisateur.verrouille_jusqu)) {
    const minutes = Math.ceil((utilisateur.verrouille_jusqu!.getTime() - Date.now()) / 60000);
    throw new CompteVerrouilleError(minutes);
  }

  const valid = await bcrypt.compare(mot_de_passe, utilisateur.mot_de_passe);
  if (!valid) {
    const tentatives = utilisateur.tentatives_connexion + 1;
    const verrou = calculerVerrou(tentatives);
    await prisma.utilisateur.update({
      where: { id: utilisateur.id },
      // Le compteur n'est PAS remis à zéro au verrouillage : il continue de croître et fait monter
      // le délai (paliers). Seule une connexion réussie ou un reset admin le remet à zéro.
      data: { tentatives_connexion: tentatives, verrouille_jusqu: verrou },
    });
    if (verrou) throw new CompteVerrouilleError(Math.max(1, Math.ceil((verrou.getTime() - Date.now()) / 60000)));
    throw new Error('Identifiants incorrects');
  }

  // Établissement suspendu (abonnement, fin de contrat…) : annoncé seulement APRÈS un mot de passe
  // valide, pour ne rien révéler à qui ne connaît pas le compte.
  if (!utilisateur.etablissement.actif) {
    throw new Error('Cet établissement est suspendu. Contactez le support DaaraGest.');
  }

  await prisma.utilisateur.update({
    where: { id: utilisateur.id },
    data: { last_login: new Date(), tentatives_connexion: 0, verrouille_jusqu: null },
  });

  const payload: JwtPayload = {
    id: utilisateur.id,
    role: utilisateur.role.libelle_fr,
    etablissement_id: utilisateur.etablissement_id,
    langue: utilisateur.langue,
    theme: utilisateur.theme,
    doit_changer_mdp: utilisateur.must_change_password,
    tv: utilisateur.token_version,
  };

  return {
    payload,
    user: {
      id: utilisateur.id,
      nom_fr: utilisateur.nom_fr,
      prenom_fr: utilisateur.prenom_fr,
      identifiant: utilisateur.identifiant,
      langue: utilisateur.langue,
      theme: utilisateur.theme,
      role: utilisateur.role.libelle_fr,
      etablissement_id: utilisateur.etablissement_id,
      etablissement_code: utilisateur.etablissement.code,
      etablissement_nom: utilisateur.etablissement.nom_fr,
      must_change_password: utilisateur.must_change_password,
      super_admin: utilisateur.super_admin,
      compte_plateforme: utilisateur.etablissement.est_plateforme,
      // Modules coupés par la plateforme pour cette école : le front masque leurs pages.
      ...(await modulesPourInterface(utilisateur.etablissement_id)),
    },
  };
}

export async function changePassword(id: string, ancien: string, nouveau: string) {
  const utilisateur = await prisma.utilisateur.findUnique({
    where: { id },
    include: { role: true },
  });
  if (!utilisateur) throw new NotFoundError('Utilisateur introuvable');
  const valid = await bcrypt.compare(ancien, utilisateur.mot_de_passe);
  if (!valid) throw new Error('Mot de passe actuel incorrect');
  assertMotDePasseValide(nouveau);
  // Le changement imposé à la première connexion doit réellement changer le mot de passe
  // transmis par l'administrateur (sinon il reste connu de lui).
  if (await bcrypt.compare(nouveau, utilisateur.mot_de_passe)) {
    throw new Error("Le nouveau mot de passe doit être différent de l'ancien");
  }
  const hash = await bcrypt.hash(nouveau, 10);
  await prisma.utilisateur.update({
    where: { id },
    data: { mot_de_passe: hash, must_change_password: false },
  });
  // Les sessions ouvertes avec l'ancien mot de passe (autres appareils, jeton volé) sont coupées ;
  // l'appelant reçoit une session neuve portant la nouvelle version.
  const tv = await revoquerSessions(id);

  const payload: JwtPayload = {
    id: utilisateur.id,
    role: utilisateur.role.libelle_fr,
    etablissement_id: utilisateur.etablissement_id,
    langue: utilisateur.langue,
    theme: utilisateur.theme,
    doit_changer_mdp: false,
    tv,
  };

  return { payload };
}

export async function updateProfil(
  id: string,
  data: { nom_fr?: string; prenom_fr?: string | null; email?: string | null; langue?: string; theme?: string },
) {
  const updateData: Record<string, unknown> = {};
  if (data.nom_fr !== undefined && data.nom_fr.trim()) updateData.nom_fr = data.nom_fr.trim();
  if (data.prenom_fr !== undefined) updateData.prenom_fr = data.prenom_fr || null;
  if (data.email !== undefined) updateData.email = data.email || null;
  if (data.langue) updateData.langue = data.langue;
  if (data.theme)  updateData.theme  = data.theme;
  return prisma.utilisateur.update({ where: { id }, data: updateData });
}

// ─── Refresh token ────────────────────────────────────────────────────────────

const REFRESH_EXPIRY_DAYS = 30;

export async function creerRefreshToken(
  utilisateur_id: string,
  device_id?: string | null,
): Promise<string> {
  // Rotation : les anciens tokens du MÊME appareil (multi-device) ne sont plus révoqués d'un coup mais
  // n'ont plus que 60 s à vivre. Deux onglets qui rafraîchissent en même temps présentent le même
  // ancien token : le second ne doit pas être refusé (sinon la session était effacée et l'utilisateur
  // déconnecté). Une vraie révocation (logout, révocation de sessions) reste immédiate.
  const GRACE_MS = 60_000;
  await prisma.refreshToken.updateMany({
    where: { utilisateur_id, device_id: device_id ?? null, revoked: false, expires_at: { gt: new Date(Date.now() + GRACE_MS) } },
    data: { expires_at: new Date(Date.now() + GRACE_MS) },
  });

  const expires_at = new Date(Date.now() + REFRESH_EXPIRY_DAYS * 24 * 60 * 60 * 1000);
  const rt = await prisma.refreshToken.create({
    data: { utilisateur_id, device_id: device_id ?? null, expires_at },
  });
  return rt.token;
}

export async function validerRefreshToken(token: string) {
  const rt = await prisma.refreshToken.findUnique({
    where: { token },
    include: { utilisateur: { include: { role: true, etablissement: { select: { actif: true } } } } },
  });
  if (!rt || rt.revoked || rt.expires_at < new Date()) return null;
  // Un compte désactivé, ou d'un établissement suspendu, ne peut plus renouveler sa session.
  if (!rt.utilisateur.actif || !rt.utilisateur.etablissement.actif) return null;
  // On renvoie le token complet (device_id inclus) pour rotation par appareil.
  return rt;
}

export async function revoquerRefreshToken(token: string) {
  await prisma.refreshToken.updateMany({ where: { token }, data: { revoked: true } });
}

export async function revoquerTousTokens(utilisateur_id: string) {
  await prisma.refreshToken.updateMany({ where: { utilisateur_id }, data: { revoked: true } });
}

export async function getMe(id: string) {
  const utilisateur = await prisma.utilisateur.findUnique({
    where: { id },
    include: { role: true, etablissement: true },
  });

  if (!utilisateur) {
    throw new NotFoundError('Utilisateur introuvable');
  }

  return {
    id: utilisateur.id,
    nom_fr: utilisateur.nom_fr,
    prenom_fr: utilisateur.prenom_fr,
    email: utilisateur.email,
    identifiant: utilisateur.identifiant,
    langue: utilisateur.langue,
    theme: utilisateur.theme,
    role: utilisateur.role.libelle_fr,
    etablissement_id: utilisateur.etablissement_id,
    // Affiché à tous les rôles : /parametres est réservé à l'admin.
    etablissement_code: utilisateur.etablissement.code,
    etablissement_nom: utilisateur.etablissement.nom_fr,
    doit_changer_mdp: utilisateur.must_change_password,
    // Même valeur sous le nom utilisé par le store du front (le modal « changement obligatoire »
    // en dépend : sans ce champ, le /auth/me qui suit la connexion l'effaçait).
    must_change_password: utilisateur.must_change_password,
    super_admin: utilisateur.super_admin,
    compte_plateforme: utilisateur.etablissement.est_plateforme,
    ...(await modulesPourInterface(utilisateur.etablissement_id)),
    etablissement: {
      id: utilisateur.etablissement.id,
      nom_fr: utilisateur.etablissement.nom_fr,
      code: utilisateur.etablissement.code,
    },
  };
}
