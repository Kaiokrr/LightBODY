// Cache de l'app pour qu'elle s'ouvre hors ligne. Open Food Facts n'est jamais mis en cache.
const CACHE = 'lightbody-v57';
const FILES = ['./', 'index.html', 'style.css?v=57', 'app.js?v=57', 'data.js?v=57', 'ciqual.js?v=57', 'vendor/barcode-detector.js', 'vendor/zxing_reader.wasm', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png'];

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
  if (url.origin !== location.origin) return; // réseau direct pour l'API
  // Réseau d'abord (pour recevoir les mises à jour), cache en secours
  e.respondWith(
    // no-cache : on redemande toujours au serveur la dernière version (évite un mélange ancien/nouveau)
    fetch(e.request, { cache: 'no-cache' }).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
