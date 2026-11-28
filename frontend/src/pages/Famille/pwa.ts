import { useEffect, useState } from 'react';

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
