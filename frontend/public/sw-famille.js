// Service worker de l'espace famille (portée /famille uniquement : l'interface du personnel n'est
// pas concernée). Il ne garde que la COQUILLE de l'appli (page, scripts, styles, icônes) pour qu'elle
// s'ouvre vite et hors connexion ; les données (API, autre origine) ne sont JAMAIS mises en cache :
// notes, absences et paiements viennent toujours du serveur.
const CACHE = 'famille-coquille-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/famille'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((k) => k.startsWith('famille-coquille-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // API (autre origine) : jamais touchée
  if (url.pathname.startsWith('/api/')) return;              // API servie par le même domaine : idem

  // Pages de l'espace famille : réseau d'abord (version à jour), coquille en cache si hors connexion.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((rep) => {
          if (rep.ok) { const copie = rep.clone(); caches.open(CACHE).then((c) => c.put('/famille', copie)); }
          return rep;
        })
        .catch(() => caches.match('/famille').then((r) => r || Response.error())),
    );
    return;
  }

  // Scripts/styles Vite (nom haché, immuables) et icônes : cache d'abord.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/famille-icons/')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((rep) => {
        if (rep.ok) { const copie = rep.clone(); caches.open(CACHE).then((c) => c.put(req, copie)).then(limiter); }
        return rep;
      })),
    );
  }
});

// Chaque mise en ligne produit de nouveaux fichiers hachés : on garde les plus récents seulement.
const MAX_ENTREES = 80;
function limiter() {
  return caches.open(CACHE).then((c) => c.keys().then((cles) => {
    const fichiers = cles.filter((r) => new URL(r.url).pathname !== '/famille');
    return Promise.all(fichiers.slice(0, Math.max(0, fichiers.length - MAX_ENTREES)).map((r) => c.delete(r)));
  }));
}

// ─── Notifications de l'appli (Web Push) ────────────────────────────────────
// Le serveur envoie { titre, corps, url, type } ; la notification ouvre l'espace famille.
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { corps: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(d.titre || 'Espace famille', {
    body: d.corps || '',
    icon: '/famille-icons/icon-192.png',
    badge: '/famille-icons/icon-192.png',
    tag: d.type || 'famille',
    renotify: true,
    data: { url: d.url || '/famille' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const cible = new URL((event.notification.data && event.notification.data.url) || '/famille', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((fenetres) => {
      for (const f of fenetres) {
        if (f.url.startsWith(self.location.origin + '/famille') && 'focus' in f) { f.navigate(cible); return f.focus(); }
      }
      return self.clients.openWindow(cible);
    }),
  );
});

