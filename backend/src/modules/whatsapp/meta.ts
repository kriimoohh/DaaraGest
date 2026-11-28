// Envoi d'un message modèle par la WhatsApp Cloud API (Meta).
// https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates

export interface IdentifiantsMeta { phone_number_id: string; token: string }

export interface MessageModele {
  telephone: string;         // E.164, ex. +221771234567
  modele: string;
  langue: string;
  corps?: string[];          // variables {{1}}, {{2}}… du corps
  bouton_url?: string;       // variable du bouton (ex. « Copier le code » d'un modèle d'authentification)
}

export type ResultatEnvoi =
  | { ok: true; message_id: string }
  | { ok: false; erreur: string; reessayable: boolean };

export interface OptionsMeta {
  version: string;
  delaiMs?: number;
  fetchImpl?: typeof fetch;
}

export function corpsRequete(m: MessageModele) {
  const components: unknown[] = [];
  if (m.corps?.length) components.push({ type: 'body', parameters: m.corps.map(text => ({ type: 'text', text })) });
  if (m.bouton_url) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: m.bouton_url }] });
  return {
    messaging_product: 'whatsapp',
    to: m.telephone.replace(/^\+/, ''),
    type: 'template',
    template: { name: m.modele, language: { code: m.langue }, ...(components.length ? { components } : {}) },
  };
}

async function uneTentative(id: IdentifiantsMeta, m: MessageModele, o: OptionsMeta): Promise<ResultatEnvoi> {
  const f = o.fetchImpl ?? fetch;
  let rep: Response;
  try {
    rep = await f(`https://graph.facebook.com/${o.version}/${encodeURIComponent(id.phone_number_id)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${id.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(corpsRequete(m)),
      signal: AbortSignal.timeout(o.delaiMs ?? 8000),
    });
  } catch (e) {
    return { ok: false, erreur: `Réseau : ${(e as Error).name === 'TimeoutError' ? 'délai dépassé' : (e as Error).message}`, reessayable: true };
  }
  const json = (await rep.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string; code?: number } };
  if (rep.ok && json.messages?.[0]?.id) return { ok: true, message_id: json.messages[0].id };
  const erreur = `Meta ${rep.status}${json.error?.code ? ` (${json.error.code})` : ''} : ${json.error?.message ?? 'réponse inattendue'}`;
  return { ok: false, erreur, reessayable: rep.status >= 500 || rep.status === 429 };
}

// Une seule nouvelle tentative, et seulement pour une panne passagère (réseau, 5xx, 429).
export async function envoyerViaMeta(id: IdentifiantsMeta, m: MessageModele, o: OptionsMeta): Promise<ResultatEnvoi> {
  const premier = await uneTentative(id, m, o);
  if (premier.ok || !premier.reessayable) return premier;
  return uneTentative(id, m, o);
}
