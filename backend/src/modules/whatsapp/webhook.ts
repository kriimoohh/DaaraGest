import crypto from 'crypto';

// Meta signe chaque appel du webhook : en-tête X-Hub-Signature-256 = « sha256=<HMAC-SHA256 hex du
// corps BRUT avec le secret de l'application> ». Sans signature valide, l'appel est rejeté.
export function signatureValide(corpsBrut: Buffer, entete: string | undefined, secrets: string[]): boolean {
  if (!entete?.startsWith('sha256=') || secrets.length === 0) return false;
  const recue = Buffer.from(entete.slice('sha256='.length), 'hex');
  return secrets.some(secret => {
    const attendue = crypto.createHmac('sha256', secret).update(corpsBrut).digest();
    return recue.length === attendue.length && crypto.timingSafeEqual(recue, attendue);
  });
}

// Vérification initiale de l'URL par Meta (GET hub.mode=subscribe&hub.verify_token=…&hub.challenge=…).
export function reponseVerification(
  query: Record<string, string | undefined>,
  verifyToken: string | undefined,
): { ok: true; challenge: string } | { ok: false } {
  const mode = query['hub.mode'];
  const jeton = query['hub.verify_token'];
  const challenge = query['hub.challenge'];
  if (!verifyToken || mode !== 'subscribe' || !jeton || !challenge) return { ok: false };
  const a = Buffer.from(jeton);
  const b = Buffer.from(verifyToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? { ok: true, challenge } : { ok: false };
}
