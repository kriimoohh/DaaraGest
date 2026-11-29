import webpush from 'web-push';
import prisma, { horsIsolation } from '../../config/database';
import { captureError } from '../../config/sentry';
import { masquerTelephone } from '../../utils/telephone';

// Notifications de l'appli (Web Push) envoyées aux familles : gratuites, elles remplacent WhatsApp.
// Sans clés VAPID (local, CI, ou tant que la prod n'en a pas), mode « journal » : tout est tracé,
// rien n'est envoyé. Conception : docs/superpowers/specs/2026-11-29-espace-famille-notifications-design.md
//
// ⚠ Les clés VAPID de la PRODUCTION (Coolify, posées le 2026-11-29) ne doivent JAMAIS changer :
// chaque abonnement d'un téléphone est lié à la clé publique. Une nouvelle paire rend tous les
// abonnements existants inutilisables (les parents ne reçoivent plus rien tant qu'ils n'ont pas
// réactivé les notifications). Voir docs/EXPLOITATION.md.

export interface ContenuNotification { type: string; titre: string; corps: string; url?: string }

export interface AbonnementCible { endpoint: string; p256dh: string; auth: string }
export type ResultatPush = { ok: true } | { ok: false; disparu: boolean; erreur: string };
export type EnvoyeurPush = (a: AbonnementCible, charge: string) => Promise<ResultatPush>;

export interface ConfigPush { cle_publique: string | null; envoyer: EnvoyeurPush | null }

let vapidPosees = false;

// Configuration réelle : clés VAPID de l'environnement (lues à chaque appel, comme les autres réglages).
export function configPushDepuisEnv(): ConfigPush {
  const publique = process.env.VAPID_PUBLIC_KEY;
  const privee = process.env.VAPID_PRIVATE_KEY;
  if (!publique || !privee) return { cle_publique: null, envoyer: null };
  if (!vapidPosees) {
    webpush.setVapidDetails(process.env.VAPID_SUJET || 'mailto:contact@daaragest.sn', publique, privee);
    vapidPosees = true;
  }
  return {
    cle_publique: publique,
    envoyer: async (a, charge) => {
      try {
        await webpush.sendNotification({ endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } }, charge, { TTL: 24 * 3600, urgency: 'normal' });
        return { ok: true };
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // 404 / 410 : l'abonnement n'existe plus (appli désinstallée, autorisation retirée).
        return { ok: false, disparu: code === 404 || code === 410, erreur: `Push ${code ?? ''} ${(e as Error).message}`.trim().slice(0, 300) };
      }
    },
  };
}

export type StatutNotification = 'envoyee' | 'aucun_appareil' | 'echec' | 'journal';

// Envoie à tous les appareils abonnés du numéro dans l'école et trace le résultat. Ne lève pas.
export async function envoyerNotificationFamille(
  etablissement_id: string, telephone: string, n: ContenuNotification, cfg: ConfigPush = configPushDepuisEnv(),
): Promise<{ id: string; statut: StatutNotification }> {
  const abonnements = await prisma.abonnementPush.findMany({ where: { etablissement_id, telephone } });
  let statut: StatutNotification;
  let appareils = 0;
  let erreur: string | null = null;

  if (abonnements.length === 0) statut = 'aucun_appareil';
  else if (!cfg.envoyer) {
    statut = 'journal';
    console.info(`[push:journal] ${n.type} → ${masquerTelephone(telephone)} (${abonnements.length} appareil(s)) — non envoyé`);
  } else {
    const charge = JSON.stringify({ titre: n.titre, corps: n.corps, url: n.url ?? '/famille', type: n.type });
    for (const a of abonnements) {
      const r = await cfg.envoyer(a, charge);
      if (r.ok) {
        appareils++;
        await prisma.abonnementPush.update({ where: { id: a.id }, data: { derniere_utilisation: new Date() } }).catch(() => undefined);
      } else {
        erreur = r.erreur;
        if (r.disparu) await prisma.abonnementPush.deleteMany({ where: { id: a.id } });
      }
    }
    statut = appareils > 0 ? 'envoyee' : 'echec';
    if (statut === 'echec' && erreur && !erreur.startsWith('Push 410') && !erreur.startsWith('Push 404')) {
      captureError(new Error(`Notification ${n.type} → ${masquerTelephone(telephone)} : ${erreur}`));
    }
  }

  const ligne = await prisma.notificationFamille.create({
    data: { etablissement_id, telephone, type: n.type, titre: n.titre.slice(0, 200), corps: n.corps.slice(0, 1000), statut, appareils, erreur },
    select: { id: true },
  });
  return { id: ligne.id, statut };
}

// ─── Abonnements (espace famille) ───────────────────────────────────────────

export interface SaisieAbonnement { endpoint: string; p256dh: string; auth: string; appareil?: string }

export async function enregistrerAbonnement(etablissement_id: string, compte_famille_id: string, telephone: string, s: SaisieAbonnement) {
  // Un même appareil peut changer de compte (téléphone partagé) : l'abonnement suit le dernier compte.
  // (Recherche hors isolation : l'ancien abonnement peut appartenir à une autre école.)
  await horsIsolation(() => prisma.abonnementPush.deleteMany({ where: { endpoint: s.endpoint, NOT: { etablissement_id, compte_famille_id } } }));
  await prisma.abonnementPush.upsert({
    where: { endpoint: s.endpoint },
    create: { etablissement_id, compte_famille_id, telephone, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, appareil: s.appareil?.slice(0, 120) ?? null },
    update: { p256dh: s.p256dh, auth: s.auth, appareil: s.appareil?.slice(0, 120) ?? null },
  });
}

export async function supprimerAbonnement(etablissement_id: string, compte_famille_id: string, endpoint: string): Promise<boolean> {
  const r = await prisma.abonnementPush.deleteMany({ where: { etablissement_id, compte_famille_id, endpoint } });
  return r.count > 0;
}

export async function nombreAppareilsAbonnes(etablissement_id: string, compte_famille_id: string): Promise<number> {
  return prisma.abonnementPush.count({ where: { etablissement_id, compte_famille_id } });
}
