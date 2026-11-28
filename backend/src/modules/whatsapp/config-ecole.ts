import prisma from '../../config/database';
import { chiffrer, dechiffrer } from '../../utils/chiffrement';
import { masquerTelephone, normaliserTelephone } from '../../utils/telephone';
import { envoyerViaMeta } from './meta';
import { ConfigWhatsAppPlateforme, configDepuisEnv } from './whatsapp.service';

// Numéro WhatsApp propre à une école (facultatif : sinon le numéro DaaraGest est utilisé).
// Le jeton et le secret d'application sont chiffrés en base et ne sont JAMAIS renvoyés par l'API :
// l'écran n'affiche que « configuré : oui / non ».

export class ConfigWhatsAppError extends Error {
  constructor(message: string, public statusCode = 400) { super(message); }
}

export interface EtatConfigEcole {
  mode: 'journal' | 'meta';
  plateforme_configuree: boolean;    // numéro DaaraGest disponible
  chiffrement_disponible: boolean;   // WHATSAPP_CLE_CHIFFREMENT présente sur le serveur
  ecole: null | {
    phone_number_id: string;
    actif: boolean;
    jeton_configure: true;
    app_secret_configure: boolean;
    updated_at: Date;
  };
}

export async function lireConfigEcole(etablissement_id: string, cfg: ConfigWhatsAppPlateforme = configDepuisEnv()): Promise<EtatConfigEcole> {
  const c = await prisma.configWhatsApp.findUnique({ where: { etablissement_id } });
  return {
    mode: cfg.mode,
    plateforme_configuree: !!(cfg.plateforme.phone_number_id && cfg.plateforme.token),
    chiffrement_disponible: !!cfg.cle_chiffrement,
    ecole: c && {
      phone_number_id: c.phone_number_id,
      actif: c.actif,
      jeton_configure: true,
      app_secret_configure: !!c.app_secret_chiffre,
      updated_at: c.updated_at,
    },
  };
}

export interface SaisieConfigEcole {
  phone_number_id: string;
  token?: string;        // vide / absent = garder le jeton enregistré
  app_secret?: string;   // vide / absent = garder le secret enregistré
  actif: boolean;
}

export async function enregistrerConfigEcole(
  etablissement_id: string, s: SaisieConfigEcole, acteur: string, cfg: ConfigWhatsAppPlateforme = configDepuisEnv(),
): Promise<EtatConfigEcole> {
  if (!cfg.cle_chiffrement) throw new ConfigWhatsAppError('Le serveur n\'a pas de clé de chiffrement WhatsApp (WHATSAPP_CLE_CHIFFREMENT) : impossible d\'enregistrer un jeton.', 503);
  const phone_number_id = s.phone_number_id.trim();
  if (!/^\d{5,30}$/.test(phone_number_id)) throw new ConfigWhatsAppError('Identifiant du numéro invalide (chiffres uniquement, tel qu\'affiché par Meta).');
  const token = s.token?.trim();
  const app_secret = s.app_secret?.trim();
  const existante = await prisma.configWhatsApp.findUnique({ where: { etablissement_id } });
  if (!existante && !token) throw new ConfigWhatsAppError('Le jeton d\'accès est requis pour une première configuration.');

  const cle = cfg.cle_chiffrement;
  await prisma.configWhatsApp.upsert({
    where: { etablissement_id },
    create: {
      etablissement_id, phone_number_id, actif: s.actif, updated_by: acteur,
      token_chiffre: chiffrer(token!, cle),
      app_secret_chiffre: app_secret ? chiffrer(app_secret, cle) : null,
    },
    update: {
      phone_number_id, actif: s.actif, updated_by: acteur,
      ...(token ? { token_chiffre: chiffrer(token, cle) } : {}),
      ...(app_secret ? { app_secret_chiffre: chiffrer(app_secret, cle) } : {}),
    },
  });
  return lireConfigEcole(etablissement_id, cfg);
}

export async function supprimerConfigEcole(etablissement_id: string): Promise<boolean> {
  const r = await prisma.configWhatsApp.deleteMany({ where: { etablissement_id } });
  return r.count > 0;
}

// Modèle d'exemple créé par Meta dans chaque compte WhatsApp Business : il permet de vérifier le
// numéro et le jeton de l'école avant même que ses propres modèles soient approuvés.
export const MODELE_TEST = { nom: 'hello_world', langue: 'en_US' } as const;

export interface ResultatTest { statut: 'envoye' | 'journal' | 'echec'; erreur?: string; telephone: string }

// Envoie le message de test AVEC LES IDENTIFIANTS DE L'ÉCOLE (même si le numéro n'est pas encore
// activé), pour valider la saisie. Tracé dans l'historique comme tout message.
export async function testerConfigEcole(
  etablissement_id: string, telephoneSaisi: string, cfg: ConfigWhatsAppPlateforme = configDepuisEnv(),
): Promise<ResultatTest> {
  const telephone = normaliserTelephone(telephoneSaisi);
  if (!telephone) throw new ConfigWhatsAppError('Numéro de téléphone illisible.');
  const c = await prisma.configWhatsApp.findUnique({ where: { etablissement_id } });
  if (!c) throw new ConfigWhatsAppError('Aucun numéro WhatsApp de l\'école n\'est enregistré.', 404);
  if (!cfg.cle_chiffrement) throw new ConfigWhatsAppError('Clé de chiffrement WhatsApp absente du serveur.', 503);
  let token: string;
  try { token = dechiffrer(c.token_chiffre, cfg.cle_chiffrement); } catch {
    throw new ConfigWhatsAppError('Jeton enregistré illisible (clé de chiffrement changée ?) : saisissez-le à nouveau.');
  }

  const message = await prisma.messageWhatsApp.create({
    data: { etablissement_id, telephone, modele: MODELE_TEST.nom, langue: MODELE_TEST.langue, expediteur: 'ecole' },
  });
  if (cfg.mode === 'journal') {
    console.info(`[whatsapp:journal] test école → ${masquerTelephone(telephone)} — non envoyé (mode journal)`);
    await prisma.messageWhatsApp.update({ where: { id: message.id }, data: { statut: 'envoye', meta_message_id: `journal-${message.id}` } });
    return { statut: 'journal', telephone };
  }
  const envoyer = cfg.envoyer ?? ((id, m) => envoyerViaMeta(id, m, { version: cfg.version }));
  const r = await envoyer({ phone_number_id: c.phone_number_id, token }, { telephone, modele: MODELE_TEST.nom, langue: MODELE_TEST.langue });
  if (r.ok) {
    await prisma.messageWhatsApp.update({ where: { id: message.id }, data: { statut: 'envoye', meta_message_id: r.message_id } });
    return { statut: 'envoye', telephone };
  }
  await prisma.messageWhatsApp.update({ where: { id: message.id }, data: { statut: 'echec', erreur: r.erreur.slice(0, 500) } });
  return { statut: 'echec', erreur: r.erreur, telephone };
}
