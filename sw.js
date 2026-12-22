// Cache de l'app pour qu'elle s'ouvre hors ligne. Open Food Facts n'est jamais mis en cache.
const CACHE = 'lightbody-v80';
const OCR = 'lightbody-ocr-1'; // lecteur d'étiquettes (≈ 20 Mo) : gardé d'une version à l'autre, à renommer seulement si les modèles changent
const FILES = ['./', 'index.html', 'style.css?v=80', 'app.js?v=80', 'data.js?v=80', 'ciqual.js?v=80', 'etiquette.js?v=80', 'ocr-worker.js?v=80', 'vendor/barcode-detector.js', 'vendor/zxing_reader.wasm', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png'];

self.addEventListener('install', e => {
  // un fichier manquant ne doit pas bloquer l'installation
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(FILES.map(f => c.add(f)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== OCR).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // réseau direct pour l'API
  if (e.request.method !== 'GET') return;
  if (url.pathname.includes('/vendor/ocr/')) { // une fois téléchargé, plus jamais redemandé
    e.respondWith(caches.open(OCR).then(c => c.match(e.request).then(r => r || fetch(e.request).then(n => { if (n.ok && n.status === 200) c.put(e.request, n.clone()).catch(() => {}); return n; }))));
    return;
  }
  // Réseau d'abord (pour recevoir les mises à jour), cache en secours s'il ne répond pas en 4 s (salle, magasin…)
  const hit = () => caches.match(e.request).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined));
  // no-cache : on redemande toujours au serveur la dernière version (évite un mélange ancien/nouveau)
  const net = fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok && r.status === 200) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); }
    return r;
  });
  const slow = new Promise(ok => setTimeout(ok, 4000)).then(hit);
  e.respondWith(
    Promise.race([net, slow.then(r => r || net)]).then(r => r.ok ? r : hit().then(c => c || r)).catch(() => hit().then(r => r || Response.error()))
  );
});
