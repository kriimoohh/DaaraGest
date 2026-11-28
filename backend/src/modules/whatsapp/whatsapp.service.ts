import prisma, { horsIsolation } from '../../config/database';
import { env } from '../../config/env';
import { captureError } from '../../config/sentry';
import { dechiffrer } from '../../utils/chiffrement';
import { masquerTelephone } from '../../utils/telephone';
import { envoyerViaMeta, IdentifiantsMeta, MessageModele, ResultatEnvoi } from './meta';
import { NomModele, langueDuModele } from './modeles';

// ─── Configuration ──────────────────────────────────────────────────────────

export interface ConfigWhatsAppPlateforme {
  mode: 'journal' | 'meta';
  version: string;
  plateforme: Partial<IdentifiantsMeta> & { app_secret?: string };
  cle_chiffrement?: string;
  envoyer?: (id: IdentifiantsMeta, m: MessageModele) => Promise<ResultatEnvoi>; // injectable (tests)
}

export function configDepuisEnv(): ConfigWhatsAppPlateforme {
  return {
    mode: env.WHATSAPP_MODE,
    version: env.WHATSAPP_API_VERSION,
    plateforme: { phone_number_id: env.WHATSAPP_PHONE_NUMBER_ID, token: env.WHATSAPP_TOKEN, app_secret: env.WHATSAPP_APP_SECRET },
    cle_chiffrement: env.WHATSAPP_CLE_CHIFFREMENT,
  };
}

export type Expediteur =
  | { type: 'ecole' | 'plateforme'; identifiants: IdentifiantsMeta }
  | { type: 'aucun'; raison: string };

// Numéro propre de l'école s'il est configuré et actif, sinon celui de la plateforme.
export async function choisirExpediteur(etablissement_id: string, cfg: ConfigWhatsAppPlateforme): Promise<Expediteur> {
  const ecole = await prisma.configWhatsApp.findUnique({ where: { etablissement_id } });
  if (ecole?.actif) {
    if (!cfg.cle_chiffrement) return { type: 'aucun', raison: 'Clé de chiffrement WhatsApp absente du serveur' };
    try {
      return { type: 'ecole', identifiants: { phone_number_id: ecole.phone_number_id, token: dechiffrer(ecole.token_chiffre, cfg.cle_chiffrement) } };
    } catch {
      return { type: 'aucun', raison: 'Jeton WhatsApp de l\'école illisible (clé de chiffrement changée ?)' };
    }
  }
  const { phone_number_id, token } = cfg.plateforme;
  if (phone_number_id && token) return { type: 'plateforme', identifiants: { phone_number_id, token } };
  return { type: 'aucun', raison: 'WhatsApp non configuré' };
}

// ─── Envoi ──────────────────────────────────────────────────────────────────

export interface DemandeEnvoi {
  etablissement_id: string;
  telephone: string;           // E.164
  modele: NomModele;
  langue?: string | null;
  corps?: string[];
  bouton_url?: string;
  compte_famille_id?: string;
  type_alerte?: string;        // alertes aux familles : absences | notes | paiements | bulletins
}

export interface ResultatMessage { id: string; statut: 'envoye' | 'echec'; erreur?: string }

// Trace le message (MessageWhatsApp), l'envoie selon le mode, met à jour son statut. Ne lève pas :
// l'appelant décide quoi dire à l'utilisateur à partir du statut. Les variables (qui peuvent
// contenir un code) ne sont JAMAIS stockées ni journalisées.
export async function envoyerModele(d: DemandeEnvoi, cfg: ConfigWhatsAppPlateforme = configDepuisEnv()): Promise<ResultatMessage> {
  const langue = langueDuModele(d.modele, d.langue);
  const expediteur = cfg.mode === 'meta' ? await choisirExpediteur(d.etablissement_id, cfg) : null;
  const message = await prisma.messageWhatsApp.create({
    data: {
      etablissement_id: d.etablissement_id,
      compte_famille_id: d.compte_famille_id,
      telephone: d.telephone,
      modele: d.modele,
      langue,
      expediteur: expediteur?.type === 'ecole' ? 'ecole' : 'plateforme',
      type_alerte: d.type_alerte ?? null,
    },
  });

  const conclure = async (r: ResultatEnvoi): Promise<ResultatMessage> => {
    if (r.ok) {
      await prisma.messageWhatsApp.update({ where: { id: message.id }, data: { statut: 'envoye', meta_message_id: r.message_id } });
      return { id: message.id, statut: 'envoye' };
    }
    await prisma.messageWhatsApp.update({ where: { id: message.id }, data: { statut: 'echec', erreur: r.erreur.slice(0, 500) } });
    return { id: message.id, statut: 'echec', erreur: r.erreur };
  };

  if (cfg.mode === 'journal') {
    console.info(`[whatsapp:journal] ${d.modele} (${langue}) → ${masquerTelephone(d.telephone)} — non envoyé (mode journal)`);
    return conclure({ ok: true, message_id: `journal-${message.id}` });
  }
  if (!expediteur || expediteur.type === 'aucun') {
    return conclure({ ok: false, erreur: expediteur?.raison ?? 'WhatsApp non configuré', reessayable: false });
  }

  const m: MessageModele = { telephone: d.telephone, modele: d.modele, langue, corps: d.corps, bouton_url: d.bouton_url };
  const envoyer = cfg.envoyer ?? ((id, msg) => envoyerViaMeta(id, msg, { version: cfg.version }));
  const r = await envoyer(expediteur.identifiants, m);
  if (!r.ok) {
    captureError(new Error(`WhatsApp ${d.modele} → ${masquerTelephone(d.telephone)} : ${r.erreur}`));
  }
  return conclure(r);
}

// ─── Statuts renvoyés par Meta (webhook) ────────────────────────────────────

export type StatutMessage = 'en_attente' | 'envoye' | 'remis' | 'lu' | 'echec';
const RANG: Record<StatutMessage, number> = { en_attente: 0, envoye: 1, remis: 2, lu: 3, echec: 1 };
const DEPUIS_META: Record<string, StatutMessage> = { sent: 'envoye', delivered: 'remis', read: 'lu', failed: 'echec' };

export interface StatutRecu { meta_message_id: string; statut: StatutMessage; erreur?: string }

// Meta peut livrer les statuts dans le désordre : un statut ne fait jamais reculer un message
// (« lu » reste « lu ») ; un échec n'écrase pas un message déjà remis ou lu.
export function statutSuivant(actuel: StatutMessage, recu: StatutMessage): StatutMessage {
  if (recu === 'echec') return RANG[actuel] >= RANG.remis ? actuel : 'echec';
  if (actuel === 'echec') return RANG[recu] >= RANG.remis ? recu : actuel;
  return RANG[recu] > RANG[actuel] ? recu : actuel;
}

interface PayloadWebhook {
  entry?: { changes?: { value?: {
    metadata?: { phone_number_id?: string };
    statuses?: { id?: string; status?: string; errors?: { title?: string; message?: string; code?: number }[] }[];
  } }[] }[];
}

export function extraireStatuts(payload: unknown): { phone_number_ids: string[]; statuts: StatutRecu[] } {
  const ids = new Set<string>();
  const statuts: StatutRecu[] = [];
  for (const entry of (payload as PayloadWebhook)?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      if (v?.metadata?.phone_number_id) ids.add(v.metadata.phone_number_id);
      for (const s of v?.statuses ?? []) {
        const statut = s.status ? DEPUIS_META[s.status] : undefined;
        if (!s.id || !statut) continue;
        const e = s.errors?.[0];
        statuts.push({ meta_message_id: s.id, statut, ...(e ? { erreur: `${e.code ?? ''} ${e.title ?? e.message ?? ''}`.trim() } : {}) });
      }
    }
  }
  return { phone_number_ids: [...ids], statuts };
}

// Le webhook n'a pas d'établissement : recherche ciblée par identifiant Meta, hors isolation.
export async function appliquerStatuts(statuts: StatutRecu[]): Promise<number> {
  let modifies = 0;
  await horsIsolation(async () => {
    for (const s of statuts) {
      const m = await prisma.messageWhatsApp.findUnique({ where: { meta_message_id: s.meta_message_id }, select: { id: true, statut: true } });
      if (!m) continue;
      const suivant = statutSuivant(m.statut as StatutMessage, s.statut);
      if (suivant === m.statut) continue;
      await prisma.messageWhatsApp.update({
        where: { id: m.id },
        data: { statut: suivant, ...(suivant === 'echec' ? { erreur: s.erreur ?? 'Échec signalé par Meta' } : {}) },
      });
      modifies++;
    }
  });
  return modifies;
}

// Secrets candidats pour vérifier la signature d'un appel du webhook : celui de la plateforme, et
// celui de chaque école dont le numéro figure dans l'appel.
export async function secretsWebhook(phone_number_ids: string[], cfg: ConfigWhatsAppPlateforme): Promise<string[]> {
  const secrets: string[] = [];
  if (cfg.plateforme.app_secret) secrets.push(cfg.plateforme.app_secret);
  if (phone_number_ids.length && cfg.cle_chiffrement) {
    const ecoles = await horsIsolation(() => prisma.configWhatsApp.findMany({
      where: { phone_number_id: { in: phone_number_ids }, actif: true, app_secret_chiffre: { not: null } },
      select: { app_secret_chiffre: true },
    }));
    for (const e of ecoles) {
      try { secrets.push(dechiffrer(e.app_secret_chiffre!, cfg.cle_chiffrement)); } catch { /* secret illisible : ignoré */ }
    }
  }
  return secrets;
}
