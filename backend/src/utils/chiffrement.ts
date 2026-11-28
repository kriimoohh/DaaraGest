import crypto from 'crypto';

// Chiffrement symétrique des secrets stockés en base (jeton WhatsApp d'une école…) : AES-256-GCM,
// authentifié (une valeur modifiée en base est refusée au déchiffrement).
// Clé : n'importe quelle chaîne d'au moins 32 caractères, ramenée à 32 octets par SHA-256.
// Format stocké : « v1:<iv>:<tag>:<chiffré> » en base64.

const VERSION = 'v1';

function cle(secret: string): Buffer {
  if (!secret || secret.length < 32) throw new Error('Clé de chiffrement absente ou trop courte (32 caractères minimum)');
  return crypto.createHash('sha256').update(secret).digest();
}

export function chiffrer(clair: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cle(secret), iv);
  const chiffre = Buffer.concat([c.update(clair, 'utf8'), c.final()]);
  return [VERSION, iv.toString('base64'), c.getAuthTag().toString('base64'), chiffre.toString('base64')].join(':');
}

export function dechiffrer(stocke: string, secret: string): string {
  const [version, iv, tag, chiffre] = stocke.split(':');
  if (version !== VERSION || !iv || !tag || chiffre === undefined) throw new Error('Format de secret chiffré inconnu');
  const d = crypto.createDecipheriv('aes-256-gcm', cle(secret), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(chiffre, 'base64')), d.final()]).toString('utf8');
}
