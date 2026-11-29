import { useEffect, useState } from 'react';
import { appelFamille } from './api';

// Appli installable de l'espace famille : manifeste et service worker ajoutés SEULEMENT sur les pages
// /famille (l'interface du personnel n'est pas installable et n'a pas de service worker).

interface InviteInstallation extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let invite: InviteInstallation | null = null;
const abonnes = new Set<() => void>();
const prevenir = () => abonnes.forEach(f => f());

// Chrome/Android envoie l'invite très tôt : on l'écoute dès le chargement du module.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); invite = e as InviteInstallation; prevenir(); });
  window.addEventListener('appinstalled', () => { invite = null; prevenir(); });
}

function ajouterBalise(selecteur: string, creer: () => HTMLElement) {
  if (!document.head.querySelector(selecteur)) document.head.appendChild(creer());
}

export function activerAppliFamille(): void {
  ajouterBalise('link[rel="manifest"]', () => Object.assign(document.createElement('link'), { rel: 'manifest', href: '/famille.webmanifest' }));
  ajouterBalise('link[rel="apple-touch-icon"]', () => Object.assign(document.createElement('link'), { rel: 'apple-touch-icon', href: '/famille-icons/apple-touch-icon.png' }));
  ajouterBalise('meta[name="apple-mobile-web-app-capable"]', () => Object.assign(document.createElement('meta'), { name: 'apple-mobile-web-app-capable', content: 'yes' }));
  ajouterBalise('meta[name="apple-mobile-web-app-title"]', () => Object.assign(document.createElement('meta'), { name: 'apple-mobile-web-app-title', content: 'Famille' }));
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw-famille.js', { scope: '/famille' }).catch(() => { /* appli simplement non installable */ });
  }
}

export function estAppliInstallee(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function estIphone(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

// Bouton « Installer » (Android/Chrome) ou aide « Partager → Sur l'écran d'accueil » (iPhone).
export function useInstallationFamille() {
  const [, rafraichir] = useState(0);
  useEffect(() => {
    const f = () => rafraichir(n => n + 1);
    abonnes.add(f);
    return () => { abonnes.delete(f); };
  }, []);
  const installee = estAppliInstallee();
  return {
    installee,
    peutInstaller: !installee && invite !== null,
    aideIphone: !installee && invite === null && estIphone(),
    installer: async () => {
      if (!invite) return;
      await invite.prompt();
      await invite.userChoice.catch(() => undefined);
      invite = null;
      prevenir();
    },
  };
}

// ─── Notifications de l'appli ───────────────────────────────────────────────

export type EtatNotifications = 'actives' | 'a_activer' | 'refusees' | 'iphone_installer' | 'non_supportees' | 'serveur_sans_cle';

function cleEnOctets(base64url: string): Uint8Array {
  const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

const pushSupporte = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// État des notifications sur CET appareil (pour afficher le bon bouton ou la bonne aide).
export async function etatNotifications(clePublique: string | null): Promise<EtatNotifications> {
  if (!clePublique) return 'serveur_sans_cle';
  if (estIphone() && !estAppliInstallee()) return 'iphone_installer'; // iOS : seulement depuis l'appli installée
  if (!pushSupporte()) return 'non_supportees';
  if (Notification.permission === 'denied') return 'refusees';
  const reg = await navigator.serviceWorker.getRegistration('/famille');
  const abo = await reg?.pushManager.getSubscription();
  return abo && Notification.permission === 'granted' ? 'actives' : 'a_activer';
}

// Demande l'autorisation, abonne l'appareil et enregistre l'abonnement côté serveur.
export async function activerNotifications(clePublique: string): Promise<EtatNotifications> {
  if (!pushSupporte()) return 'non_supportees';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'refusees' : 'a_activer';
  const reg = (await navigator.serviceWorker.getRegistration('/famille')) ?? (await navigator.serviceWorker.register('/sw-famille.js', { scope: '/famille' }));
  await navigator.serviceWorker.ready;
  const abo = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cleEnOctets(clePublique) as BufferSource }));
  const json = abo.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await appelFamille('/notifications/abonnement', { method: 'POST', body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }) });
  return 'actives';
}

export async function desactiverNotifications(): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration('/famille');
  const abo = await reg?.pushManager.getSubscription();
  if (!abo) return;
  await appelFamille('/notifications/abonnement', { method: 'DELETE', body: JSON.stringify({ endpoint: abo.endpoint }) }).catch(() => undefined);
  await abo.unsubscribe().catch(() => undefined);
}

