/* lightBODY — lecture de texte dans une photo, sur le téléphone (rien n'est envoyé).
   Modèles PP-OCRv6 (PaddleOCR, Apache 2.0) exécutés avec ONNX Runtime Web (MIT) dans un worker, pour ne pas bloquer l'appli.
   Entrée : une image RGBA. Sortie : les lignes trouvées { t: texte, c: confiance, q: 4 coins, h, a: angle } dans l'image remise à l'endroit. */
import * as ort from './vendor/ocr/ort.js';
const BASE = new URL('./vendor/ocr/', self.location.href).href, SIZES = { 'det0': 822889, 'det': 3562929, 'rec': 2073374, 'fin': 9296877, 'dict': 63146, 'ort-wasm': 3798999 };
ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
let ready = null;
const load = () => ready || (ready = (async () => {
  const total = Object.values(SIZES).reduce((a, b) => a + b, 0); let done = 0, last = 0;
  // fichiers compressés (≈ 20 Mo en tout), gardés ensuite par le service worker : un seul téléchargement
  const get = async f => {
    const r = await fetch(BASE + f + '.gz'); if (!r.ok) throw new Error('téléchargement ' + r.status);
    const parts = []; if (r.body?.getReader) { const rd = r.body.getReader(); for (;;) { const { done: end, value } = await rd.read(); if (end) break; parts.push(value); done += value.length; if (done - last > total / 50) { last = done; self.postMessage({ load: Math.min(1, done / total) }); } } } else parts.push(new Uint8Array(await r.arrayBuffer()));
    const b = new Blob(parts), h = new Uint8Array(await b.slice(0, 2).arrayBuffer());
    return h[0] === 0x1f && h[1] === 0x8b ? new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b.arrayBuffer();
  };
  const [d0, d, r, f, k, w] = await Promise.all(['det0', 'det', 'rec', 'fin', 'dict', 'ort-wasm'].map(get)), chars = JSON.parse(new TextDecoder().decode(k)), opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  ort.env.wasm.wasmBinary = w; self.postMessage({ load: 1 });
  const mk = async (b, c) => ({ s: await ort.InferenceSession.create(b, opt), dict: ['', ...c, ' '] });
  return { det0: await ort.InferenceSession.create(d0, opt), det: await ort.InferenceSession.create(d, opt), rec: await mk(r, chars.rec), fin: await mk(f, chars.fin) }; // det0, rec : rapides, pour toute la photo · det, fin : précis, réservés au tableau
})().catch(e => { ready = null; throw e; }));

// ---------- Images : { w, h, d: RGB en octets } ----------
function fromRGBA(w, h, a) { const d = new Uint8Array(w * h * 3); for (let i = 0, j = 0; j < d.length; i += 4, j += 3) { d[j] = a[i]; d[j + 1] = a[i + 1]; d[j + 2] = a[i + 2]; } return { w, h, d }; }
function half(im) { // moitié de taille (moyenne de 4 pixels) : évite le crénelage quand on réduit beaucoup
  const w = im.w >> 1, h = im.h >> 1, d = new Uint8Array(w * h * 3), s = im.d, W = im.w * 3;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0, i = y * 2 * W + x * 6, o = (y * w + x) * 3; c < 3; c++, i++) d[o + c] = (s[i] + s[i + 3] + s[i + W] + s[i + W + 3] + 2) >> 2;
  return { w, h, d };
}
const level = (im, k) => { im.mip = im.mip || [im]; while (im.mip.length <= k) { const l = im.mip[im.mip.length - 1]; if (l.w < 64 || l.h < 64) break; im.mip.push(half(l)); } return Math.min(k, im.mip.length - 1); };
function rot90(im, cw) { // quart de tour
  const { w, h, d } = im, o = new Uint8Array(d.length), W = h, H = w;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const sx = cw ? y : w - 1 - y, sy = cw ? h - 1 - x : x, i = (sy * w + sx) * 3, j = (y * W + x) * 3; o[j] = d[i]; o[j + 1] = d[i + 1]; o[j + 2] = d[i + 2]; }
  return { w: W, h: H, d: o };
}
// Échantillonne un quadrilatère (p0 haut-gauche, p1 haut-droit, p2 bas-droit, p3 bas-gauche) vers W × H, en BGR normalisé
function sample(im, q, W, H, out, off, stride, mean, std) {
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), sc = Math.max(len(q[0], q[3]) / H, len(q[0], q[1]) / W), L = level(im, sc > 1.5 ? Math.max(0, Math.round(Math.log2(sc))) : 0), s = im.mip[L], f = 1 / (1 << L);
  const P = q.map(p => [p[0] * f, p[1] * f]), { w, h, d } = s, plane = stride * H;
  for (let y = 0; y < H; y++) {
    const v = (y + .5) / H, ax = P[0][0] + (P[3][0] - P[0][0]) * v, ay = P[0][1] + (P[3][1] - P[0][1]) * v, bx = P[1][0] + (P[2][0] - P[1][0]) * v, by = P[1][1] + (P[2][1] - P[1][1]) * v;
    for (let x = 0; x < W; x++) {
      const u = (x + .5) / W; let X = ax + (bx - ax) * u - .5, Y = ay + (by - ay) * u - .5;
      X = X < 0 ? 0 : X > w - 1.001 ? w - 1.001 : X; Y = Y < 0 ? 0 : Y > h - 1.001 ? h - 1.001 : Y;
      const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, i = (y0 * w + x0) * 3, r = w * 3, o = off + y * stride + x;
      for (let c = 0; c < 3; c++) {
        const p = i + c, t = d[p] + (d[p + 3] - d[p]) * fx, b = d[p + r] + (d[p + r + 3] - d[p + r]) * fx, val = (t + (b - t) * fy) / 255, k = 2 - c; // RGB → BGR
        out[o + k * plane] = (val - mean[k]) / std[k];
      }
    }
  }
}

// ---------- Détection des lignes (DB) ----------
const MEAN = [.485, .456, .406], STD = [.229, .224, .225];
async function detect(det, im, roi, side) {
  const [rx, ry, rw, rh] = roi, k = Math.min(side / Math.max(rw, rh), 2.5), W = Math.max(64, Math.round(rw * k / 32) * 32), H = Math.max(64, Math.round(rh * k / 32) * 32);
  const inp = new Float32Array(3 * W * H); sample(im, [[rx, ry], [rx + rw, ry], [rx + rw, ry + rh], [rx, ry + rh]], W, H, inp, 0, W, MEAN, STD);
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', inp, [1, 3, H, W]) }), pr = out[det.outputNames[0]].data;
  const seen = new Uint8Array(W * H), stack = new Int32Array(W * H), boxes = [], sx = rw / W, sy = rh / H;
  for (let s = 0; s < W * H; s++) {
    if (seen[s] || pr[s] <= .3) continue;
    let n = 0, sum = 0, cnt = 0; stack[n++] = s; seen[s] = 1; const rows = new Map();
    while (n) {
      const p = stack[--n], x = p % W, y = (p - x) / W; sum += pr[p]; cnt++;
      const r = rows.get(y); if (!r) rows.set(y, [x, x]); else { if (x < r[0]) r[0] = x; if (x > r[1]) r[1] = x; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const o = Y * W + X; if (!seen[o] && pr[o] > .3) { seen[o] = 1; stack[n++] = o; } }
    }
    if (cnt < 12 || sum / cnt < .5) continue;
    const pts = []; for (const [y, [a, b]] of rows) pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]);
    const r = minRect(pts); if (!r || Math.min(r.w, r.h) < 3) continue;
    const g = r.w * r.h * 1.5 / (2 * (r.w + r.h)); r.w += 2 * g; r.h += 2 * g; // la carte de détection est plus fine que le texte : on élargit
    boxes.push({ q: corners(r).map(([x, y]) => [rx + x * sx, ry + y * sy]), s: sum / cnt });
  }
  return boxes;
}
function hull(p) { p.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const c = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), h = [];
  for (const q of p) { while (h.length > 1 && c(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); }
  const t = h.length + 1; for (let i = p.length - 2; i >= 0; i--) { while (h.length >= t && c(h[h.length - 2], h[h.length - 1], p[i]) <= 0) h.pop(); h.push(p[i]); } h.pop(); return h; }
function minRect(pts) {
  const h = hull(pts); if (h.length < 3) return null; let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1e-6) continue;
    const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const [x, y] of h) { const u = x * ux + y * uy, v = -x * uy + y * ux; if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v; }
    const A = (x1 - x0) * (y1 - y0); if (!best || A < best.A) best = { A, ux, uy, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
  }
  const { ux, uy, cx, cy } = best; return { x: cx * ux - cy * uy, y: cx * uy + cy * ux, ux, uy, w: best.w, h: best.h };
}
function corners(r) { // ordre : haut-gauche, haut-droit, bas-droit, bas-gauche
  let { ux, uy, w, h } = r; if (Math.abs(ux) < Math.abs(uy)) { [ux, uy] = [-uy, ux]; [w, h] = [h, w]; } if (ux < 0) { ux = -ux; uy = -uy; }
  const a = [ux * w / 2, uy * w / 2], b = [-uy * h / 2, ux * h / 2], P = (s, t) => [r.x + s * a[0] + t * b[0], r.y + s * a[1] + t * b[1]];
  return [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)];
}

// ---------- Lecture d'une ligne ----------
const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), HALF = [.5, .5, .5];
async function read(m, im, quads, prog) { // une ligne à la fois : par lots, les lignes courtes seraient rallongées pour rien
  const res = [], tot = quads.reduce((a, q) => a + len(q[0], q[1]), 0) || 1; let done = 0;
  for (const q of quads) {
    const w = Math.min(1600, Math.max(24, Math.ceil(48 * len(q[0], q[1]) / Math.max(len(q[0], q[3]), 1)))), W = Math.max(96, Math.ceil(w / 16) * 16), inp = new Float32Array(3 * 48 * W);
    sample(im, q, w, 48, inp, 0, W, HALF, HALF);
    const o = await m.s.run({ [m.s.inputNames[0]]: new ort.Tensor('float32', inp, [1, 3, 48, W]) }), t = o[m.s.outputNames[0]], [, T, C] = t.dims, d = t.data;
    let txt = '', prev = 0, sc = 0, n = 0; const pos = [];
    for (let j = 0; j < T; j++) {
      let b = 0, bv = -1; for (let c = 0, p = j * C; c < C; c++, p++) if (d[p] > bv) { bv = d[p]; b = c; }
      if (b && b !== prev) { const ch = m.dict[b] ?? ''; for (const _ of ch) pos.push(Math.min(1, (j + .5) / T * W / w)); txt += ch; sc += bv; n++; }
      prev = b;
    }
    res.push({ t: txt, c: n ? sc / n : 0, p: pos }); done += len(q[0], q[1]); prog?.(done / tot);
  }
  return res;
}
const turn180 = q => [q[2], q[3], q[0], q[1]];

const KEY = /energ|kcal|kj|valeur|nutri|protei|glucid|lipid|matiere|gras|sucre|satur|fibre|\bsel\b|fat|carbohyd|sugar|salt|calorie|eiwei|kohlenhydr|zucker|fett|salz|grassi|zuccher|azucar|hidratos|vetten|koolhydr|suikers|zout/i;
const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
async function run(img, opts) {
  const say = p => self.postMessage({ id: opts.id, prog: p }), m = await load(); say(.05);
  const S = opts.side || 1280, all = I => [0, 0, I.w, I.h], num = opts.mode === 'num'; let im = img, D1 = num ? m.det : m.det0, boxes = await detect(D1, im, all(im), S); say(.2);
  // sens de la photo : lignes verticales → quart de tour ; à l'envers → demi-tour
  const vert = b => len(b.q[0], b.q[3]) > len(b.q[0], b.q[1]) * 1.5, hor = b => len(b.q[0], b.q[1]) > len(b.q[0], b.q[3]) * 1.5, wt = l => l.reduce((a, b) => a + Math.max(len(b.q[0], b.q[1]), len(b.q[0], b.q[3])), 0);
  const conf = async (I, qs) => { const r = await read(m.rec, I, qs); return r.reduce((a, x) => a + x.c * Math.min(12, x.t.length), 0) / Math.max(1, r.reduce((a, x) => a + Math.min(12, x.t.length), 0)); };
  const V = boxes.filter(vert), Hh = boxes.filter(hor), big = l => [...l].sort((a, b) => wt([b]) - wt([a])).slice(0, 5); let turned = 0;
  if (V.length > 2 && wt(V) > wt(Hh)) {
    const cw = big(V).map(b => [b.q[3], b.q[0], b.q[1], b.q[2]]), cc = big(V).map(b => [b.q[1], b.q[2], b.q[3], b.q[0]]), c1 = await conf(im, cw), c2 = await conf(im, cc);
    im = rot90(im, c1 > c2); turned = c1 > c2 ? 90 : 270; boxes = await detect(D1, im, all(im), S);
  } else if (Hh.length > 1) {
    const qs = big(Hh).map(b => b.q), up = await conf(im, qs); if (up < .85 && await conf(im, qs.map(turn180)) > up + .05) { im = rot90(rot90(im, true), true); turned = 180; boxes = await detect(D1, im, all(im), S); }
  }
  say(.35);
  const flat = l => l.filter(b => !vert(b)), pack = (B, T) => B.map((b, i) => ({ t: T[i].t.trim(), c: T[i].c, q: b.q, h: len(b.q[0], b.q[3]), a: Math.atan2(b.q[1][1] - b.q[0][1], b.q[1][0] - b.q[0][0]), p: T[i].p })).filter(x => x.t && x.c > .3);
  const pass = async (B, rec, p0, p1) => pack(B, await read(rec, im, B.map(b => b.q), p => say(p0 + p * (p1 - p0)))), hitsOf = l => l.filter(x => KEY.test(plain(x.t)));
  boxes = flat(boxes); let lines = await pass(boxes, m.rec, .35, .5), hits = hitsOf(lines);
  if (num) { // prix, chiffres d'un code-barres : on relit tout ce qui contient un chiffre avec le modèle précis
    const f = await pass(lines.filter(l => /\d/.test(l.t) && l.t.length < 40), m.fin, .5, .98), by = new Map(f.map(l => [l.q, l])); say(1);
    return { lines: lines.map(l => by.get(l.q) || l), w: im.w, h: im.h, turned };
  }
  // texte trop petit ou trop flou pour la passe rapide : on se rapproche de l'endroit où il y a du texte, puis de toute la photo
  const near = () => { if (boxes.length < 4) return null; const xs = boxes.flatMap(b => b.q.map(p => p[0])).sort((a, b) => a - b), ys = boxes.flatMap(b => b.q.map(p => p[1])).sort((a, b) => a - b), n = xs.length, c = (l, t) => l[Math.floor((n - 1) * t)], m0 = Math.max(im.w, im.h) * .06, X = Math.max(0, c(xs, .02) - m0), Y = Math.max(0, c(ys, .02) - m0), w = Math.min(im.w, c(xs, .98) + m0) - X, h = Math.min(im.h, c(ys, .98) + m0) - Y; return Math.max(w, h) < Math.max(im.w, im.h) * .75 ? [X, Y, w, h] : null; };
  for (const [roi, side] of [[near(), S], [all(im), S], [all(im), Math.min(2240, Math.max(im.w, im.h))]]) {
    if (hits.length >= 3) break; if (!roi || (side !== S && side < S * 1.2)) continue;
    const B = flat(await detect(m.det, im, roi, side)), l2 = await pass(B, m.rec, .5, .55), h2 = hitsOf(l2); if (h2.length > hits.length) { boxes = B; lines = l2; hits = h2; }
  }
  if (hits.length >= 2) { // le tableau seul, en pleine résolution et avec les modèles précis
    const mid = (l, k) => l.map(k).sort((a, b) => a - b)[l.length >> 1], hh = mid(hits, l => l.h), xs = hits.flatMap(l => l.q.map(p => p[0])), ys = hits.flatMap(l => l.q.map(p => p[1]));
    let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const nb = lines.filter(l => /\d/.test(l.t) && l.q[0][1] > y0 - hh * 3 && l.q[0][1] < y1 + hh * 3); if (nb.length) x1 = Math.max(x1, ...nb.map(l => l.q[1][0]));
    x0 = Math.max(0, x0 - hh * 2); x1 = Math.min(im.w, x1 + hh * 3); // un tableau commence par l'énergie et finit par le sel : s'il en manque un, on cherche plus loin de ce côté
    const has = (re, from) => hits.some(l => l.q[3][1] >= from && re.test(plain(l.t))), slope = Math.abs(hits.reduce((a, l) => a + Math.atan2(l.q[1][1] - l.q[0][1], l.q[1][0] - l.q[0][0]), 0) / hits.length) * (x1 - x0);
    y0 = Math.max(0, y0 - hh * (has(/energ|kcal/, 0) ? 4 : 9) - slope); y1 = Math.min(im.h, y1 + hh * (has(/\bsel\b|\bsalt\b|\bzout\b|\bsalz\b/, y1 - hh * 1.5) ? 3 : 10) + slope);
    const w = x1 - x0, h = y1 - y0, side = Math.max(480, Math.min(S, Math.max(w, h) * 28 / Math.max(6, hh))), B = flat(await detect(m.det, im, [x0, y0, w, h], side)); say(.62); // lignes ramenées à ≈ 28 px de haut : assez pour lire, pas plus
    // lecture rapide de tout le tableau, puis relecture précise de ce qui compte : les chiffres (sauf les « % »), et les mots mal lus
    const R = await pass(B, m.rec, .62, .74), weak = R.filter(l => !/\d/.test(l.t) && l.t.length < 30 && l.c < .85 && !KEY.test(plain(l.t))).slice(0, 8), todo = R.filter(l => /\d/.test(l.t) && !/^[<(\s]*\d{1,3}([.,]\d)?\s*%[)*\s]*$/.test(l.t) && (l.t.length < 46 || KEY.test(plain(l.t)))).concat(weak);
    const F = await pass(todo, m.fin, .74, .98), by = new Map(F.map(l => [l.q, l])), z = R.map(l => by.get(l.q) || l);
    if (hitsOf(z).length >= hits.length * .6) lines = z;
  }
  say(1); return { lines, w: im.w, h: im.h, turned };
}
self.onmessage = async e => {
  const { id, w, h, data, opts, warm } = e.data;
  try { if (warm) { await load(); return self.postMessage({ id, ok: true }); } self.postMessage({ id, ok: true, res: await run(fromRGBA(w, h, data), { ...opts, id }) }); }
  catch (err) { self.postMessage({ id, ok: false, err: String(err?.message || err) }); }
};
