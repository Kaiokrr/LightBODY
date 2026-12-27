// L'appli s'ouvre toujours depuis le téléphone (instantané, même hors ligne).
// Une nouvelle version est téléchargée en fond, mais n'est utilisée qu'après « Oui, mettre à jour » dans l'appli.
const V = '87', CACHE = 'lightbody-v' + V;
const OCR = 'lightbody-ocr-1'; // lecteur d'étiquettes (≈ 20 Mo) : gardé d'une version à l'autre, à renommer seulement si les modèles changent
const META = 'lightbody-meta'; // retient la version choisie
const BASE = ['index.html', 'style.css?v=' + V, 'app.js?v=' + V, 'data.js?v=' + V];
const FILES = ['ciqual.js?v=' + V, 'etiquette.js?v=' + V, 'ocr-worker.js?v=' + V, 'vendor/barcode-detector.js', 'vendor/zxing_reader.wasm', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png'];

const active = async () => { const r = await (await caches.open(META)).match('./version'); const n = r && await r.text(); return n && await caches.has(n) ? n : null; };
const choisir = async n => { await (await caches.open(META)).put('./version', new Response(n)); await menage(); };
const menage = async () => { const a = await active(); await Promise.all((await caches.keys()).filter(k => ![CACHE, OCR, META, a].includes(k)).map(k => caches.delete(k))); };
const neuf = f => new Request(f, { cache: 'reload' });

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(BASE.map(neuf)); // sans ces fichiers, pas de nouvelle version : l'ancienne reste en place
  await Promise.allSettled(FILES.map(f => c.add(neuf(f)))); // un fichier secondaire manquant ne bloque rien
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  if (!await active()) await choisir(CACHE); else await menage();
  await self.clients.claim();
})()));

self.addEventListener('message', e => {
  const dire = x => e.ports[0]?.postMessage(x);
  if (e.data === 'version') dire(V);
  if (e.data === 'accepter') e.waitUntil(choisir(CACHE).then(() => dire('ok'), () => dire('non')));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), chemin = url.pathname.slice(new URL(self.registration.scope).pathname.length);
  if (url.origin !== location.origin || e.request.method !== 'GET') return; // réseau direct pour l'API
  if (chemin === 'versions.json' || /^(installer|apps|docs)\//.test(chemin)) return;
  if (chemin.startsWith('vendor/ocr/')) { // une fois téléchargé, plus jamais redemandé
    e.respondWith(caches.open(OCR).then(c => c.match(e.request).then(r => r || fetch(e.request).then(n => { if (n.ok && n.status === 200) c.put(e.request, n.clone()).catch(() => {}); return n; }))));
    return;
  }
  e.respondWith((async () => {
    const c = await caches.open(await active() || CACHE), page = e.request.mode === 'navigate';
    const r = await c.match(page ? 'index.html' : e.request); if (r) return r;
    const n = await fetch(e.request, { cache: 'no-cache' });
    if (n.ok && n.status === 200 && !page) c.put(e.request, n.clone()).catch(() => {});
    return n;
  })().catch(() => Response.error()));
});
