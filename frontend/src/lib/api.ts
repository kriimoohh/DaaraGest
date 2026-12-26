import i18n from '../i18n';
import { useAuthStore } from '../store/authStore';

export const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

// Renouvellement de session, partagé par les requêtes simultanées. true : renouvelée ; false : le serveur dit
// que la session est finie. Réseau coupé, serveur en panne, trop de requêtes : erreur, la session reste valable.
export function creerRenouvellement(chemin: string): () => Promise<boolean> {
  let enCours: Promise<boolean> | null = null;
  const appel = async () => {
    const r = await fetch(`${API_BASE}${chemin}`, { method: 'POST', credentials: 'include' }).catch(() => null);
    if (r?.ok) return true;
    if (r?.status === 401 || r?.status === 403) return false;
    throw new ApiError(i18n.t('common.erreur_reseau'), r?.status ?? 0, null);
  };
  return () => {
    // Le jeton de renouvellement ne sert qu'une fois : le verrou évite que deux onglets l'utilisent ensemble.
    enCours ??= Promise.resolve(navigator.locks ? navigator.locks.request(chemin, appel) : appel()).finally(() => { enCours = null; });
    return enCours;
  };
}

const renouveler = creerRenouvellement('/api/v1/auth/refresh');

// Routes où un 401 veut dire « identifiants refusés », pas « session expirée ».
const SANS_RENOUVELLEMENT = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/change-password'];

async function request<T>(path: string, options: RequestInit = {}, retried = false): Promise<T> {
  // Ne définir Content-Type que s'il y a un corps. Sinon Fastify rejette les
  // requêtes sans body (DELETE, GET) avec 400 FST_ERR_CTP_EMPTY_JSON_BODY
  // (« Body cannot be empty when content-type is set to 'application/json' »).
  const headers: Record<string, string> = {
    ...(options.body != null ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string>),
  };

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (response.status === 204) {
    return undefined as T;
  }

  if (response.status === 401 && !SANS_RENOUVELLEMENT.some(r => path.includes(r))) {
    if (!retried && await renouveler()) return request<T>(path, options, true);
    useAuthStore.getState().logout();
    throw new ApiError('Session expirée. Veuillez vous reconnecter.', 401, null);
  }

  // Le proxy devant l'API répond en texte (« Too Many Requests », « Bad Gateway ») : message lisible plutôt qu'une erreur de lecture.
  const data = await response.json().catch(() => {
    throw new ApiError(i18n.t(response.status === 429 ? 'common.trop_de_requetes' : 'common.erreur_reseau'), response.status, null);
  });

  if (!response.ok) {
    // On préserve le payload complet (utile pour les 409 qui transportent l'impact).
    // Module coupé par la plateforme pour l'école : message traduit (le serveur l'écrit en français).
    const message = data.code === 'MODULE_INACTIF' ? i18n.t('modules.inactif_message') : data.error;
    const err = new ApiError(message ?? 'Erreur réseau', response.status, data);
    throw err;
  }

  return data as T;
}

export class ApiError extends Error {
  status: number;
  payload: unknown;
  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

export const api = {
  get:    <T>(path: string) => request<T>(path, { method: 'GET' }),
  post:   <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) }),
  put:    <T>(path: string, body: unknown) => request<T>(path, { method: 'PUT',  body: JSON.stringify(body) }),
  patch:  <T>(path: string, body: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};
