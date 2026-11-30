// Cache de l'app pour qu'elle s'ouvre hors ligne. Open Food Facts n'est jamais mis en cache.
const CACHE = 'lightbody-v3';
const LIB = 'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'data.js', LIB, 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png'];

self.addEventListener('install', e => {
  // un fichier manquant ne doit pas bloquer l'installation
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(FILES.map(f => c.add(f)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.url === LIB) { // librairie du scanner : cache d'abord
    e.respondWith(caches.match(LIB).then(r => r || fetch(LIB)));
    return;
  }
  if (url.origin !== location.origin) return; // réseau direct pour l'API
  // Réseau d'abord (pour recevoir les mises à jour), cache en secours
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
