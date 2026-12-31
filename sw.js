// L'appli s'ouvre toujours depuis le téléphone (instantané, même hors ligne).
// Une nouvelle version est téléchargée en fond, mais n'est utilisée qu'après « Oui, mettre à jour » dans l'appli.
const V = '96', CACHE = 'lightbody-v' + V;
const OCR = 'lightbody-ocr-1'; // lecteur d'étiquettes (≈ 20 Mo) : gardé d'une version à l'autre, à renommer seulement si les modèles changent
const META = 'lightbody-meta'; // retient la version choisie
const PHOTOS = 'lightbody-photos-1', PHOTOS_MAX = 600; // photos des produits déjà vues : gardées sur le téléphone, même si Open Food Facts tombe en panne
const BASE = ['index.html', 'style.css?v=' + V, 'app.js?v=' + V, 'data.js?v=' + V];
const FILES = ['ciqual.js?v=' + V, 'etiquette.js?v=' + V, 'ocr-worker.js?v=' + V, 'vendor/barcode-detector.js', 'vendor/zxing_reader.wasm', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png', 'vendor/fluent-emoji/aliments.webp'];

const active = async () => { const r = await (await caches.open(META)).match('./version'); const n = r && await r.text(); return n && await caches.has(n) ? n : null; };
const choisir = async n => { await (await caches.open(META)).put('./version', new Response(n)); await menage(); };
const menage = async () => { const a = await active(); await Promise.all((await caches.keys()).filter(k => ![CACHE, OCR, META, PHOTOS, a].includes(k)).map(k => caches.delete(k))); };
const neuf = f => new Request(f, { cache: 'reload' });

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(BASE.map(neuf)); // sans ces fichiers, pas de nouvelle version : l'ancienne reste en place
  const avant = await active(), a = avant && await caches.open(avant);
  await Promise.allSettled(FILES.map(async f => { const r = /^vendor\//.test(f) && a && await a.match(f); return r ? c.put(f, r) : c.add(neuf(f)); })); // un fichier secondaire manquant ne bloque rien ; ceux de vendor/ ne changent pas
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

const sansCors = new Set(); // serveurs qui n'autorisent pas la copie : la photo s'affiche quand même, sans être gardée
// Jamais d'attente sans fin : une demande restée ouverte empêche la version suivante de s'installer. Un serveur muet est coupé au bout de 8 s
const vite = (u, o) => { const c = new AbortController(), t = setTimeout(() => c.abort(), 8000); return fetch(u, { ...o, signal: c.signal }).finally(() => clearTimeout(t)); };
const muets = new Map(); // serveur → heure de sa dernière panne : pendant 2 min on ne l'attend plus
async function photo(req) {
  const u = req.url, h = new URL(u).hostname, c = await caches.open(PHOTOS), r = await c.match(u); if (r) return r;
  if (Date.now() - (muets.get(h) || 0) < 120e3) return Response.error();
  let n = null, coupe = false; const rate = e => { coupe = e?.name === 'AbortError'; return null; };
  if (!sansCors.has(h)) n = await vite(u, { mode: 'cors', credentials: 'omit' }).catch(rate);
  if (coupe) { muets.set(h, Date.now()); return Response.error(); }
  if (!n || !n.ok) { // refusée ici : on la redemande comme une image normale
    const m = await vite(u, { mode: 'no-cors', credentials: 'omit' }).catch(rate); if (!m) { if (coupe) muets.set(h, Date.now()); return Response.error(); }
    if (!n) sansCors.add(h); return m;
  }
  try { await c.put(u, n.clone()); const ks = await c.keys(); if (ks.length > PHOTOS_MAX) await Promise.all(ks.slice(0, 80).map(k => c.delete(k))); } catch {}
  return n;
}
const estPhoto = u => (u.hostname === 'images.openfoodfacts.org' && /\/front[^/]*\.(100|200|400)\.jpg$/.test(u.pathname)) || u.hostname === 'openfoodfacts-images.s3.eu-west-3.amazonaws.com' || u.hostname === 'upload.wikimedia.org';
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), chemin = url.pathname.slice(new URL(self.registration.scope).pathname.length);
  if (e.request.method === 'GET' && e.request.destination === 'image' && !url.search && estPhoto(url)) return e.respondWith(photo(e.request).catch(() => Response.error()));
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
