import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { ConfigPush } from './push';

// Outils de test : un envoyeur factice qui capture les notifications (au lieu du vrai service Web
// Push), et l'abonnement d'un appareil pour un numéro. Utilisés par les tests d'intégration.

export interface NotificationCapturee { telephone: string; titre: string; corps: string; type: string; url: string }

export function pushFactice(): { cfg: ConfigPush; envois: NotificationCapturee[] } {
  const envois: NotificationCapturee[] = [];
  return {
    envois,
    cfg: {
      cle_publique: 'cle-publique-de-test',
      envoyer: async (a, charge) => {
        const telephone = decodeURIComponent(new URL(a.endpoint).pathname.split('/')[2] ?? '');
        envois.push({ telephone, ...(JSON.parse(charge) as Omit<NotificationCapturee, 'telephone'>) });
        return { ok: true };
      },
    },
  };
}

// Crée (si besoin) le compte famille du numéro et abonne un appareil.
export async function abonnerAppareil(etablissement_id: string, telephone: string): Promise<string> {
  const compte = await prisma.compteFamille.upsert({
    where: { etablissement_id_telephone: { etablissement_id, telephone } },
    create: { etablissement_id, telephone }, update: {},
  });
  const endpoint = `https://push.test/${etablissement_id}/${encodeURIComponent(telephone)}/${randomUUID()}`;
  await prisma.abonnementPush.create({ data: { etablissement_id, telephone, compte_famille_id: compte.id, endpoint, p256dh: 'p256dh-test-123456', auth: 'auth-test' } });
  return endpoint;
}
