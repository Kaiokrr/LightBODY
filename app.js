/* lightBODY — suivi calories / protéines / body fat, calendrier, conseils et courses.
   Données stockées en local. Produits : Open Food Facts. Prix réels : Open Prices. */
(() => {
  'use strict';
  const APP_VERSION = '95';
  // Si la page HTML en cache est plus ancienne que ce script, on crée ce qui manque au lieu de planter
  (() => {
    const sh = document.getElementById('sheet');
    if (sh && !document.getElementById('sheetBody')) {
      const old = sh.innerHTML;
      sh.innerHTML = '<div class="grab" id="sheetGrab" role="button" aria-label="Fermer (glisser vers le bas)"><i></i></div><div class="sheet-body" id="sheetBody"></div>';
      document.getElementById('sheetBody').innerHTML = old;
    }
    const main = document.querySelector('main');
    if (main && !document.getElementById('view-foods')) main.insertAdjacentHTML('beforeend', '<section class="view" id="view-foods"></section>');
    if (main && !document.getElementById('view-photos')) main.insertAdjacentHTML('beforeend', '<section class="view" id="view-photos"></section>');
    if (main && !document.getElementById('view-gym')) main.insertAdjacentHTML('beforeend', '<section class="view" id="view-gym"></section>');
  })();
  const D = window.LB_DATA;
  const ING = D.ingredients, RECIPES = D.recipes, STORES = [...D.stores];
  const RBY = Object.fromEntries(RECIPES.map(r => [r.id, r]));
  const PANTRY = ['huile', 'soja', 'miel'];
  const LIQUID = ['lait', 'creme', 'coco', 'soja', 'huile'];
  const LEVELS = [['rapide', 'Rapide'], ['simple', 'Simple'], ['elabore', 'Élaboré']];
  const LEVEL_NAME = Object.fromEntries(LEVELS);

  // ---------- Stockage ----------
  const KEY = 'lightbody.v1', OPKEY = 'lightbody.op';
  const blank = () => ({
    profile: { sex: 'm', age: null, height: null, activity: 1.375, rate: 0.005, targetBf: 15, goal: 'seche', gainRate: 0.0025, targetW: null },
    override: { kcal: null, prot: null },
    measures: [], foods: {}, log: {},
    prices: {},              // ing -> store -> {p, d} (prix perso par paquet)
    gym: { custom: [], log: [] }, // séances de muscu : {id, d, ex, sets: [[kg, reps]]}
    activity: {},            // jour -> {steps, sessions: [{type, min, int}], none}
    timing: { wake: '07:00', sleep: '23:00', train: '' }, // horaires pour le planning des repas
    coachLevel: 'rapide',
    photos: {},              // jour -> {front: 1, side: 1} (les images sont dans IndexedDB, sur le téléphone)
    photoSkip: null,
    stepsAuto: null, stepGoal: 8000, // pas lus par le téléphone (applis) : jamais partagés
    notif: null,             // rappels (appli Android) : {on, meals, goal, bed, wake, measure, train, photo, recap}
    shop: { budget: 0, days: 7, meals: 3, levels: ['rapide', 'simple'], pantry: true, seed: 1, plan: null, store: null, halal: false, pork: false, ban: [], got: {}, extra: [], tier: null, mode: 'single', useFridge: true, paid: {}, unavail: {}, hist: [], step: 'setup' }
  });
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch { return d; } };
  let S = load(KEY, null), lostData = false;
  if (!S) { // rien, ou données illisibles : on garde une trace et on cherchera la copie de secours
    lostData = true;
    try { const raw = localStorage.getItem(KEY); if (raw) localStorage.setItem(KEY + '.abime', raw); } catch {}
  }
  S = S ? Object.assign(blank(), S) : blank();
  S.profile = Object.assign(blank().profile, S.profile || {}); S.override = Object.assign(blank().override, S.override || {});
  const hadStep = S.shop && 'step' in S.shop;
  S.shop = Object.assign(blank().shop, S.shop || {});
  for (const cs of S.customStores || []) if (!STORES.some(x => x.id === cs.id)) STORES.push(cs);
  setTimeout(() => { if (!S.weeklyMigrated) { migrateWeekly(); save(); render(); } }, 0);
  if (S.shop.plan) { for (const d of S.shop.plan.days) for (const m of d) if (!m.type) m.type = D.recipes.find(r => r.id === m.id)?.meal || 'repas'; if (!hadStep) S.shop.step = 'list'; if (!S.shop.tier) S.shop.tier = 'normal'; }
  // v45 : « c. à soupe » remplacée par « c. à café » ; les poids entrés à la main étaient des cuillères à café
  for (const f of Object.values(S.foods || {})) if (f.tbsp != null && f.tsp == null) { if (f.tbspSrc === 'perso') { f.tsp = f.tbsp; f.tspSrc = 'perso'; } else f.tsp = Math.round(f.tbsp / 3 * 10) / 10; delete f.tbsp; delete f.tbspSrc; }
  S.activity = S.activity || {}; S.gym = { ...blank().gym, ...(S.gym || {}) };
  S.timing = Object.assign(blank().timing, S.timing || {});
  if (S.shop.period) { S.shop.days = { jour: 1, semaine: 7, mois: 30 }[S.shop.period] || 7; delete S.shop.period; }
  let OP = load(OPKEY, { cats: {}, products: {} });
  let lastSaved = JSON.stringify(S), undoState = null;
  const save = () => {
    const now = JSON.stringify(S);
    if (now !== lastSaved) { undoState = lastSaved; lastSaved = now; }
    try { localStorage.setItem(KEY, now); } catch {
      // mémoire pleine : on libère les caches (prix, index de recherche), qui se retéléchargent tout seuls
      for (const k of [OPKEY, 'lightbody.fbidx', KEY + '.abime']) try { localStorage.removeItem(k); } catch {}
      try { localStorage.setItem(KEY, now); } catch { toast('⚠️ Mémoire pleine : exporte une sauvegarde (Profil) puis supprime des photos de produits'); }
    }
    backupSoon(); notifSoon();
  };
  // Copie de secours : une par jour sur les 7 derniers jours, dans une autre mémoire du téléphone (IndexedDB)
  const bdb = () => new Promise((res, rej) => { const r = indexedDB.open('lightbody-secours', 1); r.onupgradeneeded = () => r.result.createObjectStore('b'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const btx = async (mode, fn) => { const db = await bdb(); try { return await new Promise((res, rej) => { const tx = db.transaction('b', mode), r = fn(tx.objectStore('b')); tx.oncomplete = () => res(r && r.result); tx.onerror = tx.onabort = () => rej(tx.error); }); } finally { db.close(); } };
  let backupT = null;
  function backupSoon() {
    clearTimeout(backupT);
    backupT = setTimeout(async () => {
      if (!Object.keys(S.log).length && !S.measures.length) return; // rien à protéger
      try {
        await btx('readwrite', st => st.put(lastSaved, todayKey()));
        const old = (await btx('readonly', st => st.getAllKeys()) || []).sort().slice(0, -7);
        if (old.length) await btx('readwrite', st => { old.forEach(k => st.delete(k)); });
      } catch {}
    }, 3000);
  }
  async function lastBackup() { try { const ks = (await btx('readonly', st => st.getAllKeys()) || []).sort(), d = ks[ks.length - 1]; return d ? { d, data: JSON.parse(await btx('readonly', st => st.get(d))) } : null; } catch { return null; } }
  function restoreState(data) { // remplace tout puis recharge : les migrations, le thème et tes magasins sont repris proprement
    S = Object.assign(blank(), data); lastSaved = JSON.stringify(S);
    try { localStorage.setItem(KEY, lastSaved); localStorage.setItem('lightbody.theme', S.theme || 'violet'); localStorage.setItem('lightbody.mode', S.mode || 'night'); } catch {}
    location.reload();
  }
  const saveOP = () => { try { localStorage.setItem(OPKEY, JSON.stringify(OP)); } catch {} };
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------- Utilitaires ----------
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
  const r0 = n => Math.round(n), r1 = n => Math.round(n * 10) / 10;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const fmt = (n, d = 0) => n == null || !isFinite(n) ? '–' : Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });
  const eur = n => n == null ? '–' : Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const sgn = (n, d = 0) => (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt(Math.abs(n), d);
  const pad = n => String(n).padStart(2, '0');
  const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const THEMES = [['violet', 'Violet'], ['noir', 'Noir'], ['rouge', 'Rouge'], ['bleu', 'Bleu'], ['jaune', 'Jaune'], ['vert', 'Vert'], ['rose', 'Rose'], ['orange', 'Orange']];
  const dayQuery = matchMedia('(prefers-color-scheme: light)');
  const modeNow = () => S.mode === 'day' ? 'day' : S.mode === 'auto' && dayQuery.matches ? 'day' : 'night';
  // Les couleurs sont toutes dans style.css : ici on choisit juste le thème et le mode, y compris la barre d'état du téléphone
  // Appli Android : la même appli dans une coquille qui ajoute rappels, partage et enregistrement de fichiers
  const APP = window.LBAndroid ? { os: 'android', info: () => { try { return JSON.parse(window.LBAndroid.info()); } catch { return {}; } }, post: (c, d) => { try { window.LBAndroid.post(c, JSON.stringify(d ?? null)); } catch {} } }
    : null;
  // Petites vibrations : moteur haptique dans les applis (tick, select, success, warn, heavy), vibration simple ailleurs
  const buzz = k => { try { if (APP) APP.post('haptic', k); else navigator.vibrate?.({ success: [12, 60, 18], warn: [20, 50, 20], heavy: 24 }[k] || 8); } catch {} };
  const SITE = 'https://kaiokrr.github.io/LightBODY/', INSTALL = SITE + 'installer/';
  // Android dans un navigateur : on peut proposer la vraie appli (rappels, réveil, pas automatiques)
  const ANDROID_WEB = !APP && Number(navigator.userAgent.match(/Android (\d+)/)?.[1] || 0) >= 7;
  function applyTheme() {
    const t = THEMES.some(x => x[0] === S.theme) ? S.theme : 'violet', root = document.documentElement;
    root.dataset.theme = t; root.dataset.mode = modeNow();
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim() || '#0b0814');
    try { localStorage.setItem('lightbody.theme', t); localStorage.setItem('lightbody.mode', S.mode || 'night'); } catch {}
    if (APP) { const v = n => getComputedStyle(root).getPropertyValue(n).trim(); APP.post('colors', { bg: v('--bg'), bar: v('--bg'), day: root.dataset.mode === 'day' }); }
  }
  applyTheme();
  dayQuery.addEventListener?.('change', () => { if (S.mode === 'auto') { applyTheme(); render(); } });
  const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const todayKey = () => dkey(new Date());
  const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dkey(d); };
  const mondayOf = k => { const d = parseKey(k); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dkey(d); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const shortDay = k => parseKey(k).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  const spanDays = (a, b) => `${parseKey(a).toLocaleDateString('fr-FR', a.slice(0, 7) === b.slice(0, 7) ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} → ${shortDate(b)}`;
  const longDay = k => parseKey(k).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  function seeded(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
  const hash = str => [...str].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

  let toastT;
  function toast(msg) {
    const t = $('#toast'); t.classList.remove('undo'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400);
  }
  // Message avec bouton « Annuler » : remet l'état d'avant la dernière sauvegarde
  function toastUndo(msg) {
    const t = $('#toast'), snap = undoState;
    t.innerHTML = `<span>${esc(msg)}</span>${snap ? '<button type="button" id="undoBtn">Annuler</button>' : ''}`;
    t.classList.add('show', 'undo');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show', 'undo'), 6000);
    const b = $('#undoBtn');
    if (b) b.onclick = () => {
      S = JSON.parse(snap); lastSaved = JSON.stringify(S); undoState = null;
      try { localStorage.setItem(KEY, lastSaved); } catch {}
      closeSheet(); render(); toast('Modification annulée');
    };
  }
  const ICON = {
    check: '<path d="M5 12l5 5L20 7"/>',  cart: '<path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6"/><circle cx="10" cy="20.5" r="1"/><circle cx="17" cy="20.5" r="1"/>', box: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M6 10h12M9 6.5v1.5M9 13v2.5"/>', warn: '<path d="M12 4l9 16H3zM12 10v4M12 17v.5"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
    run: '<circle cx="14" cy="4.5" r="1.8"/><path d="M8 21l3-6 3 2 1 4M10 11l2-4 4 2 2 3M6 12l3-3"/>',
    ruler: '<path d="M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2"/>',
    scan: '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M8 8v8M11 8v8M14 8v8M17 8v8"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', plus: '<path d="M12 5v14M5 12h14"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    cam: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>', image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M4 18l5.5-5.5 4 4 2.5-2.5L21 18"/>',
    gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', unlock: '<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>', sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8"/>', phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    flip: '<path d="M4 11a8 8 0 0 1 14-4.5L20 8.5M20 4v4.5h-4.5M20 13a8 8 0 0 1-14 4.5L4 15.5M4 20v-4.5h4.5"/>', layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3.5 12.5L12 17l8.5-4.5"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', dumb: '<path d="M6.5 6v12M17.5 6v12M3.5 9v6M20.5 9v6M6.5 12h11"/>',
    leaf: '<path d="M5 19c0-9 5-14 15-14 0 10-5 15-14 14M5 19c2-5 5-8 9-9"/>', drum: '<path d="M14.5 3.5c3.5-.8 6.8 2.5 6 6-.7 3.2-4 4-6.500 4.500-1.500.3-2.500 1-3.500 2l-1.500 1.500-3-3L7.500 13c1-1 1.700-2 2-3.500.5-2.500 1.800-5.300 5-6z"/><path d="M6 14.500l-2.300 2.300a1.800 1.800 0 1 0 1.500 3 1.800 1.800 0 1 0 3-1.500L10.500 18"/>',
    bell: '<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 2h-15z"/><path d="M10 21h4"/>', alarm: '<circle cx="12" cy="13" r="7.500"/><path d="M12 9v4l2.500 2M4 5l3-2.500M20 5l-3-2.500"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/>',
    flame: '<path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3 0-6 1-8.5z"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>', tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.5"/>'
  };
  const ico = (n, s = 18, fill = false) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="${fill ? 'none' : 'currentColor'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

  // ---------- Calculs ----------
  function latest(before) {
    const out = {};
    for (const m of [...S.measures].sort((a, b) => a.d.localeCompare(b.d))) {
      if (before && m.d > before) break;
      for (const k of ['w', 'waist', 'neck', 'hip']) if (m[k] != null) out[k] = m[k];
    }
    return out;
  }
  // % de gras à une date : celui que tu as saisi (balance, DEXA…) ou, sinon, l'estimation US Navy (taille + cou)
  function bfInfo(before) {
    const p = S.profile, cum = {}; let out = null;
    for (const m of [...S.measures].sort((a, b) => a.d.localeCompare(b.d))) {
      if (before && m.d > before) break;
      for (const k of ['waist', 'neck', 'hip']) if (m[k] != null) cum[k] = m[k];
      if (m.bf != null) out = { v: m.bf, src: 'saisi', d: m.d };
      else if (m.waist != null || m.neck != null || !out) { const v = bodyFat(p.sex, p.height, cum.waist, cum.neck, cum.hip); if (v != null) out = { v, src: 'navy', d: m.d }; }
    }
    return out;
  }
  // Inverse de la formule US Navy : avec le % de gras, la taille et le dernier tour de cou (et hanches pour une femme), on retrouve le tour de taille
  function waistFromBf(sex, h, bf, neck, hip) {
    if (!h || bf == null || !neck) return null;
    const k = 495 / (bf + 450);
    let w;
    if (sex === 'f') { if (!hip) return null; w = Math.pow(10, (1.29579 + 0.221 * Math.log10(h) - k) / 0.35004) - hip + neck; }
    else w = Math.pow(10, (1.0324 + 0.15456 * Math.log10(h) - k) / 0.19077) + neck;
    return isFinite(w) && w > 40 && w < 200 ? Math.round(w * 10) / 10 : null;
  }
  function bodyFat(sex, h, waist, neck, hip) {
    if (!h || !waist || !neck) return null;
    let bf;
    if (sex === 'f') {
      if (!hip || waist + hip - neck <= 0) return null;
      bf = 495 / (1.29579 - 0.35004 * Math.log10(waist + hip - neck) + 0.221 * Math.log10(h)) - 450;
    } else {
      if (waist - neck <= 0) return null;
      bf = 495 / (1.0324 - 0.19077 * Math.log10(waist - neck) + 0.15456 * Math.log10(h)) - 450;
    }
    return bf > 2 && bf < 70 ? bf : null;
  }
  // Rythme de sèche : soit doux/normal/rapide, soit « en X semaines » (calculé pour atteindre le % visé, borné à 0,25–1 %/sem)
  function effRate(p, w, lbm) {
    if (p.weeksGoal > 0 && lbm && p.targetBf && w) { const tw = lbm / (1 - p.targetBf / 100); if (tw < w) return clamp(1 - Math.pow(tw / w, 1 / p.weeksGoal), 0.0025, 0.01); }
    return p.rate || 0.005;
  }
  function compute(pp, auto) { // auto : ignore les objectifs fixés à la main
    const p = pp || S.profile, L = latest(), ov = auto ? {} : S.override;
    const w = (pp && pp._w != null ? pp._w : L.w) ?? null;
    const bf = pp && pp.sex && pp.sex !== S.profile.sex ? bodyFat(p.sex, p.height, L.waist, L.neck, L.hip) : bfInfo()?.v ?? null;
    const lbm = w && bf != null ? w * (1 - bf / 100) : null;
    let bmr = null, tdee = null, kcal = null, prot = null, deficit = null;
    const goal = p.goal || 'seche';
    if (w && p.height && p.age) {
      // Avec le % de gras : Katch-McArdle (basé sur la masse maigre, plus juste). Sinon Mifflin-St Jeor (poids, taille, âge).
      bmr = lbm ? 370 + 21.6 * lbm : 10 * w + 6.25 * p.height - 5 * p.age + (p.sex === 'f' ? -161 : 5);
      tdee = bmr * p.activity + (S.tdeeAdj || 0);
      // deficit > 0 en sèche, 0 en maintien, < 0 (surplus) en prise de masse
      deficit = goal === 'seche' ? w * effRate(p, w, lbm) * 7700 / 7 : goal === 'masse' ? -w * (p.gainRate || 0.0025) * 7700 / 7 : 0;
      kcal = Math.round(Math.max(tdee - deficit, bmr, p.sex === 'f' ? 1200 : 1500) / 10) * 10;
    }
    if (goal === 'masse') { if (lbm) prot = Math.round(lbm * 2.2 / 5) * 5; else if (w) prot = Math.round(w * 1.8 / 5) * 5; }
    else if (lbm) prot = Math.round(lbm * (goal === 'seche' ? 2.2 : 2) / 5) * 5; else if (w) prot = Math.round(w * 1.8 / 5) * 5;
    // « Modéré » : 1,6 g par kg de poids, le seuil au-delà duquel la plupart des études ne voient plus de gain
    if (p.protLevel === 'modere' && w) prot = Math.round(w * 1.6 / 5) * 5;
    let targetW = null, toLose = null, weeks = null, toGain = null;
    if (goal === 'masse') {
      const h = p.height / 100;
      targetW = p.targetW || (w && h ? Math.max(w + 3, 22 * h * h) : null);
      toGain = targetW && w ? targetW - w : null;
      weeks = toGain > 0 ? Math.log(targetW / w) / Math.log(1 + (p.gainRate || 0.0025)) : null;
    } else if (goal === 'seche') {
      targetW = lbm && p.targetBf ? lbm / (1 - p.targetBf / 100) : null;
      toLose = targetW && w ? w - targetW : null;
      weeks = toLose > 0 ? Math.log(targetW / w) / Math.log(1 - effRate(p, w, lbm)) : null;
    }
    const K = ov.kcal || kcal, P = ov.prot || prot;
    // Minimum de protéines : 85 % de la cible, ou ~1,45 g/kg de poids si c'est moins. Au-dessus, la journée est validée.
    const Pmin = P ? Math.round(Math.min(P * 0.85, w ? w * 1.45 : Infinity) / 5) * 5 : null;
    return { Pmin: Pmin || Math.round((P || 130) * 0.85), goal, bmrSrc: lbm ? 'bf' : 'std', w, bf, lbm, bmr, tdee, deficit, targetW, toLose, toGain, weeks, kcalAuto: kcal, protAuto: prot, kcal: K, prot: P, K: K || 2000, P: P || 130, hasTargets: !!K };
  }

  // ---------- Mesure hebdomadaire + estimation quotidienne ----------
  const sortedM = () => [...S.measures].sort((a, b) => a.d.localeCompare(b.d));
  const lastMeasure = () => { const a = sortedM(); return a[a.length - 1] || null; };
  const daysBetween = (a, b) => Math.round((parseKey(b) - parseKey(a)) / 864e5);
  const nextMeasureDay = () => { const L = lastMeasure(); return L ? addDays(L.d, 7) : todayKey(); };
  const measureDue = () => nextMeasureDay() <= todayKey();
  // une mesure par semaine : pas d'autre mesure à moins de 7 jours de celle-ci
  const canMeasureOn = k => k <= todayKey() && !S.measures.some(m => m.d !== k && Math.abs(daysBetween(m.d, k)) < 7);
  const NEEDS = () => GOAL() === 'seche' ? ['w', 'waist', 'neck', ...(S.profile.sex === 'f' ? ['hip'] : [])] : ['w'];
  const bfAt = d => bfInfo(d)?.v ?? null;
  // Bilan énergétique entre une mesure et une date : ce que tu as mangé − ce que tu as dépensé
  function energyBetween(from, to, C) {
    let D = 0, n = 0, skipped = 0, intake = 0, burnSum = 0, planD = 0, target = 0;
    for (let k = from; k < to; k = addDays(k, 1)) {
      const t = totals(k), dc = dayC(k, C);
      if (!t.n || incomplete(t, dc.K)) { skipped++; continue; }
      const burn = dc.act ? dc.act.base + dc.act.counted : C.tdee;
      D += t.kcal - burn; planD += dc.K - burn; target += dc.K; intake += t.kcal; burnSum += burn; n++;
    }
    return { D, n, skipped, intake, burnSum, planD, target };
  }
  const fatShare = (goal, D) => D < 0 ? 1 : goal === 'masse' ? 0.5 : 0.75;
  function estimate(C) {
    const L = lastMeasure(); if (!L || L.w == null || !C.tdee) return null;
    const today = todayKey(), el = daysBetween(L.d, today), goal = C.goal;
    const e = energyBetween(L.d, today, C);
    const dW = e.D < 0 ? e.D / 7700 : e.D / 7000, dF = dW * fatShare(goal, e.D);
    const exp = goal === 'maintien' ? 0 : e.planD / (e.planD < 0 ? 7700 : 7000);
    const bf0 = bfAt(L.d), fm0 = bf0 != null ? L.w * bf0 / 100 : null;
    const w = L.w + dW, fm = fm0 != null ? fm0 + dF : null, bf = fm != null ? fm / w * 100 : null;
    let st = null;
    if (e.n) {
      if (goal === 'seche') { const r = exp < 0 ? dW / exp : dW <= 0 ? 1 : 0; st = r >= 0.6 && r <= 2.2 ? 'ok' : r >= 0.3 ? 'near' : 'bad'; }
      else if (goal === 'masse') { const r = exp > 0 ? dW / exp : 0; st = r >= 0.5 && r <= 1.8 ? 'ok' : r >= 0.3 && r <= 2.2 ? 'near' : 'bad'; }
      else { const wk = Math.abs(dW) / Math.max(e.n, 1) * 7; st = wk <= 0.25 ? 'ok' : wk <= 0.5 ? 'near' : 'bad'; }
    }
    return { L, el, ...e, dW, dF, exp, w, bf, bf0, fm, st, next: nextMeasureDay() };
  }
  const ST_TXT = { ok: ['✓', 'dans les temps'], near: ['≈', 'un peu à côté'], bad: ['✗', 'pas dans le rythme'] };
  // L'objectif de la semaine : forme de ticket, couleur pleine du thème. Rien d'autre dans l'appli n'a cette tête-là
  function missionCard() {
    const first = !S.measures.length, late = first ? 0 : daysBetween(nextMeasureDay(), todayKey());
    return `<button class="ticket" data-act="measure" data-arg="${todayKey()}"><span class="tkb"><span class="kick">${first ? 'Premier objectif' : 'Objectif de la semaine'}</span><b>${first ? 'Fais ta mesure de départ' : 'C’est le jour de ta mesure'}</b><span>${late > 0 ? `Elle t’attend depuis ${late} jour${late > 1 ? 's' : ''}` : 'Le matin à jeun, 1 minute'}</span></span><span class="stub">${ico('ruler', 28)}<em>Go</em></span></button>`;
  }
  function estimateHtml(C) {
    const E = estimate(C);
    if (measureDue()) return missionCard();
    if (!E) return '';
    const left = daysBetween(todayKey(), E.next), g = C.goal;
    const fat = Math.abs(E.dF) >= 0.05 ? `${E.dF < 0 ? '−' : '+'}${fmt(Math.abs(E.dF), 1)} kg de gras` : 'gras stable';
    const expTxt = g === 'maintien' ? 'objectif : stable' : `prévu ${E.exp < 0 ? '−' : '+'}${fmt(Math.abs(E.exp), 1)} kg`;
    return `<div class="card estcard ${E.st || ''}">
      <div class="row"><b>Estimation du jour</b><span class="muted">mesure dans ${left} j</span></div>
      ${E.n ? `<div class="estmain"><div><strong>${E.bf != null ? fmt(E.bf, 1) + ' %' : fmt(E.w, 1) + ' kg'}</strong><span>${E.bf != null ? `de gras · ~${fmt(E.w, 1)} kg` : 'poids estimé'}</span></div>
        <div><strong class="${E.st === 'ok' ? 'green' : E.st === 'bad' ? 'red' : 'orange'}">${ST_TXT[E.st][0]} ${E.dW < 0 ? '−' : '+'}${fmt(Math.abs(E.dW), 1)} kg</strong><span>${g === 'masse' ? `dont ${fat}` : fat} · ${expTxt}</span></div></div>
        ${`<p class="hint" style="margin:0">Depuis ta mesure du ${esc(shortDate(E.L.d))} : ${E.n} jour${E.n > 1 ? 's' : ''} comptés${E.skipped ? `, ${E.skipped} sans journal ou incomplet${E.skipped > 1 ? 's' : ''} (pas compté${E.skipped > 1 ? 's' : ''})` : ''}. ${ST_TXT[E.st][1][0].toUpperCase() + ST_TXT[E.st][1].slice(1)} d’après ce que tu as mangé. C’est une estimation : la vraie réponse, c’est la mesure.</p>`}`
      : `<p class="soft" style="margin:0">Remplis ton journal : chaque journée complète affine l’estimation jusqu’à ta prochaine mesure (dans ${left} j).</p>`}
    </div>`;
  }
  // Cible qu'on aurait avec un ajustement (en respectant le minimum conseillé, ou les calories fixées à la main)
  function targetWith(adj) {
    if (S.override.kcal) return S.override.kcal + adj;
    const old = S.tdeeAdj; S.tdeeAdj = (old || 0) + adj;
    const K = compute().K; S.tdeeAdj = old; return K;
  }
  // Bilan de la semaine : comparaison avec la mesure précédente, réel vs estimé, conseil
  function weeklyBilan(prev, cur, K0) { // K0 : la cible de cette semaine-là, si elle a été changée depuis
    const C = compute(), g = C.goal, days = daysBetween(prev.d, cur.d), e = energyBetween(prev.d, cur.d, C);
    const bfA = bfAt(prev.d), bfB = bfAt(cur.d), La = latest(prev.d), Lb = latest(cur.d);
    const dW = cur.w != null && La.w != null ? cur.w - La.w : null;
    const fmA = bfA != null && La.w ? La.w * bfA / 100 : null, fmB = bfB != null && Lb.w ? Lb.w * bfB / 100 : null;
    const pred = e.D < 0 ? e.D / 7700 : e.D / 7000;
    const wkRate = dW != null && La.w ? dW / La.w / days * 7 : null; // part du poids par semaine
    let realTdee = null, adj = 0, verdict = 'ok', msg = '', tips = [];
    if (dW != null && e.n >= 4) realTdee = e.intake / e.n - dW * (dW < 0 ? 7700 : 7000) / days;
    const model = e.n ? e.burnSum / e.n : C.tdee;
    if (g === 'seche') {
      const want = paceOf(C) || 0.005;
      if (wkRate == null) verdict = 'na';
      else if (-wkRate > Math.max(want * 1.6, 0.01)) { verdict = 'fast'; msg = 'Tu perds trop vite : risque de perdre du muscle et d’être à plat.'; adj = 150; }
      else if (-wkRate < want * 0.5) { verdict = 'slow'; msg = 'Ça avance moins vite que prévu.'; adj = -150; }
      else msg = 'Rythme bon : continue comme ça.';
      if (fmA != null && fmB != null && La.w && Lb.w) { const dL = (Lb.w - fmB) - (La.w - fmA); if (dL < -0.5 * days / 7) tips.push('Ta masse maigre baisse : vise ta cible de protéines tous les jours et garde des séances lourdes.'); }
      if (dW != null && Math.abs(dW) < 0.2 && Lb.waist != null && La.waist != null && Lb.waist - La.waist <= -0.5) tips.push('Poids stable mais tour de taille en baisse : tu perds du gras et gagnes du muscle, c’est très bien.');
    } else if (g === 'masse') {
      const want = S.profile.gainRate || 0.0025;
      if (wkRate == null) verdict = 'na';
      else if (wkRate > Math.max(want * 1.8, 0.0075)) { verdict = 'fast'; msg = 'Tu prends trop vite : une bonne partie risque d’être du gras.'; adj = -150; }
      else if (wkRate < want * 0.4) { verdict = 'slow'; msg = 'Tu ne prends presque pas : il faut manger un peu plus.'; adj = 150; }
      else msg = 'Rythme bon : continue comme ça.';
      if (Lb.waist != null && La.waist != null && Lb.waist - La.waist >= 1) tips.push('Ton tour de taille monte vite : ralentis un peu le surplus.');
    } else {
      if (dW == null) verdict = 'na';
      else if (Math.abs(dW / days * 7) > 0.5) { verdict = dW > 0 ? 'fast' : 'slow'; msg = dW > 0 ? 'Tu prends du poids : on réduit un peu.' : 'Tu perds du poids : on remonte un peu.'; adj = dW > 0 ? -100 : 100; }
      else msg = 'Poids stable : parfait pour un maintien.';
    }
    if (adj) {
      // d'abord : est-ce que la cible a été suivie ? Sinon c'est l'assiette qu'il faut ajuster, pas la cible
      const avg = e.n >= 4 ? e.intake / e.n : null, tgt = e.n ? e.target / e.n + (K0 ? K0 - C.K : 0) : null, off = avg != null ? kcalLevel(avg, tgt) : null;
      if (off && off.dir && off.dir === -Math.sign(adj)) {
        tips.push(`Tu as mangé ${fmt(avg)} kcal par jour en moyenne pour ${fmt(tgt)} visées. Suis d’abord ta cible une semaine : pas besoin de la changer.`); adj = 0;
      } else if (realTdee != null) {
        // assez de journées : la vraie dépense affine la correction, toujours dans le sens du bilan et par petits pas (une semaine reste bruitée)
        const d = Math.round((realTdee - C.deficit - C.K) / 50) * 50;
        // 1re semaine à côté : 150 kcal maximum (l'eau fait varier le poids) ; si la semaine d'avant disait déjà pareil, jusqu'à 250
        const again = (S.bilans || []).filter(b => b.d < cur.d).slice(-1)[0]?.verdict === verdict;
        adj = Math.sign(adj) * clamp(Math.sign(d) === Math.sign(adj) ? Math.abs(d) : 50, 50, again ? 250 : 150);
        if (!again) tips.push('C’est la première semaine à côté : l’eau et le sel peuvent fausser une pesée. Tu peux aussi garder ta cible et voir la semaine prochaine.');
      }
      if (adj && targetWith(adj) === C.K) { adj = 0; tips.push('Ta cible est déjà au minimum conseillé : ne mange pas moins, bouge plus (2 000 pas de plus par jour, ou une séance).'); }
    }
    if (g === 'seche') { const F = strength(); if (F?.lvl < 0) tips.push(`Ta force baisse (${sgn(F.pct, 1)} % à la muscu) : protéines tous les jours, et ne descends pas plus bas en calories.`); else if (F) tips.push(`À la muscu ta force tient (${sgn(F.pct, 1)} %) : c’est surtout du gras que tu perds.`); }
    const sA = bfInfo(prev.d)?.src, sB = bfInfo(cur.d)?.src;
    if (sA && sB && sA !== sB) tips.push('Méthode de % de gras différente de la semaine d’avant (saisi / tour de taille et cou) : l’écart de % n’est pas vraiment comparable. Garde la même méthode chaque semaine.');
    if (e.n < 4) tips.push(`Seulement ${e.n} jour${e.n > 1 ? 's' : ''} de journal sur ${days} : l’estimation est peu fiable. Note tout pour un bilan précis.`);
    return { d: cur.d, prev: prev.d, days, dW, wkRate, bfA, bfB, fmA, fmB, waistA: La.waist, waistB: cur.waist ?? null, waistEstA: !!prev.waistEst, waistEstB: !!cur.waistEst, wA: La.w, wB: Lb.w, pred, n: e.n, realTdee, model, verdict, msg, tips, adj, K: C.K, newK: adj ? targetWith(adj) : C.K, applied: null };
  }
  // Recalcule le bilan d'une mesure (après correction) en gardant la décision déjà prise
  function refreshBilan(d) {
    const a = sortedM(), i = a.findIndex(x => x.d === d), old = (S.bilans || []).find(b => b.d === d);
    S.bilans = (S.bilans || []).filter(b => b.d !== d);
    if (i < 1) return null;
    const b = weeklyBilan(a[i - 1], a[i], old?.applied ? old.K : null);
    if (old && old.applied != null) Object.assign(b, { applied: old.applied, adj: old.adj, K: old.K, newK: old.newK });
    S.bilans.push(b); S.bilans.sort((x, y) => x.d.localeCompare(y.d));
    return b;
  }
  const nearPhoto = d => { for (const o of [0, -1, 1, -2, 2]) { const k = addDays(d, o); if ((S.photos[k] || {}).front || (S.photos[k] || {}).side) return k; } return null; };
  function openBilan(b) {
    const row = (l, a, c, u, dec = 1, good) => { if (a == null && c == null) return ''; const R = v => v == null ? v : Math.round(v * 10 ** dec) / 10 ** dec; a = R(a); c = R(c); const d = a != null && c != null ? R(c - a) : null;
      return `<div class="bvrow"><span>${l}</span><span>${a != null ? fmt(a, dec) : '–'}</span><span>${c != null ? fmt(c, dec) : '–'}</span><span class="${d == null ? '' : (good === 'down' ? d < 0 : good === 'up' ? d > 0 : Math.abs(d) < 0.3) ? 'green' : 'orange'}">${d != null ? (d > 0 ? '+' : d < 0 ? '−' : '') + fmt(Math.abs(d), dec) + ' ' + u : ''}</span></div>`; };
    const g = GOAL(), lbA = b.fmA != null ? b.wA - b.fmA : null, lbB = b.fmB != null ? b.wB - b.fmB : null;
    const pa = nearPhoto(b.prev), pb = nearPhoto(b.d), nK = b.newK ?? b.K + b.adj;
    openSheet(`<h3>Bilan de la semaine</h3>
      <p class="soft" style="margin:0">Du ${esc(shortDate(b.prev))} au ${esc(shortDate(b.d))} · ${b.days} jours</p>
      <div class="bvtable"><div class="bvrow bvhead"><span></span><span>Avant</span><span>Après</span><span>Écart</span></div>
        ${row('Poids', b.wA, b.wB, 'kg', 1, g === 'masse' ? 'up' : g === 'seche' ? 'down' : null)}
        ${row(b.waistEstA || b.waistEstB ? 'Tour de taille ≈' : 'Tour de taille', b.waistA, b.waistB, 'cm', 1, g === 'masse' ? null : 'down')}
        ${row('% de gras', b.bfA, b.bfB, 'pts', 1, g === 'masse' ? null : 'down')}
        ${row('Masse grasse', b.fmA, b.fmB, 'kg', 1, 'down')}
        ${row('Masse maigre', lbA, lbB, 'kg', 1, 'up')}</div>
      ${pa && pb && pa !== pb ? `<button class="btn" data-bvphoto="${pa}|${pb}">${ico('cam')}Comparer les photos</button>` : ''}
      ${b.dW != null ? `<p class="soft" style="margin:0">Estimé d’après ton journal : <b>${b.pred < 0 ? '−' : '+'}${fmt(Math.abs(b.pred), 1)} kg</b> · réel : <b>${b.dW < 0 ? '−' : '+'}${fmt(Math.abs(b.dW), 1)} kg</b>${b.realTdee ? `<br>Ta dépense réelle semble être <b>~${fmt(Math.round(b.realTdee / 10) * 10)} kcal/jour</b> (l’appli comptait ~${fmt(Math.round(b.model / 10) * 10)}).` : ''}</p>` : ''}
      <div class="verdict ${b.verdict === 'ok' ? 'ok' : b.verdict === 'na' ? 'near' : 'bad'}"><b>${b.verdict === 'na' ? 'Pas assez de mesures' : b.msg}</b>${b.adj ? `<span>Conseil : ta cible passe de ${fmt(b.K)} à <b>${fmt(nK)} kcal</b> (${sgn(nK - b.K)}).</span>` : ''}</div>
      ${b.tips.map(t => `<p class="hint withico" style="margin:0">${ico('bulb', 15)}<span>${esc(t)}</span></p>`).join('')}
      ${b.adj && b.applied == null ? `<div class="grid2"><button class="btn" data-bv="keep">Garder ${fmt(b.K)}</button><button class="btn primary" data-bv="apply">Appliquer ${fmt(nK)}</button></div>`
        : b.applied != null ? `<p class="hint" style="margin:0">${b.applied ? 'Changement appliqué.' : 'Tu as gardé ta cible.'}</p><button class="btn primary" data-close>OK</button>` : '<button class="btn primary" data-close>OK</button>'}`);
    $('#sheet').classList.add('tall');
    $('#sheetBody').onclick = e => {
      const ph = e.target.closest('[data-bvphoto]'); if (ph) { const [a, c] = ph.dataset.bvphoto.split('|'); return openCompare('front', a, c); }
      const x = e.target.closest('[data-bv]'); if (!x) return;
      const stored = (S.bilans || []).find(y => y.d === b.d);
      if (x.dataset.bv === 'apply') { if (S.override.kcal) S.override.kcal += b.adj; else S.tdeeAdj = (S.tdeeAdj || 0) + b.adj; if (stored) stored.applied = true; toast(`Nouvelle cible : ${fmt(compute().K)} kcal`); }
      else { if (stored) stored.applied = false; toast('Cible gardée'); }
      save(); closeSheet(); render();
    };
  }
  function bilansHtml() {
    const bs = (S.bilans || []).slice().reverse();
    if (!bs.length) return '';
    return `<div class="sec"><h2>Bilans de la semaine</h2></div><ul class="list">${bs.slice(0, 12).map(b => `<li><button class="item" data-act="bilan" data-arg="${b.d}"><div class="info"><div class="name">Semaine du ${esc(shortDate(b.prev))}</div>
      <div class="sub">${b.dW != null ? `${b.dW < 0 ? '−' : '+'}${fmt(Math.abs(b.dW), 1)} kg` : ''}${b.bfA != null && b.bfB != null ? ` · ${fmt(b.bfA, 1)} → ${fmt(b.bfB, 1)} %` : ''}</div></div>
      <span class="val ${b.verdict === 'ok' ? 'green' : b.verdict === 'na' ? '' : 'orange'}">${b.verdict === 'ok' ? '✓ bon rythme' : b.verdict === 'fast' ? 'trop vite' : b.verdict === 'slow' ? 'trop lent' : '—'}</span></button></li>`).join('')}</ul>`;
  }
  // Ancienne façon (une mesure par jour) : on garde une mesure par semaine, la plus récente, complétée par les autres valeurs de la semaine
  function migrateWeekly() {
    if (S.weeklyMigrated) return; S.weeklyMigrated = true;
    const a = sortedM(); if (a.length < 2) return;
    const keep = []; let cur = null;
    for (let i = a.length - 1; i >= 0; i--) {
      const m = a[i];
      if (!cur || daysBetween(m.d, cur.d) >= 7) { cur = { ...m }; keep.push(cur); }
      else for (const k of ['w', 'waist', 'neck', 'hip']) if (cur[k] == null && m[k] != null) cur[k] = m[k];
    }
    if (keep.length !== a.length) { S.measuresOld = a; S.measures = keep.reverse(); }
  }

  // ---------- Bilan corporel (IMC + % de gras) et objectif ----------
  const GOAL = () => S.profile.goal || 'seche';
  const GOALS = { seche: 'Sèche', maintien: 'Maintien', masse: 'Prise de masse' };
  const GOAL_FOR = { seche: 'ta sèche', maintien: 'ton maintien', masse: 'ta prise de masse' };
  function bilan(C, p) {
    p = p || S.profile;
    const w = C.w, h = p.height ? p.height / 100 : null;
    if (!w || !h) return null;
    const imc = w / (h * h);
    const imcC = imc < 16.5 ? ['bad', 'Maigreur sévère'] : imc < 18.5 ? ['warn', 'Maigreur'] : imc < 25 ? ['good', 'Corpulence normale']
      : imc < 30 ? ['warn', 'Surpoids (enrobé)'] : imc < 35 ? ['bad', 'Obésité modérée'] : imc < 40 ? ['bad', 'Obésité sévère'] : ['bad', 'Obésité morbide'];
    const f = p.sex === 'f', bf = C.bf;
    const bfC = bf == null ? null : bf < (f ? 14 : 6) ? ['warn', 'Très sec (minimum vital)'] : bf < (f ? 21 : 14) ? ['good', 'Athlétique']
      : bf < (f ? 25 : 18) ? ['good', 'En forme'] : bf < (f ? 32 : 25) ? ['warn', 'Moyen'] : ['bad', 'Élevé'];
    const lowBf = bf != null && bf < (f ? 25 : 18), highBf = bf != null && bf >= (f ? 32 : 25);
    const notes = [];
    if (imc >= 25 && lowBf) notes.push('Ton IMC dit surpoids mais ton % de gras est bas : c’est du muscle, pas du gras. Fie-toi au % de gras.');
    if (imc < 25 && highBf) notes.push('IMC normal mais % de gras élevé : peu de muscle pour ton poids. La muscu + une petite sèche t’aideront plus que perdre du poids.');
    const reco = imc < 18.5 ? 'masse' : (highBf || (bf == null && imc >= 25)) ? 'seche' : bf != null && bf < (f ? 18 : 10) ? 'masse' : 'maintien';
    const goal = p.goal || 'seche', warn = [];
    if (goal === 'seche' && imc < 18.5) warn.push('Tu es déjà en maigreur : une sèche n’est pas conseillée. Passe en maintien ou en prise de masse.');
    else if (goal === 'seche' && bf != null && bf < (f ? 16 : 8)) warn.push('Ton % de gras est déjà très bas : sécher plus devient risqué (fatigue, hormones). Vise le maintien.');
    if (goal === 'masse' && (imc >= 30 || (bf != null && bf >= (f ? 32 : 25)))) warn.push('Ton % de gras ou ton IMC est déjà élevé : une prise de masse ajouterait surtout du gras. Commence par une sèche.');
    else if (goal === 'masse' && ((bf != null && bf >= (f ? 30 : 20)) || (bf == null && imc >= 27))) warn.push(`Tu dépasses ${f ? '30' : '20'} % de gras${bf == null ? ' (estimé par l’IMC)' : ''} : la prise de masse commence à faire trop de gras. Fais une petite sèche de 4–6 semaines puis reprends.`);
    return { imc, imcC, bf, bfC, normal: [18.5 * h * h, 24.9 * h * h], notes, reco, warn };
  }
  function bilanHtml(C, p) {
    const b = bilan(C, p); if (!b) return '';
    const tone = { good: 'green', warn: 'orange', bad: 'red' };
    return `<div class="card bilan"><div class="row"><h3>Ton bilan</h3><span class="muted">poids ${fmt(C.w, 1)} kg</span></div>
      <div class="grid2">
        <div class="stat"><b class="${tone[b.imcC[0]]}">${fmt(b.imc, 1)}</b><span>IMC · ${b.imcC[1]}</span></div>
        <div class="stat"><b class="${b.bfC ? tone[b.bfC[0]] : ''}">${b.bf != null ? fmt(b.bf, 1) + ' %' : '–'}</b><span>${b.bfC ? '% de gras · ' + b.bfC[1] : ((p || S.profile).goal || 'seche') === 'seche' ? 'mesure taille + cou (Progrès › Mesures) pour le % de gras' : '% de gras : optionnel'}</span></div>
      </div>
      ${b.warn.map(n => `<p class="warnline">${n}</p>`).join('')}
      <details class="how"><summary>Qu’est-ce que ça veut dire ?</summary><p class="hint">Poids « normal » pour ta taille : ${fmt(b.normal[0], 0)} à ${fmt(b.normal[1], 0)} kg (IMC 18,5–25). L’IMC ne voit pas la différence entre muscle et gras.</p>
      ${b.notes.map(n => `<p class="soft">${n}</p>`).join('')}
      <p class="soft">Objectif conseillé : <b>${GOALS[b.reco]}</b>${b.reco === 'maintien' ? ' (ou prise de masse si tu veux plus de muscle)' : ''}${b.reco === ((p || S.profile).goal || 'seche') ? ' ✓' : ''}</p></details></div>`;
  }

  // ---------- Activité du jour (sport + pas) ----------
  const SPORT_FAM = [['salle', 'Salle'], ['cardio', 'Cardio et dehors'], ['balle', 'Ballon et raquette'], ['combat', 'Combat'], ['eau', 'Eau et neige'], ['doux', 'Doux']];
  const SPORTS = { // dépense (MET), nom, famille
    muscu: [5, 'Musculation', 'salle'], crossfit: [8, 'CrossFit', 'salle'], hiit: [8, 'HIIT / circuit', 'salle'], street: [6, 'Street workout', 'salle'], tapis: [9, 'Tapis de course', 'salle'], veloapp: [7, 'Vélo d’appartement', 'salle'], rameur: [7, 'Rameur', 'salle'], elliptique: [5, 'Elliptique', 'salle'], escalier: [9, 'Stepper / escaliers', 'salle'], corde: [11, 'Corde à sauter', 'salle'],
    course: [9.8, 'Course à pied', 'cardio'], trail: [10, 'Trail', 'cardio'], velo: [7.5, 'Vélo', 'cardio'], vtt: [8.5, 'VTT', 'cardio'], rando: [6, 'Randonnée', 'cardio'], marche: [4.3, 'Marche rapide', 'cardio'], escalade: [7, 'Escalade', 'cardio'], roller: [7, 'Roller', 'cardio'], skate: [5, 'Skate', 'cardio'], equitation: [5.5, 'Équitation', 'cardio'],
    foot: [7, 'Foot', 'balle'], futsal: [8, 'Foot en salle', 'balle'], basket: [7, 'Basket', 'balle'], hand: [8, 'Handball', 'balle'], rugby: [8.3, 'Rugby', 'balle'], volley: [4, 'Volley', 'balle'], tennis: [7.3, 'Tennis', 'balle'], padel: [6.5, 'Padel', 'balle'], badminton: [5.5, 'Badminton', 'balle'], pingpong: [4, 'Ping-pong', 'balle'], squash: [7.3, 'Squash', 'balle'], golf: [4.8, 'Golf', 'balle'],
    boxe: [9, 'Boxe', 'combat'], mma: [9, 'MMA / lutte', 'combat'], judo: [8.5, 'Judo / jiu-jitsu', 'combat'], karate: [8.5, 'Karaté / taekwondo', 'combat'],
    natation: [7, 'Natation', 'eau'], aquagym: [5.3, 'Aquagym', 'eau'], kayak: [5, 'Kayak / paddle', 'eau'], surf: [4, 'Surf', 'eau'], ski: [6, 'Ski', 'eau'], snow: [5.5, 'Snowboard', 'eau'], patin: [7, 'Patin à glace', 'eau'],
    yoga: [2.5, 'Yoga / mobilité', 'doux'], pilates: [3, 'Pilates', 'doux'], etire: [2.3, 'Étirements', 'doux'], danse: [6, 'Danse', 'doux'], maison: [3.5, 'Ménage / jardinage', 'doux'], autre: [5, 'Autre sport', 'doux']
  };
  const sportName = x => x.name || (SPORTS[x.type] || SPORTS.autre)[1];
  const INTENS = { leger: [0.75, 'Léger'], modere: [1, 'Modéré'], intense: [1.25, 'Intense'] };
  const SPORT_SHARE = 0.75;   // on ne compte que 75 % du sport (les estimations sont souvent trop hautes)
  const BASE_STEPS = 2500;    // pas déjà inclus dans la dépense de base (vie quotidienne)
  const sessionKcal = (x, w) => Math.max(0, ((SPORTS[x.type] || SPORTS.autre)[0] - 1) * w * ((x.min || 0) / 60) * (INTENS[x.int] || Object.values(INTENS)[1] || [1])[0]);
  function activityKcal(k, w) {
    const a = S.activity[k] || {};
    const steps = a.steps > 0 ? Math.max(0, a.steps - BASE_STEPS) * 0.00057 * w : 0;
    const inSteps = x => a.steps > 0 ? Math.min(steps, Math.min(a.steps, ({ marche: 110, rando: 100, course: 160, trail: 150, tapis: 150 }[x.type] || 0) * (x.min || 0)) * 0.00057 * w) : 0;
    const sess = (a.sessions || []).reduce((s, x) => s + Math.max(0, sessionKcal(x, w) - inSteps(x)), 0);
    return { steps, sess, counted: (steps + sess) * SPORT_SHARE };
  }
  const hasActivity = k => { const a = S.activity[k]; return !!a && (a.none || a.steps != null || (a.sessions || []).length > 0); };
  // Cible du jour : si l'activité du jour est renseignée, elle remplace le niveau d'activité du profil
  function dayC(k, C) {
    if (C.dayK === k) return C;
    C = C.root || C; // la cible ajustée d'un jour ne doit jamais servir de base à un autre jour
    if (!hasActivity(k) || S.override.kcal || !C.bmr || !C.w) return { ...C, root: C, dayK: k, act: null };
    const ak = activityKcal(k, C.w), a = S.activity[k], low = C.bmr * 1.2 + (S.tdeeAdj || 0), base = a.auto && !a.none ? Math.max(low, C.tdee - ak.counted) : low;
    const floor = Math.max(C.bmr, S.profile.sex === 'f' ? 1200 : 1500);
    const K = Math.round(Math.max(base + ak.counted - C.deficit, floor) / 10) * 10;
    return { ...C, root: C, K, kcal: K, dayK: k, act: { base, ...ak, over: Math.max(0, Math.round((low + ak.counted - C.tdee) / 10) * 10), deficit: C.deficit, floor: K > Math.round((base + ak.counted - C.deficit) / 10) * 10 } };
  }

  // ---------- Statistiques par jour / semaine ----------
  const entries = k => S.log[k] || [];
  for (const l of Object.values(S.log)) for (const e of l) if (e.carbs == null && e.key?.startsWith('rec:') && RBY[e.key.slice(4)]) { const r = RBY[e.key.slice(4)]; e.carbs = r1(r.carbs * (e.f || 1)); e.fat = r1(r.fat * (e.f || 1)); }
  function totals(k) {
    const es = entries(k);
    return { n: es.length, kcal: es.reduce((s, e) => s + e.kcal, 0), prot: es.reduce((s, e) => s + e.prot, 0), carbs: es.reduce((s, e) => s + (e.carbs || 0), 0), fat: es.reduce((s, e) => s + (e.fat || 0), 0), withMacros: es.filter(e => e.carbs != null).length, es };
  }
  // Glucides pour 100 g : étiquette si connue, sinon déduits des calories (kcal − 4×prot − 9×lipides − 2×fibres) / 4
  function carbsOf(f) {
    const n = f.nut || {};
    if (n.carbs != null) return { v: n.carbs, est: false };
    if (f.kcal == null || n.fat == null) return null;
    if (f.generic && ['viande', 'poisson', 'oeufs'].includes(f.cat)) return { v: 0, est: false };
    if (f.liquid && /\b(vin|biere|cidre|champagne|porto|whisky|rhum|vodka|gin|pastis|liqueur|cocktail|kir|sangria|punch|cognac|armagnac|tequila|eau de vie|panache)\b/.test(norm(f.name || ''))) return null; // leurs calories viennent surtout de l'alcool
    return { v: Math.max(0, Math.round((f.kcal - 4 * (f.prot || 0) - 9 * n.fat - 2 * (n.fiber || 0)) / 4 * 10) / 10), est: true };
  }
  // ---------- Marges : une journée n'a pas besoin de tomber pile sur la cible ----------
  // En sèche : « ok » à 100 kcal près, au-dessus comme en dessous (choix de Kaio). « Un peu à côté » ensuite, « loin » quand il reste moins d'un quart
  // du déficit, ou à −30 % sous la cible. Si le déficit est tout petit, la marge du dessus n'en prend jamais plus de la moitié.
  // En prise de masse, pareil de l'autre côté : il doit rester au moins la moitié du surplus. En maintien : ±10 à 15 %.
  const gapDay = () => { const c = compute(); return c.tdee && c.hasTargets ? c.tdee - c.K : null; }; // déficit réel par jour (négatif = surplus)
  function kcalZone(K, goal = GOAL()) {
    const r = v => Math.round(v / 10) * 10, gap = goal === 'maintien' ? null : gapDay();
    let under = Math.max(K * .15, 200), over = Math.max(K * .10, 150), farU = Math.max(K * .3, under * 1.6), farO = Math.max(K * .25, over * 1.6);
    if (goal === 'seche') { const d = gap ?? K * .2; under = 100; over = clamp(d * .5, 50, 100); farO = Math.max(d * .75, over * 1.6); }
    else if (goal === 'masse') { const sp = gap != null ? -gap : K * .1; under = clamp(sp * .5, 80, K * .1); farU = Math.max(sp, under * 1.6); over = Math.max(K * .15, 200); farO = Math.max(K * .25, over * 1.6); }
    return { lo: r(K - under), hi: r(K + over), farLo: r(K - farU), farHi: r(K + farO) };
  }
  // Déficit estimé d'une journée : ce que tu as dépensé (avec l'activité notée) moins ce que tu as mangé. Négatif = surplus.
  const dayGap = (k, C, eaten) => { const c = dayC(k, C), burn = c.act ? c.act.base + c.act.counted : c.tdee; return burn ? Math.round((burn - eaten) / 10) * 10 : null; };
  const fatG = d => Math.round(d / 7.7 / 5) * 5; // 7 700 kcal ≈ 1 kg de gras
  const goalOk = (C, t) => t.n > 0 && !kcalLevel(t.kcal, C.K).lvl;
  function dayDefHtml(k, C, t) {
    if (C.goal !== 'seche' || !t.n || !C.hasTargets) return '';
    const open = dayOpen(k, t, C); if (!open && incomplete(t, C.K)) return '';
    const d = dayGap(k, C, open ? C.K : t.kcal); if (d == null) return '';
    return `<p class="daydef">${open ? `Si tu finis à ${fmt(C.K)} : <b>~${fmt(d)} kcal de déficit</b>` : d >= 50 ? `Déficit du jour : <b class="green">~${fmt(d)} kcal</b> · ≈ ${fmt(fatG(d))} g de gras` : d > -50 ? 'Pas de déficit aujourd’hui : tu es à l’équilibre' : `Pas de déficit aujourd’hui : <b>+${fmt(-d)} kcal</b>`}</p>`;
  }
  // 0 = dans la zone, 1 = un peu à côté, 2 = loin ; dir = −1 en dessous, +1 au-dessus
  function kcalLevel(kcal, K, goal) {
    const z = kcalZone(K, goal), dir = kcal > z.hi ? 1 : kcal < z.lo ? -1 : 0;
    return { z, dir, lvl: !dir ? 0 : kcal > z.farHi || kcal < z.farLo ? 2 : 1, diff: kcal - K };
  }
  const protLevel = (prot, C) => prot >= C.Pmin || prot >= C.P * .85 ? 0 : prot >= C.P * .65 ? 1 : 2;
  // Journal sans doute incomplet : trop peu pour être une vraie journée
  const incomplete = (t, K) => t.kcal < K * .5 || (t.kcal < K * .6 && t.n <= 2);
  // Journée en cours : on ne juge pas avant d'approcher de la cible, ou le soir si on est déjà dans la zone
  const dayOpen = (k, t, C) => k === todayKey() && t.kcal < C.K * .95 && !(new Date().getHours() >= 21 && t.kcal >= kcalZone(C.K).lo);
  function status(k, C) {
    C = dayC(k, C);
    const t = totals(k);
    if (!t.n || dayOpen(k, t, C)) return null;
    if (incomplete(t, C.K)) return 'orange';
    // Les deux bons = vert ; un des deux bon = orange au pire ; aucun des deux bon = le pire décide.
    const kLvl = kcalLevel(t.kcal, C.K).lvl, pLvl = protLevel(t.prot, C);
    const lvl = Math.min(kLvl, pLvl) === 0 ? Math.min(Math.max(kLvl, pLvl), 1) : Math.max(kLvl, pLvl);
    return ['green', 'orange', 'red'][lvl];
  }
  const STATUS_LABEL = { green: 'Calories et protéines OK', orange: 'Un peu à côté', red: 'Loin de la cible' };

  function dayComment(k, C) {
    C = dayC(k, C);
    const t = totals(k), out = [];
    const m = S.measures.find(x => x.d === k);
    if (!t.n) out.push(k === todayKey() ? 'Rien de noté pour l’instant aujourd’hui.' : 'Aucun repas noté ce jour-là. Sans journal, impossible de savoir si tu étais en déficit.');
    else if (dayOpen(k, t, C)) {
      const z = kcalZone(C.K);
      out.push(`<b>Journée en cours</b> : ${fmt(t.kcal)} kcal et ${fmt(t.prot)} g de protéines pour l’instant. ${t.kcal >= z.lo ? `Tu es déjà dans la zone (${fmt(z.lo)} à ${fmt(z.hi)} kcal) : tu peux t’arrêter là si tu n’as plus faim.` : `Vise entre <b>${fmt(z.lo)} et ${fmt(z.hi)} kcal</b>.`} ${t.prot >= C.Pmin ? 'Protéines : c’est bon.' : `Il manque <b>${fmt(C.Pmin - t.prot)} g</b> de protéines pour valider ta journée.`}`);
    } else {
      const { lvl, dir, z, diff } = kcalLevel(t.kcal, C.K), dg = dayGap(k, C, t.kcal), pct = diff / C.K, vs = `${fmt(t.kcal)} kcal pour ${fmt(C.K)}`;
      if (!lvl) {
        out.push((Math.abs(pct) <= 0.05 ? `<b>Pile dans la cible</b> : ${vs}. ` : diff < 0 ? `<b>Très correct</b> : ${vs}. ` : `<b>Dans la marge</b> : ${vs}. ${fmt(diff)} kcal de plus, ça ne change presque rien. `)
          + ({ seche: dg > 0 ? `Déficit du jour : environ <b>${fmt(dg)} kcal</b>, soit ≈ ${fmt(fatG(dg))} g de gras.` : 'Tu restes dans ta cible.', maintien: 'Parfait pour garder ton poids.', masse: 'C’est ce qu’il faut pour prendre du muscle sans trop de gras.' }[GOAL()]));
      } else if (dir > 0) {
        out.push(`<b>${lvl > 1 ? 'Bien au-dessus' : 'Un peu au-dessus'}</b> : ${vs} (la zone va jusqu’à ${fmt(z.hi)}). ` +
          (GOAL() === 'masse' ? (lvl > 1 ? 'Gros surplus : ce qui dépasse part surtout en gras, pas en muscle.' : 'Un peu de surplus en plus, rien de grave.')
            : C.deficit > 0 && dg != null && dg <= 0
            ? 'Ton déficit du jour est annulé, mais un écart isolé ne change rien sur la semaine : reprends normalement demain, sans compenser en mangeant trop peu.'
            : GOAL() === 'seche' && dg > 0 ? `Il restait environ ${fmt(dg)} kcal de déficit au lieu de ${fmt(dg + diff)} : une fois ça passe, tous les jours ça freine ta sèche.`
            : 'Tu restes proche de ta maintenance, l’impact est faible.'));
      } else if (incomplete(t, C.K)) {
        out.push(`Seulement <b>${fmt(t.kcal)} kcal</b> avec ${t.n} aliment${t.n > 1 ? 's' : ''} noté${t.n > 1 ? 's' : ''} : journal probablement incomplet (cette journée n’est pas comptée dans l’estimation). Si c’est vraiment tout ce que tu as mangé, c’est beaucoup trop peu.`);
      } else {
        out.push(`<b>${lvl > 1 ? 'Bien en dessous' : 'Un peu en dessous'}</b> : ${vs} (la zone commence à ${fmt(z.lo)}). ${GOAL() === 'seche' && dg > 0 ? `Déficit du jour : environ ${fmt(dg)} kcal. ` : ''}` +
          (GOAL() === 'masse' ? 'Pas assez pour ta prise de masse : ajoute une collation dense (avoine, banane, beurre de cacahuète, fromage blanc).'
            : lvl > 1 ? (GOAL() === 'maintien' ? 'Tu vas perdre du poids si ça se répète.' : 'Ponctuellement ça passe, mais répété ça fait fondre du muscle, fatigue et donne des fringales.')
            : 'Rien de grave, essaie juste de ne pas en faire une habitude.'));
      }
      const pl = protLevel(t.prot, C);
      if (t.prot >= C.P * .95) out.push(`<b>Protéines au top</b> : ${fmt(t.prot)} g pour ${fmt(C.P)} g. ${GOAL() === 'masse' ? 'C’est ce qui construit le muscle.' : GOAL() === 'seche' ? 'C’est ce qui protège tes muscles pendant la sèche.' : 'Tes muscles sont bien nourris.'}`);
      else if (!pl) out.push(`<b>Protéines OK</b> : ${fmt(t.prot)} g pour ${fmt(C.P)} g. Au-dessus de ${fmt(C.Pmin)} g, c’est validé.`);
      else if (pl === 1) out.push(C.Pmin - t.prot <= 8 ? `<b>Protéines presque bonnes</b> : ${fmt(t.prot)} g, à ${fmt(C.Pmin - t.prot)} g près.` : `Protéines un peu justes : ${fmt(t.prot)} g. Il manquait ${fmt(C.Pmin - t.prot)} g pour valider la journée, soit ${C.Pmin - t.prot > 15 ? 'un skyr ou trois œufs' : 'un yaourt grec ou deux œufs'}.`);
      else out.push(`<b>Protéines trop basses</b> : ${fmt(t.prot)} g pour ${fmt(C.P)} g. C’est la priorité pour ${GOAL() === 'masse' ? 'construire' : 'garder'} ton muscle : vise une source de protéines à chaque repas.`);
      const lim = t.es.filter(e => { const v = entryVerdict(e); return v && (v[0] === 'q1' || v[0] === 'q2'); });
      const top = t.es.filter(e => { const v = entryVerdict(e); return v && (v[0] === 'q5' || v[0] === 'q4'); });
      const dq = dayQuality(k);
      if (dq) out.push(`<b>Qualité de ce que tu as mangé : <span class="qtxt ${dq[0]}">${dq[1]}</span></b> (moyenne de tes aliments selon leurs calories).`);
      if (lim.length) out.push(`<b>À surveiller</b> : ${lim.slice(0, 3).map(e => esc(e.name)).join(', ')}${lim.length > 3 ? '…' : ''} (${fmt(lim.reduce((a, e) => a + e.kcal, 0))} kcal). ${GOAL() === 'masse' ? 'Plutôt sucré, gras ou transformé : garde-les en petite part et préfère des calories de qualité.' : 'Peu de protéines pour leurs calories : réduis les quantités ou remplace-les par une option plus protéinée.'}`);
      if (top.length && top.length >= t.n / 2) out.push(`Bons choix : ${top.slice(0, 3).map(e => esc(e.name)).join(', ')}${top.length > 3 ? '…' : ''}.`);
      if (t.n >= 2) {
        const big = [...t.es].sort((a, b) => b.kcal - a.kcal)[0];
        const share = big.kcal / Math.max(t.kcal, 1);
        if (share >= 0.4) out.push(`${esc(big.name)} pèse ${fmt(share * 100)} % de ta journée (${fmt(big.kcal)} kcal).${dir > 0 ? ' C’est là qu’il y a le plus à gagner.' : ''}`);
      }
    }
    if (m && (m.w != null || m.waist != null)) {
      const prev = latest(addDays(k, -1));
      const bits = [];
      if (m.w != null) bits.push(`${fmt(m.w, 1)} kg${prev.w != null ? ` (${sgn(m.w - prev.w, 1)} kg)` : ''}`);
      if (m.waist != null) bits.push(`tour de taille ${fmt(m.waist, 1)} cm${prev.waist != null ? ` (${sgn(m.waist - prev.waist, 1)} cm)` : ''}`);
      out.push(`Mesure : ${bits.join(', ')}. Le poids varie d'un jour à l'autre avec l'eau et le sel ; c'est la tendance sur plusieurs semaines qui compte.`);
    }
    return out;
  }

  function avgWeight(from, to) {
    const ms = S.measures.filter(m => m.w != null && m.d >= from && m.d <= to);
    return ms.length ? ms.reduce((s, m) => s + m.w, 0) / ms.length : null;
  }
  function windowStats(from, to, C) {
    let logged = 0, sk = 0, sp = 0, st = 0, green = 0, red = 0, redUp = 0, skipped = 0;
    for (let k = from; k <= to; k = addDays(k, 1)) {
      const t = totals(k), dc = dayC(k, C); if (!t.n) continue;
      if (incomplete(t, dc.K)) { skipped++; continue; } // une journée à moitié notée fausserait la moyenne
      logged++; sk += t.kcal; sp += t.prot; st += dc.K;
      const s = status(k, C); if (s === 'green') green++; if (s === 'red') red++;
      const kl = kcalLevel(t.kcal, dc.K); if (kl.lvl === 2 && kl.dir > 0) redUp++;
    }
    return { logged, avgK: logged ? sk / logged : null, avgP: logged ? sp / logged : null, avgT: logged ? st / logged : null, green, red, redUp, skipped };
  }
  // Rythme visé, en part du poids par semaine (tient compte de « en X semaines »)
  const paceOf = C => C.goal === 'masse' ? S.profile.gainRate || 0.0025 : C.goal === 'seche' ? effRate(S.profile, C.w, C.lbm) : 0;
  // Moyenne d'une semaine par rapport à la cible : mêmes marges que pour une journée
  function weekZone(st, C) {
    const KT = st.avgT ?? C.K, kl = kcalLevel(st.avgK, KT);
    return { KT, dk: st.avgK - KT, ...kl, protOk: protLevel(st.avgP, C) === 0 };
  }
  function weekRecap(mon, C) {
    C = C.root || C;
    const sun = addDays(mon, 6), yest = addDays(todayKey(), -1), today = todayKey();
    const to = sun < yest ? sun : yest; // la journée en cours ne compte pas encore
    const st = windowStats(mon, to, C);
    const wNow = avgWeight(mon, sun), wPrev = avgWeight(addDays(mon, -7), addDays(mon, -1));
    const dW = wNow != null && wPrev != null ? wNow - wPrev : null;
    const waistNow = latest(sun).waist, waistPrev = latest(addDays(mon, -1)).waist;
    const dWaist = waistNow != null && waistPrev != null && S.measures.some(m => m.d >= mon && m.d <= sun && m.waist != null) ? waistNow - waistPrev : null;
    const days = Math.max(Math.round((parseKey(to) - parseKey(mon)) / 864e5) + 1, 0);
    let wqs = 0, wqn = 0;
    for (let k = mon; k <= to; k = addDays(k, 1)) { const q = dayQuality(k); if (q) { wqs += QSCORE[q[0]]; wqn++; } }
    const wq = wqn ? QLABEL[Math.round(wqs / wqn)] : null;
    let v, text; const actions = [];
    const G = GOAL(), expected = C.w ? C.w * paceOf(C) : null;
    if (days === 0) {
      v = ['gray', 'En cours'];
      text = 'La semaine vient de commencer : le récap se remplit jour après jour et le bilan complet arrive dimanche soir.';
    } else if (st.logged < 3) {
      v = ['gray', 'Pas assez de données'];
      text = `${st.logged} jour${st.logged > 1 ? 's' : ''} noté${st.logged > 1 ? 's' : ''} sur ${days}. Difficile de tirer des conclusions.${st.skipped ? ` (${st.skipped} journée${st.skipped > 1 ? 's' : ''} incomplète${st.skipped > 1 ? 's' : ''}, pas comptée${st.skipped > 1 ? 's' : ''}.)` : ''}`;
      actions.push('Note tes repas au moins 5 jours sur 7, même approximativement.');
    } else {
      const { KT, dk, lvl, dir, protOk } = weekZone(st, C);
      if (dir > 0) v = [lvl > 1 ? 'red' : 'orange', G === 'masse' ? 'Surplus trop fort' : lvl > 1 ? 'Au-dessus de la cible' : 'Un peu au-dessus'];
      else if (dir < 0) v = [G === 'masse' && lvl > 1 ? 'red' : 'orange', G === 'seche' ? (lvl > 1 ? 'Déficit trop fort' : 'Un peu sous la cible') : G === 'masse' ? 'Sous la cible' : 'Trop peu mangé'];
      else if (!protOk) v = ['orange', 'Protéines à revoir'];
      else if (dW != null && (G === 'masse' ? dW < -0.2 : G === 'seche' ? dW > 0.3 : Math.abs(dW) > 0.6)) v = ['orange', dW > 0 ? 'Poids en hausse' : 'Poids en baisse'];
      else v = ['green', 'Bonne semaine'];
      text = `Moyenne ${fmt(st.avgK)} kcal pour ${fmt(KT)} visées et ${fmt(st.avgP)} g de protéines. ${st.green} jour${st.green > 1 ? 's' : ''} dans la cible sur ${st.logged} noté${st.logged > 1 ? 's' : ''}${st.skipped ? ` (+ ${st.skipped} incomplet${st.skipped > 1 ? 's' : ''}, pas compté${st.skipped > 1 ? 's' : ''})` : ''}.`;
      if (wq) text += ` Qualité des aliments : <span class="qtxt ${wq[0]}">${wq[1]}</span>.`;
      if (wq && QSCORE[wq[0]] <= 2) actions.push('Qualité des aliments faible : remplace les produits sucrés ou gras par des options riches en protéines (Repas › Aliments, tri par qualité).');
      if (dW != null) {
        text += ` Poids moyen ${sgn(dW, 1)} kg vs la semaine d'avant`;
        text += expected ? ` (rythme visé : ${G === 'masse' ? '+' : '−'}${fmt(expected, 1)} kg).` : '.';
      }
      if (dWaist != null) text += ` Tour de taille ${sgn(dWaist, 1)} cm.`;
      if (G === 'masse') {
        if (dir < 0) actions.push(`Monte vers ${fmt(KT)} kcal : ajoute une collation dense (avoine + lait, banane + beurre de cacahuète, fromage blanc + granola).`);
        if (dir > 0) actions.push('Surplus trop gros : le surplus en trop devient du gras. Reviens vers ta cible.');
        if (!protOk) actions.push(`Ajoute ~${fmt(C.P - st.avgP)} g de protéines par jour : skyr, œufs, poulet ou thon.`);
        if (dW != null && expected && dW > expected * 2.5) actions.push('Tu prends plus vite que prévu : retire 100–150 kcal pour limiter le gras.');
        if (dW != null && dW <= 0 && dk >= -KT * 0.05 && st.logged >= 5) actions.push('Poids stable malgré la cible respectée : ajoute 150 kcal par jour.');
        if (!actions.length) actions.push('Continue comme ça et progresse sur tes charges à la muscu. Prochaine mesure : ' + (measureDue() ? 'maintenant.' : longDay(nextMeasureDay()) + '.'));
      }
      if (G !== 'masse' && dir > 0) actions.push(`Reviens vers ${fmt(KT)} kcal : remplace un plat riche (fromage, huile, sauces) par une option protéinée et des légumes.`);
      if (st.redUp >= 2) actions.push(`${st.redUp} jours très au-dessus : repère quand ça arrive (soirée, week-end, resto) et prévois un plat léger ces jours-là.`);
      if (G !== 'masse' && dir < 0) actions.push(`Remonte d'environ ${fmt(Math.round(Math.min(-dk, 400) / 50) * 50)} kcal par jour : trop de déficit fait perdre du muscle et finit en craquage.`);
      if (G !== 'masse' && !protOk) actions.push(`Ajoute ~${fmt(C.P - st.avgP)} g de protéines par jour : skyr, fromage blanc, œufs ou thon en collation.`);
      if (G === 'seche' && dW != null && expected && dW < -expected * 2) actions.push('Tu perds plus vite que prévu : ajoute 100–150 kcal pour préserver ton muscle.');
      if (G === 'seche' && dW != null && dW >= 0 && dk <= KT * 0.05 && st.logged >= 5) actions.push('Poids stable malgré une semaine propre : attends une 2e semaine (eau), puis retire 150 kcal ou ajoute 2 000 pas/jour.');
      if (G !== 'masse' && !actions.length) actions.push('Continue exactement comme ça.' + (measureDue() ? ' C’est le moment de faire ta mesure.' : ` Prochaine mesure : ${longDay(nextMeasureDay())}.`));
    }
    if (days > 0 && sun >= today && measureDue()) actions.push('Ta mesure de la semaine est à faire : un matin, à jeun.');
    return { mon, sun, st, dW, dWaist, v, text, actions: actions.slice(0, 3), done: sun < today, wq };
  }

  // ---------- Repas de la journée (heure + moment) ----------
  const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const MOMENTS = [['nuit', 'Dans la nuit', '00:00'], ['pdj', 'Petit-déjeuner', '04:30'], ['dej', 'Déjeuner', '10:30'], ['col', 'Collation', '15:00'], ['din', 'Dîner', '18:00']];
  const momentOf = hm => { let m = MOMENTS[0]; for (const x of MOMENTS) if (hm >= x[2]) m = x; return m; };
  function mealGroups(k) {
    const es = [...entries(k)].sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    const groups = [];
    for (const e of es) {
      const m = e.time ? momentOf(e.time) : ['nt', 'Sans heure'];
      let g = groups.find(x => x.id === m[0]);
      if (!g) groups.push(g = { id: m[0], label: m[1], es: [], kcal: 0, prot: 0 });
      g.es.push(e); g.kcal += e.kcal; g.prot += e.prot;
    }
    return groups;
  }
  function journalHtml(k, compact) {
    const groups = mealGroups(k);
    return groups.map(g => `
      <div class="mealcard"><div class="meal-h"><b>${g.label}</b><span>${fmt(g.kcal)} kcal · ${fmt(g.prot)} g</span></div>
      <ul class="list">${g.es.map(e => `
        <li class="item ${compact ? 'compact' : 'swipe'} ${e.id === justAdded ? 'justadded' : ''}" ${compact ? '' : `data-del="${esc(e.id)}"`}>
          <button class="info linkish" data-act="entry" data-arg="${esc(k)}|${esc(e.id)}"><div class="name">${(() => { const v = entryVerdict(e); return v ? `<i class="vdot ${v[0]}" title="${v[1]}"></i>` : ''; })()}${esc(e.name)}</div><div class="sub">${esc(e.qtyLabel || '')}</div></button>
          <div class="val">${fmt(e.kcal)} kcal<small>${fmt(e.prot, 1)} g prot.</small></div>
          </li>`).join('')}</ul></div>`).join('');
  }

  // ---------- Analyse d'un aliment : bon ou pas pour la sèche ----------
  function analyze(f, goal) {
    if (!f || f.kcal == null) return null;
    goal = goal || GOAL();
    const tags = [], liq = !!f.liquid, perG = f.base === 'g', k = f.kcal, pr = f.prot || 0, n = f.nut || {};
    const protPct = k > 0 ? pr * 4 / k : (pr > 0 ? 1 : 0); // part des calories venant des protéines
    let score = 0;
    if (goal === 'masse') return analyzeMass(f, tags, liq, perG, k, pr, n, protPct);
    if (perG && goal === 'maintien') {
      if (k >= (liq ? 70 : 400) && protPct < .15) { tags.push(['warn', 'Très calorique']); score -= 1; }
      else if (k >= (liq ? 45 : 250)) tags.push(['info', 'Assez calorique']);
    } else if (perG) {
      if (k <= (liq ? 20 : 40)) { tags.push(['good', 'Faible en calories']); score += 1; }
      else if (k >= (liq ? 70 : 400)) { tags.push(['bad', 'Très calorique']); score -= protPct >= .25 ? 0 : 2; }
      else if (k >= (liq ? 45 : 250)) tags.push(['warn', 'Assez calorique']);
    }
    if (protPct >= .5) { tags.push(['good', 'Très riche en protéines']); score += 3; }
    else if (protPct >= .3 || (perG && pr >= 20)) { tags.push(['good', 'Riche en protéines']); score += 2; }
    else if (protPct >= .15 || (perG && pr >= 10)) { tags.push(['good', 'Source de protéines']); score += 1; }
    else if (protPct < .08 && k > 30) { tags.push(['warn', 'Pauvre en protéines']); score -= 1; }
    if (n.sugar != null && n.sugar > (liq ? 11.25 : 22.5)) { tags.push(['bad', 'Très sucré']); score -= 1; }
    else if (n.sugar != null && n.sugar > (liq ? 5 : 12)) tags.push(['warn', 'Sucré']);
    if (n.fat != null && n.fat > 17.5) { tags.push(['warn', 'Gras']); score -= .5; }
    else if (n.fat != null && n.fat <= 3 && k > 40) tags.push(['good', 'Peu gras']);
    if (n.sat != null && n.sat > 5) { tags.push(['bad', 'Riche en graisses saturées']); score -= .5; }
    if (n.fiber != null && n.fiber >= 6) { tags.push(['good', 'Riche en fibres']); score += .5; }
    else if (n.fiber != null && n.fiber >= 3) tags.push(['good', 'Source de fibres']);
    if (n.salt != null && n.salt > 1.5) tags.push(['warn', 'Salé']);
    if (f.nova === 4) { tags.push(['warn', 'Ultra-transformé']); score -= .5; }
    if (f.ns) { tags.push([f.ns <= 'b' ? 'good' : f.ns === 'c' ? 'info' : 'warn', `Nutri-Score ${f.ns.toUpperCase()}`]); score += f.ns <= 'b' ? .5 : f.ns >= 'd' ? -.5 : 0; }
    // Qualité sur 5 niveaux, par rapport à ce que l'aliment apporte pour ses calories
    const verdict = score >= 2.5 ? ['q5', 'Excellent'] : score >= 1 ? ['q4', 'Bon'] : score >= 0 ? ['q3', 'Moyen'] : score >= -1.5 ? ['q2', 'Faible'] : ['q1', 'Mauvais'];
    const why = {
      q5: goal === 'seche' ? 'Beaucoup de protéines pour ses calories, peu de sucre et de gras : parfait pour perdre du gras en gardant ton muscle.' : 'Beaucoup de protéines pour ses calories, peu de sucre et de gras : excellent choix.',
      q4: `Bon apport pour ses calories : un bon choix pour ${GOAL_FOR[goal]}.`,
      q3: 'Rien de spécial, ni très intéressant ni à éviter : ça passe si les quantités suivent.',
      q2: goal === 'seche' ? 'Peu de protéines pour ses calories : ça rentre dans une sèche, mais en petite quantité.' : 'Peu de protéines pour ses calories : à manger en petite quantité.',
      q1: 'Beaucoup de calories pour peu de protéines (souvent sucré ou gras) : à garder pour un écart de temps en temps.'
    }[verdict[0]];
    return { tags, verdict, why, score };
  }
  // Prise de masse : les calories ne sont plus un défaut si elles viennent d'aliments de qualité
  function analyzeMass(f, tags, liq, perG, k, pr, n, protPct) {
    let score = 0;
    const healthyFat = n.fat != null && n.fat > 10 && (n.sat == null || n.sat / n.fat < .3);
    const fiber = n.fiber != null && n.fiber >= 3;
    const satBad = n.sat != null && n.sat > 8 && !(n.fat && n.sat / n.fat < .3);
    const junk = (n.sugar != null && n.sugar > (liq ? 11.25 : 22.5)) || f.nova === 4 || satBad;
    if (perG) {
      if (k >= (liq ? 60 : 300) && !junk && (healthyFat || fiber || protPct >= .15)) { tags.push(['good', 'Dense et nutritif']); score += 1.5; }
      else if (k >= (liq ? 60 : 300)) tags.push(['info', 'Calorique']);
      else if (k <= (liq ? 20 : 40)) tags.push(['info', 'Peu calorique']);
    }
    if (protPct >= .5) { tags.push(['good', 'Très riche en protéines']); score += 2.5; }
    else if (protPct >= .3 || (perG && pr >= 20)) { tags.push(['good', 'Riche en protéines']); score += 1.5; }
    else if (protPct >= .12 || (perG && pr >= 8)) { tags.push(['good', 'Source de protéines']); score += 1; }
    else if (protPct < .05 && k > 30) { tags.push(['warn', 'Pauvre en protéines']); score -= .5; }
    if (healthyFat) tags.push(['good', 'Bonnes graisses']);
    if (n.sugar != null && n.sugar > (liq ? 11.25 : 22.5)) { tags.push(['bad', 'Très sucré']); score -= 1.5; }
    else if (n.sugar != null && n.sugar > (liq ? 5 : 12)) tags.push(['warn', 'Sucré']);
    if (satBad) { tags.push(['bad', 'Riche en graisses saturées']); score -= 1; }
    else if (n.sat != null && n.sat > 5) { tags.push(['warn', 'Graisses saturées']); score -= .5; }
    if (n.fiber != null && n.fiber >= 6) { tags.push(['good', 'Riche en fibres']); score += .5; }
    else if (fiber) tags.push(['good', 'Source de fibres']);
    if (n.salt != null && n.salt > 1.5) tags.push(['warn', 'Salé']);
    if (f.nova === 4) { tags.push(['warn', 'Ultra-transformé']); score -= 1; }
    if (f.ns) { tags.push([f.ns <= 'b' ? 'good' : f.ns === 'c' ? 'info' : 'warn', `Nutri-Score ${f.ns.toUpperCase()}`]); score += f.ns <= 'b' ? .5 : f.ns >= 'd' ? -.5 : 0; }
    const verdict = score >= 2.5 ? ['q5', 'Excellent'] : score >= 1 ? ['q4', 'Bon'] : score >= 0 ? ['q3', 'Moyen'] : score >= -1.5 ? ['q2', 'Faible'] : ['q1', 'Mauvais'];
    const why = {
      q5: 'Des calories utiles et des protéines : parfait pour prendre du muscle.',
      q4: 'Bon apport pour ta prise de masse.',
      q3: 'Correct, sans plus : ça complète bien un repas.',
      q2: 'Des calories, mais de qualité moyenne (sucre, gras saturés ou ultra-transformé) : en petite part.',
      q1: 'Malbouffe : des calories vides qui font surtout du gras. À garder pour un écart.'
    }[verdict[0]];
    return { tags, verdict, why, score };
  }
  const QSCORE = { q5: 5, q4: 4, q3: 3, q2: 2, q1: 1 }, QLABEL = { 5: ['q5', 'Excellent'], 4: ['q4', 'Bon'], 3: ['q3', 'Moyen'], 2: ['q2', 'Faible'], 1: ['q1', 'Mauvais'] };
  const entryVerdict = e => {
    if (e.key && e.key.startsWith('rec:')) { const r = RBY[e.key.slice(4)]; return r ? analyze({ base: 'g', kcal: r.k100, prot: r.p100, nut: r.n100 }).verdict : null; }
    return analyze(S.foods[e.key])?.verdict || null;
  };
  // Qualité d'une journée : moyenne des aliments pondérée par leurs calories
  function dayQuality(k) {
    let w = 0, sum = 0;
    for (const e of entries(k)) { const v = entryVerdict(e); if (!v || !e.kcal) continue; w += e.kcal; sum += QSCORE[v[0]] * e.kcal; }
    return w ? QLABEL[Math.round(sum / w)] : null;
  }
  const tagsHtml = a => a ? a.tags.map(([c, l]) => `<span class="badge ${c === 'good' ? 'green' : c === 'bad' ? 'red' : c === 'warn' ? 'orange' : ''}">${l}</span>`).join('') : '';

  // ---------- Catégories d'aliments ----------
  const CATS = [['laitier', 'Produits laitiers'], ['viande', 'Viandes'], ['poisson', 'Poissons & fruits de mer'], ['oeufs', 'Œufs'],
    ['complements', 'Whey & compléments'], ['feculents', 'Féculents & pain'], ['fruitsleg', 'Fruits & légumes'], ['boissons', 'Boissons'], ['sucre', 'Snacks & sucré'],
    ['mg', 'Matières grasses & sauces'], ['plats', 'Plats préparés'], ['autre', 'Autres']];
  const CAT_NAME = Object.fromEntries(CATS);
  // Petite icône par catégorie quand il n'y a pas de photo
  const CAT_ICON = {
    laitier: '<path d="M8 3h8l-1 4v13a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1V7z"/><path d="M9 11h6"/>',
    viande: '<path d="M15 3a6 6 0 0 1 0 12 6 6 0 0 1-4.5-2L6 17.5a2 2 0 1 1-2.8 2.8 2 2 0 0 1-.7-2.1 2 2 0 0 1-2.1-.7 2 2 0 0 1 2.8-2.8L7.6 10A6 6 0 0 1 15 3z"/>',
    poisson: '<path d="M3 12c3-5 9-6 13-3l5-3-1.5 6L21 18l-5-3c-4 3-10 2-13-3z"/><circle cx="8" cy="11" r=".8"/>',
    oeufs: '<path d="M12 3c3.5 0 6.5 5.5 6.5 10a6.5 6.5 0 0 1-13 0C5.5 8.5 8.5 3 12 3z"/>',
    feculents: '<path d="M12 21V8M12 8c0-3 2-5 4-5 0 3-2 5-4 5zM12 8c0-3-2-5-4-5 0 3 2 5 4 5zM12 13c0-3 2-5 4-5 0 3-2 5-4 5zM12 13c0-3-2-5-4-5 0 3 2 5 4 5zM12 18c0-3 2-5 4-5 0 3-2 5-4 5zM12 18c0-3-2-5-4-5 0 3 2 5 4 5z"/>',
    fruitsleg: '<path d="M12 7c-2-1.5-6-1-6.5 3S7 20 10 20c1 0 1.3-.5 2-.5s1 .5 2 .5c3 0 5-6 4.5-10S14 5.5 12 7z"/><path d="M12 7c0-2 1-3.5 3-4"/>',
    boissons: '<path d="M6 4h12l-1.5 16a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1z"/><path d="M7 9h10"/>',
    sucre: '<circle cx="12" cy="12" r="8"/><circle cx="9.5" cy="10" r=".9"/><circle cx="14" cy="9" r=".9"/><circle cx="13.5" cy="14" r=".9"/><circle cx="9" cy="14.5" r=".9"/>',
    mg: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    complements: '<path d="M7 7h10l-1 13a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z"/><path d="M8 3h8v4H8zM9 12h6"/>',
    plats: '<circle cx="12" cy="13" r="7"/><path d="M3 21h18M12 3v3"/>',
    autre: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'
  };

  // Icônes par type d'aliment (quand le produit n'a pas de photo) : [dessin, couleur]
  const FOOD_ICON = {
    poulet: ['<path d="M14.5 3.5a6 6 0 0 1 4.2 10.2c-1.6 1.6-3.7 2-5.6 1.3l-3 3a2.2 2.2 0 1 1-3.1 3.1 2.2 2.2 0 1 1-3.1-3.1l3-3c-.7-1.9-.3-4 1.3-5.6a6 6 0 0 1 6.3-5.9z" fill="currentColor" fill-opacity=".18"/><path d="M12.5 7.5c1-1 2.5-1.2 3.5-.5"/>', '#ffb38a'],
    steak: ['<path d="M4 11c0-4.5 4-7.5 9-7.5S21 6 21 10.5c0 3-1.5 4.6-4 5.4-2.2.7-3 2.6-5.2 3.7C7.5 21.7 4 17 4 11z" fill="currentColor" fill-opacity=".18"/><circle cx="14" cy="10" r="2.2"/><path d="M8 9c.5-1.5 1.8-2.6 3.5-3"/>', '#ff8fa3'],
    jambon: ['<path d="M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" fill="currentColor" fill-opacity=".18"/><path d="M7 10c2 0 3 1.5 5 1.5S15 10 17 10M7 14c2 0 3 1.5 5 1.5s3-1.5 5-1.5"/>', '#f4a3c3'],
    poisson: ['<path d="M2.5 12c3-5 9.5-6.5 13.5-3l5-3-1.5 6 1.5 6-5-3c-4 3.5-10.5 2-13.5-3z" fill="currentColor" fill-opacity=".18"/><circle cx="7.5" cy="11" r=".9" fill="currentColor"/><path d="M11 9.5c.8 1.6.8 3.4 0 5"/>', '#7dd3fc'],
    crevette: ['<path d="M18 6c-5-2-12 1-12 7 0 3 2 5 5 5 2 0 3-1 3-2.5S13 13 11.5 13c-1 0-1.5.5-1.5 1" fill="currentColor" fill-opacity=".14"/><path d="M18 6l3-2M18 6l2.5 1.5M10 18l-2 3M12.5 17.5l.5 3M7 9.5l2.5 2M9.5 7.5l2 2.5M12.5 6.5l1.5 3"/>', '#ffab91'],
    oeuf: ['<path d="M12 2.8c3.8 0 7 6 7 10.5a7 7 0 0 1-14 0C5 8.8 8.2 2.8 12 2.8z" fill="currentColor" fill-opacity=".12"/><circle cx="12" cy="14" r="3" fill="currentColor" fill-opacity=".55"/>', '#ffd166'],
    lait: ['<path d="M8 8.5l2-4.5h4l2 4.5V20a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z" fill="currentColor" fill-opacity=".14"/><path d="M8 8.5h8M10 4l-.5-1.5h5L14 4M8 13h8"/>', '#bfe0ff'],
    yaourt: ['<path d="M5 9h14l-1.6 10.2a2 2 0 0 1-2 1.8H8.6a2 2 0 0 1-2-1.8z" fill="currentColor" fill-opacity=".16"/><path d="M4 9h16M7 9c0-3 2.3-5 5-5s5 2 5 5M9 14h6"/>', '#c7d2fe'],
    fromage: ['<path d="M3 17.5 13 6l8 4v7.5z" fill="currentColor" fill-opacity=".2"/><path d="M3 17.5h18M13 6 3 17.5V20h18v-2.5"/><circle cx="12" cy="13.5" r="1.2"/><circle cx="16.5" cy="12" r=".9"/><circle cx="8.5" cy="18.8" r=".7"/>', '#fcd34d'],
    beurre: ['<path d="M3 13l4-5h12l2 3v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" fill="currentColor" fill-opacity=".2"/><path d="M3 13h16l2-2M19 13v5"/>', '#fde68a'],
    pain: ['<path d="M5 10.5A3.8 3.8 0 0 1 7 3.5h10a3.8 3.8 0 0 1 2 7V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19z" fill="currentColor" fill-opacity=".18"/><path d="M9 9.5l1.5-1.5M12 11l2-2M14.5 13l1.5-1.5"/>', '#e9c46a'],
    riz: ['<path d="M3 11.5h18a9 9 0 0 1-18 0z" fill="currentColor" fill-opacity=".16"/><path d="M7 8.5c.6-.8 1.6-1 2.3-.6M11 7.3c.7-.7 1.7-.8 2.4-.3M15 8.5c.5-.7 1.3-.9 2-.6M8 20.5h8"/>', '#f1e4c3'],
    pates: ['<path d="M3 11.5h18a9 9 0 0 1-18 0z" fill="currentColor" fill-opacity=".16"/><path d="M6 11.5c0-2 1.5-3 3-3s3 1 3 3 1.5 3 3 3M9 11.5c0-1 .8-1.5 1.5-1.5s1.5.5 1.5 1.5M14 6l4-3.5M16 6.5l4-3"/>', '#f6c66b'],
    cereales: ['<path d="M12 21V9"/><path d="M12 9c0-3 2-5 4-5 0 3-2 5-4 5zM12 9c0-3-2-5-4-5 0 3 2 5 4 5zM12 14c0-3 2-5 4-5 0 3-2 5-4 5zM12 14c0-3-2-5-4-5 0 3 2 5 4 5zM12 19c0-3 2-5 4-5 0 3-2 5-4 5zM12 19c0-3-2-5-4-5 0 3 2 5 4 5z" fill="currentColor" fill-opacity=".2"/>', '#e9c46a'],
    patate: ['<path d="M6 8c2-4 9-5 12-2s2.5 9-1 12-11 2.5-12-2c-.4-2.6-.3-5.6 1-8z" fill="currentColor" fill-opacity=".2"/><circle cx="10" cy="10" r=".7" fill="currentColor"/><circle cx="15" cy="9.5" r=".7" fill="currentColor"/><circle cx="13" cy="15" r=".7" fill="currentColor"/>', '#d4a373'],
    legumineuse: ['<path d="M7.5 4.5c3 0 4.5 2.5 3.5 5s-1 3.5 0 5.5-.5 5-3.5 5S3 17 3 12.5 4.5 4.5 7.5 4.5z" fill="currentColor" fill-opacity=".2"/><path d="M16.5 4.5c3 0 4.5 4.5 4.5 8s-1.5 7-4.5 7-4-2.5-3-5 1-3.5 0-5.5.5-4.5 3-4.5z" fill="currentColor" fill-opacity=".2"/>', '#e07a5f'],
    pomme: ['<path d="M12 7.5c-2-1.6-6.5-1.2-7 3.2S7 20.5 10 20.5c1 0 1.3-.5 2-.5s1 .5 2 .5c3 0 5.5-5.4 5-9.8s-5-4.8-7-3.2z" fill="currentColor" fill-opacity=".2"/><path d="M12 7.5c0-2 1-3.5 3-4.2M12.5 6c-1.5-.3-3-1.5-3-3"/>', '#ff7a7a'],
    banane: ['<path d="M5 14c4.5 3.5 11.5 1.5 14-8 .3-1 1.3-1.5 1.6-.4 1.4 5-2.6 12.7-9.6 13.4-3.3.3-5.6-1.4-6.9-3.5-.6-1 .2-2 .9-1.5z" fill="currentColor" fill-opacity=".22"/>', '#ffe066'],
    fraise: ['<path d="M12 7c4 0 7 1.5 7 4.5 0 4.5-4 9.5-7 9.5s-7-5-7-9.5C5 8.5 8 7 12 7z" fill="currentColor" fill-opacity=".2"/><path d="M9 7l-1.5-2.5L10.5 6 12 3.5 13.5 6l3-1.5L15 7"/><circle cx="10" cy="11.5" r=".6" fill="currentColor"/><circle cx="14" cy="11.5" r=".6" fill="currentColor"/><circle cx="12" cy="15" r=".6" fill="currentColor"/>', '#ff6b8b'],
    agrume: ['<circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity=".18"/><circle cx="12" cy="12" r="5.5"/><path d="M12 6.5v11M6.5 12h11M8.1 8.1l7.8 7.8M15.9 8.1l-7.8 7.8"/>', '#ffc14d'],
    legume: ['<path d="M8 15.5a3.2 3.2 0 0 1-1.3-6.1 4 4 0 0 1 5.3-3.6 3.8 3.8 0 0 1 5.5 2.6 3.2 3.2 0 0 1-.5 7.1z" fill="currentColor" fill-opacity=".22"/><path d="M12 15.5V21M9.5 21h5M10 15.5l2 2 2-2"/>', '#5fe3b0'],
    carotte: ['<path d="M15.5 8.5c-3-3-9 4-11 11.5 7.5-2 14.5-8 11-11.5z" fill="currentColor" fill-opacity=".22"/><path d="M15 9l3-3M16 5l-.5-2.5M19 8l2.5.5M9 13.5l1.5 1.5M7 17l1.5 1"/>', '#ff9f45'],
    tomate: ['<circle cx="12" cy="13" r="7.5" fill="currentColor" fill-opacity=".2"/><path d="M9 6.5l3 1.5 3-1.5M12 8V4.5"/>', '#ff6b6b'],
    salade: ['<path d="M12 21c-5 0-8-4-8-8 2 1 3 .5 4-1 0 2 1.5 3 4 3s4-1 4-3c1 1.5 2 2 4 1 0 4-3 8-8 8z" fill="currentColor" fill-opacity=".22"/><path d="M12 15V8M12 8c-2-3-1-5 0-6 1 1 2 3 0 6"/>', '#7ee08a'],
    noix: ['<path d="M12 3c4 0 6.5 4 6.5 9S16 21 12 21s-6.5-4-6.5-9S8 3 12 3z" fill="currentColor" fill-opacity=".2"/><path d="M12 3v18M8.5 8c1.2.6 2.3.8 3.5.8M8 14c1.4.6 2.6.8 4 .8M15.5 8c-1.2.6-2.3.8-3.5.8M16 14c-1.4.6-2.6.8-4 .8"/>', '#d4a373'],
    pot: ['<path d="M7 7h10v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity=".2"/><path d="M6 4h12v3H6zM10 12h4"/>', '#d4a373'],
    chocolat: ['<path d="M6 3h12v18H6z" fill="currentColor" fill-opacity=".2"/><path d="M6 9h12M6 15h12M12 3v18"/>', '#b08968'],
    biscuit: ['<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity=".18"/><circle cx="9" cy="9.5" r="1" fill="currentColor"/><circle cx="14.5" cy="8.5" r="1" fill="currentColor"/><circle cx="14" cy="14.5" r="1" fill="currentColor"/><circle cx="8.5" cy="14.5" r="1" fill="currentColor"/>', '#e6b17e'],
    gateau: ['<path d="M4 12h16v8H4z" fill="currentColor" fill-opacity=".2"/><path d="M4 15.5c2 1.3 4 1.3 5.3 0 1.4 1.3 4 1.3 5.4 0 1.3 1.3 3.3 1.3 5.3 0M12 12V8M12 8c-1-1-1-2.5 0-4 1 1.5 1 3 0 4M6 12V9.5h12V12"/>', '#f4a3c3'],
    miel: ['<path d="M6 8h12v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity=".22"/><path d="M7 4h10v4H7zM10 8v3a1 1 0 0 0 2 0v-1"/>', '#fbbf24'],
    huile: ['<path d="M10 2.5h4V6l2 3v11a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 20V9l2-3z" fill="currentColor" fill-opacity=".2"/><path d="M8 12h8"/>', '#d9e45f'],
    sauce: ['<path d="M9 9h6l1 2.5V20a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-8.5z" fill="currentColor" fill-opacity=".22"/><path d="M10 9V5h4v4M11 2.5h2V5h-2z"/>', '#ff6b6b'],
    eau: ['<path d="M10 2.5h4v2.5l1.5 2.5V20a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 8.5 20V7.5L10 5z" fill="currentColor" fill-opacity=".14"/><path d="M8.5 11h7M8.5 16h7"/>', '#7dd3fc'],
    soda: ['<path d="M7 4.5c0-1 1-1.5 5-1.5s5 .5 5 1.5V19.5c0 1-1 1.5-5 1.5s-5-.5-5-1.5z" fill="currentColor" fill-opacity=".2"/><path d="M7 7.5h10M7 17h10"/>', '#ff7b7b'],
    jus: ['<path d="M6 7h12l-1.5 13a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1z" fill="currentColor" fill-opacity=".2"/><path d="M6.5 11h11M14 7l2-4.5"/>', '#ffb347'],
    cafe: ['<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" fill="currentColor" fill-opacity=".2"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5c-.5 1 .5 1.5 0 3M12 3.5c-.5 1 .5 1.5 0 3M3 21h14"/>', '#c49a6c'],
    proteine: ['<path d="M7 7h10l-1 13a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z" fill="currentColor" fill-opacity=".2"/><path d="M8 3h8v4H8zM7.5 12h9"/>', '#b38bff'],
    pizza: ['<path d="M3.5 6.5C9 3.5 15 3.5 20.5 6.5L12 21z" fill="currentColor" fill-opacity=".2"/><path d="M5 9.5c4.5-2 9.5-2 14 0"/><circle cx="10" cy="11.5" r="1" fill="currentColor"/><circle cx="14" cy="13" r="1" fill="currentColor"/><circle cx="12" cy="16.5" r=".8" fill="currentColor"/>', '#ffb35c'],
    burger: ['<path d="M4 10a8 6 0 0 1 16 0z" fill="currentColor" fill-opacity=".2"/><path d="M3.5 13.5h17M4 17h16v1.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 13.5c1.3 1.5 2.7 1.5 4 0 1.3 1.5 2.7 1.5 4 0 1.3 1.5 2.7 1.5 4 0 1.3 1.5 2.7 1.5 4 0"/>', '#ffb35c'],
    sandwich: ['<path d="M3 15 12 5l9 10z" fill="currentColor" fill-opacity=".2"/><path d="M3 15v3h18v-3M5.5 15c1.5 1 3 1 4.5 0 1.5 1 3 1 4.5 0 1.5 1 3 1 4.5 0"/>', '#e9c46a'],
    plat: ['<circle cx="12" cy="13" r="7.5" fill="currentColor" fill-opacity=".16"/><circle cx="12" cy="13" r="4"/><path d="M3 21h18"/>', '#ffb35c'],
    soupe: ['<path d="M3 11h18a9 7 0 0 1-18 0z" fill="currentColor" fill-opacity=".2"/><path d="M8 7.5c-.5-1 .5-1.5 0-3M12 7.5c-.5-1 .5-1.5 0-3M16 7.5c-.5-1 .5-1.5 0-3M8 20.5h8"/>', '#ff9f45'],
    bonbon: ['<path d="M8 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0z" fill="currentColor" fill-opacity=".25"/><path d="M8 12 4 9v6zM16 12l4-3v6z"/>', '#f4a3c3'],
    glace: ['<path d="M7 10a5 5 0 0 1 10 0z" fill="currentColor" fill-opacity=".22"/><path d="M7 10h10l-5 11z"/>', '#f9c6d3'],
    autre: ['<circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity=".14"/><path d="M9 12h6M12 9v6"/>', '#b9aed6']
  };
  // Mots du nom → icône (le premier qui correspond gagne)
  const FOOD_ICON_RULES = [
    [/\b(whey|proteine en poudre|shaker|isolat)/, 'proteine'],
    [/\b(pizza)/, 'pizza'], [/\b(burger|hamburger|cheeseburger)/, 'burger'], [/\b(sandwich|croque|panini|wrap|kebab)/, 'sandwich'], [/\b(soupe|veloute|potage|bouillon)/, 'soupe'],
    [/\b(crevette|gambas|crabe|homard|moules?\b|surimi|calamar|poulpe|saint.jacques)/, 'crevette'],
    [/\b(thon|saumon|cabillaud|colin|merlu|sardine|maquereau|truite|poisson|lieu\b|soles?\b|dorade|bar |hareng|anchois|fletan|tilapia|panga)/, 'poisson'],
    [/\b(jambon|bacon|lardon|saucisson|chorizo|salami|rillette|pate de|knack|saucisse)/, 'jambon'],
    [/\b(poulet|dinde|volaille|canard|chapon|pintade|aiguillette|nugget|cordon)/, 'poulet'],
    [/\b(boeuf|steak|bifteck|veau|agneau|mouton|porc|filet mignon|entrecote|bavette|viande|hache|roti\b|cote )/, 'steak'],
    [/\b(oeuf|omelette)/, 'oeuf'],
    [/\b(lait(?!ue)|milk|boisson lactee|lait d.amande|boisson vegetale)/, 'lait'],
    [/\b(yaourt|yogourt|skyr|fromage blanc|faisselle|petits? suisses?|creme dessert|cottage|quark|kefir)/, 'yaourt'],
    [/\b(beurre de cacahuetes?|beurre d.amandes?|pate a tartiner|nutella|confiture)/, 'pot'],
    [/\b(fromage|emmental|comte|mozzarella|mozza|feta|cheddar|camembert|brie|chevre|parmesan|raclette|gruyere|roquefort|babybel|kiri|ricotta|mascarpone|halloumi)/, 'fromage'],
    [/\b(beurre|margarine)/, 'beurre'],
    [/\b(huile|vinaigre)/, 'huile'],
    [/\b(ketchup|mayonnaise|moutarde|sauce|coulis|pesto|vinaigrette|sauce soja|harissa)/, 'sauce'],
    [/\b(miel|sirop|sucre)/, 'miel'],
    [/\b(chocolat|cacao|nesquik|ovomaltine|praline)/, 'chocolat'],
    [/\b(glace|sorbet|esquimau)/, 'glace'],
    [/\b(bonbon|confiserie|guimauve|haribo|chewing)/, 'bonbon'],
    [/\b(gateau|brownie|muffin|cake|madeleine|croissant|brioche|viennoiserie|pain au chocolat|crepe|gaufre|donut|beignet|tarte|eclair|flan)/, 'gateau'],
    [/\b(biscuit|cookie|sable|galette|petit beurre|bn\b|prince|barre)/, 'biscuit'],
    [/\b(pain|baguette|toast|tortilla|biscotte|pita|bagel|wasa|cracotte|galettes de riz)/, 'pain'],
    [/\b(pates|spaghetti|tagliatelle|penne|fusilli|macaroni|nouille|lasagne|ravioli|gnocchi|coquillette)/, 'pates'],
    [/\b(riz|quinoa|semoule|boulgour|couscous|ebly|sarrasin)/, 'riz'],
    [/\b(avoine|cereale|muesli|granola|flocon|corn flakes|ble |orge|epeautre)/, 'cereales'],
    [/\b(pommes? de terre|patate|frite|puree|chips|rosti|potatoes)/, 'patate'],
    [/\b(lentille|pois chiche|haricots? rouges?|haricots? blancs?|feve|soja|tofu|houmous|edamame)/, 'legumineuse'],
    [/\b(amande|noix|noisette|cacahuete|pistache|cajou|graine|oleagineux|chia|lin\b)/, 'noix'],
    [/\b(banane)/, 'banane'], [/\b(fraise|framboise|myrtille|cerise|fruits rouges|mure|cassis|raisin)/, 'fraise'],
    [/\b(orange|citron|clementine|mandarine|pamplemousse|agrume)/, 'agrume'],
    [/\b(pomme|poire|peche|abricot|prune|kiwi|mangue|ananas|melon|pasteque|fruit)/, 'pomme'],
    [/\b(carotte|potiron|courge|butternut|patate douce)/, 'carotte'], [/\b(tomate)/, 'tomate'],
    [/\b(salade|laitue|epinard|roquette|mache|choux?\b|kale|endive)/, 'salade'],
    [/\b(brocoli|courgette|haricots? verts?|poivron|concombre|aubergine|champignon|oignon|ail\b|poireau|legume|asperge|petits? pois|mais\b|ratatouille|poelee)/, 'legume'],
    [/\b(the glace|ice tea|cafe glace)/, 'soda'], [/\b(cafe|the |infusion|cappuccino|latte|expresso)/, 'cafe'],
    [/\b(jus|smoothie|nectar)/, 'jus'],
    [/\b(coca|soda|limonade|ice tea|fanta|sprite|oasis|orangina|pepsi|schweppes|energy|red bull|monster|biere)/, 'soda'],
    [/\b(eau|water|evian|vittel|cristaline)/, 'eau']
  ];
  const CAT_DEFAULT_ICON = { complements: 'proteine', laitier: 'yaourt', viande: 'steak', poisson: 'poisson', oeufs: 'oeuf', feculents: 'cereales', fruitsleg: 'pomme', boissons: 'eau', sucre: 'biscuit', mg: 'huile', plats: 'plat', autre: 'autre' };
  const iconCache = new Map();
  function foodIcon(f) {
    const k = (f.name || '') + '|' + catOf(f);
    if (iconCache.has(k)) return iconCache.get(k);
    const n = ' ' + norm(f.name || '') + ' ';
    let id = (FOOD_ICON_RULES.find(([re]) => re.test(n)) || [])[1];
    if (!id) id = CAT_DEFAULT_ICON[catOf(f)] || 'autre';
    if (catOf(f) === 'boissons' && ['pomme', 'agrume', 'fraise'].includes(id)) id = 'jus';
    iconCache.set(k, FOOD_ICON[id]); return FOOD_ICON[id];
  }
  // ---------- Image d'un aliment ----------
  // Sans photo du produit : une image 3D (Fluent Emoji, licence MIT) choisie d'après le nom, toutes dans une seule planche
  const PICS = 'poulet steak jambon bacon saucisse poisson crevette crabe homard coquillage calamar oeuf omelette lait yaourt fromage beurre pain baguette pita riz pates nouilles cereales patate frites patatedouce legumineuse pomme pommeverte poire peche cerise fraise myrtille raisin kiwi mangue ananas melon pasteque coco banane orange citron brocoli carotte tomate feuille salade concombre aubergine poivron piment champignon oignon ail mais petitspois avocat olive gingembre cacahuete noix pot conserve chocolat biscuit gateau cupcake donut croissant crepe gaufre flan miel sel eau soda jus the cafe biere vin proteine pilule pizza burger sandwich kebab tacos burrito curry sushi nem falafel plat poele bonbon glace popcorn autre tarte galetteriz'.split(' '), PIC_COLS = 10, PIC_ROWS = Math.ceil(PICS.length / PIC_COLS);
  // Le mot qui arrive le plus tôt dans le nom gagne (« Pâtes au poulet » = pâtes) ; à égalité, la première règle
  const PIC_RULES = [
    [/ (whey|proteines? en poudre|shaker|isolate?s?|caseine|gainer|bcaa)/, 'proteine'],
    [/ (beurre de cacahuetes?|cacahuetes?|arachides?|peanut)/, 'cacahuete'],
    [/ (puree d.amandes?|beurre d.amandes?|noix de cajou|noix de pecan|amandes?|noisettes?|pistaches?|cajou|graines?|oleagineux|chia|lin|sesame|pignons?|marrons?|chataignes?)\b/, 'noix'],
    [/ (lait de coco|noix de coco|coco)\b/, 'coco'], [/ (noix de )?(st|saint).jacques/, 'coquillage'], [/ noix\b/, 'noix'],
    [/ (pate a tartiner|chocolat|cacao|nesquik|ovomaltine|praline|nutella|kinder|barres?|mousse au chocolat|snickers|twix|mars\b)/, 'chocolat'],
    [/ (pain au chocolat|pains? au lait|chocolatine|croissant|viennoiserie|brioche|chausson|feuilletes?|kouign)/, 'croissant'],
    [/ (galettes? de riz|riz souffle|galettes? de mais)/, 'galetteriz'], [/ (riz au lait|semoule au lait|creme dessert|creme brulee|creme caramel|panna cotta|flan|liegeois)/, 'flan'],
    [/ pizza/, 'pizza'], [/ (burger|hamburger|cheeseburger|big mac)/, 'burger'], [/ tacos/, 'tacos'], [/ (kebab|doner|gyros|shawarma|pitas?\b)/, 'kebab'], [/ (wrap|burrito|fajita|enchilada|quesadilla|tortilla)/, 'burrito'],
    [/ (sandwich|croque|panini|club|bagel)/, 'sandwich'], [/ (sushi|maki|california|sashimi|poke)/, 'sushi'], [/ (nems?\b|gyoza|samoussa|brick|rouleaux? de printemps|raviolis? vapeur|dim sum)/, 'nem'], [/ falafel/, 'falafel'],
    [/ (quiche|tourte|tartes?\b|tartelette|crumble|clafoutis)/, 'tarte'], [/ (ramen|nouilles?|bo bun|pad thai|soupe chinoise|pho\b)/, 'nouilles'],
    [/ (soupe|veloute|potage|bouillon|gaspacho|minestrone|pot au feu|blanquette|cassoulet|boeuf bourguignon|ragout|choucroute)/, 'plat'],
    [/ (curry|colombo|tikka|dahl|chili|butter chicken)/, 'curry'], [/ (paella|tajine|couscous (royal|poulet|au|merguez)|ratatouille|poelee|gratin|hachis|parmentier|risotto|wok|jambalaya|galettes? (de )?(sarrasin|complete))/, 'poele'],
    [/ (salade de fruits)/, 'fraise'], [/ (salades? (de|cesar|nicoise|composee?|piemontaise|grecque|au)|taboule|coleslaw|crudites)/, 'salade'],
    [/ (omelette|oeufs? (au plat|brouilles?|poches?)|tortilla de patatas)/, 'omelette'], [/ (oeufs?|blancs? d.oeufs?)\b/, 'oeuf'],
    [/ (pancake|crepes?|blinis?)/, 'crepe'], [/ gaufre/, 'gaufre'], [/ (donut|beignet)/, 'donut'], [/ (muffin|cupcake|madeleine|financier)/, 'cupcake'],
    [/ (gateau|cake|brownie|fondant|moelleux|buche|cheesecake|tiramisu|eclair|pain d.epices?|quatre.quarts)/, 'gateau'],
    [/ (the glace|cafe glace|ice tea|coca|soda|limonade|fanta|sprite|oasis|orangina|pepsi|schweppes|energy|red bull|monster|sirop|milk.?shake|cola|tonic|cocktail|boisson (gazeuse|au|a l|energi|rafraich))/, 'soda'],
    [/ (glaces?|sorbet|esquimau|magnum|cornet)\b/, 'glace'], [/ (popcorn|pop corn)/, 'popcorn'], [/ (bonbons?|confiserie|guimauve|haribo|chewing|reglisse|caramels?|sucettes?)/, 'bonbon'],
    [/ (biscuits?|cookies?|sables?|petits? beurres?|speculoos|galettes?|bn\b|prince|oreo|granola|crackers?)/, 'biscuit'],
    [/ (miel|sirop d.erable|sirop d.agave)/, 'miel'], [/ (confiture|gelee|marmelade|sucre)\b/, 'pot'],
    [/ (jus|smoothie|nectar|multivitamine)/, 'jus'], [/ (cafe|cappuccino|latte|expresso|ricore)/, 'cafe'], [/ (the|thes|infusion|tisane|matcha)\b/, 'the'],
    [/ (bieres?|cidre|panache)\b/, 'biere'], [/ (vins?|champagne|prosecco|cremant)\b/, 'vin'], [/ (eau|eaux|evian|vittel|cristaline|volvic|badoit|perrier|hepar)\b/, 'eau'],
    [/ (yaourts?|yogourt|yogurt|yoghourt|skyr|fromage blanc|faisselle|petits? suisses?|cottage|quark|kefir|danette|activia)/, 'yaourt'],
    [/ (creme (fraiche|liquide|legere|entiere|epaisse|anglaise|vegetale)|chantilly|lait|laits|milk|boisson (lactee|vegetale)|lait d.\w+)\b/, 'lait'],
    [/ (fromages?|emmental|comte|mozza(rella)?|feta|cheddar|camembert|brie|chevre|parmesan|raclette|gruyere|roquefort|babybel|kiri|ricotta|mascarpone|halloumi|gouda|reblochon|boursin|burrata|cantal|mimolette|tomme|maroilles|fourme|saint (nectaire|marcellin|felicien|paulin)|morbier|beaufort|munster|bleu|edam|abondance|langres|livarot|coulommiers|pecorino|grana|provolone|manchego)\b/, 'fromage'],
    [/ (beurre|margarine)\b/, 'beurre'], [/ (huiles?|olives?|tapenade)\b/, 'olive'],
    [/ (ketchup|sauce tomate|sauce bolognaise|coulis|concentre de tomates?|tomates? (pelees?|concassees?)|passata)/, 'conserve'], [/ (mayonnaise|moutarde|vinaigrette|vinaigre|pesto|harissa|sauce|rillettes?|pate de)/, 'pot'],
    [/ (sel|epices?|thym|romarin|sauge|origan|poivre|curcuma|paprika|cumin|cannelle)\b/, 'sel'],
    [/ (crevettes?|gambas|langoustines?)/, 'crevette'], [/ (crabe|surimi|tourteau)/, 'crabe'], [/ (homard|langouste|ecrevisse)/, 'homard'], [/ (moules?|huitres?|palourdes?|coquillages?|bulots?|fruits de mer)\b/, 'coquillage'], [/ (calamars?|poulpe|encornet|seiche)/, 'calamar'],
    [/ (thon|saumon|cabillaud|colin|merlu|sardines?|maquereau|truite|poissons?|lieu|soles?|dorade|bar|hareng|anchois|fletan|tilapia|panga|eglefin|lotte|raie|morue|merlan|perche|turbot|rouget|anguille|carpe|julienne|loup|rascasse|roussette|carrelet)\b/, 'poisson'],
    [/ (jambon|jambonneau)/, 'jambon'], [/ (bacon|lardons?|chorizo|salami|saucisson|pancetta|coppa|rosette|charcuterie)/, 'bacon'], [/ (saucisses?|knacks?|merguez|chipolata|boudin|andouille|hot.?dog)/, 'saucisse'],
    [/ (poulet|dinde|volaille|canard|chapon|pintade|aiguillettes?|nuggets?|cordon|oie|caille|chicken)/, 'poulet'],
    [/ (boeuf|steaks?|bifteck|veau|agneau|mouton|porc|filet mignon|entrecote|bavette|viandes?|hache|roti|cotes?|gigot|rumsteck|lapin|foie|rosbif|boulettes?)\b/, 'steak'],
    [/ baguette/, 'baguette'], [/ (naan|pains? plat|fougasse|galette (de )?ble)/, 'pita'], [/ (pains?|tartines?|croutons?|toasts?|biscottes?|wasa|cracottes?|chapelure|mie)\b/, 'pain'],
    [/ (pates|spaghettis?|tagliatelles?|penne|fusilli|macaronis?|lasagnes?|raviolis?|gnocchis?|coquillettes?|farfalle|vermicelles?|torsades?|carbonara|bolognaise|tortellini)\b/, 'pates'],
    [/ (riz|quinoa|semoule|boulgour|couscous|ebly|sarrasin|millet)\b/, 'riz'],
    [/ (avoine|cereales?|muesli|flocons?|corn flakes|ble|orge|epeautre|farine|maizena|levure|son)\b/, 'cereales'],
    [/ (frites?|potatoes|chips)\b/, 'frites'], [/ (patates? douces?|potiron|courge|butternut|potimarron|citrouille)/, 'patatedouce'], [/ (pommes? de terre|patates?|puree|rosti)/, 'patate'],
    [/ (petits? pois|haricots? (verts?|plats?|beurre)|pois gourmands?)/, 'petitspois'],
    [/ (lentilles?|pois chiches?|pois casses?|haricots?|feves?|flageolets?|soja|tofu|tempeh|houmous|edamame|legumineuses?|legumes secs)/, 'legumineuse'],
    [/ banane/, 'banane'], [/ (fraises?|framboises?)/, 'fraise'], [/ (myrtilles?|mures?|cassis|groseilles?|fruits rouges|cranberr)/, 'myrtille'], [/ cerise/, 'cerise'], [/ (raisins?|prunes?|pruneaux?|mirabelles?|figues?|dattes?)/, 'raisin'],
    [/ (oranges?|clementines?|mandarines?|pamplemousses?|agrumes?)/, 'orange'], [/ (citrons?|limes?)\b/, 'citron'], [/ poires?\b/, 'poire'], [/ (peches?|abricots?|nectarines?|brugnons?)/, 'peche'], [/ kiwi/, 'kiwi'], [/ (mangues?|papayes?|litchis?|passion)/, 'mangue'],
    [/ ananas/, 'ananas'], [/ melon/, 'melon'], [/ pasteque/, 'pasteque'], [/ (granny|pommes? vertes?)/, 'pommeverte'], [/ (pommes?|compotes?|fruits?)\b/, 'pomme'],
    [/ (avocats?|guacamole)/, 'avocat'], [/ tomate/, 'tomate'], [/ (carottes?|panais|navets?|radis|betteraves?)/, 'carotte'], [/ (concombres?|courgettes?|cornichons?)/, 'concombre'], [/ aubergine/, 'aubergine'], [/ poivron/, 'poivron'], [/ piment/, 'piment'], [/ champignon/, 'champignon'],
    [/ (oignons?|echalotes?)/, 'oignon'], [/ ail\b/, 'ail'], [/ mais\b/, 'mais'], [/ gingembre/, 'gingembre'], [/ (brocolis?|choux?.fleurs?|legumes?)/, 'brocoli'],
    [/ (salades?|laitue|epinards?|roquette|mache|choux?|kale|endives?|blettes?|poireaux?|celeri|fenouil|asperges?|artichauts?|basilic|persil|herbes?)\b/, 'feuille']
  ];
  const PIC_CAT = { complements: 'proteine', laitier: 'yaourt', viande: 'steak', poisson: 'poisson', oeufs: 'oeuf', feculents: 'cereales', fruitsleg: 'pomme', boissons: 'soda', sucre: 'biscuit', mg: 'olive', plats: 'plat' };
  const picCache = new Map();
  function foodPic(f) {
    const cat = catOf(f), k = (f.name || '') + '|' + cat; if (picCache.has(k)) return picCache.get(k);
    const n = ' ' + norm(f.name || '').replace(/[^a-z0-9%]+/g, ' ').trim() + ' ';
    let id = null, at = 1e9;
    for (const [re, x] of PIC_RULES) { const m = re.exec(n); if (m && m.index < at) { at = m.index; id = x; } }
    if (cat === 'complements' && id !== 'proteine') id = /creatine|vitamin|omega|magnesium|zinc|gelule|comprime|collagene/.test(n) ? 'pilule' : id && id !== 'pot' ? id : 'proteine';
    if (cat === 'boissons' && ['pomme', 'pommeverte', 'orange', 'citron', 'fraise', 'myrtille', 'raisin', 'mangue', 'ananas', 'peche', 'poire'].includes(id)) id = 'jus';
    id = id || PIC_CAT[cat] || 'autre'; if (picCache.size > 3000) picCache.clear(); picCache.set(k, id); return id;
  }
  // ---------- Vraies photos ----------
  // 1) ta photo, 2) la photo du produit (base lightBODY, Open Food Facts, puis sa copie de secours), 3) une vraie photo de l'aliment (Wikipédia), 4) l'image 3D seulement s'il n'y a rien d'autre
  // Le mot qui arrive le plus tôt dans le nom gagne ; à égalité, l'expression la plus longue (« pain au chocolat » avant « pain »)
  const GEN = [[/ (?:skyr)(?![a-z])/, 'Skyr'],
    [/ (?:petits? suisses?)(?![a-z])/, 'Petit-suisse|Petit suisse'],
    [/ (?:fromages? blancs?\b|faisselle|quark\b)(?![a-z])/, 'Fromage blanc|Quark (dairy product)'],
    [/ (?:cottage)(?![a-z])/, 'Cottage cheese'],
    [/ (?:yaourts?|yogh?ourts?|yogh?urts?|yoplait|danone|activia)(?![a-z])/, 'Yogurt|Yoghurt'],
    [/ (?:kefir)(?![a-z])/, 'Kefir'],
    [/ (?:(lait|creme) de coco)(?![a-z])/, 'Coconut milk'], [/ (?:boeuf bourguignon)(?![a-z])/, 'Beef bourguignon'], [/ (?:pates? (brisee|feuilletee|sablee)|feuilletes?)(?![a-z])/, 'Puff pastry'], [/ (?:cidre)(?![a-z])/, 'Cider'], [/ (?:viandes?|gibier|chevreuil|sanglier|cerf|cheval)(?![a-z])/, 'Meat'], [/ (?:rhubarbe)(?![a-z])/, 'Rhubarb'], [/ (?:chataignes?|marrons?)(?![a-z])/, 'Chestnut'], [/ (?:salade de thon)(?![a-z])/, 'Tuna salad'], [/ (?:pois casses?)(?![a-z])/, 'Split pea'],
    [/ (?:(lait|boisson|drink)s? (?:d |a l |aux? |vegetale? )*(amandes?|avoine|soja|coco|noisettes?|riz))(?![a-z])/, 'Plant milk|Almond milk'],
    [/ (?:creme (fraiche|epaisse|liquide|legere|entiere))(?![a-z])/, 'Crème fraîche'],
    [/ (?:chantilly)(?![a-z])/, 'Whipped cream'],
    [/ (?:creme (dessert|brulee|caramel|anglaise|patissiere)|flan|danette|liegeois|mousse au chocolat)(?![a-z])/, 'Chocolate pudding|Custard'],
    [/ (?:riz au lait)(?![a-z])/, 'Rice pudding'],
    [/ (?:laits?\b|milk)(?![a-z])/, 'Milk'],
    [/ (?:emmental|gruyere|fromage rape)(?![a-z])/, 'Emmental cheese'],
    [/ (?:comte|beaufort|abondance)(?![a-z])/, 'Comté cheese|Comté'],
    [/ (?:mozza(rella)?|burrata)(?![a-z])/, 'Mozzarella'],
    [/ (?:feta)(?![a-z])/, 'Feta'],
    [/ (?:cheddar)(?![a-z])/, 'Cheddar cheese'],
    [/ (?:camembert|coulommiers)(?![a-z])/, 'Camembert'],
    [/ (?:brie\b)(?![a-z])/, 'Brie'],
    [/ (?:chevre)(?![a-z])/, 'Goat cheese'],
    [/ (?:parmesan|grana|pecorino|parmigiano)(?![a-z])/, 'Parmesan'],
    [/ (?:raclette)(?![a-z])/, 'Raclette'],
    [/ (?:bleu\b|roquefort|fourme|gorgonzola)(?![a-z])/, 'Roquefort|Blue cheese'],
    [/ (?:ricotta|mascarpone)(?![a-z])/, 'Ricotta'],
    [/ (?:gouda|edam|mimolette)(?![a-z])/, 'Gouda cheese'],
    [/ (?:reblochon|tomme|saint nectaire|morbier|cantal|munster|maroilles)(?![a-z])/, 'Reblochon'],
    [/ (?:halloumi)(?![a-z])/, 'Halloumi'],
    [/ (?:fromages? frais|philadelphia|saint moret|boursin|kiri|vache qui rit|babybel)(?![a-z])/, 'Cream cheese'],
    [/ (?:fromages?)(?![a-z])/, 'Cheese'],
    [/ (?:beurre\b(?! de)|margarine)(?![a-z])/, 'Butter'],
    [/ (?:(beurre|puree|creme) (de |d )?(cacahuetes?|amandes?|cajou|noisettes?)|peanut butter)(?![a-z])/, 'Peanut butter'],
    [/ (?:oeufs? durs?)(?![a-z])/, 'Boiled egg'],
    [/ (?:oeufs? (au |sur le )plat)(?![a-z])/, 'Fried egg'],
    [/ (?:oeufs? brouilles?)(?![a-z])/, 'Scrambled eggs'],
    [/ (?:omelette|tortilla de patatas)(?![a-z])/, 'Omelette'],
    [/ (?:blancs? d (oeufs?))(?![a-z])/, 'Egg white'],
    [/ (?:oeufs?)(?![a-z])/, 'Chicken egg|Egg carton|Eggs as food'],
    [/ (?:(blancs?|filets?|escalopes?|aiguillettes?|emince) (de |d )?(poulet|volaille)|poulet (blanc|filet|escalope|poitrine))(?![a-z])/, 'Chicken breast|Chicken as food'],
    [/ (?:nuggets?|cordons? bleus?|poulet pane|tenders)(?![a-z])/, 'Chicken nugget'],
    [/ (?:(cuisses?|pilons?|hauts? de cuisse) (de |d )?poulet|poulet,? (cuisse|pilon|haut de cuisse))(?![a-z])/, 'Chicken leg|Fried chicken'],
    [/ (?:ailes? (de |d )?poulet|poulet,? aile|wings)(?![a-z])/, 'Buffalo wing'],
    [/ (?:poulet|volaille|chicken|chapon|pintade|coquelet)(?![a-z])/, 'Roast chicken|Chicken as food'],
    [/ (?:((blancs?|filets?|escalopes?|aiguillettes?|emince) (de |d )?)?dinde)(?![a-z])/, 'Turkey as food|Turkey meat'],
    [/ (?:canard|magret)(?![a-z])/, 'Duck as food|Magret'],
    [/ (?:steaks? haches?|viande hachee|boeuf hache|hache de boeuf|bifteck hache)(?![a-z])/, 'Ground beef'],
    [/ (?:steaks?|bifteck|entrecote|bavette|rumsteck|faux filet|onglet|tournedos)(?![a-z])/, 'Steak'],
    [/ (?:boeuf|roti de boeuf|rosbif|carpaccio)(?![a-z])/, 'Beef'],
    [/ (?:veau)(?![a-z])/, 'Veal'],
    [/ (?:agneau|gigot|mouton)(?![a-z])/, 'Lamb and mutton'],
    [/ (?:porc\b|filet mignon|echine|travers)(?![a-z])/, 'Pork chop|Pork'],
    [/ (?:jambon (cru|sec|de bayonne|serrano|de parme)|prosciutto|coppa|bresaola|viande des grisons)(?![a-z])/, 'Prosciutto'],
    [/ (?:jambons?|jambonneau)(?![a-z])/, 'Ham'],
    [/ (?:bacon|lardons?|poitrine fumee|pancetta)(?![a-z])/, 'Bacon'],
    [/ (?:saucisson|salami|chorizo|rosette|fuet)(?![a-z])/, 'Saucisson'],
    [/ (?:saucisses?|knacks?|merguez|chipolatas?|boudin|andouillette)(?![a-z])/, 'Sausage'],
    [/ (?:pate (de campagne|en croute|de foie)|rillettes?|terrine|foie gras|mousse de foie)(?![a-z])/, 'Pâté'],
    [/ (?:foie\b|rognons?|abats)(?![a-z])/, 'Liver (food)'],
    [/ (?:lapin)(?![a-z])/, 'Rabbit as food'],
    [/ (?:kebab|doner|gyros)(?![a-z])/, 'Doner kebab'],
    [/ (?:saumon fume|truite fumee)(?![a-z])/, 'Smoked salmon'],
    [/ (?:saumon|truite)(?![a-z])/, 'Salmon as food'],
    [/ (?:thon\b)(?![a-z])/, 'Canned tuna|Tuna as food|Canned fish'],
    [/ (?:cabillaud|morue|colin|merlu|lieu\b|eglefin|merlan|poisson blanc)(?![a-z])/, 'Cod as food'],
    [/ (?:sardines?|anchois)(?![a-z])/, 'Sardines as food'],
    [/ (?:maquereaux?|hareng)(?![a-z])/, 'Mackerel as food'],
    [/ (?:poissons? pane|batonnets? (de )?poisson|fish)(?![a-z])/, 'Fish finger|Fish fingers'],
    [/ (?:poissons?|dorade|bar\b|sole\b|fletan|tilapia|panga|raie|lotte|truites?|perche|turbot)(?![a-z])/, 'Fish as food'],
    [/ (?:(noix de )?(st|saint) jacques|crevettes?|gambas|langoustines?)(?![a-z])/, 'Shrimp and prawn as food'],
    [/ (?:moules?\b)(?![a-z])/, 'Mussel'],
    [/ (?:huitres?|palourdes?|coquillages?|bulots?|fruits de mer)(?![a-z])/, 'Oyster'],
    [/ (?:calamars?|encornets?|poulpe|seiche)(?![a-z])/, 'Squid as food|Fried calamari'],
    [/ (?:crabe|surimi|tourteau|homard|langouste)(?![a-z])/, 'Crab stick'],
    [/ (?:sushis?|maki|sashimi|california)(?![a-z])/, 'Sushi'],
    [/ (?:whey|proteines? (en poudre|isolate?|de lactoserum|vegetale)|isolate?|caseine|gainer|shaker)(?![a-z])/, 'Whey protein|Bodybuilding supplement'],
    [/ (?:barres? (proteinees?|energetiques?|de cereales|cerealieres?)|protein bar)(?![a-z])/, 'Protein bar|Energy bar'],
    [/ (?:creatine|bcaa)(?![a-z])/, 'Bodybuilding supplement'],
    [/ (?:vitamines?|omega|magnesium|zinc\b|gelules?|comprimes?|collagene|complement)(?![a-z])/, 'Dietary supplement'],
    [/ (?:avoine|porridge|muesli|overnight oats)(?![a-z])/, 'Rolled oats|Oatmeal'],
    [/ (?:cereales?|corn flakes|granola)(?![a-z])/, 'Breakfast cereal'],
    [/ (?:riz (complet|brun|rouge|sauvage))(?![a-z])/, 'Brown rice'],
    [/ (?:riz\b|risotto)(?![a-z])/, 'Cooked rice|White rice'],
    [/ (?:quinoa)(?![a-z])/, 'Quinoa'],
    [/ (?:semoule|couscous|boulgour)(?![a-z])/, 'Couscous'],
    [/ (?:lentilles?|dahl|dal\b)(?![a-z])/, 'Lentil'],
    [/ (?:pois chiches?|houmous|falafels?)(?![a-z])/, 'Chickpea'],
    [/ (?:haricots? (rouges?|blancs?|noirs?)|chili|flageolets?|feves?|cassoulet)(?![a-z])/, 'Kidney bean'],
    [/ (?:soja|tofu|tempeh|edamame|seitan)(?![a-z])/, 'Tofu'],
    [/ (?:pates\b|penne|fusilli|macaronis?|coquillettes?|farfalle|torsades?|nouilles|ramen)(?![a-z])/, 'Pasta|Penne'],
    [/ (?:spaghettis?|tagliatelles?|linguines?|vermicelles?)(?![a-z])/, 'Spaghetti'],
    [/ (?:bolognaise|bolognese|carbonara)(?![a-z])/, 'Spaghetti alla bolognese|Bolognese sauce'],
    [/ (?:lasagnes?|cannellonis?|moussaka)(?![a-z])/, 'Lasagna'],
    [/ (?:raviolis?|tortellinis?|gnocchis?)(?![a-z])/, 'Ravioli'],
    [/ (?:baguette)(?![a-z])/, 'Baguette'],
    [/ (?:pains? (complet|aux cereales|integral|de seigle|noir|proteine)|wasa)(?![a-z])/, 'Whole wheat bread|Brown bread'],
    [/ (?:pains? de mie|toasts?|pain burger|buns?|brioches? burger)(?![a-z])/, 'Sliced bread|White bread'],
    [/ (?:biscottes?|cracottes?|pains? grilles?|craquants?)(?![a-z])/, 'Rusk'],
    [/ (?:wraps?|tortillas?|galettes? de (ble|mais)|naan|pita)(?![a-z])/, 'Flour tortilla|Tortilla'],
    [/ (?:galettes? (de )?riz|galettes? souffl\w*)(?![a-z])/, 'Puffed rice cakes|Puffed rice cake|Puffed grain'],
    [/ (?:pains?\b|tartines?)(?![a-z])/, 'Bread'],
    [/ (?:farine|maizena|levure|chapelure|fecule)(?![a-z])/, 'Flour'],
    [/ (?:croissants?|viennoiserie)(?![a-z])/, 'Croissant'],
    [/ (?:pains? au chocolat|chocolatine|pains? aux raisins)(?![a-z])/, 'Pain au chocolat'],
    [/ (?:brioches?|pains? au lait)(?![a-z])/, 'Brioche'],
    [/ (?:pancakes?|blinis?)(?![a-z])/, 'Pancake'],
    [/ (?:crepes?|galettes? (de )?sarrasin)(?![a-z])/, 'Crêpe'],
    [/ (?:gaufres?)(?![a-z])/, 'Waffle'],
    [/ (?:patates? douces?)(?![a-z])/, 'Sweet potato'],
    [/ (?:frites?|potatoes)(?![a-z])/, 'French fries'],
    [/ (?:chips|tortilla chips|doritos|pringles)(?![a-z])/, 'Potato chip'],
    [/ (?:puree (de )?pommes? de terre|puree\b(?! de (cacah|amand|cajou|nois)))(?![a-z])/, 'Mashed potato'],
    [/ (?:pommes? de terre|patates?|rosti|gratin dauphinois)(?![a-z])/, 'Potato'],
    [/ (?:bananes?)(?![a-z])/, 'Banana'],
    [/ (?:pommes?\b(?! de terre))(?![a-z])/, 'Apple'],
    [/ (?:compotes?)(?![a-z])/, 'Apple sauce'],
    [/ (?:poires?\b)(?![a-z])/, 'Pear'],
    [/ (?:oranges?\b)(?![a-z])/, 'Orange (fruit)'],
    [/ (?:clementines?|mandarines?)(?![a-z])/, 'Clementine'],
    [/ (?:citrons?|limes?\b)(?![a-z])/, 'Lemon'],
    [/ (?:pamplemousses?|pomelos?)(?![a-z])/, 'Grapefruit'],
    [/ (?:fraises?)(?![a-z])/, 'Strawberry'],
    [/ (?:framboises?)(?![a-z])/, 'Raspberry'],
    [/ (?:myrtilles?|cassis|mures?\b|fruits rouges)(?![a-z])/, 'Blueberry'],
    [/ (?:cerises?)(?![a-z])/, 'Cherry'],
    [/ (?:raisins?\b)(?![a-z])/, 'Grape'],
    [/ (?:raisins? secs?|abricots? secs?|fruits secs|dattes?|pruneaux?|figues? seches?|cranberr\w*)(?![a-z])/, 'Raisin'],
    [/ (?:peches?\b|nectarines?|brugnons?)(?![a-z])/, 'Peach'],
    [/ (?:abricots?)(?![a-z])/, 'Apricot'],
    [/ (?:prunes?\b|mirabelles?|quetsches?)(?![a-z])/, 'Plum'],
    [/ (?:figues?)(?![a-z])/, 'Fig'],
    [/ (?:kiwis?)(?![a-z])/, 'Kiwifruit'],
    [/ (?:mangues?|papayes?)(?![a-z])/, 'Mango'],
    [/ (?:ananas)(?![a-z])/, 'Pineapple'],
    [/ (?:melons?)(?![a-z])/, 'Cantaloupe'],
    [/ (?:pasteques?)(?![a-z])/, 'Watermelon'],
    [/ (?:noix de coco|coco\b)(?![a-z])/, 'Coconut'],
    [/ (?:grenades?)(?![a-z])/, 'Pomegranate'],
    [/ (?:salades? de fruits|fruits?\b)(?![a-z])/, 'Fruit salad'],
    [/ (?:avocats?|guacamole)(?![a-z])/, 'Avocado'],
    [/ (?:tomates? cerises?)(?![a-z])/, 'Cherry tomato'],
    [/ (?:tomates?\b)(?![a-z])/, 'Tomato'],
    [/ (?:concombres?|cornichons?)(?![a-z])/, 'Cucumber'],
    [/ (?:courgettes?)(?![a-z])/, 'Zucchini'],
    [/ (?:aubergines?)(?![a-z])/, 'Eggplant'],
    [/ (?:poivrons?|piments?)(?![a-z])/, 'Bell pepper'],
    [/ (?:ratatouille|poelee)(?![a-z])/, 'Ratatouille'],
    [/ (?:carottes?)(?![a-z])/, 'Carrot'],
    [/ (?:betteraves?|navets?|panais|radis)(?![a-z])/, 'Beetroot'],
    [/ (?:brocolis?)(?![a-z])/, 'Broccoli'],
    [/ (?:choux? fleurs?)(?![a-z])/, 'Cauliflower'],
    [/ (?:choux?\b|choucroute|kale)(?![a-z])/, 'Cabbage'],
    [/ (?:haricots? (verts?|plats?|beurre))(?![a-z])/, 'Green bean'],
    [/ (?:petits? pois|pois gourmands?)(?![a-z])/, 'Pea'],
    [/ (?:epinards?|blettes?|oseille)(?![a-z])/, 'Spinach'],
    [/ (?:salades?\b|laitues?|roquette|mache|mesclun|endives?|crudites)(?![a-z])/, 'Lettuce'],
    [/ (?:champignons?|cepes?|girolles?)(?![a-z])/, 'Edible mushroom|Agaricus bisporus'],
    [/ (?:oignons?|echalotes?|ail\b)(?![a-z])/, 'Onion'],
    [/ (?:poireaux?|fenouil|celeri)(?![a-z])/, 'Leek'],
    [/ (?:asperges?)(?![a-z])/, 'Asparagus'],
    [/ (?:artichauts?)(?![a-z])/, 'Artichoke'],
    [/ (?:mais\b|pop ?corn|polenta)(?![a-z])/, 'Corn on the cob|Sweet corn'],
    [/ (?:courges?|potirons?|potimarrons?|butternut|citrouilles?)(?![a-z])/, 'Butternut squash'],
    [/ (?:soupes?|potages?|veloutes?|bouillons?|gaspacho)(?![a-z])/, 'Soup'],
    [/ (?:legumes?|macedoine|jardiniere)(?![a-z])/, 'Vegetable'],
    [/ (?:amandes?)(?![a-z])/, 'Almond'],
    [/ (?:noix( de (pecan|macadamia|grenoble))?)(?![a-z])/, 'Walnut'],
    [/ (?:(noix de )?cajou|noisettes?|pistaches?)(?![a-z])/, 'Cashew'],
    [/ (?:cacahuetes?|arachides?)(?![a-z])/, 'Peanut'],
    [/ (?:graines?|chia|lin\b|sesame|tournesol)(?![a-z])/, 'Chia seed'],
    [/ (?:huiles?)(?![a-z])/, 'Olive oil'],
    [/ (?:olives?|tapenade)(?![a-z])/, 'Olive'],
    [/ (?:mayonnaise|aioli|sauce (blanche|burger|samourai|algerienne|tartare|cesar))(?![a-z])/, 'Mayonnaise'],
    [/ (?:ketchup|sauce (barbecue|bbq))(?![a-z])/, 'Ketchup'],
    [/ (?:moutardes?|vinaigrettes?|vinaigres?)(?![a-z])/, 'Mustard (condiment)'],
    [/ (?:sauces? tomates?|coulis|passata|concentre|pulpe de tomate)(?![a-z])/, 'Tomato sauce'],
    [/ (?:pesto)(?![a-z])/, 'Pesto'],
    [/ (?:sauces?|harissa|tzatziki)(?![a-z])/, 'Sauce'],
    [/ (?:sel\b|poivre|epices?|curry|paprika|cannelle|herbes|basilic|persil)(?![a-z])/, 'Spice'],
    [/ (?:sucre\b|edulcorant|stevia|cassonade)(?![a-z])/, 'Sugar'],
    [/ (?:miel\b|sirop d (agave|erable))(?![a-z])/, 'Honey'],
    [/ (?:confitures?|gelee|marmelade)(?![a-z])/, 'Fruit preserves|Jam'],
    [/ (?:pates? a tartiner|nutella)(?![a-z])/, 'Chocolate spread|Nutella'],
    [/ (?:chocolat noir|cacao)(?![a-z])/, 'Dark chocolate'],
    [/ (?:chocolats?|kinder|twix|snickers|mars\b|kitkat)(?![a-z])/, 'Chocolate bar|Chocolate'],
    [/ (?:bonbons?|haribo|guimauves?|caramels?|nougat)(?![a-z])/, 'Gummy candy|Candy'],
    [/ (?:biscuits?|petits? beurres?|sables?|gateaux? secs|oreo|speculoos)(?![a-z])/, 'Biscuit'],
    [/ (?:cookies?)(?![a-z])/, 'Chocolate chip cookie'],
    [/ (?:madeleines?|quatre quarts|cakes?\b)(?![a-z])/, 'Madeleine (cake)'],
    [/ (?:muffins?|cupcakes?)(?![a-z])/, 'Muffin'],
    [/ (?:brownies?|fondant|moelleux)(?![a-z])/, 'Chocolate brownie'],
    [/ (?:gateaux?|patisserie|eclairs?)(?![a-z])/, 'Chocolate cake|Cake'],
    [/ (?:tartes?)(?![a-z])/, 'Apple pie|Tart'],
    [/ (?:glaces?|sorbets?|magnum|esquimau)(?![a-z])/, 'Ice cream'],
    [/ (?:beignets?|donuts?|churros)(?![a-z])/, 'Doughnut'],
    [/ (?:pizzas?)(?![a-z])/, 'Pizza'],
    [/ (?:(ham|cheese)?burgers?|big mac)(?![a-z])/, 'Cheeseburger|Hamburger'],
    [/ (?:sandwich(s|es)?|panini|croque|club|bagel|jambon beurre)(?![a-z])/, 'Sandwich'],
    [/ (?:tacos?|burritos?|fajitas?|quesadilla)(?![a-z])/, 'Taco'],
    [/ (?:quiches?)(?![a-z])/, 'Quiche'],
    [/ (?:salades? (composee|nicoise|cesar|piemontaise|de riz|de pates|grecque)|taboule)(?![a-z])/, 'Salade niçoise|Salad'],
    [/ (?:nems?|rouleaux? de printemps|samoussas?|raviolis? vapeur|gyozas?)(?![a-z])/, 'Spring roll'],
    [/ (?:paella)(?![a-z])/, 'Paella'],
    [/ (?:plats?|gratin|hachis|parmentier|blanquette|bourguignon)(?![a-z])/, 'Hachis parmentier|Shepherd\'s pie'],
    [/ (?:eaux?\b)(?![a-z])/, 'Bottled water|Drinking water'],
    [/ (?:cafes?\b|expresso|cappuccino|latte)(?![a-z])/, 'Coffee'],
    [/ (?:thes?\b|infusion|tisane|matcha)(?![a-z])/, 'Tea'],
    [/ (?:chocolat chaud|chocolat en poudre|nesquik)(?![a-z])/, 'Hot chocolate'],
    [/ (?:jus|smoothies?|nectar)(?![a-z])/, 'Orange juice'],
    [/ (?:cola\b|coca|pepsi)(?![a-z])/, 'Cola'],
    [/ (?:sodas?|limonade|orangina|oasis|schweppes|fanta|sprite|ice tea|the glace|sirop( de (menthe|grenadine|fraise|citron|peche))?)(?![a-z])/, 'Soft drink'],
    [/ (?:energy|red ?bull|monster|boisson energisante)(?![a-z])/, 'Energy drink'],
    [/ (?:vins?\b|champagne)(?![a-z])/, 'Wine'],
    [/ (?:bieres?)(?![a-z])/, 'Beer'],
    [/ (?:rhum|vodka|whisky|gin\b|cocktail|pastis|liqueur)(?![a-z])/, 'Cocktail']];
  const genCache = new Map();
  function genTitle(f) {
    const cat = catOf(f), k = (f.name || '') + '|' + cat; if (genCache.has(k)) return genCache.get(k);
    const n = ' ' + norm(f.name || '').replace(/[^a-z0-9%]+/g, ' ').trim() + ' ';
    let t = '', at = 1e9, len = 0;
    for (const [re, x] of GEN) { const m = re.exec(n); if (m && (m.index < at || (m.index === at && m[0].length > len))) { at = m.index; len = m[0].length; t = x; } }
    if (cat === 'complements' && !/protein|supplement|bar$/i.test(t)) t = /whey|prote|isolat|casein|gainer/.test(n) ? 'Whey protein|Bodybuilding supplement' : /creatin|bcaa/.test(n) ? 'Bodybuilding supplement' : 'Dietary supplement';
    if (cat === 'boissons' && /^(Apple|Orange|Lemon|Strawberry|Grape|Mango|Pineapple|Peach|Pear|Blueberry|Raspberry|Pomegranate|Grapefruit|Clementine)\b/.test(t) && !/juice/i.test(t)) t = 'Orange juice';
    if (genCache.size > 3000) genCache.clear(); genCache.set(k, t); return t;
  }
  // Photos libres trouvées par titre d'article ; gardées 60 jours pour ne pas redemander
  const GEN_LS = 'lightbody.photosgen';
  let gen = {}; try { const g = JSON.parse(localStorage.getItem(GEN_LS) || 'null'); if (g && Date.now() - g.at < 60 * 864e5) gen = g.v; } catch {}
  const genWant = new Set(); let genT = null, genKo = 0;
  function genPhoto(f) {
    const ts = genTitle(f); if (!ts) return null;
    for (const t of ts.split('|')) { const g = gen[t]; if (g?.u && !imgKo.has(g.u)) return g.u; if (!g) genAsk(t); }
    return null;
  }
  function genAsk(t) { if (genKo > 2 || !navigator.onLine) return; genWant.add(t); clearTimeout(genT); genT = setTimeout(genLoad, 250); }
  async function genLoad() {
    const l = [...genWant].slice(0, 50); if (!l.length) return; l.forEach(t => genWant.delete(t));
    try {
      const r = await fetchT('https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*&redirects=1&prop=pageimages&piprop=thumbnail%7Cname&pithumbsize=250&pilimit=50&pilicense=free&titles=' + encodeURIComponent(l.join('|')), 9000);
      if (!r.ok) throw new Error('refus ' + r.status);
      const q = (await r.json()).query || {}, vers = new Map([...(q.normalized || []), ...(q.redirects || [])].map(x => [x.from, x.to])), pages = new Map((q.pages || []).map(p => [p.title, p]));
      for (const t of l) {
        let x = t; for (let i = 0; i < 4 && vers.has(x); i++) x = vers.get(x);
        const p = pages.get(x), u = p?.thumbnail?.source;
        gen[t] = wikiOk(u) ? { u: u.split('?')[0], n: p.pageimage } : { u: null };
      }
      genKo = 0; try { localStorage.setItem(GEN_LS, JSON.stringify({ at: Date.now(), v: gen })); } catch {}
      for (const box of document.querySelectorAll('.thumb.pic[data-g]')) if (!box.querySelector('img')) poserGen(box);
    } catch (e) {
      genErr = e?.name === 'AbortError' ? 'muet' : e?.message || 'bloqué'; ++genKo;
      if (!genUn) { genUn = true; for (const t of l.slice(0, 24)) await genSeul(t); genUn = false; if (genKo <= 2) l.slice(24).forEach(t => genWant.add(t)); } // la demande groupée est refusée : un aliment à la fois, par l'autre entrée de Wikipédia
    }
    if (genWant.size) { clearTimeout(genT); genT = setTimeout(genLoad, genKo ? 4000 : 250); }
  }
  let genErr = '', genUn = false;
  const wikiOk = u => /^https:\/\/[a-z.]*wikimedia\.org\//.test(u || '') && !/\.svg/i.test(u);
  async function genSeul(t) {
    try {
      const r = await fetchT('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(t.replace(/ /g, '_')) + '?redirect=true', 8000); if (r.status === 404) { gen[t] = { u: null }; return; } if (!r.ok) { genErr = 'refus ' + r.status; return; }
      const j = await r.json(), u = j.thumbnail?.source; gen[t] = wikiOk(u) ? { u: u.split('?')[0], n: decodeURIComponent((j.originalimage?.source || u).split('?')[0].split('/').pop()) } : { u: null };
      if (gen[t].u) { genKo = 0; try { localStorage.setItem(GEN_LS, JSON.stringify({ at: Date.now(), v: gen })); } catch {} for (const box of document.querySelectorAll('.thumb.pic[data-g]')) if (!box.querySelector('img')) poserGen(box); }
    } catch (e) { genErr = e?.name === 'AbortError' ? 'muet' : 'bloqué'; }
  }
  function poserGen(box) {
    for (const t of (box.dataset.g || '').split('|')) { const u = gen[t]?.u; if (t && !gen[t]) genAsk(t); if (u && !imgKo.has(u)) { box.insertAdjacentHTML('beforeend', `<img class="gen" src="${esc(u)}" alt="">`); return; } }
  }

  const imgKo = new Set(), imgTried = new Set(), photoOf = new Map(); // adresses en panne, produits déjà cherchés, photos trouvées (pendant cette ouverture)
  const isOff = u => /^https:\/\/images\.openfoodfacts\./.test(u || ''), own = u => /^data:image\//.test(u || '');
  // Serveur d'images d'Open Food Facts injoignable depuis ce téléphone (souvent muet, sans erreur) : on le teste à l'ouverture, on le retient 6 h et tout passe par la copie de secours
  const OFFKO_LS = 'lightbody.offko', OFFTEST = 'https://images.openfoodfacts.org/images/products/326/385/988/3713/front_fr.19.100.jpg'; let offKo = false, offSeen = false, offFails = 0;
  try { offKo = Date.now() - Number(localStorage.getItem(OFFKO_LS) || 0) < 6 * 36e5; } catch {}
  function offMark(ok) {
    if (ok) { offSeen = true; offFails = 0; if (offKo) { offKo = false; try { localStorage.removeItem(OFFKO_LS); } catch {} } }
    else if (!offSeen && navigator.onLine && ++offFails >= 2 && !offKo) { offKo = true; try { localStorage.setItem(OFFKO_LS, Date.now()); } catch {} offBascule(); }
  }
  // Les photos déjà à l'écran qui attendent un serveur muet passent tout de suite par la copie de secours
  function offBascule() {
    for (const im of document.querySelectorAll('.thumb.pic img')) if (isOff(im.getAttribute('src')) && !(im.complete && im.naturalWidth > 1)) {
      const box = im.closest('.thumb'), code = box.dataset.c; im.remove();
      if (!secours(box) && code) chercher(Object.values(S.foods).find(x => x.code === code) || { code, key: 'off:' + code }, true);
    }
  }
  const photoOk = u => u && !imgKo.has(u) && !(offKo && isOff(u));
  // Ordre : ta photo, puis la copie officielle d'Open Food Facts (toujours là), puis leur serveur direct quand il a prouvé qu'il répond ou qu'il est le seul à avoir la photo
  const photoSrc = f => { if (own(f.img)) return f.img; const l = [f.code && photoOf.get(f.code), f.img, f.code && f.img2].filter(photoOk); return (!offSeen && l.find(u => !isOff(u))) || l[0] || null; };
  const thumb = (f, big) => { const i = Math.max(0, PICS.indexOf(foodPic(f))), p = photoSrc(f), g = p || f.code ? null : genPhoto(f), b = f.code && !own(p) && [f.img2, f.img].find(u => u && u !== p && !imgKo.has(u)) || '';
    return `<span class="thumb pic${big ? ' big' : ''}" style="--ic:${foodIcon(f)[1]};--px:${i % PIC_COLS / (PIC_COLS - 1) * 100}%;--py:${(i / PIC_COLS | 0) / (PIC_ROWS - 1) * 100}%" ${f.code ? `data-c="${esc(f.code)}"` : `data-g="${esc(genTitle(f))}"`}${b ? ` data-b="${esc(b)}"` : ''} aria-hidden="true"><i></i>${p ? `<img src="${esc(p)}" alt="" loading="lazy">` : g ? `<img class="gen" src="${esc(g)}" alt="" loading="lazy">` : ''}</span>`; };
  // Passe tout de suite à la même photo sur l'autre serveur (copie officielle ou serveur direct). Faux s'il n'y en a pas
  function secours(box) {
    const u = box.dataset.b, code = box.dataset.c; if (!u || !photoOk(u)) return false;
    delete box.dataset.b; if (isOff(u)) { box.insertAdjacentHTML('beforeend', `<img src="${esc(u)}" alt="">`); return true; }
    photoOf.set(code, u); garder(); const mine = S.foods['off:' + code]; if (mine && !own(mine.img)) { mine.img = u; saveSoon(); }
    box.insertAdjacentHTML('beforeend', `<img src="${esc(u)}" alt="">`); return true;
  }
  let saveT = null; const saveSoon = () => { clearTimeout(saveT); saveT = setTimeout(save, 600); };
  // Essaie vraiment de charger une photo (un serveur muet compte comme une panne au bout de 7 s)
  const charge = (u, ms = 7000) => new Promise(ok => { const i = new Image(), t = setTimeout(() => fin(false), ms), fin = r => { clearTimeout(t); i.onload = i.onerror = null; if (!r) i.src = ''; if (isOff(u)) offMark(r); ok(r); }; i.onload = () => fin(i.naturalWidth > 1); i.onerror = () => fin(false); i.src = u; });
  // Copie de secours officielle des photos d'Open Food Facts (dépôt public AWS), rangée par code-barres et numéro de photo
  const dossierOff = code => { const c = String(code).padStart(13, '0'); return `${c.slice(0, 3)}/${c.slice(3, 6)}/${c.slice(6, 9)}/${c.slice(9)}`; };
  const awsUrl = (code, id) => `https://openfoodfacts-images.s3.eu-west-3.amazonaws.com/data/${dossierOff(code)}/${id}.400.jpg`;
  // Photo de face d'un produit, lue dans la structure actuelle d'Open Food Facts (images.selected.front.LANGUE : numéro de la photo + révision) ou dans l'ancienne (images.front_LANGUE).
  // Emballage français d'abord. Donne l'adresse sur leur serveur et celle de la même photo dans leur copie publique
  function photosOff(p) {
    const im = p?.images || {}, neuf = !!(im.selected || im.uploaded), code = p?.code, leg = re => Object.fromEntries(Object.entries(im).filter(([k]) => re.test(k)).map(([k, v]) => [k.slice(k.indexOf('_') + 1), v]));
    const sel = neuf ? im.selected?.front || {} : leg(/^front_[a-z]{2,3}$/), ls = [...new Set(['fr', p?.lang, p?.lc, 'en', ...Object.keys(sel)])].filter(x => x && sel[x]), pret = p?.image_front_small_url || p?.image_front_url || null;
    if (!code) return { direct: pret, copie: null, autres: [] };
    const x = sel[ls[0]], prises = new Set((neuf ? ['ingredients', 'nutrition', 'packaging'].flatMap(k => Object.values(im.selected?.[k] || {})) : Object.values(leg(/^(ingredients|nutrition|packaging)_[a-z]{2,3}$/))).map(v => String(v?.imgid)));
    const ids = [...new Set(ls.map(l => sel[l].imgid).filter(Boolean).map(String))], libres = Object.keys(neuf ? im.uploaded || {} : im).filter(k => /^\d+$/.test(k) && !prises.has(k) && !ids.includes(k)).sort((a, b) => a - b);
    const cop = [...ids, ...(ids.length ? [] : libres.slice(0, 1))].map(i => awsUrl(code, i));
    return { direct: x?.rev != null ? `https://images.openfoodfacts.org/images/products/${dossierOff(code)}/front_${ls[0]}.${x.rev}.200.jpg` : pret, copie: cop[0] || null, autres: cop.slice(1), vide: !x && !pret && !libres.length };
  }
  // Lance plusieurs adresses avec un petit décalage : la première qui s'affiche vraiment gagne
  const course = l => new Promise(ok => { let reste = l.length, fini = false; if (!reste) return ok(null);
    for (const [u, d] of l) setTimeout(async () => { const bon = !fini && await charge(u, 9000); if (!fini && bon) { fini = true; ok(u); } else if (!fini && !bon) imgKo.add(u); if (!--reste && !fini) ok(null); }, d); });
  const GARDE_LS = 'lightbody.photos'; // photos trouvées pour des produits que tu n'as pas enregistrés (adresses seulement)
  try { for (const [c, u] of Object.entries(JSON.parse(localStorage.getItem(GARDE_LS) || '{}'))) photoOf.set(c, u); } catch {}
  const garder = () => { try { localStorage.setItem(GARDE_LS, JSON.stringify(Object.fromEntries([...photoOf].filter(([, u]) => !own(u)).slice(-400)))); } catch {} };
  // Open Food Facts n'accepte que 15 fiches par minute : les photos se demandent par lots de 25 au moteur de recherche (autre serveur), et une fiche seule seulement s'il en reste
  const fiches = new Map(), fichesT = []; // code → fiche ; heures des dernières fiches demandées
  const ficheLibre = () => { const t = Date.now(); while (fichesT.length && t - fichesT[0] > 60e3) fichesT.shift(); if (fichesT.length >= 9) return false; fichesT.push(t); return true; };
  async function lotFiches(codes) {
    const l = [...new Set(codes.map(String))].filter(c => cloud.okCode(c) && !fiches.has(c));
    for (let i = 0; i < l.length; i += 25) try {
      const k = l.slice(i, i + 25), j = await (await fetchT(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(`code:(${k.map(c => `"${c}"`).join(' OR ')})`)}&page_size=25&langs=fr,en&fields=code,lang,lc,images,image_front_small_url`, 12000)).json(), nu = c => String(c).replace(/^0+/, '');
      for (const h of j.hits || []) { const c = k.find(x => nu(x) === nu(h.code)); if (c) fiches.set(c, { ...h, code: c }); }
    } catch {}
  }
  async function ficheOff(code) {
    if (fiches.has(code)) return fiches.get(code);
    if (!ficheLibre()) return undefined; // trop de demandes : on réessaiera
    try { const r = await fetchT(`${OFF}/api/v2/product/${encodeURIComponent(code)}.json?fields=code,lang,lc,images,image_front_small_url,image_front_url`, 9000); if (r.status === 429) { for (let i = 0; i < 9; i++) fichesT.push(Date.now()); return undefined; }
      const j = await r.json(), p = j.product ? { ...j.product, code } : null; fiches.set(code, p); return p; } catch { return undefined; }
  }
  const pourquoi = new Map(); // code → raison de l'absence de photo
  // Cherche la photo d'un produit et ne garde que celle qui s'affiche vraiment
  async function fetchPhoto(f, again) {
    if (!f || !f.code || (photoSrc(f) && !again) || imgTried.has(f.code)) return null;
    imgTried.add(f.code); let url = await cloud.photo(f.code).catch(() => null);
    if (!url) {
      const p = await ficheOff(f.code), v = p ? photosOff(p) : {}, l = [];
      if (v.direct && !offKo) l.push([v.direct, offSeen ? 0 : 1500]);
      if (f.img2 || v.copie) l.push([f.img2 || v.copie, offSeen && v.direct ? 1500 : 0]);
      url = await course(l.filter(([u]) => !imgKo.has(u)));
      for (const u of v.autres || []) if (!url && await charge(u)) url = u;
      if (!url && v.direct) url = await miniPhoto(v.direct, 15000).catch(() => null); // serveur direct lent : on lui laisse le temps, et on garde la photo
      if (!url && p === undefined) { imgTried.delete(f.code); pourquoi.set(f.code, 'plus tard'); return null; }
      if (!url) pourquoi.set(f.code, p === null ? 'inconnu d’Open Food Facts' : v.vide ? 'aucune photo chez eux' : 'photo pas encore dans la copie');
    }
    if (!url) return null;
    pourquoi.delete(f.code); photoOf.set(f.code, url); const mine = S.foods[f.key];
    if (mine && !own(mine.img)) { if (!own(url) || lastSaved.length < 25e5) { mine.img = f.img = url; save(); } } else if (!mine) { f.img = url; garder(); } // base lourde : la photo reste en mémoire vive, pas dans la sauvegarde
    poserPhoto(f.code, url); cloud.offrirPhoto(f.code, url); return url;
  }
  // Pose une photo trouvée après coup sur l'aliment déjà affiché, sans redessiner la liste
  function poserPhoto(code, url) {
    for (const box of document.querySelectorAll('.thumb.pic')) if (box.dataset.c === code) { const i = box.querySelector('img'); if (i && !i.classList.contains('gen') && i.getAttribute('src') !== url && own(i.getAttribute('src'))) continue; i?.remove(); box.insertAdjacentHTML('beforeend', `<img src="${esc(url)}" alt="">`); }
  }
  // Cherche plusieurs photos sans se bousculer (2 à la fois, 60 par ouverture)
  const imgFile = []; let imgOn = 0, imgNb = 0;
  function chercher(f, again) {
    if (!f?.code || !navigator.onLine || imgNb >= 60 || imgTried.has(f.code) || imgFile.some(x => x[0].code === f.code)) return; imgNb++;
    imgFile.push([f, again]); while (imgOn < 2 && imgFile.length) { imgOn++; (async () => { while (imgFile.length) await fetchPhoto(...imgFile.shift()).catch(() => {}); imgOn--; })(); }
  }
  // Une photo n'a pas chargé : la copie de secours prend la place, sinon on cherche le produit ailleurs
  document.addEventListener('error', e => {
    const im = e.target, box = im?.tagName === 'IMG' && im.closest('.thumb.pic'); if (!box) return;
    const code = box.dataset.c, src = im.getAttribute('src'), g = im.classList.contains('gen'); im.remove(); if (!navigator.onLine) return;
    imgKo.add(src); if (isOff(src)) offMark(false);
    if (g || !code) return poserGen(box);
    if (secours(box)) return;
    chercher(Object.values(S.foods).find(x => x.code === code) || { code, key: 'off:' + code, img: src }, true);
  }, true);
  document.addEventListener('load', e => { const im = e.target; if (im?.tagName === 'IMG' && isOff(im.getAttribute('src')) && im.naturalWidth > 1) offMark(true); }, true);
  // Dès l'ouverture : le serveur d'images d'Open Food Facts répond-il depuis ce téléphone ? Réponse en 4 s au plus
  let offTest = null;
  const offProbe = () => offTest = offTest || (async () => { if (navigator.onLine && !offSeen && !offKo) { if (!await charge(OFFTEST + '?' + Date.now(), 4000) && !offSeen) { offFails = 1; offMark(false); } } else if (offKo) charge(OFFTEST + '?' + Date.now(), 8000); })(); // en panne la dernière fois : on revérifie en fond
  setTimeout(offProbe, 300); window.addEventListener('online', () => { offTest = null; offProbe(); });
  // Profil › Photos des aliments : d'où viennent les photos, ce qui répond depuis ce téléphone, et nouvelle recherche
  // Teste une adresse et dit pourquoi elle échoue
  async function sonde(u) {
    if (await charge(u, 9000)) return [true, 'répond'];
    const t0 = Date.now(), c = new AbortController(), t = setTimeout(() => c.abort(), 9000);
    try { const x = await fetch(u + '?' + t0, { mode: 'cors', cache: 'no-store', credentials: 'omit', signal: c.signal }); if (!x.ok) return [false, `refuse (${x.status})`]; const b = await x.blob(), s = ((Date.now() - t0) / 1000).toFixed(1).replace('.', ','); return [false, /^image\//.test(b.type) && b.size > 500 ? `trop lent (${s} s)` : `pas une image (${b.type || '?'}, ${Math.round(b.size / 1024)} Ko)`]; }
    catch { const d = Date.now() - t0; return [false, c.signal.aborted ? 'muet' : d < 1500 ? 'bloqué' : 'coupé']; } finally { clearTimeout(t); }
  }
  async function photosSheet() {
    const mes = () => Object.values(S.foods).filter(f => cloud.okCode(f.code)), bout = () => [...new Set([...mes().map(f => f.code), ...cloud.liste.map(x => x.code)])], a = c => { const f = S.foods['off:' + c]; return !!(f ? photoSrc(f) : photoOf.get(c)); };
    const L = [['base', 'Base lightBODY', ''], ['rech', 'Open Food Facts, recherche', 'https://search.openfoodfacts.org/?q=skyr'], ['fiche', 'Open Food Facts, fiches', OFF], ['aws', 'Open Food Facts, copie des photos', awsUrl('4012359114303', 1)], ['off', 'Open Food Facts, photos en direct', OFFTEST], ['herta', 'Essai : jambon Herta', `${OFF}/product/3154230810131`], ['wiki', 'Wikipédia', 'https://en.wikipedia.org/wiki/Banana']];
    openSheet(`<h3>Photos des aliments</h3><p class="soft" id="phMsg">Je vérifie…</p>
      <button class="btn primary" id="phGo">${ico('image', 18)}Chercher les photos manquantes</button>
      <div class="phl">${L.map(([k, l, u]) => u ? `<a class="phr" id="ph-${k}" href="${u}" target="_blank" rel="noopener"><b>${l}</b><span>…</span></a>` : `<div class="phr" id="ph-${k}"><b>${l}</b><span>…</span></div>`).join('')}</div>
      <p class="hint">Les photos en direct peuvent être en rouge : la copie prend le relais.</p>
      <div id="phSans"></div>
      <button class="btn ghost" data-act="photocredits">Crédits photos</button>`);
    const box = $('#phGo'), vivant = () => box.isConnected, dit = (k, ok, t) => { const e = $('#ph-' + k); if (e) { e.classList.add(ok ? 'ok' : 'ko'); e.querySelector('span').textContent = t; } };
    const compte = () => { if (!vivant()) return; const l = bout(), n = l.filter(a).length; $('#phMsg').textContent = l.length ? `${n} produit${n > 1 ? 's' : ''} sur ${l.length} avec leur photo.` : 'Aucun produit à code-barres pour l’instant.'; };
    // ce qui manque encore, avec la raison : toucher un produit ouvre sa fiche pour le prendre en photo
    const sans = () => { const z = $('#phSans'), l = bout().filter(c => !a(c)); if (!z) return; z.innerHTML = l.length ? `<div class="rayon">Encore sans photo · ${l.length}</div><div class="phl">${l.map(c => `<button class="phr" data-act="photoprod" data-arg="${esc(c)}"><b>${esc(S.foods['off:' + c]?.name || cloud.liste.find(x => x.code === c)?.n || c)}</b><span>${esc(pourquoi.get(c) || 'à chercher')}</span></button>`).join('')}</div><p class="hint">Touche un produit, puis son image, pour prendre la photo toi-même : elle sera partagée avec tout le monde.</p>` : ''; };
    box.onclick = async () => {
      box.disabled = true; pourquoi.clear(); imgTried.clear(); imgKo.clear(); imgNb = -200; genKo = 0; for (const [k, v] of Object.entries(gen)) if (!v.u) delete gen[k];
      await cloud.loadIndex(); const t0 = Date.now(), l = [...mes().filter(f => !photoSrc(f)), ...sansPhotoBase()]; $('#phMsg').textContent = 'Recherche…'; await lotFiches(l.map(f => f.code)); l.forEach(f => chercher(f));
      const dors = ms => new Promise(ok => setTimeout(ok, ms)), attends = () => l.filter(f => pourquoi.get(f.code) === 'plus tard');
      do {
        while ((imgOn || imgFile.length) && vivant() && Date.now() - t0 < 300e3) { $('#phMsg').textContent = `Recherche… encore ${imgFile.length + imgOn}`; await dors(400); }
        const q = attends(); if (!q.length || !vivant() || Date.now() - t0 > 100e3) break;
        sans(); $('#phMsg').textContent = `Encore ${q.length} : Open Food Facts limite les demandes, je continue dans une minute au plus…`; await dors(12e3); q.forEach(f => { pourquoi.delete(f.code); chercher(f); });
      } while (vivant());
      if (vivant()) { box.disabled = false; compte(); sans(); if (cloud.ajouts) $('#phMsg').textContent += ` ${cloud.ajouts} ajoutée${cloud.ajouts > 1 ? 's' : ''} à la base pour tout le monde.`; } render();
    };
    const test = (k, p) => p.then(([ok, t]) => dit(k, ok, t), () => dit(k, false, 'ne répond pas'));
    const HERTA = '3154230810131', essai = async p => { const v = photosOff({ ...p, code: HERTA }), u = await course([v.copie && [v.copie, 0], v.direct && [v.direct, 300]].filter(Boolean)), e = $('#ph-herta'); if (e) { e.classList.add(u ? 'ok' : 'ko'); e.querySelector('span').innerHTML = u ? `<img src="${esc(u)}" alt="Jambon Herta">` : 'pas de photo'; } };
    const donnees = (u, ok) => fetchT(u, 12000).then(async x => { const j = await x.json().catch(() => null); return [x.ok && ok(j), !x.ok ? `refuse (${x.status})` : ok(j) ? 'répond' : 'vide']; }, e => [false, e?.name === 'AbortError' ? 'muet' : 'bloqué']);
    test('rech', donnees(`https://search.openfoodfacts.org/search?q=skyr&page_size=5&langs=fr&fields=${FIELDS}`, j => !!j?.hits?.length)); test('fiche', donnees(`${OFF}/api/v2/product/${HERTA}.json?fields=code,lang,lc,images,image_front_small_url`, j => { if (j?.product) essai(j.product); return !!j?.product; }));
    test('off', sonde(OFFTEST)); test('aws', sonde(awsUrl('4012359114303', 1)));
    test('wiki', (async () => { if (!gen.Banana?.u) { genKo = 0; genWant.add('Banana'); await genLoad(); if (!gen.Banana?.u) await genSeul('Banana'); } return gen.Banana?.u ? sonde(gen.Banana.u) : sonde('https://en.wikipedia.org/static/images/icons/wikipedia.png').then(([, t]) => [false, t === 'répond' ? genErr || 'sans photo' : t]); })());
    test('base', (async () => {
      const l = await cloud.loadIndex(true); compte(); if (!l.length) return [false, 'ne répond pas'];
      const ech = l.slice(0, 60); let n = 0, k = 0; await Promise.all([0, 1, 2, 3].map(async () => { while (k < ech.length) { const c = ech[k++].code, u = await cloud.photo(c); if (u) { n++; if (!S.foods['off:' + c]) photoOf.set(c, u); } } })); compte();
      return [true, `${l.length} produits, ${n} photo${n > 1 ? 's' : ''}`];
    })());
  }
  // Ouvre un produit de la base en l'enregistrant, pour pouvoir toucher son image et le prendre en photo
  async function ouvrirPourPhoto(code) {
    if (!S.foods['off:' + code]) { const c = await cloud.product(code).catch(() => null); if (!c || c.photoOnly) return lookup(code); const f = fromCloud(code, c), u = photoOf.get(code); S.foods[f.key] = { ...f, img: f.img || u || null }; save(); }
    openFood(S.foods['off:' + code]);
  }
  function photoCredits() {
    const l = [...new Map(Object.values(gen).filter(x => x.u && x.n).map(x => [x.n, x])).values()].sort((a, b) => a.n.localeCompare(b.n));
    openSheet(`<h3>Crédits photos</h3><p class="soft">Produits : Open Food Facts et ses contributeurs (CC BY-SA 3.0), et les photos des utilisateurs lightBODY. Images 3D : Fluent Emoji de Microsoft (MIT).</p>
      <p class="soft">Aliments sans code-barres : photos libres de Wikimedia Commons. Auteur et licence de chacune :</p>
      <div class="phl">${l.map(x => `<a class="phr" target="_blank" rel="noopener" href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(x.n)}"><b>${esc(x.n.replace(/_/g, ' ').replace(/\.\w+$/, ''))}</b><span>›</span></a>`).join('') || '<p class="hint">Aucune pour l’instant.</p>'}</div>`);
  }
  // Photos manquantes cherchées en fond : résultats de recherche, puis tes aliments, les plus récents d'abord
  async function fillResults(list) { const l = list.filter(f => f && f.code && !photoSrc(f) && !imgTried.has(f.code)).slice(0, 25); if (!l.length) return; await lotFiches(l.map(f => f.code)); l.forEach(f => chercher(f)); }
  async function fillPhotos() {
    if (!navigator.onLine) return; await offProbe();
    await cloud.loadIndex(); const l = [...Object.values(S.foods).filter(f => cloud.okCode(f.code) && !photoSrc(f)).sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, 40), ...sansPhotoBase().slice(0, 25)].filter(f => !imgTried.has(f.code));
    if (l.length) { await lotFiches(l.map(f => f.code)); l.forEach(f => chercher(f)); }
  }
  const sansPhotoBase = () => cloud.liste.filter(x => !photoOf.has(x.code) && !S.foods['off:' + x.code]).map(x => ({ code: x.code, key: 'off:' + x.code }));
  // depuis les catégories Open Food Facts (ordre = priorité)
  const CAT_TAGS = [
    ['complements', ['en:dietary-supplements', 'en:protein-powders', 'en:bodybuilding-supplements', 'en:sports-nutrition', 'en:whey-proteins']],
    ['laitier', ['en:cheeses']],
    ['plats', ['en:meals', 'en:pizzas', 'en:sandwiches', 'en:prepared-salads', 'en:quiches']],
    ['sucre', ['en:sweet-snacks', 'en:biscuits', 'en:chocolates', 'en:confectioneries', 'en:sweet-spreads', 'en:salty-snacks', 'en:cocoa-and-its-products', 'en:desserts', 'en:cakes', 'en:ice-creams']],
    ['mg', ['en:fats', 'en:sauces', 'en:condiments', 'en:vegetable-oils', 'en:butters']],
    ['laitier', ['en:dairies', 'en:yogurts', 'en:cheeses', 'en:milks', 'en:fermented-milk-products', 'en:dairy-desserts']],
    ['oeufs', ['en:eggs']],
    ['poisson', ['en:fishes', 'en:seafood', 'en:canned-fishes', 'en:fish-and-meat-and-eggs']],
    ['viande', ['en:meats', 'en:poultries', 'en:hams', 'en:sausages', 'en:prepared-meats']],
    ['boissons', ['en:beverages', 'en:waters', 'en:sodas', 'en:juices']],
    ['feculents', ['en:cereals-and-potatoes', 'en:breads', 'en:pastas', 'en:rices', 'en:breakfast-cereals', 'en:cereals-and-their-products', 'en:legumes']],
    ['fruitsleg', ['en:fruits', 'en:vegetables', 'en:fruits-and-vegetables-based-foods', 'en:frozen-vegetables', 'en:fresh-vegetables']]
  ];
  // sinon, d'après le nom
  const CAT_RE = [
    ['plats', /pizza|lasagne|sandwich|burger|quiche|plat cuisin|tarte sal|nugget|cordon|hachis|parmentier|paella|couscous (au|royal|poulet)|taboul[ée]|tajine|gratin|raviolis?|sushi|maki|\bnems?\b|tacos|kebab|soupe|velout[ée]|curry|risotto|cassoulet|choucroute|wrap (au|poulet|thon)|poke|bo ?bun/],
    ['sucre', /petits? beurres?|speculoos|madeleine|g[âa]teau|gaufre|cr[êe]pe|pancake|donut|beignet|muffin|brownie|bonbon|chocolat|nesquik|cacao|biscuit|g[âa]teau|bonbon|nutella|chips|glace|cookie|barre|confiture|\bmiel|brioche|viennois|croissant|p[âa]te à tartiner/],
    ['mg', /huile|beurre|mayo|ketchup|sauce|vinaigrette|margarine|moutarde/],
    ['poisson', /thon|saumon|cabillaud|sardine|crevette|maquereau|colin|poisson|surimi|merlu/],
    ['viande', /poulet|dinde|b(oe|œ)uf|steak|jambon|saucisse|viande|hach|bacon|lardon|canard|veau|agneau|volaille|chorizo|merguez|kebab/],
    ['oeufs', /(oe|œ)ufs?\b|omelette/],
    ['laitier', /skyr|yaourt|yogourt|fromage|\blait\b|cr[èe]me|emmental|mozza|feta|cottage|k[ée]fir|comt[ée]|camembert|ricotta/],
    ['boissons', /\bjus\b|soda|coca|\beau\b|boisson|caf[ée]|\bth[ée]\b|bi[èe]re|\bvin\b|limonade|ice tea|energy/],
    ['feculents', /\bpain|\briz\b|p[âa]tes|semoule|avoine|c[ée]r[ée]ale|muesli|quinoa|pomme de terre|frite|tortilla|wrap|galette|biscotte|lentille|pois chiche|haricots? rouge|baguette/],
    ['fruitsleg', /banane|\bpommes?\b|orange|fraise|l[ée]gume|salade|tomate|carotte|brocoli|courgette|[ée]pinard|haricots? vert|fruit|avocat|poire|kiwi|raisin|champignon|poivron|concombre/]
  ];
  function catFromTags(tags) {
    if (!tags || !tags.length) return null;
    for (const [c, list] of CAT_TAGS) if (list.some(t => tags.includes(t))) return c;
    return null;
  }
  // Noms sans ambiguïté : priment sur la catégorie Open Food Facts (souvent trop large)
  const CAT_FORCE = [
    ['complements', /\b(whey|isolate?|isolat|evolate|prot[ée]ines? en poudre|cr[ée]atine|bcaa|eaa|gainer|cas[ée]ine|collag[èe]ne|multivitamine|om[ée]ga ?3)\b/],
    ['sucre', /p[âa]te à tartiner|nutella|pain au chocolat|pain aux raisins|pain d.[ée]pices?|croissant|chocolatine/],
    ['boissons', /th[ée] glac|ice ?tea|caf[ée] glac|^jus d|^eau /],
    ['complements', /\b(barre|bar|drink|shake|boisson)\b.{0,14}prot[ée]|prot[ée]in[ée]?e? ?(bar|drink|shake)/],
    ['laitier', /ap[ée]ricube|\bfromage|kiri\b|babybel|vache qui rit|boursin|st ?moret|saint ?moret|caprice des dieux|\bbrie\b|raclette|parmesan|gruyère|gruyere|ch[èe]vre/],
    ['feculents', /\bpains?\b|baguette|bagel|biscotte|pain de mie|\bbun\b|burger buns?/]
  ];
  function catOf(f) {
    if (f.catUser) return f.catUser;
    const raw = (f.name || '').toLowerCase(), nn = norm(raw), hit = re => re.test(raw) || re.test(nn); // avec et sans accents (« thé » finit mal les mots en JavaScript)
    if (!f.generic) for (const [c, re] of CAT_FORCE) if (hit(re)) return c;
    if (f.cat) return f.cat;
    for (const [c, re] of CAT_RE) if (hit(re)) return c;
    if (f.liquid) return 'boissons';
    return 'autre';
  }

  // ---------- Ce que tu manges souvent (pour adapter les idées de plats) ----------
  const TASTE_RE = {
    poulet: /poulet|chicken/, dinde: /dinde|turkey/, boeuf: /b(oe|œ)uf|steak|hach/, blancdinde: /blanc de (dinde|poulet)|jambon de (dinde|volaille)/,
    saumon: /saumon/, cabillaud: /cabillaud|colin|merlu|poisson/, crevettes: /crevette/, thon: /thon/, oeufs: /(oe|œ)ufs?\b|omelette/,
    skyr: /skyr/, fromblanc: /fromage blanc|faisselle/, cottage: /cottage/, lait: /\blait\b/, emmental: /emmental|gruy|comt[ée]|r[âa]p[ée]/,
    feta: /feta/, mozza: /mozza/, creme: /cr[èe]me/, tofu: /tofu/, riz: /\briz\b/, pates: /p[âa]tes|spagh|penne|fusilli|tagliat|macaroni/,
    avoine: /avoine|porridge|flocon/, semoule: /semoule|couscous/, quinoa: /quinoa/, lentilles: /lentille/, poischiches: /pois chiche|houmous|hummus/,
    haricotsr: /haricots? rouges?/, pain: /\bpain|baguette|toast|brioche/, tortillas: /tortilla|wrap/, banane: /banane/, pomme: /\bpommes?\b(?! de terre)/,
    pdt: /pomme de terre|patates?\b|frites/, patatedouce: /patate douce/, brocoli: /brocoli/, chocolat: /chocolat|cacao|nesquik/,
    pb: /cacahu/, amandes: /amande/, galettes: /galettes? de riz/, fruitsrouges: /fruits rouges|myrtille|framboise|fraise/, avocat: /avocat/
  };
  let tasteCache = null;
  function tastes() {
    const today = todayKey(), key = today + ':' + entries(today).length + ':' + entries(addDays(today, -1)).length + ':' + Object.keys(S.log).length;
    if (tasteCache && tasteCache.key === key) return tasteCache.v;
    const count = {};
    for (let i = 0; i < 21; i++) for (const e of entries(addDays(today, -i))) {
      const txt = (e.name || '').toLowerCase();
      if (e.key && e.key.startsWith('rec:') && RBY[e.key.slice(4)]) { for (const id of Object.keys(RBY[e.key.slice(4)].ing)) count[id] = (count[id] || 0) + .5; continue; }
      for (const [id, re] of Object.entries(TASTE_RE)) if (re.test(txt)) count[id] = (count[id] || 0) + 1;
    }
    const max = Math.max(1, ...Object.values(count));
    const v = Object.fromEntries(Object.entries(count).filter(([, c]) => c >= 2).map(([id, c]) => [id, c / max]));
    tasteCache = { key, v };
    return v;
  }
  function tasteBonus(r) {
    const t = tastes(); let b = 0; const hit = [];
    for (const id of Object.keys(r.ing)) if (t[id]) { b += t[id] * 6; hit.push([id, t[id]]); }
    hit.sort((a, b) => b[1] - a[1]);
    return { b: Math.min(b, 12), hit: hit.slice(0, 2).map(([id]) => ING[id].name.toLowerCase()) };
  }

  // ---------- Recettes ----------
  const scaled = (r, f) => ({ kcal: r0(r.kcal * f), prot: r0(r.prot * f), cost: r.cost * f });
  const roundF = f => Math.round(f * 20) / 20;
  function gramsLabel(id, g) {
    const x = ING[id];
    if (x.piece) { const n = Math.max(1, Math.round(g / x.piece)); return `${n} pièce${n > 1 ? 's' : ''}`; }
    return `${fmt(g >= 100 ? Math.round(g / 5) * 5 : Math.round(g))} ${LIQUID.includes(id) ? 'ml' : 'g'}`;
  }
  function packLabel(id) {
    const x = ING[id], u = LIQUID.includes(id);
    if (x.piece) return `${x.pack / x.piece} pièces`;
    return x.pack >= 1000 ? `${fmt(x.pack / 1000, 1)} ${u ? 'L' : 'kg'}` : `${x.pack} ${u ? 'ml' : 'g'}`;
  }
  function recentlyEaten(days) {
    const set = new Set();
    for (let i = 1; i <= days; i++) for (const e of entries(addDays(todayKey(), -i))) if (e.key && e.key.startsWith('rec:')) set.add(e.key.slice(4));
    for (const e of entries(todayKey())) if (e.key && e.key.startsWith('rec:')) set.add(e.key.slice(4));
    return set;
  }

  // ---------- Conseils ----------
  const PHASES = [['pdj', 'pdj', 'Petit-déjeuner', 0.25], ['dej', 'repas', 'Déjeuner', 0.375], ['col', 'collation', 'Collation', 0.12], ['din', 'repas', 'Dîner', 0.5]];
  function nextMeal(k, C) {
    if (k !== todayKey()) return { type: 'repas', label: 'Repas', share: 0.375 };
    const h = new Date().getHours() + new Date().getMinutes() / 60;
    if (h < 4.5) return { type: 'collation', label: 'Petite faim', share: 0.08 };
    let i = h < 10 ? 0 : h < 15 ? 1 : h < 18 ? 2 : 3;
    const eaten = {}; for (const e of entries(k)) if (e.time) { const m = momentOf(e.time)[0]; eaten[m] = (eaten[m] || 0) + e.kcal; }
    while (i < 4 && (eaten[PHASES[i][0]] || 0) >= C.K * PHASES[i][3] * .5) i++; // ce repas est déjà fait : on propose le suivant
    if (i > 3) return { type: 'collation', label: 'Si tu as encore faim', share: 0.08 };
    return { type: PHASES[i][1], label: PHASES[i][2], share: PHASES[i][3] };
  }
  let coachOffset = 0;
  function suggestions(k, C, level, count = 3) {
    C = dayC(k, C);
    const t = totals(k);
    const R = C.K - t.kcal, Pleft = Math.max(C.P - t.prot, 0);
    let meal = nextMeal(k, C), light = false;
    let target = Math.min(Math.max(R, 0), C.K * meal.share);
    if (R < 150 || t.kcal >= kcalZone(C.K).lo) { meal = { type: 'collation', label: 'Si tu as faim', share: 0 }; target = 150; light = true; }
    if (target < 200 && !light && meal.type === 'repas') meal = { type: 'collation', label: 'Collation', share: 0 };
    const recent = recentlyEaten(2);
    let pool = RECIPES.filter(r => recipeOk(r) && r.meal === meal.type && (level === 'tous' || r.level === level));
    if (pool.length < count) pool = RECIPES.filter(r => recipeOk(r) && r.meal === meal.type);
    if (!pool.length) pool = RECIPES.filter(r => !r.pork && r.meal === meal.type);
    const rnd = seeded(hash(k) + coachOffset * 977);
    const scored = pool.map(r => {
      const f = roundF(clamp(target / r.kcal, 0.5, 1.6)), s = scaled(r, f);
      let score = s.prot / Math.max(s.kcal, 1) * 100 + Math.min(s.prot, Pleft) / Math.max(Pleft, 1) * 15 - Math.abs(s.kcal - target) / Math.max(target, 1) * 10 + rnd() * 6;
      if (recent.has(r.id)) score -= 12;
      const tb = tasteBonus(r); score += tb.b;
      return { r, f, s, score, like: tb.hit };
    }).sort((a, b) => b.score - a.score);
    return { meal, target, R, Pleft, okP: t.prot >= C.Pmin, light, list: scored.slice(0, count) };
  }
  function insights(C) {
    const out = [], today = todayKey();
    const st = windowStats(addDays(today, -7), addDays(today, -1), C);
    if (!C.hasTargets) out.push(['info', 'Complète ton profil', 'Âge, taille et une première mesure de poids, et je peux calculer tes cibles et te conseiller.']);
    if (st.logged < 3) out.push(['info', 'Plus de données = meilleurs conseils', `Seulement ${st.logged} jour${st.logged > 1 ? 's' : ''} noté${st.logged > 1 ? 's' : ''} sur les 7 derniers. Note tes repas au moins 5 jours sur 7.`]);
    else {
      const { KT, dk, lvl, dir, z, protOk } = weekZone(st, C), M = GOAL() === 'masse';
      if (!dir) out.push(['good', 'Calories bien gérées', `Moyenne ${fmt(st.avgK)} kcal pour ${fmt(KT)} visées sur 7 jours. ${M || GOAL() === 'maintien' ? `Pas besoin d’être pile dessus : entre ${fmt(z.lo)} et ${fmt(z.hi)}, c’est bon.` : `Ton déficit est bien là. À 100 kcal près, c’est bon.`}`]);
      else if (dir < 0) out.push(M ? ['bad', `${sgn(dk)} kcal par jour en moyenne`, 'Sur 7 jours tu es sous ta cible : sans surplus, pas de prise de muscle. Ajoute une collation dense (avoine, banane, beurre de cacahuète, oléagineux, fromage blanc).']
        : lvl < 2 && GOAL() === 'seche' ? ['info', `Un peu sous ta cible (${sgn(dk)} kcal/j)`, 'Rien de grave, mais essaie de remonter vers ta cible : tu gardes mieux ton muscle et ton énergie.']
        : ['warn', `Tu manges trop peu (${sgn(dk)} kcal/j)`, 'Un déficit trop gros fait perdre du muscle et finit souvent en craquage. Remonte vers ta cible.']);
      else out.push(M ? ['warn', `Surplus trop gros (+${fmt(dk)} kcal/j)`, 'Au-delà de ta cible, le surplus part surtout en gras. Reviens vers ta cible.']
        : lvl > 1 ? ['bad', `+${fmt(dk)} kcal par jour en moyenne`, 'Sur 7 jours tu es au-dessus de ta cible, donc pas de vrai déficit. Privilégie les plats riches en protéines et en légumes, et méfie-toi de l\'huile, du fromage et des sauces.']
        : ['warn', `Un peu au-dessus (+${fmt(dk)} kcal/j)`, 'Rien de grave, mais le déficit est plus petit que prévu. Une cuillère d’huile ou un encas en moins par jour suffit.']);
      if (!protOk) out.push(['warn', 'Protéines trop basses', `${fmt(st.avgP)} g/j en moyenne, vise au moins ${fmt(C.Pmin)} g. Ajoute une portion de protéines à chaque repas (skyr, œufs, poulet, thon).`]);
      if (!M && st.redUp >= 2) out.push(['warn', `${st.redUp} grosses journées cette semaine`, 'Regarde dans le calendrier quels jours ça arrive pour anticiper (soirées, week-end).']);
    }
    const yk = addDays(today, -1), ys = status(yk, C);
    if (GOAL() !== 'masse' && ys === 'red' && totals(yk).kcal > dayC(yk, C).K) out.push(['info', 'Hier au-dessus ? Pas de panique', 'Ne compense pas en mangeant très peu aujourd\'hui : reprends ta cible normale, et ajoute 20–30 min de marche si tu veux.']);
    const w1 = avgWeight(addDays(today, -6), today), w2 = avgWeight(addDays(today, -13), addDays(today, -7)), w3 = avgWeight(addDays(today, -20), addDays(today, -14));
    if (GOAL() === 'masse' && w1 != null && w2 != null && C.w) {
      const d = w1 - w2, exp = C.w * paceOf(C);
      if (d > exp * 2.5) out.push(['warn', 'Prise trop rapide', `${sgn(d, 1)} kg en une semaine : au-delà du rythme visé c'est surtout du gras. Retire 100–150 kcal.`]);
      else if (d >= exp * 0.4) out.push(['good', 'Pile dans le rythme', `${sgn(d, 1)} kg sur la moyenne de la semaine. Continue.`]);
      else if (w3 != null && w1 <= w3 + 0.1) out.push(['warn', 'Poids qui ne monte pas', 'Ton poids moyen stagne depuis 2 semaines : ajoute 150 kcal par jour.']);
    }
    const bl = bilan(C); if (bl) bl.warn.forEach(t => out.unshift(['warn', 'Attention à ton objectif', t]));
    if (GOAL() === 'seche' && w1 != null && w2 != null && C.w) {
      const d = w1 - w2, exp = C.w * paceOf(C);
      if (d < -exp * 2) out.push(['warn', 'Perte trop rapide', `${sgn(d, 1)} kg en une semaine. Au-delà de ~1 % par semaine tu risques de perdre du muscle : ajoute 100–150 kcal.`]);
      else if (d <= -exp * 0.5) out.push(['good', 'Pile dans le rythme', `${sgn(d, 1)} kg sur la moyenne de la semaine. Continue.`]);
      else if (w3 != null && w1 >= w3 - 0.1 && st.logged >= 5 && kcalLevel(st.avgK, st.avgT ?? C.K).dir <= 0) out.push(['warn', 'Plateau de 2 semaines', (S.bilans || []).length ? 'Ton poids moyen ne bouge plus alors que tu suis ta cible. Ajoute 2 000 pas par jour ; pour la cible, suis le conseil de ton dernier bilan (Progrès).' : 'Ton poids moyen ne bouge plus alors que tu suis ta cible : retire 150 kcal ou ajoute 2 000 pas par jour.']);
    }
    { const F = strength(); if (F) out.push(strengthMsg(F, C)); }
    if (measureDue()) out.push(['info', 'C’est le jour de ta mesure', 'Le matin, à jeun, avant de manger. Une fois par semaine, c’est tout ce qu’il faut.']);
    return out;
  }
  // ---------- Prix (Open Prices > estimation > perso prioritaire) ----------
  const OPAPI = 'https://prices.openfoodfacts.org/api/v1/prices';
  const STALE = 3 * 864e5;
  const storeOf = loc => {
    if (!loc) return null;
    const cc = (loc.osm_address_country_code || '').toUpperCase(), country = (loc.osm_address_country || '').toLowerCase();
    if ((cc && cc !== 'FR') || (!cc && country && !country.includes('france'))) return null;
    const txt = [loc.osm_name, loc.osm_brand, loc.osm_display_name].filter(Boolean).join(' ').toLowerCase();
    return STORES.find(s => s.match.some(m => txt.includes(m))) || null;
  };
  const sixMonthsAgo = () => { const d = new Date(); d.setMonth(d.getMonth() - 6); return dkey(d); };
  async function fetchCat(cat) {
    const c = OP.cats[cat];
    if (c && Date.now() - c.t < STALE) return c;
    const r = await fetchT(`${OPAPI}?category_tag=${encodeURIComponent(cat)}&currency=EUR&date__gte=${sixMonthsAgo()}&size=100&order_by=-date`);
    if (!r.ok) throw new Error('http ' + r.status);
    const j = await r.json(), stores = {};
    for (const it of j.items || []) {
      if (it.price_per && it.price_per !== 'KILOGRAM') continue;
      const s = storeOf(it.location); if (!s || stores[s.id]) continue;
      const p = num(it.price); if (!p || p <= 0 || p > 100) continue;
      stores[s.id] = { perKg: p, date: it.date };
    }
    OP.cats[cat] = { t: Date.now(), stores }; saveOP();
    return OP.cats[cat];
  }
  async function fetchProductPrices(code) {
    const c = OP.products[code];
    if (c && Date.now() - c.t < STALE) return c;
    const r = await fetchT(`${OPAPI}?product_code=${encodeURIComponent(code)}&currency=EUR&size=50&order_by=-date`);
    if (!r.ok) throw new Error('http ' + r.status);
    const j = await r.json(), list = [], seen = new Set();
    for (const it of j.items || []) {
      const loc = it.location || {}, s = storeOf(loc);
      const name = s ? s.name : (loc.osm_name || null);
      if (!name || seen.has(name)) continue;
      const p = num(it.price); if (!p) continue;
      seen.add(name); list.push({ store: name, price: p, date: it.date, city: loc.osm_address_city || '' });
    }
    OP.products[code] = { t: Date.now(), list: list.slice(0, 6) }; saveOP();
    return OP.products[code];
  }
  let priceLoading = false;
  const triedCats = new Set(); // une seule tentative par session et par catégorie
  async function loadRealPrices(ids) {
    const cats = [...new Set(ids.map(id => ING[id].cat).filter(Boolean))].filter(c => !triedCats.has(c) && (!OP.cats[c] || Date.now() - OP.cats[c].t >= STALE));
    if (!cats.length || priceLoading) return;
    cats.forEach(c => triedCats.add(c));
    priceLoading = true; if (view === 'shop') render();
    let i = 0;
    const worker = async () => { while (i < cats.length) { const c = cats[i++]; try { await fetchCat(c); } catch {} } };
    await Promise.all([worker(), worker(), worker()]);
    priceLoading = false; if (view === 'shop') render();
  }
  function priceFor(id, storeId) {
    const x = ING[id], store = STORES.find(s => s.id === storeId);
    const perso = S.prices[id]?.[storeId];
    if (perso) return { p: perso.p, src: 'perso', date: perso.d };
    if (x.cat) { const c = OP.cats[x.cat]?.stores?.[storeId]; if (c) return { p: c.perKg * x.pack / 1000, src: 'reel', date: c.date }; }
    return { p: x.price * store.factor * (S.shop.halal && HALAL_MEAT.includes(id) ? 1.12 : 1), src: 'estime' };
  }
  // Meilleur prix ailleurs que le magasin choisi (au moins 7 % et 0,20 € d'écart pour la quantité achetée)
  const notIn = (id, st) => !!S.shop.unavail?.[st]?.[id];
  function bestElsewhere(id, storeId, packs = 1) {
    const cur = priceFor(id, storeId), na = notIn(id, storeId);
    let best = null;
    for (const s of STORES) { if (s.id === storeId || notIn(id, s.id)) continue; const p = priceFor(id, s.id); if (!best || p.p < best.p.p) best = { s, p }; }
    if (best && na) return { name: best.s.name, p: best.p.p * packs, save: 0, src: best.p.src, na: stName(storeId) };
    if (!best || best.p.p > cur.p * 0.93 || (cur.p - best.p.p) * packs < 0.2) return null;
    return { name: best.s.name, p: best.p.p * packs, save: (cur.p - best.p.p) * packs, src: best.p.src };
  }
  const bestHtml = (b, cls = '') => b?.na ? `<span class="bestp ${cls}">⚠ Pas dispo chez ${esc(b.na)} : prends-le chez ${esc(b.name)} (~${eur(b.p)})</span>` : b ? `<span class="bestp ${cls}">💡 Meilleur prix chez ${esc(b.name)} : ${eur(b.p)} (−${eur(b.save)}${b.src === 'estime' ? ', estimé' : b.src === 'perso' ? ', ton prix' : ''})</span>` : '';
  const SRC = { reel: 'réel', estime: 'estimé', perso: 'perso' };
  const srcBadge = src => `<span class="src ${src}">${SRC[src]}</span>`;

  // ---------- Planificateur de courses ----------
  const SLOTS = {
    2: [['repas', 'Déjeuner', 0.5], ['repas', 'Dîner', 0.5]],
    3: [['pdj', 'Petit-déj', 0.25], ['repas', 'Déjeuner', 0.375], ['repas', 'Dîner', 0.375]],
    4: [['pdj', 'Petit-déj', 0.22], ['repas', 'Déjeuner', 0.33], ['collation', 'Collation', 0.12], ['repas', 'Dîner', 0.33]]
  };
  // Halal / porc / ingrédients refusés
  const HALAL_MEAT = ['poulet', 'dinde', 'boeuf', 'blancdinde', 'steakhache', 'merguez'];
  const porkOk = () => S.shop.pork && !S.shop.halal;
  const recipeOk = r => (!r.pork || porkOk()) && !Object.keys(r.ing).some(id => (S.shop.ban || []).includes(id));
  const ingName = id => ING[id].name + (S.shop.halal && HALAL_MEAT.includes(id) ? ' halal' : '');
  const PG = () => S.shop.goal || GOAL();
  const shopC = (goal = PG()) => compute({ ...S.profile, goal }, goal !== GOAL());
  // Menu adapté à l'objectif : chaque jour vise les kcal de la cible et le minimum de protéines
  const TIERS = [['serre', 'Serré', 30, 'Plats simples et économiques, un peu plus de répétitions'], ['normal', 'Normal', 2, 'Le bon équilibre prix / variété'], ['large', 'Large', 0, 'Plus de variété : poisson, plats élaborés']];
  const fridgeSet = () => new Set(S.shop.useFridge ? S.fridge || [] : []);
  function mealScore(r, lambda, ctx) {
    const goal = PG(), protW = goal === 'seche' ? 140 : goal === 'masse' ? 45 : 70;
    let sc = r.prot / r.kcal * protW - lambda * r.cost / (r.kcal / 500) + ctx.rnd() * 4 + tasteBonus(r).b * .6;
    if (goal === 'masse') sc += Math.min(r.kcal, 900) / 120;
    const ids = Object.keys(r.ing), fr = ids.filter(i => ctx.fridge.has(i)).length; sc += fr * 2.5;
    // petit budget : réutiliser des ingrédients déjà achetés (moins de paquets entamés) ; gros budget : varier, poisson, plats élaborés
    if (lambda >= 10) sc += ids.filter(i => ctx.used?.has(i)).length * 2.2 - ids.filter(i => !ctx.used?.has(i)).length * 1.2;
    if (lambda < 0.5) { sc += ids.some(i => ING[i].rayon === 'poisson') ? 4 : 0; sc += r.level === 'elabore' ? 3 : r.level === 'simple' ? 1.5 : 0; sc -= ids.filter(i => ctx.used?.has(i)).length * 0.6; }
    return sc;
  }
  function fitDay(day, C) {
    // portions : chaque repas reçoit sa part des kcal du jour
    const share = m => m.type === 'pdj' ? 0.25 : m.type === 'collation' ? 0.12 : 0.375, tot = day.reduce((a, m) => a + share(m), 0);
    for (const m of day) m.f = roundF(clamp(C.K * share(m) / tot / RBY[m.id].kcal, 0.6, 2.2));
    const sum = day.reduce((a, m) => a + RBY[m.id].kcal * m.f, 0), k = C.K / Math.max(sum, 1);
    for (const m of day) m.f = roundF(clamp(m.f * k, 0.5, 2.4));
    return day;
  }
  const dayTot = day => day.reduce((a, m) => { const s = scaled(RBY[m.id], m.f); return { k: a.k + s.kcal, p: a.p + s.prot }; }, { k: 0, p: 0 });
  function pickMeal(type, ctx, d, day, lambda, exclude) {
    const sh = S.shop, allowed = RECIPES.filter(recipeOk);
    let pool = allowed.filter(r => r.meal === type && sh.levels.includes(r.level));
    if (pool.length < 3) pool = allowed.filter(r => r.meal === type);
    if (!pool.length) pool = RECIPES.filter(r => r.meal === type && !r.pork);
    let best = null;
    for (const r of pool) {
      if (exclude?.has(r.id)) continue;
      const gap = ctx.last[r.id] != null ? d * 10 + day.length - ctx.last[r.id] : 999;
      let sc = mealScore(r, lambda, ctx);
      if (gap < (type === 'repas' ? 25 : 12)) sc -= (lambda < 0.5 ? 60 : 40 / (1 + lambda / 6));
      if (day.some(x => x.id === r.id)) sc -= 60;
      if (!best || sc > best.sc) best = { r, sc };
    }
    return best?.r || pool[0];
  }
  function genPlan(lambda, C, keep) {
    const sh = S.shop, N = clamp(Math.round(sh.days) || 7, 1, 60), slots = SLOTS[sh.meals];
    const ctx = { rnd: seeded(sh.seed * 7919 + Math.round(lambda * 100)), last: {}, fridge: fridgeSet(), used: new Set() };
    const days = [];
    for (let d = 0; d < N; d++) {
      const day = [];
      slots.forEach(([type, label], i) => {
        const k = keep?.[d]?.[i];
        const r = k?.lock ? RBY[k.id] : pickMeal(type, ctx, d, day, lambda);
        ctx.last[r.id] = d * 10 + day.length; Object.keys(r.ing).forEach(i => ctx.used.add(i));
        day.push({ id: r.id, f: 1, label, type, lock: !!k?.lock });
      });
      fitDay(day, C);
      // prise de masse : si les portions plafonnent, une collation en plus
      if (PG() === 'masse' && dayTot(day).k < C.K * 0.93 && !day.some(m => m.type === 'collation')) {
        const r = pickMeal('collation', ctx, d, day, lambda); day.splice(day.length - 1, 0, { id: r.id, f: 1, label: 'Collation', type: 'collation', extra: true }); fitDay(day, C);
      }
      // pas assez de protéines : on remplace le repas le moins protéiné (hors repas verrouillés)
      for (let t = 0; t < 3 && dayTot(day).p < C.Pmin; t++) {
        const cand = day.map((m, i) => ({ m, i })).filter(x => !x.m.lock).sort((a, b) => RBY[a.m.id].prot / RBY[a.m.id].kcal - RBY[b.m.id].prot / RBY[b.m.id].kcal)[0];
        if (!cand) break;
        const pool = RECIPES.filter(r => recipeOk(r) && r.meal === cand.m.type && !day.some(x => x.id === r.id) && r.prot / r.kcal > RBY[cand.m.id].prot / RBY[cand.m.id].kcal)
          .sort((a, b) => b.prot / b.kcal - a.prot / a.kcal);
        if (!pool.length) break;
        day[cand.i] = { ...cand.m, id: pool[Math.min(pool.length - 1, Math.floor(ctx.rnd() * 3))].id }; fitDay(day, C);
      }
      days.push(day);
    }
    return { days, ndays: N, meals: sh.meals, start: todayKey(), lambda, goal: PG() };
  }
  function swapMeal(d, i) {
    const C = shopC(), plan = S.shop.plan, day = plan.days[d], m = day[i];
    const ctx = { rnd: seeded(Date.now() % 100000), last: {}, fridge: fridgeSet() };
    const ex = new Set([m.id, ...(m.tried || [])]);
    const r = pickMeal(m.type, ctx, d, day.filter((_, j) => j !== i), plan.lambda ?? 2, ex);
    if (!r || r.id === m.id) return toast('Pas d’autre plat possible ici');
    day[i] = { ...m, id: r.id, tried: [...ex].slice(-8) }; fitDay(day, C); save(); render();
  }
  function planNeeds(plan) {
    const need = {};
    for (const day of plan.days) for (const m of day) for (const [id, g] of Object.entries(RBY[m.id].ing)) need[id] = (need[id] || 0) + g * m.f;
    return need;
  }
  function planCosts(plan) {
    const need = planNeeds(plan), perStore = {}, fr = fridgeSet();
    for (const s of STORES) {
      let total = 0; const src = { reel: 0, estime: 0, perso: 0 }; const lines = [];
      for (const [id, g] of Object.entries(need)) {
        const x = ING[id], pr = priceFor(id, s.id);
        const pantry = S.shop.pantry && PANTRY.includes(id), have = fr.has(id);
        const packs = plan.days.length === 1 ? g / x.pack : Math.ceil(g / x.pack - 1e-9);
        const cost = packs * pr.p;
        lines.push({ id, g, packs, cost, pr, pantry: pantry || have, have });
        if (!pantry && !have) { total += cost; src[pr.src]++; }
      }
      perStore[s.id] = { total, src, lines };
    }
    return { need, perStore };
  }
  const cheapestStore = costs => [...STORES].sort((a, b) => costs.perStore[a.id].total - costs.perStore[b.id].total)[0].id;
  let tierCache = null;
  function computeTiers() {
    const sh = S.shop, key = JSON.stringify([sh.days, sh.meals, sh.levels, sh.halal, sh.pork, sh.ban, sh.pantry, sh.useFridge, sh.seed, PG(), (S.fridge || []).length]);
    if (tierCache?.key === key) return tierCache;
    const C = shopC(), out = { key };
    // plusieurs menus du plus économe au plus « plaisir » (lambda négatif = privilégie poisson, plats élaborés, ingrédients plus chers)
    const cands = [60, 30, 12, 5, 2, 0.6, 0, -1, -2.5, -5].map(lambda => { const plan = genPlan(lambda, C), costs = planCosts(plan), st = cheapestStore(costs); return { plan, costs, store: st, min: costs.perStore[st].total, lambda }; })
      .sort((a, b) => a.min - b.min);
    const lo = cands[0], hi = cands[cands.length - 1], mid = (lo.min + hi.min) / 2;
    out.serre = lo; out.large = hi;
    out.normal = cands.slice(1, -1).sort((a, b) => Math.abs(a.min - mid) - Math.abs(b.min - mid))[0] || lo;
    tierCache = out; return out;
  }
  function buildPlan() { // recalcul après un changement (exclusion d'un ingrédient, halal…) en gardant palier, magasin et plats verrouillés
    const sh = S.shop, C = shopC(), lambda = sh.plan?.lambda ?? TIERS.find(t => t[0] === sh.tier)?.[2] ?? 2;
    sh.plan = genPlan(lambda, C, sh.plan?.days); tierCache = null; save();
  }
  function planTotalsKcal(plan) {
    const days = plan.days.map(dayTot);
    return { k: days.reduce((s, d) => s + d.k, 0) / days.length, p: days.reduce((s, d) => s + d.p, 0) / days.length, days };
  }

  // ---------- Navigation ----------
  let day = todayKey(), view = 'today';
  let calMonth = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
  let calSel = todayKey();
  // Barre du bas : 4 onglets et le bouton +. Chaque onglet montre ses sections en haut de l'écran, rien n'est caché dans un menu
  const NAV_ICON = {
    today: '<path d="M4 11l8-7 8 7v8a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 19zM9.500 20.500V14h5v6.500"/>',
    foods: '<path d="M12 7c-1.5-2-5-2-6.5.5S5 14 7 17.5 11 21 12 20c1 1 3 .9 5-2.5s2-7.5.5-10S13.5 5 12 7z"/><path d="M12 7c0-2 1-3.5 3-4"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    progress: '<path d="M3 5l6 6 4-4 8 8M21 9v6h-6"/>',
    gym: '<path d="M6.5 6v12M17.5 6v12M3.5 9v6M20.5 9v6M6.5 12h11"/>',
    photos: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
    coach: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
    shop: '<path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6"/><circle cx="10" cy="20.5" r="1"/><circle cx="17" cy="20.5" r="1"/>',
    routine: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    repas: '<path d="M7 3v8a2 2 0 0 0 4 0V3M9 11v10M17 21V3c-2 1-3 4-3 7h3"/>', progres: '<path d="M3 17l5-5 4 4 9-9M21 13V7h-6"/>', agenda: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'
  };
  const NAV = [['today', 'Jour'], { id: 'repas', label: 'Repas', items: [['coach', 'Idées'], ['foods', 'Aliments'], ['shop', 'Courses']] }, { id: 'add', add: true },
    { id: 'progres', label: 'Progrès', items: [['progress', 'Mesures'], ['photos', 'Photos'], ['gym', 'Muscu']] }, { id: 'agenda', label: 'Agenda', items: [['calendar', 'Calendrier'], ['routine', 'Ma journée']] }];
  const lastSub = {}; // dernière section ouverte dans chaque onglet
  const navSvg = (k, sz = 22) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NAV_ICON[k]}</svg>`;
  let navX = null;
  function drawNav() {
    const nav = document.querySelector('nav.tabs'); if (!nav) return;
    nav.innerHTML = NAV.map(n => {
      if (Array.isArray(n)) return `<button type="button" data-view="${n[0]}" class="${view === n[0] ? 'active' : ''}">${navSvg(n[0])}${n[1]}</button>`;
      if (n.add) return `<button type="button" class="navadd" data-act="add" aria-label="Ajouter">${ico('plus', 26)}</button>`;
      return `<button type="button" data-group="${n.id}" class="${n.items.some(([v]) => v === view) ? 'active' : ''}">${navSvg(n.id)}${n.label}</button>`;
    }).join('') + '<i class="navpill" aria-hidden="true"></i>';
    // pastille sous l'onglet actif : elle glisse depuis l'ancien onglet
    const pill = nav.querySelector('.navpill'), act = nav.querySelector('button.active:not(.navadd)');
    if (!act) { pill.style.opacity = 0; navX = null; return; }
    if (navX != null && !RM()) { pill.style.transition = 'none'; placeNav(pill, navX); void pill.offsetWidth; pill.style.transition = ''; }
    const to = navSpot(act), from = navX; requestAnimationFrame(() => { placeNav(pill, to); if (from && Math.abs(from.x - to.x) > 4 && !RM()) pill.animate([{ scale: '1 1' }, { scale: '1.28 .84', offset: .4 }, { scale: '.96 1.05', offset: .75 }, { scale: '1 1' }], { duration: 520, easing: 'ease-out' }); });
    navX = to;
  }
  const navSpot = b => { const r = b.getBoundingClientRect(), n = b.parentElement.getBoundingClientRect(); return { x: r.left - n.left, y: r.top - n.top, w: r.width, h: r.height }; };
  function placeNav(pill, q) { pill.style.width = q.w + 'px'; pill.style.height = q.h + 'px'; pill.style.top = q.y + 'px'; pill.style.transform = `translateX(${q.x}px)`; }
  function movePill(b) { const q = navSpot(b), pill = document.querySelector('.navpill'); placeNav(pill, q); navX = q; document.querySelectorAll('nav.tabs button').forEach(x => x.classList.toggle('hot', x === b)); }
  // iOS : quand la page raccourcit d'un coup, Safari peut laisser la barre du bas décalée jusqu'au prochain défilement
  function fixNav() { const n = document.querySelector('nav.tabs'); if (!n) return; requestAnimationFrame(() => { window.scrollTo(0, window.scrollY); n.style.transform = 'translateZ(0)'; requestAnimationFrame(() => { n.style.transform = ''; }); }); }
  // Sections de l'onglet, en gros en haut de l'écran
  function drawSub() {
    const el = $('#subnav'), g = NAV.find(n => n.items?.some(([v]) => v === view)); el.hidden = !g; if (!g) return;
    lastSub[g.id] = view;
    el.innerHTML = g.items.map(([v, l]) => `<button type="button" role="tab" data-view="${v}" class="${v === view ? 'on' : ''}" aria-selected="${v === view}">${l}</button>`).join('') + '<i class="subline" aria-hidden="true"></i>';
    const b = el.querySelector('button.on'), ln = el.querySelector('.subline'), to = { x: b.offsetLeft, w: b.offsetWidth }, set = q => { ln.style.transform = `translateX(${q.x}px)`; ln.style.width = q.w + 'px'; };
    if (subAt?.g === g.id && !RM()) { ln.style.transition = 'none'; set(subAt); void ln.offsetWidth; ln.style.transition = ''; } set(to); subAt = { ...to, g: g.id };
  }
  let subAt = null; document.fonts?.ready.then(() => { subAt = null; drawSub(); });
  // Petite cascade d'apparition (cartes qui montent l'une après l'autre)
  function stagger(root, cls) {
    if (!root || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    [...root.children].forEach((c, i) => c.style.setProperty('--i', Math.min(i, 10)));
    root.classList.remove(cls); void root.offsetWidth; root.classList.add(cls);
    clearTimeout(root._enterT); root._enterT = setTimeout(() => root.classList.remove(cls), 900);
  }
  function go(v, quiet) {
    const same = v === view;
    // retoucher l'onglet où l'on est : retour au début de l'écran (catégories, premier onglet…)
    const wasDeep = same && ((v === 'foods' && (foodCat !== 'tous' || foodQuery)));
    if (same) { foodCat = 'tous'; foodQuery = ''; foodQual = 'tous'; document.activeElement?.blur?.(); }
    const flat = NAV.flatMap(n => n.items ? n.items.map(x => x[0]) : [n[0]]), dir = flat.indexOf(v) < flat.indexOf(view) ? 'slide-r' : 'slide-l', sib = !same && NAV.some(n => n.items?.some(x => x[0] === v) && n.items.some(x => x[0] === view));
    view = v; profDraft = null; if (v === 'profile' && !same) profTab = null; drawNav(); drawSub(); if (!same) enterFill = true;
    document.querySelectorAll('.view').forEach(x => x.classList.toggle('active', x.id === 'view-' + v));
    render(); window.scrollTo({ top: 0, behavior: same ? 'smooth' : 'instant' }); fixNav();
    if (quiet) ; else if (sib) slideView(dir); else if (!same) stagger($('#view-' + v), 'enter');
    else if (wasDeep) slideView('slide-r');
  }
  drawNav();
  document.addEventListener('click', e => {
    const sub = e.target.closest('#subnav [data-view]'); if (sub) return go(sub.dataset.view);
    const b = e.target.closest('nav.tabs button:not(.navadd)'); if (!b) return;
    if (!b.dataset.group) return go(b.dataset.view);
    const g = NAV.find(n => n.id === b.dataset.group); go(g.items.some(([v]) => v === view) ? view : lastSub[g.id] || g.items[0][0]);
  });
  $('#btnProfile').addEventListener('click', () => go('profile'));
  // Animations « à la Apple » pour les changements d'écran internes et les listes qui se réordonnent
  function slideView(dir) { const v = $('#view-' + view); if (!v || RM()) return; v.classList.remove('slide-l', 'slide-r', 'enter'); void v.offsetWidth; v.classList.add(dir); setTimeout(() => v.classList.remove(dir), 520); }
  function flipRender(sel, pop) {
    const root = $('#view-' + view), pos = new Map();
    root?.querySelectorAll(sel).forEach(el => pos.set(el.dataset.k, el.getBoundingClientRect().top));
    const y = window.scrollY; render(); window.scrollTo(0, y);
    if (RM()) return;
    $('#view-' + view)?.querySelectorAll(sel).forEach(el => {
      const p = pos.get(el.dataset.k); if (p == null) { el.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.32,.72,0,1)' }); return; }
      const d = p - el.getBoundingClientRect().top; if (Math.abs(d) < 1) return;
      el.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.32,.72,0,1)' });
    });
    if (pop) { const c = $('#view-' + view)?.querySelector(`[data-k="${pop}"] .chk`); c?.classList.add('pop'); }
  }
  const slideDay = dir => { const v = $('#view-today'); v.classList.remove('slide-l', 'slide-r'); void v.offsetWidth; v.classList.add(dir); setTimeout(() => v.classList.remove(dir), 500); };
  $('#dayLabel').addEventListener('click', () => { if (day === todayKey()) return; day = todayKey(); render(); slideDay('slide-l'); });
  $('#prevDay').addEventListener('click', () => { day = addDays(day, -1); render(); slideDay('slide-r'); });
  $('#nextDay').addEventListener('click', () => { if (day < todayKey()) { day = addDays(day, 1); render(); slideDay('slide-l'); } });
  // Glisser à gauche / à droite : l'écran suit le doigt, puis passe au jour suivant ou à la section voisine
  (() => {
    const root = document.documentElement; let t0 = null, lock = null, dx = 0, el = null, can = [0, 0];
    const around = () => { if (view === 'today') return [true, day < todayKey()]; const g = NAV.find(n => n.items?.some(([v]) => v === view)); if (!g || (view === 'foods' && (foodCat !== 'tous' || foodQuery))) return [false, false]; const i = g.items.findIndex(([v]) => v === view); return [i > 0, i < g.items.length - 1]; };
    const step = n => { if (view === 'today') { day = addDays(day, n); render(); return; } const g = NAV.find(x => x.items?.some(([v]) => v === view)), i = g.items.findIndex(([v]) => v === view); go(g.items[i + n][0], true); };
    document.addEventListener('touchstart', e => {
      t0 = null; if (e.touches.length > 1 || root.classList.contains('sheet-open') || e.target.closest('input, select, .scrollx, .fsels, .seg, .subnav, .swipe, .chart, nav.tabs, .stepper, .pcomp')) return;
      const t = e.touches[0]; if (t.clientX < 22 || t.clientX > innerWidth - 22) return; // bords : gestes du téléphone
      t0 = { x: t.clientX, y: t.clientY, at: performance.now() }; lock = null; dx = 0; el = $('#view-' + view); can = around();
    }, { passive: true });
    document.addEventListener('touchmove', e => {
      if (!t0) return; const t = e.touches[0], X = t.clientX - t0.x, Y = t.clientY - t0.y;
      if (!lock) { if (Math.abs(X) < 10 && Math.abs(Y) < 10) return; lock = Math.abs(X) > Math.abs(Y) * 1.4 ? 'x' : 'y'; if (lock === 'y' || (!can[0] && !can[1])) { t0 = null; return; } el.style.transition = 'none'; }
      e.preventDefault(); const ok = X > 0 ? can[0] : can[1]; dx = ok ? X : X * .22;
      if (!RM()) { el.style.transform = `translateX(${dx * .92}px)`; el.style.opacity = String(1 - Math.min(.45, Math.abs(dx) / innerWidth * .7)); }
    }, { passive: false });
    const end = () => {
      if (!t0 || lock !== 'x') { t0 = null; return; } const v = dx / Math.max(1, performance.now() - t0.at), n = dx > 0 ? -1 : 1, go2 = (dx > 0 ? can[0] : can[1]) && (Math.abs(dx) > innerWidth * .28 || (Math.abs(v) > .45 && Math.abs(dx) > 34)), a = el; t0 = null;
      const clear = () => { a.style.transform = a.style.opacity = a.style.transition = ''; };
      if (!go2) { a.style.transition = 'transform .45s cubic-bezier(.32,.72,0,1), opacity .3s'; a.style.transform = ''; a.style.opacity = ''; setTimeout(clear, 460); return; }
      buzz('select'); if (RM()) { clear(); step(n); return; }
      a.style.transition = 'transform .17s ease-in, opacity .17s'; a.style.transform = `translateX(${-n * innerWidth * .7}px)`; a.style.opacity = '0';
      setTimeout(() => { clear(); step(n); const b = $('#view-' + view); b.classList.remove('slide-l', 'slide-r', 'enter'); b.animate([{ transform: `translateX(${n * innerWidth * .42}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 430, easing: 'cubic-bezier(.32,.72,0,1)' }); }, 165);
    };
    document.addEventListener('touchend', end); document.addEventListener('touchcancel', end);
  })();
  // Journal : balayer vers la gauche pour supprimer
  (() => {
    let s0 = null, lock = null, dx = 0, armed = false;
    document.addEventListener('touchstart', e => { const li = e.target.closest('.swipe[data-del]'); s0 = null; if (!li || e.touches.length > 1) return; const t = e.touches[0]; if (t.clientX > innerWidth - 22) return; s0 = { li, x: t.clientX, y: t.clientY }; lock = null; dx = 0; armed = false; }, { passive: true });
    document.addEventListener('touchmove', e => {
      if (!s0) return; const t = e.touches[0], X = t.clientX - s0.x, Y = t.clientY - s0.y;
      if (!lock) { if (Math.abs(X) < 9 && Math.abs(Y) < 9) return; lock = Math.abs(X) > Math.abs(Y) * 1.3 && X < 0 ? 'x' : 'y'; if (lock === 'y') { s0 = null; return; } if (!s0.li.querySelector('.sdel')) s0.li.insertAdjacentHTML('beforeend', `<span class="sdel" aria-hidden="true">${ico('trash', 20)}</span>`); s0.li.classList.add('sw'); }
      e.preventDefault(); dx = Math.min(0, X); const far = dx < -s0.li.offsetWidth * .36; if (far !== armed) { armed = far; buzz(far ? 'heavy' : 'select'); s0.li.classList.toggle('armed', far); }
      s0.li.style.setProperty('--sx', dx + 'px');
    }, { passive: false });
    const end = () => {
      if (!s0 || lock !== 'x') { s0 = null; return; } const li = s0.li; s0 = null; li.classList.add('back');
      if (!armed) { li.style.setProperty('--sx', '0px'); setTimeout(() => li.classList.remove('sw', 'back', 'armed'), 320); return; }
      li.style.setProperty('--sx', -li.offsetWidth - 20 + 'px'); li.style.height = li.offsetHeight + 'px'; void li.offsetHeight; li.classList.add('gone'); li.style.height = '0px'; setTimeout(() => ACT.del(li.dataset.del), RM() ? 0 : 300);
    };
    document.addEventListener('touchend', end); document.addEventListener('touchcancel', end);
  })();
  // Barre du bas : on peut glisser le doigt dessus, l'onglet suit
  (() => {
    let on = false, last = null; const nav = document.querySelector('nav.tabs'), at = x => [...nav.querySelectorAll('button:not(.navadd)')].find(b => { const q = b.getBoundingClientRect(); return x >= q.left && x < q.right; });
    nav.addEventListener('touchstart', e => { on = false; last = nav.querySelector('button.active'); nav.dataset.x = e.touches[0].clientX; }, { passive: true });
    nav.addEventListener('touchmove', e => { const x = e.touches[0].clientX; if (!on && Math.abs(x - nav.dataset.x) < 14) return; on = true; e.preventDefault(); const b = at(x); if (b && b !== last) { last = b; buzz('select'); nav.classList.add('drag'); movePill(b); } }, { passive: false });
    nav.addEventListener('touchend', e => { nav.classList.remove('drag'); if (!on || !last) return; e.preventDefault(); if (!last.classList.contains('active')) last.click(); else movePill(last); });
  })();
  // En-tête qui se floute au défilement
  addEventListener('scroll', () => document.querySelector('.top')?.classList.toggle('scrolled', scrollY > 8), { passive: true });
  // Retour haptique léger (Android ; ignoré sur iPhone)
  document.addEventListener('click', e => { const b = e.target.closest('.cta, .btn, .addbig, .chk, .seg button, nav.tabs button, .subnav button, .goal, .tile3, .herob, .ticket, .report, .chip, .round, .sqbtn, .nbtn, input[type=checkbox]'); if (b) buzz(b.matches('.cta, .addbig, .btn.primary, .ticket') ? 'light' : 'select'); }, true);
  function dayLabel(k) {
    if (k === todayKey()) return "Aujourd'hui";
    if (k === addDays(todayKey(), -1)) return 'Hier';
    return shortDay(k);
  }

  // ---------- Rendu ----------
  // Transitions d'une valeur à l'autre (anneau, barres, chiffres) même quand l'écran est redessiné
  let justAdded = null, enterFill = true; // enterFill : à l'ouverture d'un écran, anneaux, barres et chiffres partent de zéro
  const morphPrev = new Map();
  function morph() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const root = $('#view-' + view); if (!root) return;
    root.querySelectorAll('[data-m]').forEach(el => {
      const k = view + ':' + el.dataset.m, ring = el.tagName === 'circle';
      const now = ring ? el.getAttribute('stroke-dashoffset') : el.style.width;
      let prev = morphPrev.get(k);
      morphPrev.set(k, now);
      if (prev == null && enterFill) prev = ring ? el.getAttribute('stroke-dasharray') : '0%';
      if (prev == null || prev === now) return;
      if (enterFill) el.style.transitionDelay = ring ? '.12s' : '.25s';
      el.style.transition = 'none';
      if (ring) el.style.strokeDashoffset = prev; else el.style.width = prev;
      void el.getBoundingClientRect();
      el.style.transition = '';
      requestAnimationFrame(() => { if (ring) el.style.strokeDashoffset = now; else el.style.width = now; setTimeout(() => { el.style.transitionDelay = ''; }, 1400); });
    });
    root.querySelectorAll('[data-count]').forEach(el => {
      const k = view + ':count:' + (el.dataset.m || 'n'), to = Number(el.dataset.count);
      let from = morphPrev.get(k);
      morphPrev.set(k, to);
      if (from == null && enterFill) from = 0;
      if (from == null || from === to || !isFinite(to)) return;
      const t0 = performance.now(), d = from === 0 && enterFill ? 1100 : 650;
      const step = t => { const p = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - p, 3); el.textContent = (el.dataset.pre || '') + fmt(from + (to - from) * e); if (p < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
    if (justAdded) setTimeout(() => { justAdded = null; }, 50);
    enterFill = false;
    pillSegs();
  }
  // Sélecteurs (seg) : une pastille qui glisse vers l'option choisie, comme sur iOS
  const segPrev = new Map();
  function segKey(sg) { const v = sg.closest('.view, .sheet'); return (v ? v.id : '') + ':' + [...(v || document).querySelectorAll('.seg')].indexOf(sg); }
  function placePill(sg, animateFrom) {
    const on = sg.querySelector(':scope > button.on'); if (!on || sg.closest('.ns')) return;
    sg.classList.add('pilled');
    let pill = sg.querySelector(':scope > i.segpill'); if (!pill) { pill = document.createElement('i'); pill.className = 'segpill'; sg.prepend(pill); }
    const to = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
    const set = r => { pill.style.transform = `translate(${r.x}px, ${r.y}px)`; pill.style.width = r.w + 'px'; pill.style.height = r.h + 'px'; };
    if (animateFrom && !RM()) { pill.style.transition = 'none'; set(animateFrom); void pill.offsetWidth; pill.style.transition = ''; }
    requestAnimationFrame(() => set(to));
    segPrev.set(segKey(sg), to);
  }
  function pillSegs(root = document) {
    root.querySelectorAll('.seg').forEach(sg => { if (!sg.offsetParent) return; placePill(sg, segPrev.get(segKey(sg))); });
  }
  document.addEventListener('click', e => { const sg = e.target.closest('.seg'); if (!sg) return; const from = segPrev.get(segKey(sg)); setTimeout(() => { if (sg.isConnected) placePill(sg, from); else pillSegs(); }, 0); }, true);
  new MutationObserver(() => requestAnimationFrame(() => pillSegs($('#sheet')))).observe(document.getElementById('sheetBody'), { childList: true });
  function render() {
    try { renderInner(); } finally { morph(); if (view === 'today') cheer(); }
  }
  function renderInner() {
    $('#daynav').hidden = view !== 'today';
    $('#dayLabel').textContent = dayLabel(day);
    $('#nextDay').disabled = day >= todayKey();
    const fn = { today: renderToday, calendar: renderCalendar, coach: renderCoach, shop: renderShop, progress: renderProgress, routine: renderRoutine, profile: renderProfile, foods: renderFoods, photos: renderPhotos, gym: renderGym }[view];
    try { fn(compute()); }
    catch (err) {
      console.error(err);
      const el = document.getElementById('view-' + view);
      if (el) el.innerHTML = `<div class="card"><h3>Oups, un souci d’affichage</h3><p class="soft">Tes données sont intactes. Touche le bouton pour recharger l’appli.</p>
        <p class="hint">${esc(String(err && err.message || err)).slice(0, 160)}</p><button class="btn primary" onclick="location.reload()">Recharger</button></div>`;
    }
  }

  // ---------- Pas automatiques (appli Android) : Santé Connect ou compteur du téléphone ----------
  const STEP_GOAL = () => S.stepGoal || 8000;
  const actOk = k => { const a = S.activity[k] || {}, late = k === todayKey() && new Date().getHours() >= 18; return !!a.none || (a.sessions || []).length > 0 || (a.auto ? a.steps >= STEP_GOAL() : a.steps != null && !(late && !a.stepsReal)); };
  const readSteps = () => { if (APP && S.stepsAuto) APP.post('steps'); };
  let stepsInfo = null;
  window.lbSteps = d => {
    const asked = !stepsInfo; stepsInfo = d; let ch = false;
    if (d.st === 'granted' && !S.stepsAuto && S.stepsAuto !== false) { S.stepsAuto = true; ch = true; buzz('success'); toast('Pas connectés'); }
    if (d.st !== 'granted') { if (S.stepsAuto) { S.stepsAuto = null; save(); } if ($('#actSheet')) openActivity(); return; }
    if (S.stepsAuto) for (const [k, v] of Object.entries(d.days || {})) {
      if (!/^\d{4}-\d\d-\d\d$/.test(k) || k > todayKey() || !(v >= 0)) continue;
      const a = S.activity[k]; if (a && a.steps != null && !a.auto && k !== todayKey()) continue; // un chiffre tapé à la main reste
      if (!a && v < 50 && k !== todayKey()) continue; if (a?.auto && a.steps === v) continue;
      Object.assign(S.activity[k] = a || { sessions: [] }, { steps: Math.round(v), stepsReal: true, auto: true }); ch = true;
    }
    if (!ch && !asked) return;
    if (ch) save();
    if ($('#actSheet') && $('#sheet').classList.contains('open')) openActivity(); else if (!document.documentElement.classList.contains('sheet-open') && !/INPUT|SELECT/.test(document.activeElement?.tagName || '') && ['today', 'calendar'].includes(view)) { const y = window.scrollY; render(); window.scrollTo(0, y); }
  };
  // Activité du jour : tes pas, tes séances, et de quoi en ajouter
  function openActivity() {
    const C = dayC(day, compute()), a = S.activity[day] || {}, sessions = a.sessions || [], w = C.w || 70, eve = day === todayKey() && new Date().getHours() >= 18, keep = $('#actSheet') ? $('#sheet').scrollTop : 0;
    const note = S.override.kcal && hasActivity(day) ? 'Tu as fixé tes calories à la main dans le profil : l’activité ne change pas ta cible.'
      : a.auto && !a.none ? (C.act?.over ? `Tu as bougé plus que d’habitude : <b>+${fmt(C.act.over)} kcal</b> aujourd’hui.` : 'Ta cible monte si tu bouges plus que d’habitude.')
      : C.act && hasActivity(day) ? `Ta cible du jour : <b>${fmt(C.K)} kcal</b>` : 'Plus tu bouges, plus ta cible de calories monte.';
    const g = STEP_GOAL(), st = a.steps || 0, wk = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6)), max = Math.max(g, ...wk.map(k => S.activity[k]?.steps || 0));
    openSheet(`<div id="actSheet"><h3>${day === todayKey() ? 'Bouger' : esc(longDay(day))}</h3></div>
      ${S.stepsAuto || a.steps != null ? `<div class="stp"><div class="ring stepring ${st >= g ? 'ok' : ''}"><svg viewBox="0 0 112 112" aria-hidden="true"><circle class="t" cx="56" cy="56" r="48"/><circle class="b" cx="56" cy="56" r="48" stroke-dasharray="301.6" stroke-dashoffset="${(301.6 * (1 - Math.min(1, st / g))).toFixed(1)}"/></svg><span class="rin"><strong class="num">${fmt(st)}</strong><span>pas</span></span></div>
        <div class="stw" role="img" aria-label="Pas des 7 derniers jours">${wk.map(k => { const v = S.activity[k]?.steps || 0; return `<span class="${k === day ? 'on' : ''} ${v >= g ? 'ok' : ''}"><i style="height:${Math.max(4, v / max * 100).toFixed(0)}%"></i><em>${'DLMMJVS'[parseKey(k).getDay()]}</em></span>`; }).join('')}</div></div>
        <div class="row stg"><span class="soft">Objectif</span><span class="stepper"><button class="round" data-act="stepgoal" data-arg="-1000" aria-label="1 000 pas de moins">−</button><strong>${fmt(g)} pas</strong><button class="round" data-act="stepgoal" data-arg="1000" aria-label="1 000 pas de plus">+</button></span></div>` : ''}
      ${APP && !S.stepsAuto ? `<button type="button" class="report bellc stepc" data-act="stepson"><span class="fi">${ico('run', 24)}</span><span class="rx"><b>Compter mes pas tout seul</b><span>${stepsInfo?.st === 'denied' ? 'Accès refusé : touche pour l’autoriser' : stepsInfo?.st === 'unavailable' ? 'Ton téléphone ne donne pas accès à ses pas' : 'Avec le compteur de ton téléphone'}</span></span><i class="chev">›</i></button>` : ''}
      ${sessions.length ? `<div class="list">${sessions.map((x, i) => `<div class="item compact"><div class="info"><div class="name">${esc(sportName(x))}</div><div class="sub">${x.min} min · ${INTENS[x.int][1].toLowerCase()} · ~${fmt(sessionKcal(x, w))} kcal</div></div><button class="x" data-act="actdel" data-arg="${i}" aria-label="Retirer">×</button></div>`).join('')}</div>` : ''}
      <div class="tiles3 ${S.stepsAuto ? 'two' : ''}">
        <button type="button" class="tile3 ${sessions.length ? 'on' : ''}" data-act="actsession">${ico('dumb', 26)}${sessions.length ? 'Autre sport' : 'Noter un sport'}</button>
        ${S.stepsAuto ? '' : `<button type="button" class="tile3 ${a.steps != null ? 'on' : ''}" data-act="actsteps">${ico('run', 26)}${a.steps != null ? 'Mes pas' : 'Pas'}</button>`}
        <button type="button" class="tile3 ${a.none && !sessions.length ? 'on' : ''}" data-act="actnone">${ico('moon', 26)}Repos</button></div>
      ${a.steps != null && !a.stepsReal && eve ? '<p class="warnline">Fin de journée : remplace ton estimation par le vrai nombre de pas (app Santé).</p>' : ''}
      <p class="hint">${note}</p>
      ${APP?.os === 'android' && S.stepsAuto && stepsInfo?.sante === 'possible' ? `<button type="button" class="linkbtn" data-act="stepsante">${ico('leaf', 16)}Ajouter ma montre (Santé Connect)</button>` : ''}
      ${hasActivity(day) && !a.auto ? '<button type="button" class="linkbtn" data-act="actreset">Tout effacer</button>' : ''}${S.stepsAuto ? `<button type="button" class="linkbtn quiet" data-act="stepsoff">Ne plus compter mes pas</button>` : ''}`);
    $('#sheet').scrollTop = keep;
  }
  // ---------- Muscu : les charges, pour vérifier qu'on garde sa force ----------
  // 3e valeur : 'h' = poids d'un haltère, 'c' = poids du corps (+ lest éventuel), rien = charge totale
  const GYM = [
    ['Pecs', [['dc', 'Développé couché'], ['dch', 'Développé couché haltères', 'h'], ['di', 'Développé incliné'], ['dih', 'Développé incliné haltères', 'h'], ['dips', 'Dips', 'c'], ['pompes', 'Pompes', 'c'], ['presspec', 'Presse à pecs'], ['ecarte', 'Écartés à la poulie']]],
    ['Dos', [['trac', 'Tractions', 'c'], ['tirv', 'Tirage vertical'], ['tirh', 'Tirage horizontal'], ['row', 'Rowing barre'], ['rowh', 'Rowing haltère', 'h'], ['sdt', 'Soulevé de terre'], ['shrug', 'Shrugs']]],
    ['Jambes', [['squat', 'Squat'], ['presse', 'Presse à cuisses'], ['fentes', 'Fentes haltères', 'h'], ['sdtr', 'Soulevé de terre roumain'], ['hip', 'Hip thrust'], ['legext', 'Leg extension'], ['legcurl', 'Leg curl'], ['mollets', 'Mollets']]],
    ['Épaules', [['dm', 'Développé militaire'], ['dmh', 'Développé épaules haltères', 'h'], ['lat', 'Élévations latérales', 'h'], ['face', 'Face pull'], ['oiseau', 'Oiseau haltères', 'h']]],
    ['Bras', [['curl', 'Curl barre'], ['curlh', 'Curl haltères', 'h'], ['marteau', 'Curl marteau', 'h'], ['tripo', 'Triceps à la poulie'], ['front', 'Barre au front']]],
    ['Abdos', [['crunch', 'Crunch à la poulie'], ['releve', 'Relevés de jambes', 'c']]]
  ];
  const LIFTS = Object.fromEntries(GYM.flatMap(([g, l]) => l.map(([id, name, kind]) => [id, { id, name, kind: kind || '', g }])));
  const liftOf = id => LIFTS[id] || (S.gym.custom.find(x => x.id === id) || { id, name: 'Exercice', kind: '' });
  const gymDays = () => [...new Set(S.gym.log.map(x => x.d))].sort();
  const gymOn = d => S.gym.log.filter(x => x.d === d);
  const liftLog = ex => S.gym.log.filter(x => x.ex === ex && x.sets.length).sort((a, b) => a.d.localeCompare(b.d));
  // Force estimée : charge × (1 + répétitions / 30), la formule d'Epley. Permet de comparer 80 × 8 et 85 × 5.
  const setMax = ([kg, reps], ex, d) => { const load = (kg || 0) + (liftOf(ex).kind === 'c' ? latest(d).w || compute().w || 70 : 0); return !(reps > 0) ? 0 : reps === 1 ? load : load * (1 + Math.min(reps, 15) / 30); };
  const best = x => Math.max(0, ...x.sets.map(s => setMax(s, x.ex, x.d)));
  const setsTxt = (x, kind = liftOf(x.ex).kind) => { const g = []; for (const [w, n] of x.sets) { const l = g[g.length - 1]; if (l && l.w === w) l.n.push(n); else g.push({ w, n: [n] }); } return g.map(({ w, n }) => `${kind === 'c' ? (w ? `+${fmt(w, w % 1 ? 1 : 0)} kg` : 'poids du corps') : `${fmt(w, w % 1 ? 1 : 0)} kg`} × ${n.every(v => v === n[0]) && n.length > 1 ? `${n[0]} (${n.length} séries)` : n.join(', ')}`).join(' · '); };
  const agoTxt = d => { const n = daysBetween(d, todayKey()); return n <= 0 ? 'aujourd’hui' : n === 1 ? 'hier' : n < 14 ? `il y a ${n} j` : `il y a ${Math.round(n / 7)} sem.`; };
  // Évolution d'un exercice sur 8 semaines : moyenne des 2 premières séances contre moyenne des 2 dernières (1 contre 1 s'il y en a peu)
  function liftTrend(ex) {
    const L = liftLog(ex).filter(x => daysBetween(x.d, todayKey()) <= 56); if (L.length < 2) return null;
    const a = L[0], z = L[L.length - 1], span = daysBetween(a.d, z.d); if (span < 10 || daysBetween(z.d, todayKey()) > 21) return null;
    const k = L.length >= 4 ? 2 : 1, avg = l => l.reduce((t, x) => t + best(x), 0) / l.length, b0 = avg(L.slice(0, k)), b1 = avg(L.slice(-k));
    return b0 > 0 ? { pct: (b1 / b0 - 1) * 100, n: L.length, span, from: a.d } : null;
  }
  function strength() {
    const T = [...new Set(S.gym.log.map(x => x.ex))].map(ex => ({ ex, t: liftTrend(ex) })).filter(x => x.t); if (!T.length) return null;
    const w = T.reduce((a, x) => a + Math.min(6, x.t.n), 0), pct = T.reduce((a, x) => a + clamp(x.t.pct, -30, 30) * Math.min(6, x.t.n), 0) / w, weeks = Math.max(1, Math.round(Math.max(...T.map(x => x.t.span)) / 7));
    return { pct, n: T.length, weeks, lvl: pct >= 2 ? 1 : pct >= -3 ? 0 : pct >= -8 ? -1 : -2, T };
  }
  function strengthMsg(F, C, bare) {
    const g = GOAL(), p = `${bare ? 'En' : `${sgn(F.pct, 1)} % en`} ${F.weeks} semaine${F.weeks > 1 ? 's' : ''}, sur ${F.n} exercice${F.n > 1 ? 's' : ''}`;
    if (F.lvl === 1) return ['good', 'Tu gagnes en force', g === 'seche' ? `${p}. En sèche c’est le meilleur signe : tu perds du gras, pas du muscle.` : `${p}. Continue comme ça.`];
    if (F.lvl === 0) return ['good', 'Ta force tient', g === 'masse' ? `${p}. Pour prendre du muscle, essaie d’ajouter une répétition ou un peu de charge chaque semaine.` : `${p}. C’est le but en sèche : garder ses charges pendant que le gras part.`];
    const st = windowStats(addDays(todayKey(), -7), addDays(todayKey(), -1), C), low = st.logged >= 3 && st.avgP < C.Pmin, fix = low ? `Tes protéines sont à ${fmt(st.avgP)} g par jour, vise au moins ${fmt(C.Pmin)} g : c’est la première chose à corriger.` : st.logged < 3 ? `Vérifie d’abord tes protéines (au moins ${fmt(C.Pmin)} g par jour) et ton sommeil.` : g === 'seche' ? 'Protéines OK, donc regarde ton sommeil et ton déficit : si ça continue une semaine de plus, remonte de 100 à 150 kcal par jour.' : 'Regarde ton sommeil, et mange assez avant la séance.';
    return F.lvl === -1 ? ['warn', 'Ta force baisse un peu', `${p}. Une mauvaise séance arrive, mais surveille. ${fix}`] : ['bad', 'Tu perds de la force', `${p}. ${fix} Garde des charges lourdes, quitte à faire moins de séries.`];
  }
  // Séance à refaire : celle du même jour de la semaine, sinon la moins récente des 10 derniers jours
  function nextSession() {
    const today = todayKey(), D = gymDays().filter(d => d < today), wd = parseKey(today).getDay(), sameWd = D.filter(d => daysBetween(d, today) <= 21 && parseKey(d).getDay() === wd).pop(); if (sameWd) return sameWd;
    const rec = D.filter(d => daysBetween(d, today) <= 10), keyOf = d => gymOn(d).map(x => x.ex).sort().join(); const lastBy = new Map(); for (const d of rec) lastBy.set(keyOf(d), d);
    return [...lastBy.values()].sort()[0] || D[D.length - 1] || null;
  }
  function renderGym(C) {
    const today = todayKey(), done = gymOn(today), F = strength(), ref = nextSession(), todo = ref ? gymOn(ref).filter(x => !done.some(y => y.ex === x.ex)) : [], exs = [...new Set([...S.gym.log].sort((a, b) => b.d.localeCompare(a.d)).map(x => x.ex))];
    const counted = (S.activity[today]?.sessions || []).some(x => x.type === 'muscu'), m = F && strengthMsg(F, C, true), cmp = x => { const L = liftLog(x.ex).filter(y => y.d < x.d), p = L[L.length - 1]; if (!p) return ''; const v = (best(x) / best(p) - 1) * 100; return `<b class="num ${v >= 1 ? 'green' : v <= -3 ? 'red' : 'muted'}">${Math.abs(v) < 1 ? '=' : `${sgn(v)} %`}</b>`; };
    $('#view-gym').innerHTML = `
      ${m ? `<div class="card hero gymv"><div class="row"><h3>${m[1]}</h3><span class="badge ${{ good: 'green', warn: 'orange', bad: 'red' }[m[0]]}">${sgn(F.pct, 1)} %</span></div><p class="soft">${m[2]}</p></div>`
        : S.gym.log.length ? '<p class="hint">Dès que tu auras refait un exercice à 10 jours d’écart ou plus, je te dirai si ta force tient.</p>' : ''}
      <div class="card">
        <div class="row"><h3>${done.length ? 'Séance d’aujourd’hui' : 'Aujourd’hui'}</h3>${done.length ? `<span class="muted">${done.reduce((a, x) => a + x.sets.length, 0)} séries</span>` : ''}</div>
        ${done.length ? `<div class="gaplist">${done.map(x => `<button type="button" class="gapit lift" data-act="gymlift" data-arg="${esc(x.ex)}|${today}"><span class="info"><span class="name">${esc(liftOf(x.ex).name)}</span><span class="sub">${esc(setsTxt(x))}</span></span>${cmp(x)}</button>`).join('')}</div>` : ''}
        ${todo.length ? `<p class="soft">${done.length ? 'Il reste, comme' : 'Refaire la séance'} ${daysBetween(ref, today) === 1 ? 'd’hier' : (done.length ? '' : 'du ') + esc(dayLabel(ref).toLowerCase())} :</p><div class="chips">${todo.map(x => `<button type="button" class="chip do" data-act="gymlift" data-arg="${esc(x.ex)}|${today}">${ico('plus', 14)}${esc(liftOf(x.ex).name)}</button>`).join('')}</div>` : !done.length ? '<p class="soft">Choisis un exercice, note tes séries : la prochaine fois tout est déjà rempli.</p>' : ''}
        <button class="btn ${done.length || todo.length ? '' : 'primary'}" data-act="gympick">${ico('plus', 18)}${done.length || todo.length ? 'Autre exercice' : 'Noter un exercice'}</button>
        ${done.length && !counted ? `<button class="linkbtn" data-act="gymact">Compter cette séance dans tes calories</button>` : ''}
      </div>
      ${exs.length ? `<div class="sec"><h2>Mes exercices</h2></div><div class="list">${exs.map(ex => { const L = liftLog(ex), l = L[L.length - 1], t = liftTrend(ex); return l ? `<button class="item" data-act="gymhist" data-arg="${esc(ex)}"><div class="info"><div class="name">${esc(liftOf(ex).name)}</div><div class="sub">${esc(setsTxt(l))} · ${agoTxt(l.d)}</div></div>${t ? `<b class="num ${t.pct >= 2 ? 'green' : t.pct < -8 ? 'red' : t.pct < -3 ? 'orange' : 'muted'}">${sgn(t.pct)} %</b>` : ''}<span class="chev">›</span></button>` : ''; }).join('')}</div>
        <p class="hint">Le pourcentage compare tes premières et dernières séances sur 8 semaines, en tenant compte du poids et des répétitions. Entre −3 % et +2 %, ta force n’a pas bougé.</p>` : ''}`;
  }
  let gymQ = '';
  function openGymPick() {
    gymQ = ''; openSheet(`<h3>Quel exercice ?</h3><label class="searchbox">${ico('search', 18)}<input id="gyQ" type="search" placeholder="Chercher ou créer (hack squat…)" autocomplete="off"></label><div id="gyRes"></div>`); $('#sheet').classList.add('tall');
    const draw = () => {
      const q = norm(gymQ.trim()), done = new Set(gymOn(todayKey()).map(x => x.ex)), cnt = {}; for (const x of S.gym.log) cnt[x.ex] = (cnt[x.ex] || 0) + 1; const hit = x => !q || q.split(' ').every(w => norm(x.name).includes(w)), chip = x => `<button type="button" class="chip ${done.has(x.id) ? 'on' : ''}" data-gx="${esc(x.id)}">${esc(x.name)}</button>`;
      const mine = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).map(liftOf).filter(hit).slice(0, 8), cust = S.gym.custom.filter(x => hit(x) && !mine.includes(x)), groups = GYM.map(([g, l]) => [g, l.map(([id]) => LIFTS[id]).filter(hit)]).filter(([, l]) => l.length), exact = q && [...Object.values(LIFTS), ...S.gym.custom].some(x => norm(x.name) === q);
      $('#gyRes').innerHTML = (mine.length ? `<div class="rayon">Les tiens</div><div class="chips">${mine.map(chip).join('')}</div>` : '') + (cust.length ? `<div class="rayon">Créés</div><div class="chips">${cust.map(chip).join('')}</div>` : '') + groups.map(([g, l]) => `<div class="rayon">${g}</div><div class="chips">${l.map(chip).join('')}</div>`).join('')
        + (q && !exact ? `<div class="rayon">Créer « ${esc(gymQ.trim())} »</div><div class="chips"><button type="button" class="chip" data-gn="">Barre ou machine</button><button type="button" class="chip" data-gn="h">Haltères</button><button type="button" class="chip" data-gn="c">Poids du corps</button></div>` : '');
    };
    draw(); $('#gyQ').oninput = e => { gymQ = e.target.value; draw(); };
    $('#sheetBody').onclick = e => { const b = e.target.closest('[data-gx]'); if (b) return openLift(b.dataset.gx, todayKey()); const n = e.target.closest('[data-gn]'); if (n) { const name = gymQ.trim().slice(0, 40), x = { id: 'x' + uid(), name: name[0].toUpperCase() + name.slice(1), kind: n.dataset.gn }; S.gym.custom.push(x); openLift(x.id, todayKey()); } };
  }
  function openLift(ex, d) {
    const X = liftOf(ex), cur = S.gym.log.find(x => x.ex === ex && x.d === d), prev = liftLog(ex).filter(x => x.d < d).pop(), c = X.kind === 'c', stepW = X.kind === 'h' ? 2 : 2.5;
    let sets = (cur || prev)?.sets.map(s => [...s]) || [[c ? 0 : X.kind === 'h' ? 10 : 20, 10], [c ? 0 : X.kind === 'h' ? 10 : 20, 10], [c ? 0 : X.kind === 'h' ? 10 : 20, 10]];
    openSheet(`<div><h3>${esc(X.name)}</h3><p class="soft">${d === todayKey() ? '' : esc(longDay(d)) + ' · '}${prev ? `Dernière fois (${agoTxt(prev.d)}) : ${esc(setsTxt(prev))}` : c ? 'Premier passage. Le poids du corps est compté tout seul, ajoute seulement le lest.' : X.kind === 'h' ? 'Premier passage. Mets le poids d’un seul haltère.' : 'Premier passage. Mets la charge totale, barre comprise.'}</p></div>
      <div class="lifthead"><span>${c ? 'Lest (kg)' : X.kind === 'h' ? 'Kg par haltère' : 'Kg'}</span><span>Répétitions</span></div><div id="lfSets" class="lfsets"></div>
      <button type="button" class="btn sm" id="lfAdd">${ico('plus', 16)}Une série de plus</button><p class="hint" id="lfMsg"></p>
      <div class="sheetfoot">${cur ? `<button class="btn danger" id="lfDel" aria-label="Supprimer">${ico('trash')}</button>` : '<button class="btn ghost" data-close>Annuler</button>'}<button class="btn primary" id="lfOk" style="flex:1">Enregistrer</button></div>`);
    const st = (i, j, v, s) => `<span class="stepq sm"><button type="button" class="sqbtn" data-ls="${i}|${j}|${-s}" aria-label="Moins">−</button><input type="number" step="any" inputmode="decimal" data-li="${i}|${j}" value="${v}" aria-label="${j ? 'Répétitions' : 'Kilos'}"><button type="button" class="sqbtn" data-ls="${i}|${j}|${s}" aria-label="Plus">+</button></span>`;
    const msg = () => { const now = Math.max(0, ...sets.map(s => setMax(s, ex, d))), was = prev ? best(prev) : 0, v = was ? (now / was - 1) * 100 : 0; $('#lfMsg').innerHTML = !now ? '' : `Force estimée : ${fmt(now)} kg sur une répétition${X.kind === 'h' ? ' (par haltère)' : c ? ' (corps compris)' : ''}.${was ? ` ${Math.abs(v) < 1 ? 'Pareil que la dernière fois ✓' : v > 0 ? `<b class="green">${sgn(v, 1)} %</b> par rapport à la dernière fois.` : `${sgn(v, 1)} % par rapport à la dernière fois.`}` : ''}`; };
    const draw = () => { $('#lfSets').innerHTML = sets.map((s, i) => `<div class="lfrow">${st(i, 0, s[0], stepW)}<i>×</i>${st(i, 1, s[1], 1)}<button type="button" class="x" data-lx="${i}" aria-label="Retirer la série" ${sets.length < 2 ? 'hidden' : ''}>×</button></div>`).join(''); msg(); };
    draw(); const box = $('#lfSets');
    box.addEventListener('input', e => { const a = e.target.dataset.li; if (!a) return; const [i, j] = a.split('|'); sets[i][j] = Math.max(0, num(e.target.value) || 0); msg(); });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-ls]'); if (b) { const [i, j, v] = b.dataset.ls.split('|').map(Number), old = sets[i][j], nv = Math.max(j ? 1 : 0, Math.round((old + v) * 100) / 100); sets[i][j] = nv; box.querySelector(`[data-li="${i}|${j}"]`).value = nv;
        if (!j && !cur) for (let k = i + 1; k < sets.length; k++) if (sets[k][0] === old) { sets[k][0] = nv; box.querySelector(`[data-li="${k}|0"]`).value = nv; } // la charge change souvent pour toutes les séries d'après
        return msg(); }
      const x = e.target.closest('[data-lx]'); if (x) { sets.splice(+x.dataset.lx, 1); draw(); }
    });
    $('#lfAdd').onclick = () => { if (sets.length < 12) { sets.push([...sets[sets.length - 1]]); draw(); } };
    $('#lfDel')?.addEventListener('click', () => { S.gym.log = S.gym.log.filter(x => x !== cur); save(); closeSheet(); render(); toastUndo(`${X.name} supprimé`); });
    $('#lfOk').onclick = () => {
      sets = sets.filter(s => s[1] > 0 && (c || s[0] > 0)); if (!sets.length) return toast(c ? 'Mets au moins une répétition' : 'Mets la charge et les répétitions');
      if (sets.some(s => s[0] > 600 || s[1] > 100)) return toast('Vérifie : charge ou répétitions trop grandes');
      if (cur) cur.sets = sets; else S.gym.log.push({ id: uid(), d, ex, sets, at: Date.now() });
      const old = liftLog(ex).filter(x => x.d < d), rec = old.length > 1 && Math.max(...sets.map(s => setMax(s, ex, d))) > Math.max(...old.map(best)) * 1.002; save(); closeSheet(); view === 'gym' ? render() : go('gym'); toastUndo(rec ? `${X.name} : ton meilleur jusqu’ici 💪` : `${X.name} noté · ${sets.length} série${sets.length > 1 ? 's' : ''}`);
    };
  }
  function openLiftHist(ex) {
    const X = liftOf(ex), L = liftLog(ex), t = liftTrend(ex), top = [...L].sort((a, b) => best(b) - best(a))[0]; if (!L.length) return openLift(ex, todayKey());
    openSheet(`<div><h3>${esc(X.name)}</h3><p class="soft">${t ? `${sgn(t.pct, 1)} % sur ${Math.max(1, Math.round(t.span / 7))} semaine${t.span > 10 ? 's' : ''}` : 'Force estimée sur une répétition, séance par séance'}</p></div>
      <div class="chart" id="liftChart"></div>
      <p class="soft">Meilleure séance : <b>${esc(setsTxt(top))}</b>, ${esc(shortDate(top.d))}.</p>
      <button class="btn primary" data-act="gymlift" data-arg="${esc(ex)}|${todayKey()}">${gymOn(todayKey()).some(x => x.ex === ex) ? 'Modifier la séance du jour' : 'Noter aujourd’hui'}</button>
      <div class="list">${[...L].reverse().slice(0, 20).map(x => `<button class="item compact" data-act="gymlift" data-arg="${esc(ex)}|${x.d}"><div class="info"><div class="name">${esc(shortDate(x.d))}</div><div class="sub">${esc(setsTxt(x))}</div></div><span class="muted num">${fmt(best(x))} kg</span></button>`).join('')}</div>`);
    drawChart($('#liftChart'), L.map(x => ({ d: x.d, v: Math.round(best(x) * 10) / 10 })), 'kg', false);
  }

  function actDay() { return (S.activity[day] = S.activity[day] || { sessions: [] }); }
  // Noter un sport : on choisit d'abord lequel (tes habituels en premier), puis la durée et l'intensité
  function openSession(pre) {
    const C = compute(), w = C.w || 70, x = { type: null, min: 60, int: 'modere', ...pre }; let q = '';
    const cnt = {}; for (const a of Object.values(S.activity)) for (const y of a.sessions || []) { const k = y.name ? 'n:' + y.name : y.type; cnt[k] = (cnt[k] || 0) + 1; }
    const mine = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).slice(0, 6), chip = k => `<button type="button" class="chip" data-st="${esc(k)}">${esc(k.startsWith('n:') ? k.slice(2) : SPORTS[k]?.[1] || '')}</button>`;
    const pick = () => {
      const Q = norm(q.trim()), hit = k => norm(SPORTS[k][1]).split(/[^a-z0-9]+/).some(t => t.startsWith(Q)) || norm(SPORTS[k][1]).includes(Q), all = Object.keys(SPORTS).filter(k => k !== 'autre'), found = Q ? all.filter(hit) : [];
      $('#spRes').innerHTML = Q ? `<div class="chips">${found.map(chip).join('')}<button type="button" class="chip do" data-sn>${ico('plus', 14)}${esc(q.trim())}</button></div>`
        : (mine.length ? `<div class="rayon">Tes sports</div><div class="chips">${mine.map(chip).join('')}</div>` : '') + SPORT_FAM.map(([f, l]) => `<div class="rayon">${l}</div><div class="chips">${all.filter(k => SPORTS[k][2] === f).map(chip).join('')}</div>`).join('');
    };
    const choose = () => {
      openSheet(`<div><h3>Quel sport ?</h3></div><label class="searchbox">${ico('search', 18)}<input id="spQ" type="search" placeholder="padel, vélo, danse…" autocomplete="off" aria-label="Chercher un sport"></label><div id="spRes"></div>`); $('#sheet').classList.add('tall'); pick();
      $('#spQ').oninput = e => { q = e.target.value; pick(); };
      $('#spRes').onclick = e => { const n = e.target.closest('[data-sn]'), b = e.target.closest('[data-st]'); if (n) { const t = q.trim().slice(0, 30); x.type = 'autre'; x.name = t[0].toUpperCase() + t.slice(1); } else if (b) { const k = b.dataset.st; if (k.startsWith('n:')) { x.type = 'autre'; x.name = k.slice(2); } else { x.type = k; delete x.name; } } else return; buzz('select'); detail(); };
    };
    const detail = () => {
      openSheet(''); draw();
    };
    const draw = () => {
      const k = sessionKcal(x, w);
      $('#sheetBody').innerHTML = `
        <div class="spt"><button type="button" class="iconbtn back" id="spBack" aria-label="Changer de sport">‹</button><div><h3>${esc(sportName(x))}</h3><p class="soft">${esc(dayLabel(day))}</p></div></div>
        <div class="spk"><b class="num">${fmt(k)}</b><span>kcal dépensées</span></div>
        <div class="stepq big"><button type="button" class="sqbtn" id="spLess" aria-label="5 minutes de moins">−</button><label class="spmin"><input id="sMin" type="number" step="any" inputmode="numeric" value="${x.min}" aria-label="Durée en minutes"><span>min</span></label><button type="button" class="sqbtn" id="spMore" aria-label="5 minutes de plus">+</button></div>
        <div class="seg" role="group" aria-label="Durée">${[20, 30, 45, 60, 90].map(m => `<button type="button" class="${x.min === m ? 'on' : ''}" data-sm="${m}">${m}′</button>`).join('')}</div>
        <div class="seg" role="group" aria-label="Intensité">${Object.entries(INTENS).map(([i, v]) => `<button type="button" class="${x.int === i ? 'on' : ''}" data-si="${i}">${v[1]}</button>`).join('')}</div>
        ${['marche', 'rando', 'course', 'trail', 'tapis'].includes(x.type) && (S.stepsAuto || S.activity[day]?.steps != null) ? `<p class="hint">Tes pas de cette séance sont déjà comptés : je n’ajoute que ce qui dépasse.</p>` : ''}
        <button class="cta" id="sAdd">${ico('plus', 20)}Ajouter</button>`;
      const set = m => { x.min = clamp(Math.round(m), 5, 600); draw(); };
      $('#spBack').onclick = choose; $('#spLess').onclick = () => { buzz('tick'); set(x.min - 5); }; $('#spMore').onclick = () => { buzz('tick'); set(x.min + 5); };
      $('#sheet').querySelectorAll('[data-sm]').forEach(b => b.onclick = () => { buzz('tick'); set(Number(b.dataset.sm)); });
      $('#sheet').querySelectorAll('[data-si]').forEach(b => b.onclick = () => { buzz('tick'); x.int = b.dataset.si; draw(); });
      $('#sMin').onchange = () => { const v = num($('#sMin').value); if (v > 0 && v <= 600) { x.min = Math.round(v); if (!pressing) draw(); } };
      $('#sAdd').onclick = () => {
        const v = num($('#sMin').value); if (v > 0 && v <= 600) x.min = Math.round(v);
        const a = actDay(); a.sessions = a.sessions || []; a.sessions.push({ ...x }); a.none = false;
        save(); closeSheet(); render(); buzz('success'); toastUndo(`${sportName(x)} · ${x.min} min ajoutées`);
      };
    };
    if (x.type) detail(); else choose();
  }
  function openSteps() {
    const a = S.activity[day] || {};
    openSheet(`
      <div><h3>Pas ${day === todayKey() ? 'du jour' : 'de ce jour'}</h3><p class="soft">Le matin : ton estimation. Le soir : le vrai chiffre de l’app Santé (Résumé → Pas).</p></div>
      <div class="chips">${[4000, 6000, 8000, 10000, 12000, 15000].map(n => `<button type="button" class="chip" data-sp="${n}">${fmt(n)}</button>`).join('')}</div>
      <form id="stepsForm" class="grid2" style="gap:12px"><label class="f full">Nombre de pas<input id="stepsIn" type="number" step="any" inputmode="numeric" value="${a.steps ?? ''}" placeholder="ex : 8000"></label>
        <button class="btn" type="submit" data-real="0">C’est une estimation</button><button class="btn primary" type="submit" data-real="1">C’est le vrai chiffre</button>
        <button class="btn ghost full" type="button" data-close>Annuler</button></form>`);
    $('#sheet').querySelectorAll('[data-sp]').forEach(b => b.onclick = () => { $('#stepsIn').value = b.dataset.sp; });
    $('#stepsForm').addEventListener('submit', e => {
      e.preventDefault(); e.stopPropagation();
      const real = e.submitter?.dataset.real === '1';
      const v = num($('#stepsIn').value); if (v == null || v < 0 || v > 100000) return toast('Nombre de pas invalide');
      const d = actDay(); d.steps = Math.round(v); d.stepsReal = real;
      save(); closeSheet(); render(); toastUndo(real ? 'Vrai nombre de pas enregistré' : 'Estimation enregistrée · corrige-la ce soir');
    });
  }

  // Ajout rapide : d'abord ce que tu manges d'habitude à ce moment de la journée, puis tes favoris et les plus récents
  function quickFoods(n) {
    const mom = momentOf(nowHM())[0], today = todayKey(), cnt = {}, now = Date.now();
    for (let i = 0; i < 28; i++) for (const e of entries(addDays(today, -i))) if (e.key && S.foods[e.key]) cnt[e.key] = (cnt[e.key] || 0) + (e.time && momentOf(e.time)[0] === mom ? 3 : 1) * (i < 7 ? 1.5 : 1);
    const sc = f => (cnt[f.key] || 0) + (f.fav ? 8 : 0) + (f.last ? Math.max(0, 4 - (now - f.last) / 864e5) : 0);
    return Object.values(S.foods).filter(f => f.kcal != null).map(f => [sc(f), f]).sort((a, b) => b[0] - a[0] || (b[1].last || 0) - (a[1].last || 0)).slice(0, n).map(x => x[1]);
  }
  // ---------- Fin de journée : protéines manquantes et 3 idées avec ce qu'il y a à la maison ----------
  // [famille, reconnaissance (nom sans accents), maximum raisonnable en une fois (g ou ml), à cuire ?]
  const PFAM = [
    ['whey', /whey|isolat|caseine|proteine en poudre|poudre.*protein|protein powder|mass gainer/, 45, 0], ['barre', /barre/, 120, 0], ['boisson', /(boisson|shake|milk|drink).*prot|prot.*(boisson|shake|drink)|yopro.*boire|hipro.*boire/, 500, 0],
    ['skyr', /skyr|yopro|hipro|protein.*(yaourt|pudding|dessert)|(yaourt|pudding|dessert).*protein/, 300, 0], ['fromblanc', /fromage blanc|petit.?suisse|faisselle/, 300, 0], ['yaourt', /yaourt|yoghourt|yogurt/, 250, 0], ['cottage', /cottage/, 200, 0],
    ['oeufs', /\boeufs?\b/, 180, 1], ['thon', /\bthon\b/, 140, 0], ['sardines', /sardine|maquereau/, 115, 0], ['jambon', /jambon|blanc de (dinde|poulet)|bacon de dinde|viande des grisons|bresaola/, 120, 0], ['volaille', /poulet|dinde|volaille/, 200, 1], ['boeuf', /boeuf|steak hach|bavette|rumsteak|faux.?filet/, 200, 1], ['porc', /filet mignon|roti de porc|porc/, 180, 1],
    ['saumon', /saumon|truite/, 150, 1], ['poisson', /cabillaud|colin|merlu|lieu|dorade|poisson/, 250, 1], ['crevettes', /crevette|gambas/, 200, 0], ['surimi', /surimi/, 120, 0], ['tofu', /tofu|tempeh|seitan/, 200, 1],
    ['lait', /\blait\b(?!.*coco)/, 500, 0], ['fromage', /fromage|emmental|comte|mozza|feta|gruyere|parmesan|babybel|chevre/, 60, 0], ['legsecs', /lentille|pois chiche|haricots? (rouge|blanc)|edamame/, 200, 0]
  ];
  const pFam = f => { const n = norm(f.name); return PFAM.find(([, re]) => re.test(n)) || null; };
  const ATHOME_ING = { poulet: 1, dinde: 1, boeuf: 1, blancdinde: 1, jambon: 1, porcfilet: 1, saumon: 1, cabillaud: 1, crevettes: 1, thon: 1, oeufs: 1, skyr: 1, fromblanc: 1, cottage: 1, lait: 1, emmental: 1, feta: 1, mozza: 1, tofu: 1, lentilles: 1, poischiches: 1, haricotsr: 1, yaourt: 1, grec: 1, chevre: 1, sardines: 1, surimi: 1, steakhache: 1, merguez: 1, whey: 1 };
  // Ce qu'il a : frigo coché, dernières courses, produits scannés pour stocker, aliments mangés souvent ces 3 dernières semaines
  function atHome() {
    const out = new Map(), today = todayKey(), cnt = {}, add = (f, w, why) => { const c = out.get(f.key); if (!c || w > c.w) out.set(f.key, { f, w, why }); };
    for (let i = 0; i < 21; i++) for (const e of entries(addDays(today, -i))) if (e.key && S.foods[e.key]) cnt[e.key] = (cnt[e.key] || 0) + (i < 8 ? 1.5 : 1);
    for (const f of Object.values(S.foods)) {
      if (f.kcal == null || f.base !== 'g' || f.recipeId || (f.cat === 'plats' && f.est)) continue;
      if (f.stocked > Date.now() - 30 * 864e5) add(f, 3, 'dans tes placards'); else if (cnt[f.key] >= 2) add(f, 2 + Math.min(1, cnt[f.key] / 8), 'tu en manges souvent'); else if (cnt[f.key] >= 1.5) add(f, 1, 'mangé cette semaine');
    }
    const lastShop = (S.shop.hist || []).slice(-1)[0], fresh = lastShop && daysBetween(lastShop.d, today) <= Math.max(4, lastShop.days || 0) ? lastShop.items || [] : [];
    const ing = (id, why) => { if (!ATHOME_ING[id] || (!porkOk() && ['jambon', 'porcfilet'].includes(id))) return; const b = baseFood(id); add({ ...b, ...(S.foods[b.key] || {}) }, 3, why); };
    for (const id of S.fridge || []) ing(id, 'dans ton frigo'); for (const x of fresh) if (x.id) ing(x.id, 'dans tes dernières courses');
    return [...out.values()];
  }
  // Quantité ronde : en pièces, tranches ou pots quand c'est logique, sinon par 10 ou 50 g
  function pPortion(f, fam, need, room) {
    const max = Math.min(fam ? fam[2] : 150, room / Math.max(f.kcal, 1) * 100), want = Math.min(max, need / f.prot * 100), n0 = norm(f.name);
    const opts = [['piece', f.pieceW || guessPiece(f)], ['tranche', f.slice], ['portion', f.serving]].filter(([, w]) => w >= 8 && w <= Math.max(max * 1.15, 1));
    let u = null; if (fam?.[0] === 'oeufs') u = ['piece', f.pieceW || 60]; else if (fam?.[0] === 'jambon' && f.slice) u = ['tranche', f.slice]; else if (opts.length) u = opts.find(o => o[0] === f.unit) || opts[0];
    if (u && u[1] > max * 1.15) u = null;
    if (u) { const st = ['whey', 'volaille', 'boeuf', 'porc', 'saumon', 'poisson', 'lait'].includes(fam?.[0]) ? .5 : 1, lo = Math.floor(want / u[1] / st) * st; let q = Math.max(st, lo * u[1] >= want * .78 ? lo : Math.ceil(want / u[1] / st) * st); /* pas de demi-pot */ while (q > st && q * u[1] > max * 1.15) q -= st; const P = PIECES[u[0]], one = f.servingLbl && u[0] === 'portion' && u[1] === f.serving ? f.servingLbl : P.one, g = q * u[1];
      const nm = fam?.[0] === 'oeufs' ? `${fmt(q)} œuf${q > 1 ? 's' : ''}` : fam?.[0] === 'whey' && u[0] === 'portion' ? `${fmt(q, q % 1 ? 1 : 0)} dose${q > 1 ? 's' : ''}` : /^\d/.test(one) ? `${fmt(q, q % 1 ? 1 : 0)} portion${q > 1 ? 's' : ''}` : `${fmt(q, q % 1 ? 1 : 0)} ${q > 1 ? one.replace(/(\S+)/, w => /[sx]$/.test(w) ? w : w + 's') : one}`;
      return { g, u: u[0], q, pg: u[1], lbl: fam?.[0] === 'oeufs' ? nm : `${nm} (${fmt(g)} ${U(f)})` }; }
    const st = max >= 150 ? (/lait/.test(n0) || f.liquid ? 50 : 25) : fam?.[0] === 'whey' ? 5 : 10, g = Math.min(Math.floor(max / st) * st || Math.round(max), Math.ceil(want / st - .1) * st);
    return { g, u: f.liquid ? 'ml' : 'g', q: g, pg: null, lbl: `${fmt(g)} ${U(f)}` };
  }
  function proteinIdeas(C, need, room, late) {
    const list = [];
    for (const { f, w, why } of atHome()) {
      if (!(f.prot >= 3) || f.prot * 4 / Math.max(f.kcal, 1) < .22) continue;
      const fam = pFam(f), p = pPortion(f, fam, need, room); if (!(p.g > 0)) continue;
      const kcal = Math.round(f.kcal * p.g / 100), prot = r1(f.prot * p.g / 100); if (prot < Math.min(5, need * .5) || kcal > room * 1.1) continue;
      const cook = fam ? fam[3] : 0, raw = cook && f.generic && !['oeufs'].includes(fam[0]);
      list.push({ f, p, kcal, prot, why, raw, fam: fam?.[0] || f.key, s: w + Math.min(1, prot / need) * 4 - Math.max(0, kcal / prot - 4.5) * .45 - (late && cook ? 1.8 : 0) + (S.foods[f.key]?.fav ? .5 : 0) + (f.key.startsWith('base:') ? 0 : .4) });
    }
    list.sort((a, b) => b.s - a.s); const seen = new Set(), out = [];
    for (const x of list) { if (seen.has(x.fam)) continue; seen.add(x.fam); out.push(x); if (out.length === 3) break; }
    return out;
  }
  let gapNow = [];
  function openGap() {
    const C = dayC(day, compute()), t = totals(day), h = new Date().getHours() + new Date().getMinutes() / 60, need = Math.ceil(C.Pmin - t.prot); gapNow = [];
    if (need < 4) return openDayDetail();
    const dined = entries(day).some(e => e.time && momentOf(e.time)[0] === 'din' && e.kcal >= 200);
    const z = kcalZone(C.K), over = t.kcal > z.hi, room = over ? 160 : Math.max(150, Math.min(z.hi - t.kcal, 700)), ideas = gapNow = proteinIdeas(C, need, room, dined || h >= 21.5), any = (S.fridge || []).length > 0;
    const two = ideas.length > 1 && ideas[0].prot < need * .8 ? ideas[0].prot + ideas[1].prot : 0;
    openSheet(`<div><h3>Il te manque ${fmt(need)} g de protéines</h3><p class="soft">${over ? 'Côté calories tu es déjà au-dessus : seulement si tu as encore faim.' : `Il reste ${fmt(Math.max(0, C.K - t.kcal))} kcal${dined ? '' : ', à compter dans ton prochain repas'}.`}</p></div>
      ${ideas.length ? `<div class="gaplist">${ideas.map((x, i) => `<div class="gapit"><button type="button" class="info" data-act="gapopen" data-arg="${i}"><span class="name">${esc(x.f.name)}</span><span class="sub">${esc(x.p.lbl)}${x.raw ? ', poids cru' : ''} · ${fmt(x.kcal)} kcal · ${esc(x.why)}</span></button><b class="green num">+${fmt(x.prot)} g</b><button type="button" class="acc" data-act="gapadd" data-arg="${i}" aria-label="Ajouter ${esc(x.f.name)}">${ico('plus', 20)}</button></div>`).join('')}</div>
        ${two ? `<p class="hint">Les deux premiers ensemble : +${fmt(two)} g${two >= need ? ', journée validée' : ''}.</p>` : ''}` : ''}
      <button type="button" class="btn" data-act="fridge">${ico('box', 18)}${any ? (ideas.length ? 'Mon frigo' : 'Rien de riche en protéines dans ton frigo : mets-le à jour') : 'Dis-moi ce que tu as chez toi'}</button>`);
  }
  const gapFill = x => ({ unit: x.p.u, ...(x.p.pg ? { [PIECES[x.p.u].key]: x.p.pg, [PIECES[x.p.u].last]: x.p.q } : {}) });
  // ---------- Carte « Maintenant » : le bon message au bon moment, calé sur tes horaires et tes habitudes ----------
  const SLOT = { pdj: ['petit-déjeuner', .25, .25], dej: ['déjeuner', .35, .3], col: ['collation', .1, .15], din: ['dîner', .3, .3] }, SLOTS4 = Object.keys(SLOT);
  // Heure de chaque repas : l'heure à laquelle tu manges d'habitude (médiane sur 3 semaines), sinon celle de « Ma journée »
  function mealTimes(C) {
    const plan = mealPlan(C).meals, at = re => plan.find(m => re.test(m.name))?.t ?? 720, base = { pdj: at(/^Petit/), dej: at(/^Déj/), col: at(/^Coll/), din: at(/^Dîn/) };
    const lim = { pdj: [270, 629], dej: [630, 899], col: [900, 1079], din: [1080, 1335] }, seen = { pdj: [], dej: [], col: [], din: [] }; let days = 0;
    for (let i = 1; i <= 21; i++) { const g = mealGroups(addDays(todayKey(), -i)).filter(x => SLOT[x.id]); if (g.length < 2) continue; days++; for (const x of g) if (x.kcal >= 60) seen[x.id].push(toMin(x.es[0].time)); }
    return Object.fromEntries(SLOTS4.map(id => { const l = seen[id].sort((a, b) => a - b), n = l.length; return [id, { t: clamp(n >= 4 ? l[n >> 1] : base[id], ...lim[id]), skip: days >= 8 ? n / days < .2 : id === 'pdj' && base.pdj > 645 }]; }));
  }
  // Quels repas sont déjà pris aujourd'hui (un déjeuner tardif, après 15 h, compte comme déjeuner) ou sautés
  function mealState(C, T) {
    const today = todayKey(), g = Object.fromEntries(mealGroups(today).map(x => [x.id, x.kcal]));
    if (!((g.dej || 0) >= C.K * .12) && (g.col || 0) >= C.K * .2) { g.dej = g.col; g.col = 0; }
    return { done: id => id === 'col' ? (g.col || 0) >= 60 : (g[id] || 0) >= C.K * SLOT[id][1] * .35, off: id => T[id].skip || (S.nowSkip?.d === today && S.nowSkip.ids.includes(id)) };
  }
  function nowState(C, t) {
    const today = todayKey(), n = toMin(nowHM()), T = mealTimes(C), tm = S.timing, wake = toMin(tm.wake || '07:00'), bed = toMin(tm.sleep || '23:00');
    const inR = (a, b) => { a = (a + 1440) % 1440; b = (b + 1440) % 1440; return a <= b ? n >= a && n < b : n >= a || n < b; };
    if (inR(bed - 30, wake - 75)) { const m = (wake - n + 1440) % 1440; return { sky: 'nuit', title: 'Bonne nuit', sub: `Si tu dors maintenant : <b>${Math.floor(m / 60)} h${m % 60 ? ' ' + pad(m % 60) : ''}</b> de sommeil. C’est là que tu récupères.` }; }
    if (bed < wake && n < bed) { const m = bed - n; return { sky: 'nuit', title: 'Bientôt dodo', sub: `Coucher prévu dans <b>${m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + pad(m % 60) : ''}` : `${m} min`}</b>. Si tu as faim, reste léger.` }; }
    const sky = n < 600 ? 'matin' : n < 900 ? 'midi' : n < 1080 ? 'aprem' : 'soir';
    if (S.measures.length && measureDue() && n < 660 && !t.n) return { sky, title: 'Avant de manger, ta mesure', sub: 'À jeun, une minute, et ta semaine est lancée.', btn: ['measure', 'Faire ma mesure', 'ruler', today] };
    const { done, off } = mealState(C, T);
    const from = { pdj: 75, dej: 75, col: 30, din: 75 }, to = { pdj: 150, dej: 150, col: 75, din: 200 }, todo = SLOTS4.filter(id => !done(id) && !off(id) && n <= T[id].t + to[id]);
    const left = C.K - t.kcal, pl = Math.max(0, C.P - t.prot), aim = id => { const L = todo.filter(x => T[x].t >= T[id].t), k = L.reduce((a, x) => a + SLOT[x][1], 0), q = L.reduce((a, x) => a + SLOT[x][2], 0);
      return left < 150 ? 'Tes calories sont presque toutes utilisées : reste léger.' : `Vise <b>~${fmt(Math.round(clamp(left * SLOT[id][1] / k, 80, C.K * (id === 'col' ? .15 : .5)) / 10) * 10)} kcal</b> et <b>${fmt(clamp(Math.round(pl * SLOT[id][2] / q / 5) * 5, 10, id === 'col' ? 30 : 60))} g</b> de protéines`; };
    const train = tm.train && !(S.activity[today]?.sessions || []).length ? toMin(tm.train) : null;
    if (train != null && inR(train - 60, train)) return { sky: 'sport', title: `Séance dans ${(train - n + 1440) % 1440} min`, sub: 'Bois un coup, et prépare tes charges.', btn: ['gympick', 'Mes charges', 'dumb'] };
    const id = todo.find(x => n >= T[x].t - from[x]);
    if (id) {
      const late = n > T[id].t + 60, soon = n < T[id].t - 15;
      const title = { pdj: soon ? 'Bientôt le petit-déj' : late ? 'Tu as pris un petit-déj ?' : 'C’est l’heure du petit-déj', dej: soon ? 'On mange bientôt' : late ? 'Tu as mangé ce midi ?' : 'C’est l’heure de manger', col: 'Un petit creux ?', din: soon ? 'Bientôt le dîner' : late ? 'Tu as dîné ?' : 'C’est l’heure du dîner' }[id];
      return { sky, title, sub: aim(id), meal: id, late: late || id === 'col' };
    }
    if (train != null && inR(train + 60, train + 200)) return { sky: 'sport', title: 'Séance terminée ?', sub: 'Note-la : ta cible de calories monte.', btn: ['actsession', 'Noter ma séance', 'dumb'] };
    const next = todo[0]; if (next) return { sky, title: `Prochain repas vers ${hmShort(toHM(T[next].t))}`, sub: aim(next) };
    // fin de journée : où tu en es, en une phrase
    const z = kcalZone(C.K), need = Math.ceil(C.Pmin - t.prot), gap = dayGap(day, C, t.kcal);
    if (!t.n) return { sky, title: 'Rien de noté aujourd’hui', sub: 'Ajoute au moins tes repas principaux, même à peu près.' };
    if (need >= 4) return { sky, title: `Encore ${fmt(need)} g de protéines`, sub: t.kcal > z.hi ? 'Seulement si tu as encore faim.' : 'Et ta journée est validée.', btn: ['gapsheet', 'Voir 3 idées', 'bulb'] };
    if (t.kcal > z.hi) return { sky, title: 'Un peu au-dessus aujourd’hui', sub: 'Un écart isolé ne change rien : demain, tu reprends normalement.' };
    if (t.kcal < z.lo) return { sky, title: `Il te reste ${fmt(left)} kcal`, sub: 'Une petite collation et tu es dans ta cible.' };
    return { sky, win: true, title: 'Journée réussie', sub: C.goal === 'seche' && gap >= 50 ? `<b>~${fmt(gap)} kcal</b> de déficit, protéines validées.` : 'Calories et protéines dans la cible.' };
  }
  // Petit ciel dessiné selon le moment : soleil qui se lève, plein midi, coucher, lune et étoiles
  const HILL = '<path class="h1" d="M0 178c70-26 128-30 196-12s112 8 164-22v56H0z"/>', HILL2 = '<path class="h2" d="M96 170c56-40 104-48 156-26s76 0 108-26v82H96z"/>', halo = (x, y, q) => `<circle fill="url(#halo)" class="halo" cx="${x}" cy="${y}" r="${q}"/>`;
  const SKY = {
    matin: halo(292, 100, 92) + '<circle class="sun" cx="292" cy="100" r="33"/>' + HILL2 + HILL,
    midi: halo(300, 54, 92) + '<circle class="sun" cx="300" cy="54" r="30"/><path class="cloud" d="M276 112a11 11 0 0 1 2-22 17 17 0 0 1 32-3 13 13 0 0 1 4 25z"/>' + HILL,
    aprem: halo(292, 72, 92) + '<circle class="sun" cx="292" cy="72" r="31"/><path class="cloud" d="M296 122a10 10 0 0 1 2-20 15 15 0 0 1 28-3 12 12 0 0 1 4 23z"/>' + HILL,
    soir: halo(290, 112, 104) + '<circle class="sun" cx="290" cy="112" r="36"/>' + HILL2 + HILL,
    nuit: halo(296, 66, 96) + '<path class="moon" d="M318 82a32 32 0 1 1-32-44 25 25 0 0 0 32 44z"/><g class="stars"><circle cx="236" cy="34" r="2"/><circle cx="256" cy="92" r="1.6"/><circle cx="340" cy="30" r="1.9"/><circle cx="206" cy="66" r="1.4"/><circle cx="342" cy="112" r="2"/><circle cx="268" cy="20" r="1.5"/></g>' + HILL,
    sport: halo(292, 76, 96) + '<g class="bar" transform="rotate(-18 292 76)"><rect x="240" y="71" width="104" height="10" rx="5"/><rect x="248" y="50" width="15" height="52" rx="6"/><rect x="321" y="50" width="15" height="52" rx="6"/><rect x="234" y="60" width="10" height="32" rx="5"/><rect x="340" y="60" width="10" height="32" rx="5"/></g>'
  };
  function nowCard(C, t) {
    const btn = (a, l, i, cls, arg) => `<button type="button" class="nbtn ${cls || ''}" data-act="${a}" ${arg ? `data-arg="${arg}"` : ''} ${l ? '' : `aria-label="${{ scan: 'Scanner', search: 'Chercher un aliment', goideas: 'Une idée de repas' }[a]}"`}>${ico(i, 20)}${l || ''}</button>`;
    let st;
    if (!C.hasTargets) st = { sky: 'matin', title: 'Bienvenue', sub: 'Remplis ton profil : je calcule tes calories et tes protéines.', btn: ['goprofile', 'Mon profil', 'edit'] };
    else if (day !== todayKey()) { const v = status(day, C), gap = t.n && !incomplete(t, C.K) ? dayGap(day, C, t.kcal) : null; st = { sky: 'past', kick: longDay(day), title: !t.n ? 'Rien de noté ce jour-là' : { green: 'Cible tenue', orange: 'Un peu à côté', red: 'Loin de la cible' }[v] || 'Journée en cours', sub: C.goal === 'seche' && gap >= 50 ? `<b>~${fmt(gap)} kcal</b> de déficit` : t.n ? `${fmt(t.kcal)} kcal · ${fmt(t.prot)} g de protéines` : 'Tu peux encore ajouter tes repas.' }; }
    else st = nowState(C, t);
    return `<section class="now s-${st.sky} ${st.win ? 'win' : ''}" id="now">${SKY[st.sky] ? `<svg class="sky" viewBox="0 0 360 200" preserveAspectRatio="xMaxYMax slice" aria-hidden="true"><defs><radialGradient id="halo"><stop offset="0" stop-color="var(--sk)" stop-opacity=".55"/><stop offset="1" stop-color="var(--sk)" stop-opacity="0"/></radialGradient></defs>${SKY[st.sky]}</svg>` : ''}
      <span class="kick ${st.kick ? '' : 'clock'}">${st.kick ? esc(st.kick) : hmShort(nowHM())}</span><h2>${st.title}</h2><p>${st.sub}</p>
      <div class="nbtns">${st.btn ? btn(st.btn[0], st.btn[1], st.btn[2], 'main', st.btn[3]) + btn('scan', '', 'scan') + btn('search', '', 'search') : btn('scan', 'Scanner', 'scan', 'main') + btn('search', 'Chercher', 'search') + (st.meal ? btn('goideas', '', 'bulb') : '')}</div>
      ${st.late && st.meal !== 'col' ? `<button type="button" class="nskip" data-act="nowskip" data-arg="${st.meal}">Je l’ai sauté</button>` : st.meal === 'col' ? `<button type="button" class="nskip" data-act="nowskip" data-arg="col">Pas faim</button>` : ''}</section>`;
  }
  // Objectifs du jour : des anneaux colorés à remplir, chacun ouvre ce qu'il faut faire
  function goalsCard(C, t) {
    if (!C.hasTargets) return '';
    const isToday = day === todayKey(), z = kcalZone(C.K), a = S.activity[day] || {}, tp = S.photos[day] || {}, h = new Date().getHours(), over = t.kcal > z.hi;
    const G = [{ id: 'kcal', i: 'flame', l: 'Calories', p: t.kcal / z.lo, ok: goalOk(C, t), bad: over && !goalOk(C, t), act: 'daydetail' }, { id: 'prot', i: 'drum', l: 'Protéines', p: t.prot / C.Pmin, ok: t.prot >= C.Pmin, act: isToday && t.prot < C.Pmin ? 'gapsheet' : 'daydetail' },
      { id: 'act', i: 'run', l: a.auto ? `${fmt(a.steps)} pas` : 'Activité', p: actOk(day) ? 1 : a.auto ? a.steps / STEP_GOAL() : hasActivity(day) ? .6 : 0, ok: actOk(day), act: 'activity' }];
    if (isToday && S.photoSkip !== day && (usesPhotos() || h >= 18 || tp.front || tp.side)) G.push({ id: 'photo', i: 'cam', l: 'Photo', p: ((tp.front ? 1 : 0) + (tp.side ? 1 : 0)) / 2, ok: !!(tp.front && tp.side), act: 'pcap', arg: tp.front ? 'side' : 'front' });
    let streak = 0; for (let k = totals(todayKey()).n ? todayKey() : addDays(todayKey(), -1); totals(k).n && streak < 999; k = addDays(k, -1)) streak++;
    const n = G.filter(x => x.ok).length, all = n === G.length;
    return `<section class="goals ${all ? 'all' : ''}"><div class="gh"><h2>${all ? 'Tout est validé !' : 'Objectifs du jour'}</h2>${streak >= 2 ? `<span class="streak" aria-label="${streak} jours notés d’affilée">${ico('flame', 15)}${streak} jours</span>` : `<span class="muted">${n}/${G.length}</span>`}</div>
      <div class="gl">${G.map(x => `<button type="button" class="goal g-${x.id} ${x.ok ? 'ok' : ''} ${x.bad ? 'bad' : ''}" data-act="${x.act}" ${x.arg ? `data-arg="${x.arg}"` : ''} aria-label="${x.l} : ${x.ok ? 'validé' : 'à faire'}"><span class="gr"><svg viewBox="0 0 64 64" aria-hidden="true"><circle class="t" cx="32" cy="32" r="28"/><circle class="b" data-m="g${x.id}" cx="32" cy="32" r="28" stroke-dasharray="176" stroke-dashoffset="${(176 * (1 - clamp(x.p, 0, 1))).toFixed(1)}"/></svg>${ico(x.i, 24)}${x.ok ? `<i class="gk">${ico('check', 12)}</i>` : ''}</span>${x.l}</button>`).join('')}</div></section>`;
  }
  let goalsDone = null;
  function cheer() {
    const now = [...document.querySelectorAll('#view-today .goal.ok')].map(x => day + x.className.match(/g-(\w+)/)[1]), before = goalsDone; goalsDone = new Set([...(before || []), ...now]);
    if (!before || view !== 'today' || day !== todayKey()) return;
    const fresh = now.filter(x => !before.has(x)); if (!fresh.length) return; const all = $('#view-today .goals.all');
    setTimeout(() => { for (const k of fresh) { const g = document.querySelector(`#view-today .g-${k.slice(10)} .gr`); if (g) burst(g.getBoundingClientRect(), getComputedStyle(g).getPropertyValue('--gc').trim()); } buzz('success'); if (all && S.cheer !== day) { S.cheer = day; save(); confetti(); } }, 350);
  }
  // Petites particules dessinées sur un calque, sans bloquer l'écran
  function particles(make, ms) {
    if (RM()) return; const c = document.createElement('canvas'), d = Math.min(2, devicePixelRatio), x = c.getContext('2d'); c.className = 'fx'; c.width = innerWidth * d; c.height = innerHeight * d; document.body.appendChild(c); x.scale(d, d);
    const P = make(), t0 = performance.now(); let last = t0;
    const f = t => { const dt = Math.min(32, t - last) / 16.7; last = t; const q = (t - t0) / ms; if (q >= 1) return c.remove(); x.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of P) { p.vy += p.g * dt; p.vx *= p.f; p.vy *= p.f; p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.va * dt; x.save(); x.globalAlpha = Math.min(1, (1 - q) * 2.2); x.translate(p.x, p.y); x.rotate(p.a); x.fillStyle = p.c; if (p.o) { x.beginPath(); x.arc(0, 0, p.s, 0, 7); x.fill(); } else { x.scale(1, Math.abs(Math.cos(p.a * 1.7)) * .9 + .1); x.fillRect(-p.s, -p.s * .55, p.s * 2, p.s * 1.1); } x.restore(); }
      requestAnimationFrame(f); };
    requestAnimationFrame(f);
  }
  const rnd = (a, b) => a + Math.random() * (b - a);
  function burst(q, c) { particles(() => Array.from({ length: 18 }, (_, i) => { const a = i / 18 * 6.283 + rnd(-.15, .15), v = rnd(3.2, 6.4); return { x: q.left + q.width / 2 + Math.cos(a) * 30, y: q.top + q.height / 2 + Math.sin(a) * 30, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: .05, f: .93, a: 0, va: 0, s: rnd(2, 4.2), c, o: true }; }), 700); }
  function confetti() { const C = ['#ff9f43', '#ff6b8b', '#a986ff', '#4db3ff', '#5fe3b0', '#ffd166']; particles(() => Array.from({ length: 110 }, (_, i) => ({ x: i % 2 ? -8 : innerWidth + 8, y: innerHeight * rnd(.45, .7), vx: (i % 2 ? 1 : -1) * rnd(4, 15), vy: -rnd(9, 21), g: .42, f: .985, a: rnd(0, 6), va: rnd(-.22, .22), s: rnd(4, 7.5), c: C[i % 6], o: i % 5 === 0 })), 3200); }
  // Récap de la semaine : une seule fois, dimanche ou lundi, avec les 7 jours en barres
  function recapCard(C) {
    const wd = new Date().getDay(); if (day !== todayKey() || wd > 1) return '';
    const mon = wd === 0 ? mondayOf(todayKey()) : addDays(mondayOf(todayKey()), -7); if (S.recapSeen === mon) return '';
    const R = weekRecap(mon, C); if (R.st.logged < 3) return '';
    return `<button class="report" data-act="recap" data-arg="${mon}"><span class="wb" aria-hidden="true">${[0, 1, 2, 3, 4, 5, 6].map(i => { const k = addDays(mon, i), tt = totals(k), s2 = status(k, C); return `<i class="${s2 || ''}" style="height:${tt.n ? Math.round(clamp(tt.kcal / dayC(k, C).K, .15, 1.3) / 1.3 * 100) : 6}%"></i>`; }).join('')}</span><span class="rx"><span class="kick">Récap de la semaine</span><b>${esc(R.v[1])}</b></span><i class="chev">›</i></button>`;
  }
  // Tout le détail de la journée, seulement quand on touche la carte des calories
  function openDayDetail() {
    const C = dayC(day, compute()), t = totals(day), z = kcalZone(C.K), q = dayQuality(day), a = S.activity[day] || {}, row = (l, v, h) => `<div class="fact"><span>${l}${h ? `<small>${h}</small>` : ''}</span><b class="num">${v}</b></div>`;
    openSheet(`<h3>${day === todayKey() ? 'Ta journée' : esc(longDay(day))} en détail</h3>
      <div class="facts">${row('Calories', `${fmt(t.kcal)} / ${fmt(C.K)}`, `ok entre ${fmt(z.lo)} et ${fmt(z.hi)}`)}${row('Protéines', `${fmt(t.prot)} / ${fmt(C.P)} g`, `validées dès ${fmt(C.Pmin)} g`)}
        ${t.withMacros ? row('Glucides', `${fmt(t.carbs)} g`) + row('Lipides', `${fmt(t.fat)} g`, t.withMacros < t.n ? `connus pour ${t.withMacros} aliment${t.withMacros > 1 ? 's' : ''} sur ${t.n}` : '') : ''}
        ${q ? `<div class="fact"><span>Qualité des aliments</span><span class="qb ${q[0]}">${q[1]}</span></div>` : ''}
        ${row('Activité', hasActivity(day) ? esc([a.none && !(a.sessions || []).length ? 'Repos' : '', ...(a.sessions || []).map(x => `${sportName(x)} ${x.min} min`), a.steps != null ? `${fmt(a.steps)} pas` : ''].filter(Boolean).join(' · ')) : 'à noter', C.act && C.root?.K && Math.abs(C.K - C.root.K) >= 30 ? `cible d’un jour normal : ${fmt(C.root.K)} kcal` : '')}</div>
      ${dayDefHtml(day, C, t)}
      <div class="grid2"><button class="btn" data-act="activity">${ico('run', 18)}Activité</button><button class="btn" data-act="goprofile">${ico('edit', 18)}Mes cibles</button></div>`);
  }
  function renderToday(C) {
    C = dayC(day, C);
    const t = totals(day), left = C.K - t.kcal, kl = kcalLevel(t.kcal, C.K), z = kl.z;
    const kp = Math.min(t.kcal / C.K * 100, 100), kb = Math.min(t.kcal / z.hi * 100, 100), pp = Math.min(t.prot / C.P * 100, 100);
    const kc = kl.dir > 0 ? (kl.lvl > 1 ? 'over' : 'near') : !kl.lvl && t.n ? 'inz' : '';
    // barres : rouge = loin de l'objectif, orange = presque, vert = atteint (mêmes seuils que l'agenda)
    const barCls = l => !t.n ? '' : ['inz', 'near', 'over'][l], kBar = barCls(kl.lvl), pBar = barCls(protLevel(t.prot, C));
    const isToday = day === todayKey();
    $('#view-today').innerHTML = `
      ${nowCard(C, t)}
      ${C.hasTargets ? `<button type="button" class="card hero herob" data-act="daydetail" aria-label="Voir le détail de la journée">
        <span class="ring big2 ${kc}"><svg viewBox="0 0 112 112" aria-hidden="true"><circle class="t" cx="56" cy="56" r="48"/><circle class="b" data-m="ring" cx="56" cy="56" r="48" stroke-dasharray="301.6" stroke-dashoffset="${301.6 * (1 - kp / 100)}"/></svg>
          <span class="rin"><strong class="num" data-count="${Math.round(Math.abs(left))}" data-pre="${left < 0 ? '+' : ''}">${left < 0 ? '+' : ''}${fmt(Math.abs(left))}</strong><span>${kl.dir > 0 ? 'au-dessus' : left < 0 ? 'en plus ✓' : kc === 'inz' ? 'restantes ✓' : 'kcal restantes'}</span></span></span>
        <span class="herobars">
          <span class="bar"><span class="row"><span class="soft">Calories</span><b class="num">${fmt(t.kcal)} <span class="muted">/ ${fmt(C.K)}</span></b></span><span class="track kz"><b class="zone" style="left:${z.lo / z.hi * 100}%"></b><i data-m="kbar" class="${kBar}" style="width:${kb}%"></i></span></span>
          <span class="bar"><span class="row"><span class="soft">Protéines</span><b class="num">${fmt(t.prot)} <span class="muted">/ ${fmt(C.P)} g</span></b></span><span class="track prot"><i data-m="pbar" class="${pBar}" style="width:${pp}%"></i></span></span>
        </span></button>` : ''}
      ${C.hasTargets ? bellCard() || stepCard() : ''}
      ${isToday && C.hasTargets && measureDue() ? (S.measures.length && !t.n && new Date().getHours() < 11 ? '' : missionCard()) : recapCard(C)}
      ${goalsCard(C, t)}
      ${t.n || C.hasTargets ? `<div class="sec"><h2>Journal</h2>${t.n ? `<span>${t.n} aliment${t.n > 1 ? 's' : ''}</span>` : ''}</div>` : ''}
      ${t.n ? `<div class="journal">${journalHtml(day, false)}</div>` : C.hasTargets ? '<div class="empty">Ce que tu manges s’affichera ici.</div>' : ''}`;
  }
  // ---------- Rappels ----------
  const usesPhotos = () => Object.keys(S.photos).some(k => k >= addDays(todayKey(), -21) && (S.photos[k].front || S.photos[k].side));
  const NOTIFS = [['meals', 'Repas', 'À l’heure où tu manges, avec une idée de plat', 'flame', '#ff9f43', 1], ['goal', 'Bilan du soir', 'Les calories et protéines qu’il te reste', 'drum', '#ff6b8b', 1], ['bed', 'Coucher', '30 minutes avant l’heure prévue', 'moon', '#a986ff', 1],
    ['wake', 'Réveil', 'Sonne en boucle jusqu’à ce que tu l’arrêtes', 'alarm', '#ffb35c', 0], ['measure', 'Mesure de la semaine', 'Le matin, avant de manger', 'ruler', '#5fd39a', 1], ['train', 'Séance', '30 minutes avant, avec tes exercices', 'dumb', '#4db3ff', 1], ['photo', 'Photo du soir', 'Si tu suis ton corps en photo', 'cam', '#c08bff', 0], ['recap', 'Récap du dimanche', 'Ta semaine en un coup d’œil', 'cal', '#4db3ff', 1]];
  // Les 7 prochains jours sont calculés ici, avec tes vraies données ; le téléphone affiche à l'heure dite, sans internet. Recalculé dès que tu notes quelque chose
  function notifPlan() {
    const N = S.notif, C0 = compute(); if (!N?.on || !C0.hasTargets) return [];
    const today = todayKey(), CT = dayC(today, C0), T = mealTimes(CT), M = mealState(CT, T), tm = S.timing, wake = toMin(tm.wake || '07:00'), bed0 = toMin(tm.sleep || '23:00'), bed = bed0 <= wake ? bed0 + 1440 : bed0, out = [], now = Date.now() + 20e3;
    const push = (i, m, type, title, text, act, more) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i); d.setMinutes(m); if (d.getTime() > now) out.push({ id: `${type}-${addDays(today, i)}`, t: d.getTime(), title, text, act: act || '', ch: type.split('.')[0], ...more }); };
    const TITLE = { pdj: 'C’est l’heure du petit-déj', dej: 'C’est l’heure de manger', col: 'Un petit creux ?', din: 'C’est l’heure du dîner' }, KIND = { pdj: 'pdj', dej: 'repas', col: 'collation', din: 'repas' };
    const idea = (id, k, kcal) => { const L = RECIPES.filter(x => recipeOk(x) && x.meal === KIND[id] && (S.coachLevel === 'tous' || x.level === S.coachLevel)), P = L.length ? L : RECIPES.filter(x => recipeOk(x) && x.meal === KIND[id]), rnd = seeded(hash(k + id)); return P.map(x => [Math.abs(x.kcal - kcal) / kcal + rnd() * .8 - x.prot / x.kcal * 3, x]).sort((a, b) => a[0] - b[0])[0]?.[1].name; };
    const due = nextMeasureDay(); let measureSet = false;
    for (let i = 0; i < 7; i++) {
      const k = addDays(today, i), C = i ? C0 : CT, t = i ? null : totals(today), eatenK = t?.kcal || 0, eatenP = t?.prot || 0, open = SLOTS4.filter(id => i ? !T[id].skip : !M.done(id) && !M.off(id));
      if (N.meals) for (const id of open) {
        const L = open.filter(x => T[x].t >= T[id].t), kcal = Math.round(clamp((C.K - eatenK) * SLOT[id][1] / L.reduce((a, x) => a + SLOT[x][1], 0), 80, C.K * (id === 'col' ? .15 : .5)) / 10) * 10, prot = clamp(Math.round((C.P - eatenP) * SLOT[id][2] / L.reduce((a, x) => a + SLOT[x][2], 0) / 5) * 5, 10, id === 'col' ? 30 : 60), n = idea(id, k, kcal);
        push(i, Math.round((T[id].t - 10) / 5) * 5, 'meals.' + id, TITLE[id], C.K - eatenK < 150 ? 'Tes calories sont presque toutes utilisées : reste léger.' : `Vise ~${fmt(kcal)} kcal et ${fmt(prot)} g de protéines.${n ? ` Idée : ${n}.` : ''}`, 'add');
      }
      if (N.goal) {
        const m = Math.min(Math.max(T.din.t + 75, 1215), bed - 60), z = kcalZone(C.K), need = Math.ceil(C.Pmin - eatenP), left = Math.max(0, C.K - eatenK);
        if (i || !t.n) push(i, m, 'goal', 'Tu as noté tes repas ?', `Ton objectif du jour : ${fmt(C.K)} kcal et ${fmt(C.Pmin)} g de protéines minimum.`, 'add');
        else if (need >= 4) { const x = proteinIdeas(C, need, eatenK > z.hi ? 160 : clamp(z.hi - eatenK, 150, 700), true)[0]; push(i, m, 'goal', `Encore ${fmt(need)} g de protéines`, `${eatenK < z.hi ? `Il te reste ${fmt(left)} kcal. ` : ''}${x ? `Idée : ${x.f.name}, ${x.p.lbl} (+${fmt(x.prot)} g).` : 'Skyr, œufs, thon ou shake : au choix.'}`, 'gapsheet'); }
        else if (eatenK < z.lo) push(i, m, 'goal', `Il te reste ${fmt(left)} kcal`, 'Protéines validées. Une petite collation et tu es dans ta cible.', 'add');
        else if (eatenK > z.hi) push(i, m, 'goal', 'Un peu au-dessus aujourd’hui', 'Un écart isolé ne change rien : demain, tu reprends normalement.');
        else push(i, m, 'goal', 'Journée réussie', 'Calories et protéines dans la cible. Continue comme ça.');
      }
      const sleep = wake + 1440 - bed;
      if (N.bed) push(i, bed - 30, 'bed', 'Coucher dans 30 minutes', `Réveil à ${hmShort(tm.wake || '07:00')} : ça te fait ${Math.floor(sleep / 60)} h${sleep % 60 ? ' ' + pad(sleep % 60) : ''} de sommeil. Baisse la lumière et pose le téléphone.`);
      const isDue = N.measure && S.measures.length && k >= due && !measureSet;
      if (isDue) { const n = out.length; if (N.wake && (i || toMin(nowHM()) < wake)) measureSet = true; else push(i, wake + (N.wake ? 5 : 15), 'measure', 'Avant de manger, ta mesure', 'À jeun, une minute : poids, et tour de taille si tu veux ton % de gras.', 'measure'); measureSet = measureSet || out.length > n; }
      if (N.wake) push(i, wake, 'wake', 'Debout !', isDue ? 'C’est le jour de ta mesure : passe sur la balance avant de manger.' : `Bois un verre d’eau. Objectif du jour : ${fmt(C.K)} kcal, ${fmt(C.P)} g de protéines.`, isDue ? 'measure' : '', { alarm: true });
      if (N.train && tm.train && (i || !(S.activity[today]?.sessions || []).length)) { const ref = nextSession(), ex = ref ? gymOn(ref).slice(0, 3).map(x => liftOf(x.ex).name) : []; push(i, toMin(tm.train) - 30, 'train', 'Séance dans 30 minutes', ex.length ? `Au programme : ${ex.join(', ')}.` : 'Bois un coup et prépare tes charges.', 'gympick'); }
      const ph = S.photos[k] || {}; if (N.photo && !(ph.front && ph.side)) push(i, Math.min(1260, bed - 75), 'photo', 'Ta photo du soir', 'Face et côté, 30 secondes, même endroit qu’hier.', 'pcap');
      if (N.recap && parseKey(k).getDay() === 0) push(i, 1110, 'recap', 'Ta semaine est prête', 'Ton récap t’attend : ce qui a marché, et quoi ajuster.', 'recap');
    }
    return out.sort((a, b) => a.t - b.t).slice(0, 60);
  }
  let notifT = null;
  function notifSoon() { if (!APP) return; clearTimeout(notifT); notifT = setTimeout(() => { try { APP.post('plan', notifPlan()); } catch (e) { console.error(e); } }, 900); }
  function openNotif() {
    if (!APP) return;
    const first = !S.notif, N = S.notif || { on: false, ...Object.fromEntries(NOTIFS.map(x => [x[0], x[0] === 'photo' ? usesPhotos() : !!x[5]])) }, st = APP.info().notif, plan = S.notif?.on ? notifPlan() : [];
    const when = id => { const x = plan.find(p => p.ch === id); if (!x) return ''; const d = new Date(x.t), k = dkey(d), hm = `${d.getHours()}h${pad(d.getMinutes())}`; return k === todayKey() ? hm : k === addDays(todayKey(), 1) ? `demain ${hm}` : `${shortDay(k).split(' ')[0]} ${hm}`; };
    openSheet(`<div id="ntSheet"><h3>Rappels</h3><p class="soft">Au bon moment, avec tes vraies données. Choisis ce que tu veux recevoir.</p></div>
      ${S.notif?.on && st === 'denied' ? `<div class="advice a-bad"><span class="ico">${ico('bell', 20)}</span><div><b>Ton téléphone bloque les notifications</b><p>Autorise lightBODY dans les réglages, puis reviens ici.</p><button type="button" class="linkbtn" data-act="ntsettings">Ouvrir les réglages</button></div></div>` : ''}
      <div class="ntl">${NOTIFS.map(([id, l, d, i, c]) => `<label class="nt" style="--tc:${c}"><span class="ni">${ico(i, 20)}</span><span class="info"><b>${l}</b><span>${d}</span></span>${N[id] && when(id) ? `<span class="nw">${when(id)}</span>` : ''}<input type="checkbox" data-nt="${id}" ${N[id] ? 'checked' : ''}></label>`).join('')}</div>
      ${N.wake ? '<p class="hint">Garde ton réveil habituel les premiers jours, le temps de vérifier qu’il sonne bien sur ton téléphone.</p>' : ''}
      ${N.on ? `<div class="grid2"><button type="button" class="btn" data-act="nttest">${ico('bell', 18)}Tester</button><button type="button" class="btn" data-act="gorhythm">${ico('clock', 18)}Mes heures</button></div><button type="button" class="linkbtn" data-act="ntoff">Couper tous les rappels</button>` : `<button type="button" class="cta" data-act="nton">${ico('bell', 22)}Activer les rappels</button>`}`);
    $('#sheetBody').onchange = e => { const id = e.target.dataset?.nt; if (!id) return; if (first || !S.notif) S.notif = { ...N }; S.notif[id] = e.target.checked; save(); if (S.notif.on) { const y = $('#sheet').scrollTop; openNotif(); $('#sheet').scrollTop = y; } };
  }
  // Appelés par l'appli du téléphone : bouton retour, rappel touché, réponse à la demande d'autorisation
  window.lbNotif = st => { if (st === 'granted') { notifSoon(); toast('Rappels activés'); } if ($('#ntSheet') && $('#sheet').classList.contains('open')) openNotif(); if (view === 'today') render(); };
  window.lbOpen = a => { closeSheet(); if (day !== todayKey()) day = todayKey(); go('today'); const arg = { measure: todayKey(), pcap: 'front', recap: mondayOf(todayKey()) }[a]; if (a && ACT[a]) setTimeout(() => ACT[a](arg), 250); };
  window.lbBack = () => { if ($('#sheet').classList.contains('open')) { closeSheet(); return true; } if (view === 'foods' && (foodCat !== 'tous' || foodQuery)) { ACT.foodcat('tous'); return true; } if (view !== 'today') { go('today'); return true; } if (day !== todayKey()) { day = todayKey(); render(); return true; } return false; };
  const stepCard = () => APP && S.notif && S.stepsAuto == null && day === todayKey() && stepsInfo?.st !== 'unavailable' ? `<button class="report bellc stepc" data-act="stepson"><span class="fi">${ico('run', 24)}</span><span class="rx"><b>Compter mes pas tout seul</b><span>Ils se remplissent chaque jour</span></span><i class="chev">›</i></button>` : '';
  const bellCard = () => APP && !S.notif ? `<button class="report bellc" data-act="notif"><span class="fi">${ico('bell', 24)}</span><span class="rx"><b>Activer les rappels</b><span>Repas, coucher, objectifs : au bon moment</span></span><i class="chev">›</i></button>` : '';

  // Profondeur : le ciel suit le défilement et l'inclinaison du téléphone
  (() => {
    if (RM()) return; let ty = 0, tx = 0, q = false; const put = () => { q = false; const k = document.querySelector('#now .sky'); if (k) { k.style.setProperty('--px', tx.toFixed(1) + 'px'); k.style.setProperty('--py', ty.toFixed(1) + 'px'); } }, ask = () => { if (!q) { q = true; requestAnimationFrame(put); } };
    window.addEventListener('scroll', () => { if (view === 'today' && window.scrollY < 320) { ty = window.scrollY * .22; ask(); } }, { passive: true });
    if (!APP) return; let g0 = null;
    const tilt = e => { if (e.gamma == null || view !== 'today') return; if (g0 == null) g0 = e.gamma; g0 += (e.gamma - g0) * .01; const n = clamp((e.gamma - g0) * .55, -12, 12); if (Math.abs(n - tx) > .4) { tx += (n - tx) * .25; ask(); } };
    if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) document.addEventListener('pointerup', () => DeviceOrientationEvent.requestPermission().then(x => { if (x === 'granted') window.addEventListener('deviceorientation', tilt); }).catch(() => {}), { once: true });
    else window.addEventListener('deviceorientation', tilt);
  })();

  // Une minute passe : seule la carte du haut se met à jour
  function tickNow() { const el = $('#now'); if (!el || view !== 'today' || document.hidden) return; const C = dayC(day, compute()), h = nowCard(C, totals(day)); if (el.dataset.h !== h) { el.outerHTML = h; $('#now').dataset.h = h; $('#now').classList.add('still'); } }

  let wkOpen = null;
  function renderCalendar(C) {
    const y = calMonth.getFullYear(), mo = calMonth.getMonth();
    const first = new Date(y, mo, 1), start = addDays(dkey(first), -((first.getDay() + 6) % 7));
    const today = todayKey(), cells = [];
    for (let i = 0; i < 42; i++) {
      const k = addDays(start, i), d = parseKey(k);
      if (i >= 35 && d.getMonth() !== mo) break;
      const s = k <= today ? status(k, C) : null;
      const dq = k <= today ? dayQuality(k) : null;
      const cls = [s ? 's-' + s : '', k === today ? 'today' : '', k === calSel ? 'sel' : '', d.getMonth() !== mo ? 'out' : ''].join(' ');
      cells.push(`<button class="${cls}" data-act="calday" data-arg="${k}" ${k > today ? 'disabled' : ''} aria-label="${esc(longDay(k))}${s ? ' : ' + STATUS_LABEL[s] : ''}${dq ? ', aliments ' + dq[1] : ''}">${d.getDate()}<i class="${dq ? 'vq ' + dq[0] : ''}"></i></button>`);
    }
    const t = totals(calSel), s = status(calSel, C), m = S.measures.find(x => x.d === calSel);
    const weeks = [];
    for (let k = mondayOf(dkey(new Date(y, mo + 1, 0))); k >= mondayOf(dkey(first)); k = addDays(k, -7)) if (k <= today) weeks.push(weekRecap(k, C));
    $('#view-calendar').innerHTML = `
      <div class="card calcard">
        <div class="calhead"><button class="round" data-act="calmonth" data-arg="-1" aria-label="Mois précédent">‹</button>
          <h3>${first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</h3>
          <button class="round" data-act="calmonth" data-arg="1" aria-label="Mois suivant" ${y === new Date().getFullYear() && mo >= new Date().getMonth() ? 'disabled' : ''}>›</button></div>
        <div class="cal">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(x => `<div class="dow">${x}</div>`).join('')}${cells.join('')}</div>
        <details class="legendbox"><summary><span><i style="background:#2fd39a"></i>Cible tenue</span><span><i style="background:#ff9f2e"></i>Un peu à côté</span><span><i style="background:#ff4d6d"></i>Loin</span><span class="more">Légende</span></summary>
          <div class="legend"><b>Vert = calories dans la zone et protéines validées, pas besoin d’être pile sur la cible. Orange = l’un des deux OK, ou les deux un peu à côté. Rouge = aucun des deux OK et au moins un loin. Point = qualité des aliments :</b>${[['q5', 'Excellent'], ['q4', 'Bon'], ['q3', 'Moyen'], ['q2', 'Faible'], ['q1', 'Mauvais']].map(([c, l]) => `<span><i class="vq ${c}"></i>${l}</span>`).join('')}</div></details>
      </div>
      <div class="card">
        <div class="row"><h3 class="cap1">${esc(longDay(calSel))}</h3>${s ? `<span class="badge ${s}">${STATUS_LABEL[s]}</span>` : `<span class="badge gray">${t.n ? 'En cours' : 'Rien noté'}</span>`}</div>
        <div class="grid3">
          <div class="stat"><b>${fmt(t.kcal)}</b><span>/ ${fmt(dayC(calSel, C).K)} kcal</span></div>
          <div class="stat"><b class="green">${fmt(t.prot)} g</b><span>/ ${fmt(C.P)} g prot.</span></div>
          <div class="stat"><b>${m && m.w != null ? fmt(m.w, 1) : '–'}</b><span>${m && m.waist != null ? `kg · ${fmt(m.waist, 1)} cm` : 'kg'}</span></div>
        </div>
        ${t.n ? `<details class="inbox"><summary><b>Ce que j’en pense</b><i class="chev">›</i></summary><div class="comment">${dayComment(calSel, C).map(p => `<p>${p}</p>`).join('')}</div></details>
        <details class="inbox"><summary><b>Ce que tu as mangé</b><span class="muted">${t.n}</span><i class="chev">›</i></summary><div class="journal">${journalHtml(calSel, true)}</div></details>` : ''}
        <div class="grid2">
          <button class="btn sm" data-act="openday" data-arg="${calSel}">${t.n ? 'Ouvrir ce jour' : 'Ajouter des repas'}</button>
          <button class="btn sm" data-act="measure" data-arg="${calSel}">${m ? 'Modifier la mesure' : 'Ajouter une mesure'}</button>
        </div>
      </div>
      <div class="sec"><h2>Mes semaines</h2></div>
      ${weeks.map(w => `
        <details class="card wk" ${w.mon === wkOpen ? 'open' : ''}><summary>
          <span class="info"><b>${spanDays(w.mon, w.sun)}</b><span class="sub">${w.st.logged ? `${fmt(w.st.avgK)} kcal · ${fmt(w.st.avgP)} g / jour` : 'rien noté'}</span></span>
          <span class="badge ${w.done ? w.v[0] : 'gray'}">${w.done ? esc(w.v[1]) : 'En cours'}</span><i class="chev">›</i></summary>
          <div class="wkin"><p class="soft" style="font-size:14px;line-height:1.55">${w.text}</p>
          ${w.actions.length ? `<ul class="actions">${w.actions.map(a => `<li>${a}</li>`).join('')}</ul>` : ''}</div>
        </details>`).join('') || '<div class="empty">Pas encore de semaine à résumer.</div>'}`;
  }

  // ---------- Meilleures heures pour manger ----------
  const toMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  const toHM = m => { m = ((Math.round(m / 15) * 15) % 1440 + 1440) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
  const hmLabel = hm => hm.replace(':', 'h'), hmShort = hm => hm.replace(/^0/, '').replace(':', 'h').replace(/h00$/, 'h');
  function mealPlan(C) {
    const tm = S.timing;
    let wake = toMin(tm.wake || '07:00'), sleep = toMin(tm.sleep || '23:00');
    if (sleep <= wake) sleep += 1440;
    const sess = (S.activity[todayKey()]?.sessions || []);
    const dur = sess.reduce((a, x) => a + x.min, 0) || 60;
    const train = tm.train ? toMin(tm.train) + (toMin(tm.train) < wake ? 1440 : 0) : null;
    const pdj = wake + 45, din = Math.max(sleep - 180, pdj + 6 * 60);
    const dej = Math.min(Math.max(pdj + (din - pdj) * 0.42, 11.5 * 60), 14 * 60);
    let col = dej + (din - dej) / 2, colWhy = 'Coupe la faim de l’après-midi et ajoute des protéines : tu arrives au dîner sans fringale.', colName = 'Collation';
    const meals = [];
    if (train != null) {
      const end = train + dur;
      const before = [pdj, dej, din].filter(m => m <= train - 60).pop();
      if (before == null || train - before > 3 * 60) { col = train - 90; colName = 'Collation pré-séance'; colWhy = '1 h 30 avant la séance : un peu de glucides (banane, avoine) et de protéines pour avoir de l’énergie sans te sentir lourd.'; }
      else { const after = [dej, din].find(m => m >= end); if (after == null || after - end > 2 * 60) { col = end + 30; colName = 'Collation post-séance'; colWhy = 'Dans l’heure après la séance : 25–40 g de protéines (skyr, shake, œufs) pour récupérer et garder ton muscle.'; } }
    }
    meals.push({ t: pdj, name: 'Petit-déjeuner', share: .25, why: 'Environ 45 min après le lever. Commence la journée avec des protéines : ça cale et ça aide à garder le muscle.' });
    meals.push({ t: dej, name: 'Déjeuner', share: .35, why: 'Ton plus gros repas : protéines, féculents et légumes. C’est là que ton corps utilise le mieux l’énergie.' });
    meals.push({ t: col, name: colName, share: .1, why: colWhy });
    meals.push({ t: din, name: 'Dîner', share: .3, why: '2 à 3 h avant le coucher pour bien dormir. Protéines et légumes, féculents plus légers sauf si tu t’entraînes le soir.' });
    meals.sort((a, b) => a.t - b.t);
    // si la séance est juste avant un repas, ce repas devient le repas post-séance
    if (train != null) for (const m of meals) if (m.t >= train + dur && m.t - (train + dur) <= 120 && !/séance/.test(m.name)) { m.post = true; break; }
    const now = new Date().getHours() * 60 + new Date().getMinutes() + (new Date().getHours() * 60 < wake - 120 ? 1440 : 0);
    const out = meals.map(m => ({ ...m, hm: toHM(m.t), kcal: Math.round(C.K * m.share / 10) * 10, prot: Math.max(20, Math.round(C.P * (m.share >= .25 ? .28 : .16) / 5) * 5) }));
    const next = out.find(m => m.t >= now - 20);
    return { meals: out, next, now, train: train != null ? toHM(train) : null, trainT: train, end: train != null ? toHM(train + dur) : null };
  }
  function renderRoutine(C) {
    const tm = S.timing, plan = mealPlan(dayC(todayKey(), C)), sl = ((toMin(tm.wake || '07:00') - toMin(tm.sleep || '23:00')) + 1440) % 1440, h = sl / 60;
    const v = h < 6 ? ['red', 'Trop court : vise au moins 7 h, sinon tu as plus faim et tu perds du muscle.'] : h < 7 ? ['orange', 'Un peu court : une heure de plus aide la récupération et la faim.'] : h <= 9.5 ? ['green', 'Idéal pour récupérer et garder ton muscle.'] : ['orange', 'Longue nuit : rien de grave.'];
    const cIc = { pdj: 'sun', dej: 'flame', col: 'leaf', din: 'moon' }, idOf = n => /^Petit/.test(n) ? 'pdj' : /^Déj/.test(n) ? 'dej' : /^Coll/.test(n) ? 'col' : 'din';
    $('#view-routine').innerHTML = `
      <div class="card">
        <div class="times"><label class="tcell t-wake">${ico('sun', 22)}<span>Lever</span><input type="time" id="tWake" value="${esc(tm.wake)}"></label><label class="tcell t-sleep">${ico('moon', 22)}<span>Coucher</span><input type="time" id="tSleep" value="${esc(tm.sleep)}"></label><label class="tcell t-train">${ico('dumb', 22)}<span>Séance</span><input type="time" id="tTrain" value="${esc(tm.train || '')}"></label></div>
        <div class="sleepbar"><b class="${v[0]}">${Math.floor(h)} h${sl % 60 ? ' ' + pad(Math.round(sl % 60)) : ''} de sommeil</b><span class="track"><i class="${{ green: 'inz', orange: 'near', red: 'over' }[v[0]]}" style="width:${clamp(h / 9 * 100, 8, 100).toFixed(0)}%"></i></span><span class="hint">${v[1]}</span></div>
      </div>
      ${APP ? `<button class="report bellc" data-act="notif"><span class="fi">${ico('bell', 24)}</span><span class="rx"><b>${S.notif?.on ? 'Mes rappels' : 'Activer les rappels'}</b><span>Repas, coucher, réveil</span></span><i class="chev">›</i></button>` : ''}
      <div class="sec"><h2>Quand manger</h2><span>touche pour savoir pourquoi</span></div>
      <div class="rail">${[...plan.meals, ...(plan.train ? [{ isTrain: true, t: plan.trainT }] : [])].sort((a, b) => a.t - b.t).map(m => m.isTrain
        ? `<div class="rl train"><span class="rt">${hmLabel(plan.train)}</span><span class="rd">${ico('dumb', 18)}</span><div class="rb2"><b>Séance</b><span>jusqu’à ${hmLabel(plan.end)}</span></div></div>`
        : `<details class="rl r-${idOf(m.name)} ${m === plan.next ? 'next' : ''}"><summary><span class="rt">${hmLabel(m.hm)}</span><span class="rd">${ico(cIc[idOf(m.name)], 18)}</span><span class="rb2"><b>${esc(m.name)}</b><span>~${fmt(m.kcal)} kcal · ${fmt(m.prot)} g</span></span>${m === plan.next ? '<span class="badge">prochain</span>' : ''}</summary><p>${m.post ? 'Repas de récupération : une bonne dose de protéines et des féculents. ' : ''}${m.why}</p></details>`).join('')}</div>
      <details class="shopset"><summary><span class="info"><b>Mieux dormir</b></span><i class="chev">›</i></summary><div class="card"><ul class="actions">
        <li>Couche-toi et lève-toi à heures régulières, même le week-end (±1 h).</li><li>Pas de gros repas dans les 2–3 h avant de dormir, écrans en luminosité basse.</li><li>Pas de café ni de boisson énergisante après 15 h.</li><li>Séance le soir : finis-la au moins 2 h avant le coucher.</li></ul></div></details>`;
  }

  // « Mon frigo » : l'utilisateur coche ce qu'il a, on classe les plats selon ce qu'il manque
  const STAPLES = ['huile', 'ail'];
  function fridgeMatches(meal) {
    const have = new Set([...(S.fridge || []), ...STAPLES]), mine = new Set(S.fridge || []);
    return RECIPES.filter(r => recipeOk(r) && (meal === 'tous' || r.meal === meal)).map(r => {
      const ids = Object.keys(r.ing), miss = ids.filter(i => !have.has(i)), use = ids.filter(i => mine.has(i));
      return { r, miss, use, score: miss.length * 10 - use.length * 3 - r.prot / Math.max(r.kcal, 1) * 20 };
    }).filter(x => x.use.length && x.miss.length <= 3).sort((a, b) => a.score - b.score);
  }
  let fridgeMeal = 'tous', fridgeQ = '', fridgeTab = null;
  function openFridge() {
    S.fridge = S.fridge || [];
    fridgeTab = S.fridge.length ? 'plats' : 'ing';
    openSheet(`<h3>Mon frigo & mes placards</h3>
      <div class="seg frtabs" role="tablist"><button data-frt="ing">Ce que j'ai <span id="frN"></span></button><button data-frt="plats">Plats possibles <span id="frP"></span></button></div>
      <div id="frPaneIng">
      <p class="hint">Coche ce que tu as chez toi. Huile, ail, sel et épices sont comptés comme toujours dispo.</p>
      <label class="searchbox">${ico('search', 18)}<input id="frQ" type="search" placeholder="Filtrer (poulet, œufs, riz…)" autocomplete="off" value="${esc(fridgeQ)}"></label>
      <div id="frIng"></div>
      <button class="linkbtn" id="frClear">Tout décocher</button>
      </div>
      <div id="frPanePlats">
      <div class="seg" role="group" aria-label="Repas">${[['tous', 'Tous'], ['pdj', 'Petit-déj'], ['repas', 'Repas'], ['collation', 'Collation']].map(([v, l]) => `<button class="${fridgeMeal === v ? 'on' : ''}" data-frm="${v}">${l}</button>`).join('')}</div>
      <div class="list" id="frRes"></div></div>`); $('#sheet').classList.add('tall');
    const setTab = t => { fridgeTab = t; $('#frPaneIng').hidden = t !== 'ing'; $('#frPanePlats').hidden = t !== 'plats'; const pane = t === 'ing' ? $('#frPaneIng') : $('#frPanePlats'); if (!RM()) [...pane.children].forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: i * 30, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'backwards' })); document.querySelectorAll('[data-frt]').forEach(b => b.classList.toggle('on', b.dataset.frt === t)); $('#sheet').scrollTop = 0; };
    const drawIng = () => {
      const q = norm(fridgeQ.trim()), sel = new Set(S.fridge);
      const by = {};
      for (const x of Object.values(ING)) { if (STAPLES.includes(x.id)) continue; if (!porkOk() && ['jambon', 'porcfilet', 'lardons'].includes(x.id)) continue;
        if (q && !norm(x.name).includes(q)) continue; (by[x.rayon] = by[x.rayon] || []).push(x); }
      $('#frIng').innerHTML = Object.entries(D.rayons).filter(([r]) => by[r]).map(([r, name]) => `
        <div class="rayon">${name}</div><div class="chips frchips">${by[r].map(x => `<button type="button" class="chip ${sel.has(x.id) ? 'on' : ''}" data-fr="${x.id}">${esc(x.name)}</button>`).join('')}</div>`).join('') || '<p class="hint">Aucun ingrédient ne correspond.</p>';
    };
    const drawRes = () => {
      $('#frN').textContent = S.fridge.length ? `(${S.fridge.length})` : ''; $('#frP').textContent = S.fridge.length ? `(${fridgeMatches('tous').length})` : '';
      if (!S.fridge.length) { $('#frRes').innerHTML = '<p class="hint">Coche au moins un ingrédient.</p>'; return; }
      const res = fridgeMatches(fridgeMeal).slice(0, 15);
      $('#frRes').innerHTML = res.length ? res.map(({ r, miss, use }) => `
        <div class="frrec"><button class="recipe" data-act="recipe" data-arg="${r.id}|1">
          <span class="name">${esc(r.name)}</span>
          <span class="${miss.length ? 'frmiss' : 'frok'}">${miss.length ? `Il manque : ${esc(miss.map(i => ING[i].name.toLowerCase()).join(', '))}` : '✓ Tu as tout'}</span>
          <span class="meta"><b>${fmt(r.kcal)} kcal</b><span class="p">${fmt(r.prot)} g prot.</span><span>${r.time} min</span><span>${LEVEL_NAME[r.level]}</span></span></button>
          ${miss.length ? `<button class="btn sm ghost" data-frshop="${r.id}">+ Ajouter aux courses</button>` : ''}</div>`).join('')
        : '<p class="hint">Pas de plat avec ces ingrédients (il manquerait plus de 3 choses). Coche d\'autres ingrédients.</p>';
    };
    drawIng(); drawRes(); setTab(fridgeTab);
    const sh = $('#sheetBody');
    $('#frQ').oninput = e => { fridgeQ = e.target.value; drawIng(); };
    sh.onclick = e => {
      const c = e.target.closest('[data-fr]');
      if (c) { const id = c.dataset.fr, i = S.fridge.indexOf(id); if (i >= 0) S.fridge.splice(i, 1); else S.fridge.push(id); c.classList.toggle('on', i < 0); c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); save(); drawRes(); return; }
      const tb = e.target.closest('[data-frt]'); if (tb) return setTab(tb.dataset.frt);
      const m = e.target.closest('[data-frm]');
      if (m) { fridgeMeal = m.dataset.frm; sh.querySelectorAll('[data-frm]').forEach(b => b.classList.toggle('on', b === m)); drawRes(); return; }
      const sp = e.target.closest('[data-frshop]');
      if (sp) { const r = RBY[sp.dataset.frshop], ex = S.shop.extra = S.shop.extra || [], have = new Set([...S.fridge, ...STAPLES]);
        let n = 0; for (const i of Object.keys(r.ing)) if (!have.has(i) && !ex.some(x => norm(x.name) === norm(ING[i].name))) { ex.push({ name: ING[i].name, got: false }); n++; }
        save(); sp.textContent = '✓ Ajouté aux courses'; sp.disabled = true; toast(n ? `${n} article${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} à ta liste` : 'Déjà dans ta liste'); return; }
      if (e.target.closest('#frClear')) { S.fridge = []; save(); drawIng(); drawRes(); }
    };
  }

  function renderCoach(C) {
    const sg = suggestions(todayKey(), C, S.coachLevel, 3), nf = (S.fridge || []).length, ready = nf ? fridgeMatches('tous').filter(x => !x.miss.length).length : 0;
    $('#view-coach').innerHTML = `
      <button class="fridge" data-act="fridge"><span class="fi">${ico('box', 26)}</span><span><b>Avec mon frigo</b><span>${nf ? (ready ? `${ready} plat${ready > 1 ? 's' : ''} prêt${ready > 1 ? 's' : ''} à faire` : `${nf} ingrédient${nf > 1 ? 's' : ''} chez toi`) : 'Coche ce que tu as, je trouve le plat'}</span></span><i class="chev">›</i></button>
      <div class="sec"><h2>${esc(sg.meal.label)}</h2><span>reste ${fmt(Math.max(sg.R, 0))} kcal</span></div>
      <div class="seg" role="group" aria-label="Difficulté">${[...LEVELS, ['tous', 'Tous']].map(([v, l]) => `<button class="${S.coachLevel === v ? 'on' : ''}" data-act="level" data-arg="${v}">${l}</button>`).join('')}</div>
      ${sg.light ? '<p class="soft">Tu es dans ta cible du jour. Si tu as vraiment faim : léger et protéiné.</p>' : ''}
      <div class="list">${sg.list.map((x, i) => `
        <button class="dishcard dc${i}" data-act="recipe" data-arg="${x.r.id}|${x.f}"><span class="name">${esc(x.r.name)}</span>
          <span class="meta"><b>${fmt(x.s.kcal)} kcal</b><b class="p">${fmt(x.s.prot)} g prot.</b><span>${ico('clock', 14)}${x.r.time} min</span><span>~${eur(x.s.cost)}</span></span></button>`).join('')}</div>
      <button class="btn" data-act="moreideas">${ico('flip', 18)}D’autres idées</button>`;
  }

  async function shareShopList() {
    const sh = S.shop, plan = sh.plan; if (!plan) return;
    const costs = planCosts(plan), st = sh.store || cheapestStore(costs), got = id => { const x = sh.run?.items?.[id]?.st || sh.bought?.[id]; return x && x !== 'skip'; }, cur = costs.perStore[st];
    const by = {};
    for (const l of cur.lines) if (!l.pantry) (by[ING[l.id].rayon] = by[ING[l.id].rayon] || []).push(l);
    let t = `🛒 Courses lightBODY · ${STORES.find(s => s.id === st).name} · ~${eur(cur.total)}\n`;
    for (const [r, name] of Object.entries(D.rayons)) if (by[r]) t += `\n${name}\n` + by[r].map(l => `${got(l.id) ? '☑' : '☐'} ${ingName(l.id)} — ${plan.days.length === 1 ? gramsLabel(l.id, l.g) : l.packs + ' × ' + packLabel(l.id)}`).join('\n') + '\n';
    if ((sh.extra || []).length) t += '\nAutres\n' + sh.extra.map(x => `${x.got ? '☑' : '☐'} ${x.name}${x.qty ? ' (' + x.qty + ')' : ''}`).join('\n');
    if (APP) return APP.post('share', { title: 'Liste de courses', text: t });
    try { if (navigator.share) await navigator.share({ title: 'Liste de courses', text: t }); else { await navigator.clipboard.writeText(t); toast('Liste copiée'); } }
    catch (e) { if (e?.name !== 'AbortError') { try { await navigator.clipboard.writeText(t); toast('Liste copiée'); } catch { toast('Partage impossible'); } } }
  }
  // ---------- Courses : questions → plats → courses en magasin → bilan ----------
  const stName = id => STORES.find(s => s.id === id)?.name || id;
  const WIZ = ['days', 'goal', 'budget', 'store'];
  let wizCustom = false, confirmDone = false;
  function renderShop() {
    const sh = S.shop;
    if (!sh.plan && sh.wiz == null) sh.wiz = 0;
    if (sh.wiz != null) return renderWizard();
    if (sh.run && !sh.run.paused) return renderRun();
    return renderPlats();
  }
  function wizHead(i, title, sub) {
    return `<div class="vhead"><div style="display:flex;align-items:center;gap:6px;min-width:0">${i > 0 || S.shop.plan ? `<button class="iconbtn back" data-act="wizback" aria-label="Retour">‹</button>` : ''}<b class="step">Question ${i + 1} sur 4</b></div><button class="sqbtn" data-act="shopsettings" aria-label="Réglages des courses">${ico('gear', 20)}</button></div>
      <div class="wizdots">${WIZ.map((_, j) => `<i class="${j < i ? 'done' : j === i ? 'on' : ''}"></i>`).join('')}</div>
      <div class="wizq"><h2>${title}</h2>${sub ? `<p class="soft">${sub}</p>` : ''}</div>`;
  }
  function renderWizard() {
    const sh = S.shop, i = sh.wiz, k = WIZ[i];
    let h = '';
    if (k === 'days') {
      h = wizHead(i, 'Pour combien de jours ?', 'Les courses couvriront tous les repas de ces jours.') + `
        <div class="wizopts grid3">${[3, 5, 7, 10, 14].map(d => `<button class="wopt ${sh.days === d && !wizCustom ? 'on' : ''}" data-act="wdays" data-arg="${d}"><b>${d}</b><span>jours</span></button>`).join('')}
          <button class="wopt ${wizCustom ? 'on' : ''}" data-act="wcustom"><b>…</b><span>autre</span></button></div>
        ${wizCustom ? `<form class="card wother" id="wDaysForm"><label class="f">Nombre de jours<input id="wDays" type="number" step="any" inputmode="numeric" min="1" max="60" value="${esc(sh.days)}"></label><button class="btn primary">Valider</button></form>` : ''}
        <p class="hint">${sh.meals} repas par jour · ${sh.levels.map(l => LEVEL_NAME[l]).join(' + ')}${sh.halal ? ' · halal' : porkOk() ? ' · avec porc' : ' · sans porc'}. Modifiable avec le bouton réglages.</p>`;
    } else if (k === 'goal') {
      const mine = GOAL();
      h = wizHead(i, 'Quel objectif pour ces courses ?', 'Ça change seulement ce menu, pas ton profil.') + `
        <div class="wizopts">${[['seche', 'Sèche', 'Perdre du gras : plats très protéinés, plein de légumes'], ['maintien', 'Maintien', 'Garder ton poids : équilibré'], ['masse', 'Prise de masse', 'Plus de calories, une collation en plus si besoin']].map(([v, l, d]) => {
          const C = shopC(v);
          return `<button class="wopt row3 ${(sh.goal || mine) === v ? 'on' : ''}" data-act="wgoal" data-arg="${v}"><span><b>${l}${v === mine ? ' <em>ton profil</em>' : ''}</b><span>${d}</span></span><span class="wv">${fmt(C.K)} kcal<br>${fmt(C.P)} g prot.</span></button>`; }).join('')}</div>`;
    } else if (k === 'budget') {
      const t = computeTiers();
      h = wizHead(i, 'Quel budget ?', `Calculé pour ${sh.days} jours, ${sh.meals} repas par jour, avec tes cibles. Prix moyens : ils s’affinent avec tes prix.`) + `
        <div class="wizopts">${TIERS.map(([id, l, , d]) => `<button class="wopt row3 ${sh.tier === id && !wizCustom ? 'on' : ''}" data-act="wtier" data-arg="${id}"><span><b>${l}${id === 'normal' ? ' <em>classique</em>' : ''}</b><span>${d}</span></span><span class="wv"><b>${eur(t[id].min)}</b><br>${eur(t[id].min / sh.days)}/jour</span></button>`).join('')}
          <button class="wopt ${wizCustom ? 'on' : ''}" data-act="wcustom"><b>Mon montant</b><span>Je te dis combien je veux mettre</span></button></div>
        ${wizCustom ? `<form class="card wother" id="wBudgetForm"><label class="f">Budget (€)<input id="wBudget" type="number" inputmode="decimal" min="1" step="any" value="${esc(sh.budget || '')}" placeholder="ex : 60"></label><button class="btn primary">Valider</button></form>` : ''}`;
    } else {
      const plan = sh.draftPlan, costs = planCosts(plan), rk = [...STORES].sort((a, b) => costs.perStore[a.id].total - costs.perStore[b.id].total);
      h = wizHead(i, 'Dans quel magasin ?', 'Le moins cher est conseillé, mais choisis celui où tu vas.') + `
        <div class="wizopts">${rk.map((s, j) => `<button class="wopt row3 ${sh.store === s.id ? 'on' : ''}" data-act="wstore" data-arg="${s.id}"><span><b>${esc(s.name)}${j === 0 ? ' <em>le moins cher</em>' : ''}</b><span>${j ? `+${eur(costs.perStore[s.id].total - costs.perStore[rk[0].id].total)}` : 'meilleur prix estimé'}</span></span><span class="wv"><b>${eur(costs.perStore[s.id].total)}</b></span></button>`).join('')}
          <button class="wopt ${wizCustom ? 'on' : ''}" data-act="wcustom"><b>Un autre magasin</b><span>Super U, Monoprix, marché…</span></button></div>
        ${wizCustom ? `<form class="card wother" id="wStoreForm"><label class="f">Nom du magasin<input id="wStore" list="wStores" placeholder="ex : Super U" autocomplete="off"></label><datalist id="wStores">${knownStores().map(n => `<option value="${esc(n)}">`).join('')}</datalist><button class="btn primary">Valider</button></form>` : ''}`;
    }
    $('#view-shop').innerHTML = h;
  }
  function wizNext() { const sh = S.shop; wizCustom = false; sh.wiz++; if (sh.wiz >= WIZ.length) finishWizard(); save(); window.scrollTo(0, 0); render(); fixNav(); slideView('slide-l'); }
  function finishWizard() {
    const sh = S.shop;
    sh.plan = sh.draftPlan; sh.draftPlan = null; sh.wiz = null; sh.got = {}; sh.paid = {}; sh.bought = null; sh.run = null;
    sh.budget = sh.budget || Math.ceil(planCosts(sh.plan).perStore[sh.store].total);
    toast('Menu prêt');
  }
  function draftFromBudget(amount) { // le palier le plus varié qui rentre dans le budget
    const C = shopC(); let best = null;
    for (const lambda of [0, 0.6, 2, 5, 12, 30, 60]) {
      const plan = genPlan(lambda, C), c = planCosts(plan), min = c.perStore[cheapestStore(c)].total;
      if (!best || min < best.min) best = { plan, min };
      if (min <= amount) { best = { plan, min }; break; }
    }
    return best;
  }

  // Écran principal : les plats
  function renderPlats() {
    const sh = S.shop, plan = sh.plan, costs = planCosts(plan), st = sh.store || cheapestStore(costs);
    const kp = planTotalsKcal(plan), dayKeys = plan.days.map((_, i) => addDays(plan.start, i)), b = sh.bought;
    const dishState = r => { if (!b) return null; const miss = Object.keys(r.ing).filter(id => !(S.shop.pantry && PANTRY.includes(id)) && !fridgeSet().has(id) && (!b[id] || b[id] === 'skip')); return miss; };
    const last = (sh.hist || []).slice(-1)[0];
    $('#view-shop').innerHTML = `
      <div class="vhead"><b class="step">${plan.days.length} jour${plan.days.length > 1 ? 's' : ''} · ${esc(stName(st))}</b>
        <div style="display:flex;gap:8px"><button class="sqbtn" data-act="shopshare" aria-label="Partager">${ico('share', 20)}</button><button class="sqbtn" data-act="shopsettings" aria-label="Réglages des courses">${ico('gear', 20)}</button></div></div>
      <div class="card">
        <div class="kp"><div><b>${eur(costs.perStore[st].total)}</b><span>estimé chez ${esc(stName(st))}</span></div><div><b>${sh.budget ? eur(sh.budget) : '–'}</b><span>budget</span></div><div><b>${fmt(kp.p)} g</b><span>prot./jour · ${fmt(kp.k)} kcal</span></div></div>
        ${b && last ? `<p class="soft" style="margin:0">${ico('check', 14)} Courses du ${esc(shortDate(last.d))} : <b>${eur(last.total)}</b> chez ${esc(last.store)} pour ${last.days} jours${last.miss ? ` · ${last.miss} article${last.miss > 1 ? 's' : ''} manquant${last.miss > 1 ? 's' : ''}` : ''}.</p>` : ''}
        <div class="grid2"><button class="btn sm" data-act="reroll">↻ Autres plats</button><button class="btn sm" data-act="shopnew">Nouvelles courses</button></div>
      </div>
      <button class="cta" data-act="runstart">${ico('cart', 22)}${sh.run ? 'Reprendre les courses' : 'Démarrer les courses'}</button>
      <div class="list">${plan.days.map((d, di) => { const tt = kp.days[di]; return `
        <div class="sec"><h2 class="cap1">${esc(shortDay(dayKeys[di]))}</h2><span>${fmt(tt.k)} kcal · ${fmt(tt.p)} g</span></div>
        ${d.map((m, mi) => { const r = RBY[m.id], s = scaled(r, m.f), miss = dishState(r); return `
          <div class="dish ${miss ? (miss.length ? 'warn' : 'ok') : ''}">
            <div class="pmh"><em>${m.label}${m.extra ? ' · en plus' : ''}</em>${miss ? `<span class="dst">${miss.length ? `⚠ manque ${esc(miss.map(id => ING[id].name.toLowerCase().replace(/ \(.*\)/, '')).join(', '))}` : '✓ tu as tout'}</span>` : ''}
              <span class="pma"><button class="iconbtn ${m.lock ? 'on' : ''}" data-act="lockmeal" data-arg="${di}|${mi}" aria-label="Garder ce plat">${ico(m.lock ? 'lock' : 'unlock', 17)}</button><button class="iconbtn" data-act="swapmeal" data-arg="${di}|${mi}" aria-label="Changer de plat">↻</button></span></div>
            <button class="pmb" data-act="recipe" data-arg="${r.id}|${m.f}"><span class="n">${esc(r.name)}</span><span class="k">${fmt(s.kcal)} kcal · ${fmt(s.prot)} g prot. · ${r.time} min · ~${eur(s.cost)}</span></button>
            <details class="dishing"><summary>Ingrédients</summary>
              ${Object.entries(r.ing).map(([id, g]) => { const pr = priceFor(id, st), bs = b?.[id]; return `<button class="ingrow" data-act="price" data-arg="${id}|${st}"><span>${bs === 'skip' ? '⚠ ' : bs ? '✓ ' : ''}${esc(ingName(id))}</span><span>${gramsLabel(id, g * m.f)}</span><span class="pp">${eur(pr.p)}/${packLabel(id)}${pr.src === 'perso' ? ' ✎' : ''}</span>${bestHtml(bestElsewhere(id, st), 'pp')}</button>`; }).join('')}
            </details></div>`; }).join('')}`; }).join('')}</div>
      <button class="btn" data-act="trends">${ico('up', 18)}Mes courses & tendances</button>`;
    loadRealPrices(Object.keys(planNeeds(plan)));
  }

  // Pendant les courses
  function runLines() {
    const sh = S.shop, costs = planCosts(sh.plan), st = sh.store;
    return costs.perStore[st].lines.filter(l => !l.pantry);
  }
  function renderRun() {
    const sh = S.shop, run = sh.run, lines = runLines(), it = run.items;
    const done = lines.filter(l => it[l.id]?.st).length, spent = Object.values(it).reduce((a, x) => a + (num(x.price) || 0), 0) + (sh.extra || []).reduce((a, x) => a + (x.got ? num(x.price) || 0 : 0), 0);
    const est = lines.reduce((a, l) => a + l.cost, 0), by = {};
    for (const l of lines) (by[ING[l.id].rayon] = by[ING[l.id].rayon] || []).push(l);
    const badge = x => !x?.st ? '' : x.st === 'skip' ? '<span class="rb skip">passé</span>' : x.st === 'repl' ? `<span class="rb near">remplacé</span>` : x.v === 'near' ? '<span class="rb near">≈ proche</span>' : x.v === 'bad' ? '<span class="rb bad">✗ différent</span>' : '<span class="rb ok">✓</span>';
    $('#view-shop').innerHTML = `
      <div class="vhead"><div><div class="title">En magasin</div><div class="subtitle">${esc(stName(sh.store))} · ${done}/${lines.length} articles</div></div><button class="sqbtn" data-act="runpause" aria-label="Revenir aux plats">‹</button></div>
      <div class="card shopsum">
        <div class="kp"><div><b>${eur(spent)}</b><span>dépensé</span></div><div><b>${eur(est)}</b><span>estimé</span></div><div><b class="${sh.budget && spent > sh.budget ? 'red' : ''}">${sh.budget ? eur(sh.budget) : '–'}</b><span>budget</span></div></div>
        <div class="track"><i style="width:${lines.length ? done / lines.length * 100 : 0}%"></i></div>
      </div>
      <p class="hint" style="margin:-4px 4px 0">Touche un article : scan, prix (tapé ou en photo), « pas trouvé » ou remplacement. Le rond le coche direct.</p>
      ${Object.entries(D.rayons).filter(([r]) => by[r]).map(([r, name]) => `<div class="rayon">${name}</div>
        <ul class="list">${by[r].sort((a, b) => (it[a.id]?.st ? 1 : 0) - (it[b.id]?.st ? 1 : 0)).map(l => { const x = it[l.id]; return `
          <li class="shopline big ${x?.st && x.st !== 'skip' ? 'got' : x?.st ? 'skipped' : ''}" data-k="${l.id}"><button class="chk ${x?.st && x.st !== 'skip' ? 'on' : ''}" data-act="runquick" data-arg="${l.id}" aria-label="Pris">${x?.st && x.st !== 'skip' ? ico('check', 18) : ''}</button>
            <button class="runinfo" data-act="runitem" data-arg="${l.id}"><span class="name">${esc(x?.st === 'repl' ? ingName(x.repl) : ingName(l.id))}</span>
              <span class="sub">${x?.st === 'repl' ? `à la place de ${esc(ING[l.id].name.toLowerCase())} · ` : ''}${sh.plan.days.length === 1 ? gramsLabel(l.id, l.g) : `${l.packs} × ${packLabel(l.id)}`}${x?.prod ? ` · ${esc(x.prod)}` : ''}</span>${x?.st ? '' : (b => b?.na ? `<span class="bestp">⚠ pas dispo ici · ${esc(b.name)}</span>` : b ? `<span class="bestp">💡 ${esc(b.name)} −${eur(b.save)}</span>` : '')(bestElsewhere(l.id, sh.store, l.packs))}</button>
            <span class="runr">${badge(x)}<b>${x?.price ? eur(num(x.price)) : `<span class="muted">~${eur(l.cost)}</span>`}</b></span></li>`; }).join('')}</ul>`).join('')}
      <div class="rayon">Autres articles</div>
      ${(sh.extra || []).length ? `<ul class="list">${sh.extra.map((x, i) => `<li class="shopline ${x.got ? 'got' : ''}"><button class="chk ${x.got ? 'on' : ''}" data-act="xgot" data-arg="${i}">${x.got ? ico('check', 16) : ''}</button><div class="item"><div class="info"><div class="name">${esc(x.name)}</div></div><div class="val">${num(x.price) ? eur(num(x.price)) : ''}</div></div><button class="iconbtn" data-act="xdel" data-arg="${i}" aria-label="Retirer ${esc(x.name)}">${ico('trash', 16)}</button></li>`).join('')}</ul>` : ''}
      <form id="extraForm" class="extraadd"><input id="xName" placeholder="Ajouter (papier toilette, fruits…)" autocomplete="off" aria-label="Article"><input id="xPrice" type="number" inputmode="decimal" step="0.01" min="0" placeholder="€" aria-label="Prix"><button class="btn" type="submit" aria-label="Ajouter">${ico('plus', 18)}</button></form>
      <button class="cta" data-act="rundone">${ico('check', 22)}Terminer les courses</button>`;
  }
  // Compare un produit scanné à l'ingrédient prévu
  function compareProduct(f, id) {
    const x = ING[id], bf = baseFood(id), SKIP = new Set(['filet', 'blanc', 'pave', 'bloc', 'nature', 'frais', 'surgele', 'conserve', 'complet', 'pain', 'lait', 'boite', 'piece', 'tranche', 'legere', 'doux', 'coulis', 'escalope', 'cerneaux'].map(stem));
    const keys = toks(x.name).map(stem), main = keys.filter(k => k.length > 2 && !SKIP.has(k) && !/^\d/.test(k)), nt = new Set(toks(f.name).map(stem));
    const sameName = (main.length ? main : keys).some(k => nt.has(k));
    const sameCat = catOf(f) === bf.cat;
    if (f.kcal == null) return { v: sameName ? 'near' : 'bad', t: sameName ? 'Même produit a priori, mais valeurs inconnues.' : 'Valeurs inconnues : vérifie l’étiquette.' };
    const dk = (f.kcal - x.kcal) / Math.max(x.kcal, 30), dp = (f.prot || 0) - x.prot;
    const close = Math.abs(dk) <= 0.2 && Math.abs(dp) <= Math.max(2, x.prot * 0.2);
    const near = Math.abs(dk) <= 0.45 && Math.abs(dp) <= Math.max(4, x.prot * 0.4);
    const diff = `${fmt(f.kcal)} kcal et ${fmt(f.prot || 0, 1)} g prot. / 100 g, au lieu de ${fmt(x.kcal)} kcal et ${fmt(x.prot, 1)} g`;
    if (close && (sameName || sameCat)) return { v: 'ok', t: `C’est bon : ${fmt(f.kcal)} kcal et ${fmt(f.prot || 0, 1)} g prot. / 100 g, comme prévu.` };
    if ((near && (sameName || sameCat)) || (close && !sameCat)) return { v: 'near', t: `Proche : ${diff}. Ça passe.` };
    return { v: 'bad', t: `Pas pareil : ${diff}. ${dk > 0.45 ? 'Bien plus calorique.' : dp < -4 ? 'Bien moins de protéines.' : 'Cherche un produit plus proche.'}` };
  }
  async function fetchProduct(code) {
    if (S.foods['off:' + code]) return S.foods['off:' + code];
    code = cleanCode(code); const [j, c] = await Promise.all([fetchT(`${OFF}/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`).then(r => r.json()).catch(() => offParRecherche(code)).then(x => x || {}, () => ({})), cloud.product(code).catch(() => null)]);
    let f = j.status === 1 ? fromOff(j.product) : null;
    if (c && !c.photoOnly) { const cf = fromCloud(code, c); if (!f || f.kcal == null) f = { ...cf, name: cf.name || f?.name, brand: cf.brand || f?.brand || '' }; }
    return f;
  }
  function replacements(id) {
    const x = ING[id], r0 = x.prot / Math.max(x.kcal, 1);
    return Object.values(ING).filter(y => y.id !== id && y.rayon === x.rayon && !(S.shop.ban || []).includes(y.id) && (porkOk() || !['jambon', 'porcfilet', 'lardons'].includes(y.id)))
      .map(y => ({ y, d: Math.abs(y.prot / Math.max(y.kcal, 1) - r0) * 10 + Math.abs(y.kcal - x.kcal) / 200 })).sort((a, b) => a.d - b.d).slice(0, 3).map(o => o.y);
  }
  function openRunItem(id) {
    const sh = S.shop, l = runLines().find(x => x.id === id); if (!l) return;
    const it = sh.run.items[id] = sh.run.items[id] || {}, st = sh.store;
    const cheaper = bestElsewhere(id, st, l.packs);
    openSheet(`<h3>${esc(it.st === 'repl' ? ingName(it.repl) : ingName(id))}</h3>
      <p class="soft" style="margin:0">${sh.plan.days.length === 1 ? gramsLabel(id, l.g) : `${l.packs} × ${packLabel(id)} (besoin ${gramsLabel(id, l.g)})`} · estimé ${eur(l.cost)} chez ${esc(stName(st))}</p>
      ${cheaper ? `<p class="hint" style="margin:0">${bestHtml(cheaper)}<br>Tu restes chez ${esc(stName(st))} ? Pas de souci, c’est juste pour info.</p>` : ''}
      ${it.prod ? `<div class="verdict ${it.v}"><b>${esc(it.prod)}</b><span>${esc(it.vt || '')}</span></div>` : ''}
      <button class="cta" id="riScan">${ico('scan', 22)}${it.prod ? 'Scanner un autre produit' : 'Scanner le produit'}</button>
      <form id="riPriceForm" class="qty"><label class="f">Prix payé (€)${l.packs > 1 ? ` <span class="muted">pour ${l.packs} paquets</span>` : ''}<input id="riPrice" type="number" inputmode="decimal" step="0.01" min="0" value="${it.price ?? ''}" placeholder="${fmt(l.cost, 2)}"></label>
        <label class="btn" style="height:52px;align-self:end" aria-label="Photo du prix">${ico('cam', 20)}<input type="file" accept="image/*" capture="environment" id="riPhoto" hidden></label></form>
      <p class="hint" id="riOcr" style="margin:-6px 0 0">Appareil photo : prends l’étiquette du rayon en photo, je lis le prix.</p>
      <button class="btn primary" id="riOk">${ico('check', 18)}Je le prends</button>
      <div class="grid2"><button class="btn" id="riSkip">Pas trouvé · passer</button><button class="btn" id="riRepl">Remplacer…</button></div>
      <div id="riRepls"></div>`);
    const keep = () => { const v = num($('#riPrice').value); if (v > 0) it.price = v; else delete it.price; };
    $('#riPhoto').onchange = async e => { const file = e.target.files[0]; if (!file) return; $('#riOcr').textContent = 'Lecture du prix…';
      try { const v = await ocrPrice(file); if (v) { $('#riPrice').value = v.toFixed(2); $('#riOcr').textContent = `Lu : ${eur(v)}${l.packs > 1 ? ` (prix d’un paquet ? mets ×${l.packs} si tu en prends ${l.packs})` : ''}. Corrige si besoin.`; } else $('#riOcr').textContent = 'Prix illisible : tape-le.'; }
      catch { $('#riOcr').textContent = 'Lecture impossible : tape le prix.'; } };
    $('#riScan').onclick = () => { keep(); save(); scanHook = async code => {
      openSheet('<h3>Vérification…</h3><div class="spinner"></div>');
      let f = null; try { f = await fetchProduct(code); } catch {}
      if (f) { const cmp = compareProduct(f, it.st === 'repl' ? it.repl : id); Object.assign(it, { code, prod: [f.name, f.brand].filter(Boolean).join(' · '), v: cmp.v, vt: cmp.t, key: f.key });
        S.foods[f.key] = Object.assign(S.foods[f.key] || {}, f, { stocked: Date.now() }); cloud.shareProduct(S.foods[f.key]); }
      else Object.assign(it, { code, prod: 'Produit inconnu (' + code + ')', v: 'near', vt: 'Pas dans les bases : je ne peux pas comparer. Vérifie l’étiquette.' });
      save(); openRunItem(id); }; openScanner(); };
    const finish = stt => { keep(); it.st = stt; it.t = Date.now();
      if (it.price && stt !== 'skip') { const pid = it.st === 'repl' ? it.repl : id; if (l.packs >= 1) (S.prices[pid] = S.prices[pid] || {})[st] = { p: Math.round(it.price / l.packs * 100) / 100, d: todayKey() };
        if (it.key && S.foods[it.key]) { const f = S.foods[it.key], name = stName(st), pp = Math.round(it.price / Math.max(1, l.packs) * 100) / 100; f.prices = (f.prices || []).filter(p => norm(p.store) !== norm(name)); f.prices.push({ store: name, price: pp, d: todayKey() }); if (f.code) cloud.sharePrice(f.code, name, pp); } }
      save(); closeSheet(); render(); };
    $('#riPriceForm').onsubmit = e => { e.preventDefault(); e.stopPropagation(); finish(it.st === 'repl' ? 'repl' : 'ok'); };
    $('#riOk').onclick = () => finish(it.st === 'repl' ? 'repl' : 'ok');
    $('#riSkip').onclick = () => { delete it.price; finish('skip'); };
    $('#riRepl').onclick = () => { const rs = replacements(id);
      $('#riRepls').innerHTML = `<div class="rayon">Remplacer par</div>${rs.map(y => `<button class="btn" data-rp="${y.id}" style="width:100%;margin-bottom:6px">${esc(ingName(y.id))} <span class="muted">· ${fmt(y.kcal)} kcal · ${fmt(y.prot)} g prot.</span></button>`).join('')}`;
      $('#riRepls').onclick = e => { const b = e.target.closest('[data-rp]'); if (!b) return; it.repl = b.dataset.rp; it.st = 'repl'; delete it.prod; delete it.v; save(); openRunItem(id); }; };
  }
  function endRun() {
    const sh = S.shop, run = sh.run, lines = runLines(), bought = {};
    let total = 0, miss = 0; const items = [];
    for (const l of lines) { const x = run.items[l.id];
      if (x?.st && x.st !== 'skip') { bought[l.id] = x.st === 'repl' ? 'repl:' + x.repl : 'ok'; const p = num(x.price) || l.cost; total += p; items.push({ id: x.st === 'repl' ? x.repl : l.id, p, real: !!x.price, prod: x.prod || null }); }
      else { bought[l.id] = 'skip'; miss++; } }
    for (const x of sh.extra || []) if (x.got) { total += num(x.price) || 0; items.push({ name: x.name, p: num(x.price) || 0, real: !!x.price }); }
    (sh.hist = sh.hist || []).push({ d: todayKey(), store: stName(sh.store), storeId: sh.store, total: Math.round(total * 100) / 100, days: sh.plan.days.length, meals: sh.plan.days.reduce((a, d) => a + d.length, 0), goal: PG(), miss, items });
    sh.bought = bought; sh.run = null; sh.extra = (sh.extra || []).filter(x => !x.got); save();
    openSheet(`<h3>Courses terminées ✓</h3>
      <div class="kp"><div><b>${eur(total)}</b><span>dépensé</span></div><div><b>${sh.plan.days.length} j</b><span>de repas</span></div><div><b>${eur(total / Math.max(1, sh.plan.days.reduce((a, d) => a + d.length, 0)))}</b><span>par repas</span></div></div>
      <p class="soft">Chez ${esc(stName(sh.store))}${sh.budget ? ` · budget ${eur(sh.budget)} (${total <= sh.budget ? `<b class="green">${eur(sh.budget - total)} en dessous</b>` : `<b class="red">${eur(total - sh.budget)} au-dessus</b>`})` : ''}.${miss ? ` ${miss} article${miss > 1 ? 's' : ''} pas trouvé${miss > 1 ? 's' : ''} : les plats concernés sont marqués ⚠.` : ' Tu as tout pour tes plats.'}</p>
      <button class="btn primary" data-close>Voir mes plats</button>`);
    render();
  }
  function openTrends() {
    const h = S.shop.hist || [];
    if (!h.length) return openSheet('<h3>Mes courses & tendances</h3><p class="soft">Termine tes premières courses : je te montrerai ce que tu dépenses, où, et ce que tu achètes le plus.</p>');
    const tot = h.reduce((a, x) => a + x.total, 0), days = h.reduce((a, x) => a + (x.days || 0), 0), meals = h.reduce((a, x) => a + (x.meals || 0), 0);
    const per = {}; for (const x of h) { const p = per[x.store] = per[x.store] || { n: 0, t: 0 }; p.n++; p.t += x.total; }
    const cnt = {}, prices = {};
    for (const x of h) for (const i of x.items || []) { const k = i.id ? ING[i.id]?.name || i.id : i.name; cnt[k] = (cnt[k] || 0) + 1; if (i.real && i.id) (prices[k] = prices[k] || []).push({ d: x.d, p: i.p, st: x.store }); }
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const evo = Object.entries(prices).filter(([, l]) => l.length >= 2).map(([k, l]) => [k, l[0], l[l.length - 1]]).slice(0, 6);
    openSheet(`<h3>Mes courses & tendances</h3>
      <div class="kp"><div><b>${eur(days ? tot / days * 7 : 0)}</b><span>par semaine</span></div><div><b>${eur(meals ? tot / meals : 0)}</b><span>par repas</span></div><div><b>${h.length}</b><span>courses · ${eur(tot)}</span></div></div>
      <div class="card"><b style="font-size:15px">Où tu fais tes courses</b>${Object.entries(per).sort((a, b) => b[1].n - a[1].n).map(([s, p]) => `<div class="ing"><span>${esc(s)} · ${p.n}×</span><span>${eur(p.t / p.n)} en moyenne</span></div>`).join('')}</div>
      <div class="card"><b style="font-size:15px">Ce que tu achètes le plus</b>${top.map(([k, n]) => `<div class="ing"><span>${esc(k)}</span><span>${n} fois</span></div>`).join('')}</div>
      ${evo.length ? `<div class="card"><b style="font-size:15px">Évolution des prix</b>${evo.map(([k, a, b]) => `<div class="ing"><span>${esc(k)}</span><span>${eur(a.p)} → <b class="${b.p > a.p ? 'red' : 'green'}">${eur(b.p)}</b></span></div>`).join('')}</div>` : ''}
      <div class="card"><b style="font-size:15px">Historique</b>${h.slice().reverse().slice(0, 10).map(x => `<div class="ing"><span>${esc(shortDate(x.d))} · ${esc(x.store)} · ${x.days} j</span><span>${eur(x.total)}</span></div>`).join('')}</div>`);
    $('#sheet').classList.add('tall');
  }
  function openShopSettings() {
    const sh = S.shop;
    const draw = () => { $('#sheetBody').innerHTML = `<h3>Réglages des courses</h3>
      <div class="f"><span class="soft">Repas par jour</span><div class="seg">${[[2, '2', 'déj + dîner'], [3, '3', '+ petit-déj'], [4, '4', '+ collation']].map(([v, l, s]) => `<button type="button" class="${sh.meals === v ? 'on' : ''}" data-ss="meals" data-v="${v}">${l}<small>${s}</small></button>`).join('')}</div></div>
      <div class="f"><span class="soft">Difficulté des plats</span><div class="chips">${LEVELS.map(([v, l]) => `<button type="button" class="chip ${sh.levels.includes(v) ? 'on' : ''}" data-ss="level" data-v="${v}">${l}</button>`).join('')}</div></div>
      <div class="chips"><button type="button" class="chip ${sh.halal ? 'on' : ''}" data-ss="halal">Viande halal</button><button type="button" class="chip ${porkOk() ? 'on' : ''}" data-ss="pork" ${sh.halal ? 'disabled' : ''}>Porc</button>
        <button type="button" class="chip ${sh.pantry ? 'on' : ''}" data-ss="pantry">J’ai huile, soja, miel</button><button type="button" class="chip ${sh.useFridge ? 'on' : ''}" data-ss="fridge">Utiliser mon frigo${(S.fridge || []).length ? ` (${S.fridge.length})` : ''}</button></div>
      ${(sh.ban || []).length ? `<div class="f"><span class="soft">Exclus (touche pour remettre)</span><div class="chips">${sh.ban.map(id => `<button type="button" class="chip on" data-ss="unban" data-v="${id}">✕ ${esc(ING[id].name)}</button>`).join('')}</div></div>` : ''}
      ${sh.plan && sh.wiz == null ? '<button class="btn primary" data-ss="apply">Refaire le menu avec ces réglages</button>' : '<button class="btn primary" data-close>OK</button>'}`; };
    openSheet(''); draw();
    $('#sheetBody').onclick = e => { const b = e.target.closest('[data-ss]'); if (!b) return; const k = b.dataset.ss, v = b.dataset.v;
      if (k === 'meals') sh.meals = Number(v);
      if (k === 'level') sh.levels = sh.levels.includes(v) ? (sh.levels.length > 1 ? sh.levels.filter(x => x !== v) : sh.levels) : [...sh.levels, v];
      if (k === 'halal') { sh.halal = !sh.halal; if (sh.halal) sh.pork = false; }
      if (k === 'pork') sh.pork = !sh.pork;
      if (k === 'pantry') sh.pantry = !sh.pantry;
      if (k === 'fridge') sh.useFridge = !sh.useFridge;
      if (k === 'unban') sh.ban = sh.ban.filter(x => x !== v);
      tierCache = null; save();
      if (k === 'apply') { buildPlan(); sh.bought = null; closeSheet(); render(); toast('Menu refait'); return; }
      if (sh.wiz === 3) sh.wiz = 2; // menu à recalculer : retour au budget
      save(); draw(); if (sh.wiz != null) render(); };
  }

  let foodQuery = '', foodSort = 'recent', foodCat = 'tous', foodQual = 'tous';
  let foodView = (() => { try { return localStorage.getItem('lightbody.foodview') || 'grid'; } catch { return 'grid'; } })();
  const QLEVELS = [['q5', 'Excellent'], ['q4', 'Bon'], ['q3', 'Moyen'], ['q2', 'Faible'], ['q1', 'Mauvais']];
  const catColor = c => (FOOD_ICON[CAT_DEFAULT_ICON[c]] || FOOD_ICON.autre || ['', '#b9a6ff'])[1];
  function renderFoods() {
    setTimeout(fillPhotos, 1200);
    const q = foodQuery.trim().toLowerCase();
    const all = Object.values(S.foods);
    const qOf = f => analyze(f)?.verdict[0] || 'q3';
    const qw = qWords(q), fixed = qw.length && !all.some(f => foodRel(f, qw) > 0) ? fixTypos(qw) : null, qs = fixed || qw;
    const grid = foodView === 'grid';
    const home = !qw.length && foodCat === 'tous';
    const unitLine = f => { const u = U(f); return f.base !== 'g' ? `${fmt(f.kcal)} kcal / portion` : f.pieceW ? `1 pièce = ${fmt(f.pieceW, 1)} ${u}` : f.slice ? `1 tranche = ${fmt(f.slice, 1)} ${u}` : f.tsp ? `1 c. à café = ${fmt(f.tsp, 1)} ${u}` : f.serving ? `1 portion = ${fmt(f.serving)} ${u}` : `${fmt(f.prot, 1)} g prot. / 100 ${u}`; };
    const row = f => { const a = analyze(f), pr = [...(f.prices || [])].sort((x, y) => x.price - y.price);
      return `<button class="frow" data-act="food" data-arg="${esc(f.key)}">${thumb(f)}
        <span class="info"><span class="name">${f.fav ? '<i class="fstar">★</i> ' : ''}${esc(f.name)}</span><span class="sub">${esc([f.brand, unitLine(f)].filter(Boolean).join(' · '))}</span>
          ${pr.length ? `<span class="pr">${pr.length > 1 ? 'dès ' : ''}${eur(pr[0].price)} · ${esc(pr[0].store)}${pr.length > 1 ? ` · ${pr.length} magasins` : ''}</span>` : ''}</span>
        <span class="side">${a ? `<span class="qb ${a.verdict[0]}">${a.verdict[1]}</span>` : ''}<span class="k">${fmt(f.kcal)} kcal${f.base === 'g' ? '' : '/p.'}</span></span></button>`; };
    const tile = f => { const a = analyze(f);
      return `<button class="fcard" data-act="food" data-arg="${esc(f.key)}">${thumb(f, true)}
        <span class="name">${f.fav ? '<i class="fstar">★</i> ' : ''}${esc(f.name)}</span>
        <span class="sub">${fmt(f.kcal)} kcal${f.base === 'g' ? `<br>${fmt(f.prot, 1)} g prot.` : '/p.'}</span>
        ${a ? `<span class="qb ${a.verdict[0]}">${a.verdict[1]}</span>` : ''}</button>`; };
    const foodsHtml = fs => grid ? `<div class="fgrid">${fs.map(tile).join('')}</div>` : `<div class="fgroup">${fs.map(row).join('')}</div>`;
    const sel = (act, cur, opts, label) => `<label class="fsel"><span class="sr">${label}</span><select data-fsel="${act}">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
    const toggle = `<div class="vtoggle" role="group" aria-label="Affichage">
      <button class="${grid ? 'on' : ''}" data-act="foodview" data-arg="grid" aria-label="Grille">${'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>'}</button>
      <button class="${grid ? '' : 'on'}" data-act="foodview" data-arg="list" aria-label="Liste">${'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/></svg>'}</button></div>`;
    const sorters = { recent: (a, b) => (b.last || 0) - (a.last || 0), az: (a, b) => a.name.localeCompare(b.name), prot: (a, b) => (b.prot * 4 / Math.max(b.kcal, 1)) - (a.prot * 4 / Math.max(a.kcal, 1)), kcal: (a, b) => a.kcal - b.kcal };
    let body = '', head;
    if (home) {
      head = '';
      const count = {}; for (const f of all) count[catOf(f)] = (count[catOf(f)] || 0) + 1;
      const cats = [['all', 'Tous les aliments', all.length], ...CATS.filter(([c]) => count[c]).map(([c, l]) => [c, l, count[c]])];
      const favs = all.filter(f => f.fav).length;
      if (favs) cats.splice(1, 0, ['fav', 'Favoris', favs]);
      const nr = Object.keys(S.homeRecipes || {}).length, recT = ['homerecipes', 'Mes recettes', nr];
      const icoOf = c => c === 'all' ? ['<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>', '#b9a6ff']
        : c === 'fav' ? ['<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" fill="currentColor" fill-opacity=".2"/>', '#ffd166']
        : [CAT_ICON[c], catColor(c)];
      const svg = (d, s) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
      body = !all.length ? `<div class="empty">Scanne ou ajoute un aliment : il apparaîtra ici.</div>`
        : grid ? `<div class="catgrid">${cats.map(([c, l, n]) => { const [d, col] = icoOf(c); return `<button class="cattile" data-act="foodcat" data-arg="${c}" style="--cc:${col}"><span class="ci">${svg(d, 26)}</span><span class="cl">${esc(l)}</span><span class="cn">${n} aliment${n > 1 ? 's' : ''}</span></button>`; }).join('')}<button class="cattile" data-act="homerecipes" style="--cc:#ff9ec4"><span class="ci">${ico('book', 24)}</span><span class="cl">${recT[1]}</span><span class="cn">${nr ? `${nr} recette${nr > 1 ? 's' : ''}` : 'à créer'}</span></button></div>`
        : `<div class="fgroup">${cats.map(([c, l, n]) => { const [d, col] = icoOf(c); return `<button class="frow" data-act="foodcat" data-arg="${c}"><span class="thumb ph" style="--ic:${col}">${svg(d, 22)}</span><span class="info"><span class="name">${esc(l)}</span><span class="sub">${n} aliment${n > 1 ? 's' : ''}</span></span><span class="side"><span class="k">›</span></span></button>`; }).join('')}<button class="frow" data-act="homerecipes"><span class="thumb ph" style="--ic:#ff9ec4">${ico('book', 22)}</span><span class="info"><span class="name">${recT[1]}</span><span class="sub">${nr ? `${nr} recette${nr > 1 ? 's' : ''}` : 'à créer'}</span></span><span class="side"><span class="k">›</span></span></button></div>`;
      body += `<button class="btn" data-act="stockmenu">${ico('scan', 18)}Enregistrer un produit sans le manger</button>`;
    } else {
      let list = qw.length ? all.filter(f => foodRel(f, qs) > 0) : all;
      if (!qw.length && foodCat === 'fav') list = list.filter(f => f.fav);
      else if (!qw.length && foodCat !== 'all') list = list.filter(f => catOf(f) === foodCat);
      const qCount = {}; for (const f of list) qCount[qOf(f)] = (qCount[qOf(f)] || 0) + 1;
      if (foodQual !== 'tous') list = list.filter(f => qOf(f) === foodQual);
      list = [...list].sort(qw.length && foodSort === 'recent' ? (a, b) => foodRel(b, qs) - foodRel(a, qs) || sorters.recent(a, b) : sorters[foodSort] || sorters.recent);
      const title = qw.length ? 'Recherche' : foodCat === 'all' ? 'Tous les aliments' : foodCat === 'fav' ? 'Favoris' : CAT_NAME[foodCat] || 'Aliments';
      head = `<div class="vhead"><div style="display:flex;align-items:center;gap:6px;min-width:0"><button class="iconbtn back" data-act="foodcat" data-arg="tous" aria-label="Retour aux catégories">‹</button><div style="min-width:0"><div class="title">${esc(title)}</div><div class="subtitle">${list.length} aliment${list.length > 1 ? 's' : ''}</div></div></div>${toggle}</div>`;
      body = `<div class="fsels">
          ${sel('foodsort', foodSort, [['recent', 'Récents'], ['az', 'A → Z'], ['prot', 'Protéines'], ['kcal', 'Moins de kcal']], 'Trier')}
          ${sel('foodqual', foodQual, [['tous', 'Qualité : toutes'], ...QLEVELS.filter(([c]) => qCount[c] || foodQual === c).map(([c, l]) => [c, `${l} (${qCount[c] || 0})`])], 'Qualité')}
        </div>
        ${list.length ? (qw.length && foodCat === 'tous' && !grid
            ? CATS.map(([c, l]) => [l, list.filter(f => catOf(f) === c)]).filter(([, fs]) => fs.length).map(([l, fs]) => `<div class="rayon">${l} · ${fs.length}</div>${foodsHtml(fs)}`).join('')
            : foodsHtml(list))
          : `<div class="empty">${qw.length ? 'Aucun aliment enregistré ne correspond.' : 'Aucun aliment ne correspond à ce filtre.'}</div>`}
        ${qw.length ? foodsMoreHtml(qs) : ''}`;
      if (fixed) body = `<p class="hint typo">Rien pour « ${esc(foodQuery.trim())} » : résultats pour <b>${esc(fixed.join(' '))}</b>.</p>` + body;
    }
    const had = document.activeElement?.id === 'foodSearch' ? document.activeElement.selectionStart : null;
    $('#view-foods').innerHTML = `${head}
      <label class="searchbox">${ico('search', 18)}<input id="foodSearch" type="search" placeholder="Chercher dans tous les aliments" value="${esc(foodQuery)}" autocomplete="off" aria-label="Rechercher un aliment"></label>
      ${home && all.length ? `<div class="fbar"><span class="rayon" style="margin:0">Catégories</span>${toggle}</div>` : ''}
      ${body}`;
    $('#view-foods').querySelectorAll('[data-fsel]').forEach(el => el.onchange = () => ACT[el.dataset.fsel](el.value));
    if (qw.length && !window.LB_CIQUAL) loadCiqual().then(() => { if (view === 'foods') renderFoods(); }).catch(() => {});
    const inp = $('#foodSearch');
    if (had != null) { inp.focus(); inp.setSelectionRange(had, had); }
    inp.oninput = () => { foodQuery = inp.value; foodExtraAll = false; const pos = inp.selectionStart; renderFoods(); const n = $('#foodSearch'); n.focus(); n.setSelectionRange(pos, pos); };
  }


  // « · 1 pot ≈ 63 kcal » : ce que représente une portion courante
  function portionLine(f) {
    if (f.base !== 'g' || !f.servingLbl || f.presetIdx != null) return '';
    const g = f.pieceW || f.serving; if (!g || !f.kcal) return '';
    return ` · <b class="pl">1 ${esc(f.servingLbl.replace(/^1 /, ''))} ≈ ${fmt(f.kcal * g / 100)} kcal</b>`.replace(/1 (\d)/, '$1');
  }
  let foodExtra = [], foodExtraAll = false;
  function foodsMoreHtml(words) {
    const seen = new Set(Object.keys(S.foods));
    const { all } = genericMatches(words, seen);
    const lb = cloud.search(words).filter(f => !seen.has(f.key));
    fillResults(lb);
    const pre = window.LB_CIQUAL ? presetMatches(words) : [];
    foodExtra = [...all.slice(0, 6), ...pre, ...lb, ...all.slice(6)];
    if (!cloud.indexReady) cloud.loadIndex().then(l => { if (l.length && view === 'foods') renderFoods(); }).catch(() => {});
    const LIM = 25, shown = foodExtraAll ? foodExtra : foodExtra.slice(0, LIM);
    const q = esc(words.join(' '));
    return `<div class="list"><div class="rayon">Pas encore enregistrés · ${foodExtra.length}${window.LB_CIQUAL ? '' : ' (chargement…)'}</div>
      ${shown.map((f, i) => { const a = analyze(f); return `<button class="item" data-act="gfood" data-arg="${i}">${thumb(f)}<div class="info"><div class="name">${esc(f.name)}</div><div class="sub">${f.presetIdx != null ? `Recette maison à ajuster · ${f.pieces > 1 ? `${f.pieces} ${f.pu} · ≈ ${fmt(f.kPiece)} kcal chacune` : `≈ ${fmt(f.kPiece)} kcal la portion`} · ` : f.viaCloud ? `lightBODY${f.brand ? ' · ' + esc(f.brand) : ''} · ` : f.src === 'ciqual' ? 'Ciqual · ' : f.src === 'commun' ? (f.est ? 'moyenne · ' : esc(f.brand) + ' · ') : 'aliment de base · '}${fmt(f.kcal)} kcal · ${fmt(f.prot, 1)} g prot. / ${per(f)}${portionLine(f)}</div></div>${a ? `<span class="qb ${a.verdict[0]}">${a.verdict[1]}</span>` : ''}</button>`; }).join('')}
      ${!foodExtraAll && foodExtra.length > LIM ? `<button class="btn sm" data-act="gfoodall">Voir les ${foodExtra.length - LIM} autres déclinaisons</button>` : ''}
      <button class="btn" data-act="gsearch" data-arg="${q}">${ico('search')}Chercher « ${q} » dans les produits du commerce</button></div>`;
  }


  // ---------- Recettes maison (cookies, gaufres…) : ingrédients → valeurs par pièce et pour 100 g ----------
  // Référence d'ingrédient : b:<aliment de base>, c:<code Ciqual>, ou la clé d'un aliment enregistré
  const HOME_PRESETS = [
    { name: 'Cookies aux pépites de chocolat', pieces: 16, cooked: 660, items: [['c:9440', 220], ['c:16400', 115], ['c:31017', 100], ['c:31016', 50], ['b:oeufs', 60], ['c:31005', 150], ['c:11046', 5], ['c:11017', 2]] },
    { name: 'Gaufres maison', pieces: 8, items: [['c:9440', 250], ['b:lait', 500], ['b:oeufs', 120], ['c:16400', 80], ['c:31016', 30], ['c:11046', 10], ['c:11017', 2]] },
    { name: 'Crêpes', pieces: 12, items: [['c:9440', 250], ['b:lait', 500], ['b:oeufs', 180], ['c:16400', 30], ['c:31016', 25], ['c:11017', 2]] },
    { name: 'Pancakes', pieces: 10, items: [['c:9440', 200], ['b:lait', 250], ['b:oeufs', 120], ['c:31016', 30], ['c:11046', 10], ['c:16400', 30]] },
    { name: 'Pancakes protéinés (avoine, banane, skyr)', pieces: 6, items: [['b:avoine', 80], ['b:oeufs', 120], ['b:banane', 120], ['b:skyr', 150], ['c:11046', 5]] },
    { name: 'Brownie', u: 'parts', pieces: 12, items: [['c:31005', 200], ['c:16400', 150], ['c:31016', 150], ['b:oeufs', 180], ['c:9440', 80]] },
    { name: 'Banana bread', u: 'tranches', pieces: 10, items: [['c:13005', 350], ['c:9440', 220], ['c:31017', 100], ['c:16400', 80], ['b:oeufs', 120], ['c:11046', 8]] },
    { name: 'Gâteau au yaourt', u: 'parts', pieces: 8, items: [['c:19546', 125], ['c:31016', 200], ['c:9440', 210], ['c:17001', 50], ['b:oeufs', 180], ['c:11046', 11]] },
    { name: 'Muffins aux myrtilles', pieces: 12, items: [['c:9440', 250], ['c:31016', 120], ['b:oeufs', 120], ['b:lait', 200], ['c:17001', 80], ['c:13028', 150], ['c:11046', 10]] },
    { name: 'Quiche au thon', u: 'parts', pieces: 6, kw: 'tarte salee', items: [['c:23414', 230], ['b:thon', 140], ['b:oeufs', 180], ['b:creme', 200], ['b:lait', 100], ['b:emmental', 60]] },
    { name: 'Gâteau au chocolat', u: 'parts', pieces: 8, kw: 'fondant moelleux', items: [['c:31005', 200], ['c:16400', 150], ['c:31016', 150], ['b:oeufs', 240], ['c:9440', 60]] },
    { name: 'Madeleines', pieces: 20, items: [['c:9440', 150], ['c:16400', 125], ['c:31016', 130], ['b:oeufs', 150], ['c:11046', 6]] },
    { name: 'Pain perdu', u: 'tranches', pieces: 4, kw: 'brioche', items: [['b:pain', 200], ['b:lait', 200], ['b:oeufs', 120], ['c:31016', 30], ['c:16400', 20]] },
    { name: 'Crumble aux pommes', u: 'portions', pieces: 6, kw: 'dessert', items: [['b:pomme', 800], ['c:9440', 150], ['c:16400', 100], ['c:31017', 100]] },
    { name: 'Riz au lait', u: 'portions', pieces: 6, kw: 'dessert', items: [['b:riz', 100], ['b:lait', 1000], ['c:31016', 80]] },
    { name: 'Porridge (avoine, lait, banane)', pieces: 1, kw: 'petit dejeuner flocons', items: [['b:avoine', 50], ['b:lait', 250], ['b:banane', 60]] },
    { name: 'Overnight oats protéinés', pieces: 1, kw: 'avoine skyr petit dejeuner', items: [['b:avoine', 50], ['b:skyr', 150], ['b:lait', 100], ['b:fruitsrouges', 80], ['b:miel', 10]] },
    { name: 'Omelette 3 œufs au fromage', pieces: 1, kw: 'oeufs', items: [['b:oeufs', 180], ['b:emmental', 20], ['b:huile', 5]] },
    { name: 'Pâtes bolognaise', u: 'portions', pieces: 4, kw: 'spaghetti boeuf hache', items: [['b:pates', 400], ['b:boeuf', 400], ['b:coulis', 400], ['b:oignon', 100], ['b:huile', 10]] },
    { name: 'Pizza margherita maison', u: 'parts', pieces: 8, kw: 'part', items: [['c:9440', 250], ['b:huile', 20], ['b:mozza', 125], ['b:coulis', 120], ['c:11017', 4]] }
  ];
  const presetRecipe = p => ({ id: uid(), name: p.name, pieces: p.pieces, cooked: p.cooked || '', items: p.items.map(([ref, g]) => { const f = ingFood(ref); return f ? ingItem(f, g) : null; }).filter(Boolean) });
  // Recettes du catalogue qui correspondent à une recherche (cookie, crêpe…) et que l'utilisateur n'a pas déjà enregistrées
  function presetMatches(words) {
    if (!words.length) return [];
    const mine = new Set(Object.values(S.homeRecipes || {}).map(r => norm(r.name)));
    const ws = words.filter(w => !/^(fait|maison|recettes?)$/.test(w)); if (!ws.length) return []; ws.alts = words.alts;
    return HOME_PRESETS.map((p, i) => ({ p, i, r: relevance(p.name + ' ' + (p.kw || ''), ws) }))
      .filter(x => x.r > 0 && !mine.has(norm(x.p.name))).sort((a, b) => b.r - a.r)
      .map(({ p, i }) => { const t = recipeTotals(presetRecipe(p)); return { key: 'preset:' + i, presetIdx: i, name: p.name, brand: 'Recette maison', base: 'g', kcal: Math.round(t.k100), prot: Math.round(t.p100 * 10) / 10, nut: t.n100, cat: (t.n100.sugar || 0) > 15 ? 'sucre' : 'plats', pieces: p.pieces, pu: p.u || 'pièces', kPiece: t.kcal / p.pieces }; });
  }
  function ingFood(ref) {
    if (!ref) return null;
    if (ref.startsWith('b:')) return ING[ref.slice(2)] ? (S.foods['base:' + ref.slice(2)] || baseFood(ref.slice(2))) : null;
    if (ref.startsWith('c:')) { const r = (window.LB_CIQUAL || []).find(x => String(x[0]) === ref.slice(2)); return r ? (S.foods['cq:' + r[0]] || ciqualFood(r)) : null; }
    return S.foods[ref] || null;
  }
  const ingItem = (f, g) => ({ ref: f.key.startsWith('base:') ? 'b:' + f.key.slice(5) : f.key.startsWith('cq:') ? 'c:' + f.key.slice(3) : f.key,
    name: f.name, g, k: f.base === 'g' ? f.kcal : null, p: f.base === 'g' ? f.prot || 0 : null, n: f.nut || {}, pw: f.pieceW || null, liquid: !!f.liquid });
  // Estimations quand l'utilisateur ne les donne pas : quantité typique d'un ingrédient, poids cuit, nombre de pièces
  const ING_DEFAULT_G = [[/chocolat|p[ée]pite/, 100], [/levure|bicarbonate/, 10], [/\bsel\b|poivre|[ée]pice|cannelle|vanill|muscade/, 2], [/cacao/, 25], [/miel|sirop/, 20], [/huile/, 15],
    [/beurre|margarine/, 100], [/sucre/, 80], [/farine|f[ée]cule|ma[ïi]zena/, 200], [/lait\b|boisson v[ée]g[ée]tale/, 250], [/cr[èe]me/, 200],
    [/fromage|emmental|gruy|parmesan|mozza|comt/, 60], [/p[âa]tes|riz|semoule|quinoa/, 250], [/flocons|avoine/, 60], [/yaourt|skyr|fromage blanc/, 125], [/whey|prot[ée]ine/, 30],
    [/oignon|[ée]chalote/, 100], [/ail\b/, 5], [/poulet|b(oe|œ)uf|dinde|viande|steak|hach|thon|saumon|poisson/, 300], [/fruit|pomme|banane|myrtille|fraise/, 150]];
  const ingDefault = f => { if (f.pieceW) return f.pieceW; const n = norm(f.name); for (const [re, g] of ING_DEFAULT_G) if (re.test(n)) return g; return 100; };
  // poids d'une pièce de pâte crue, pour deviner le nombre de pièces
  const PIECE_RAW = [[/cookie/, 45], [/madeleine/, 25], [/cr[êe]pe/, 70], [/pancake/, 60], [/gaufre/, 85], [/muffin|cupcake/, 85], [/brownie|g[âa]teau|cake|banana bread|quatre.quarts|fondant/, 90],
    [/quiche|tarte|pizza/, 120], [/biscuit|sabl[ée]/, 20], [/pain perdu/, 140], [/crumble|riz au lait|porridge|overnight|omelette|p[âa]tes|riz|plat|bolo|curry|gratin/, 350]];
  function recipeEstimates(r) {
    let raw = 0, gain = 0;
    for (const it of r.items) { const g = num(it.g) || 0; raw += g;
      const n = norm(it.name); if ((it.k || 0) > 300 && !/cuit|farine|galette|souffl|lait|creme|gateau|biscuit/.test(n)) { if (/p[âa]tes|spaghetti|macaroni|nouille/.test(n)) gain += g * 1.3; else if (/\briz\b/.test(n) && !/riz au lait/.test(norm(r.name || ''))) gain += g * 1.5; else if (/semoule|quinoa|boulgour/.test(n)) gain += g * 1.2; } }
    const name = norm(r.name || '');
    const loss = /cookie|biscuit|sabl|madeleine|brownie|g[âa]teau|cake|muffin|banana|quatre|fondant|pain|brioche|pizza|quiche|tarte|crumble/.test(name) ? 0.88
      : /gaufre/.test(name) ? 0.82 : /cr[êe]pe|pancake|omelette/.test(name) ? 0.87 : /riz au lait/.test(name) ? 0.75 : /bolo|sauce|curry|mijot|soupe/.test(name) ? 0.85 : 0.95;
    const cooked = raw ? Math.round(raw * loss + gain) : 0;
    const pr = PIECE_RAW.find(([re]) => re.test(name));
    const pieces = raw && pr ? Math.max(1, Math.round(raw / pr[1])) : null;
    return { cooked, pieces };
  }
  function recipeTotals(r) {
    let kcal = 0, prot = 0, raw = 0; const nut = { sugar: 0, fat: 0, sat: 0, fiber: 0, salt: 0 }, known = { sugar: true, fat: true, sat: true, fiber: true, salt: true };
    for (const it of r.items) {
      const g = num(it.g) || 0; raw += g;
      kcal += (it.k || 0) * g / 100; prot += (it.p || 0) * g / 100;
      for (const k in nut) { if (it.n?.[k] == null) known[k] = false; else nut[k] += it.n[k] * g / 100; }
    }
    const est = recipeEstimates(r);
    const weight = num(r.cooked) || est.cooked || raw, pieces = num(r.pieces) || est.pieces || 0;
    const per100 = weight ? 100 / weight : 0;
    const n100 = {}; for (const k in nut) if (known[k]) n100[k] = Math.round(nut[k] * per100 * 10) / 10;
    return { kcal, prot, raw, weight, pieces, est, cookedEst: !num(r.cooked) && !!est.cooked, piecesEst: !num(r.pieces) && !!est.pieces, k100: kcal * per100, p100: prot * per100, n100, pieceW: pieces ? weight / pieces : null };
  }
  function homeFood(r) {
    const t = recipeTotals(r);
    return { key: 'home:' + r.id, name: r.name, brand: 'Recette maison', base: 'g', kcal: Math.round(t.k100), prot: Math.round(t.p100 * 10) / 10, nut: t.n100,
      pieceW: t.pieceW ? Math.round(t.pieceW * 10) / 10 : null, pieceWSrc: 'perso', unit: t.pieceW ? 'piece' : 'g', cat: (t.n100.sugar || 0) > 15 ? 'sucre' : 'plats', home: true, recipeId: r.id };
  }
  function openHomeList() {
    const list = Object.values(S.homeRecipes || {}).sort((a, b) => (b.t || 0) - (a.t || 0));
    openSheet(`<h3>Recettes maison</h3><p class="soft">Liste les ingrédients une fois : l’appli calcule les calories par pièce et la recette devient un aliment comme les autres.</p>
      <div class="grid2"><button class="btn primary" data-hr="new">${ico('plus')}Nouvelle recette</button><button class="btn" data-hr="catalog">${ico('book', 18)}Catalogue</button></div>
      ${list.length ? `<div class="fgroup">${list.map(r => { const t = recipeTotals(r); return `<button class="frow" data-hr="edit:${r.id}">${thumb(homeFood(r))}<span class="info"><span class="name">${esc(r.name)}</span><span class="sub">${t.pieces ? `${fmt(t.kcal / t.pieces)} kcal · ${fmt(t.prot / t.pieces, 1)} g prot. / pièce` : `${fmt(t.k100)} kcal / 100 g`}</span></span><span class="side"><span class="k">${r.items.length} ingr.</span></span></button>`; }).join('')}</div>` : '<div class="empty">Aucune recette pour l’instant. Pars du catalogue (cookies, gaufres, crêpes…) et ajuste les quantités.</div>'}`);
    $('#sheetBody').onclick = e => { const b = e.target.closest('[data-hr]'); if (!b) return; const a = b.dataset.hr;
      if (a === 'new') openRecipeEditor({ id: uid(), name: '', items: [], pieces: '', cooked: '' }, true);
      else if (a === 'catalog') openHomeCatalog();
      else if (a.startsWith('edit:')) openRecipeEditor(JSON.parse(JSON.stringify(S.homeRecipes[a.slice(5)])), false); };
  }
  async function openHomeCatalog() {
    openSheet('<h3>Catalogue</h3><p class="soft">Chargement des ingrédients…</p>');
    try { await loadCiqual(); } catch {}
    const rows = HOME_PRESETS.map((p, i) => { const r = { items: p.items.map(([ref, g]) => { const f = ingFood(ref); return f ? ingItem(f, g) : null; }).filter(Boolean), pieces: p.pieces, cooked: p.cooked || '' }; const t = recipeTotals(r); return { p, i, t }; });
    openSheet(`<h3>Catalogue de recettes maison</h3><p class="soft">Des recettes classiques déjà remplies. Choisis-en une puis ajuste à ta recette : quantités, ingrédients, nombre de pièces.</p>
      <div class="fgroup">${rows.map(({ p, i, t }) => `<button class="frow" data-preset="${i}">${thumb({ name: p.name, cat: (t.n100.sugar || 0) > 15 ? 'sucre' : 'plats' })}<span class="info"><span class="name">${esc(p.name)}</span><span class="sub">${p.pieces} ${p.u || 'pièces'} · ≈ ${fmt(t.kcal / p.pieces)} kcal · ${fmt(t.prot / p.pieces, 1)} g prot. chacune</span></span><span class="side"><span class="k">›</span></span></button>`).join('')}</div>`);
    $('#sheetBody').onclick = e => { const b = e.target.closest('[data-preset]'); if (!b) return; openRecipeEditor(presetRecipe(HOME_PRESETS[+b.dataset.preset]), true); };
  }
  function openRecipeEditor(r, isNew) {
    let q = '';
    const drawItems = () => {
      $('#reItems').innerHTML = r.items.length ? r.items.map((it, i) => `<div class="reitem"><span class="info"><span class="name">${esc(it.name)}</span><span class="sub"><span class="ik">${it.k != null ? `${fmt((it.k || 0) * (num(it.g) || 0) / 100)} kcal` : 'valeurs par portion : non comptées'}</span>${it.pw ? ` · 1 pièce = ${fmt(it.pw)} g${it.cnt ? ` · <span class="ig">${fmt(num(it.g))} g</span>` : ''}` : ''}</span></span>
          <label class="reg"><input type="number" inputmode="decimal" step="any" min="0" value="${it.cnt && it.pw ? String(Math.round(num(it.g) / it.pw * 10) / 10) : it.g}" data-g="${i}" aria-label="Quantité de ${esc(it.name)}">${it.pw ? `<button type="button" class="regu" data-u="${i}" aria-label="Changer d’unité">${it.cnt ? 'pc' : it.liquid ? 'ml' : 'g'}</button>` : `<span>${it.liquid ? 'ml' : 'g'}</span>`}</label>
          <button type="button" class="iconbtn" data-rm="${i}" aria-label="Retirer ${esc(it.name)}">${ico('trash', 16)}</button></div>`).join('') : '<p class="hint">Ajoute les ingrédients ci-dessous.</p>';
    };
    const drawTotals = () => {
      const t0 = recipeTotals(r);
      $('#rePieces').placeholder = t0.est.pieces ? `≈ ${t0.est.pieces} (estimé)` : 'ex : 16';
      $('#reCooked').placeholder = t0.est.cooked ? `≈ ${fmt(t0.est.cooked)} (estimé)` : 'estimé';
      $('#reEstHint').textContent = t0.cookedEst || t0.piecesEst
        ? `Estimé d’après la recette${t0.piecesEst ? ` : ≈ ${t0.est.pieces} pièces` : ''}${t0.cookedEst ? `${t0.piecesEst ? ',' : ' :'} ≈ ${fmt(t0.est.cooked)} g une fois cuit (perte d’eau${t0.est.cooked > t0.raw ? ', pâtes/riz qui gonflent' : ' à la cuisson'})` : ''}. Entre tes vraies valeurs pour être exact.`
        : 'Une pièce = un cookie, une crêpe, une part… Le poids cuit (toute la fournée pesée) rend le calcul plus juste.';
      const t = t0, hf = homeFood(r), a = r.items.length && t.weight ? analyze(hf) : null;
      $('#reTotal').innerHTML = r.items.length ? `
        <div class="grid3"><div class="stat"><b>${t.pieces ? fmt(t.kcal / t.pieces) : fmt(t.k100)}</b><span>kcal ${t.pieces ? '/ pièce' : '/ 100 g'}${t.piecesEst ? ' ≈' : ''}</span></div>
          <div class="stat"><b class="green">${t.pieces ? fmt(t.prot / t.pieces, 1) : fmt(t.p100, 1)} g</b><span>prot. ${t.pieces ? '/ pièce' : '/ 100 g'}</span></div>
          <div class="stat"><b>${t.pieceW ? fmt(t.pieceW) + ' g' : fmt(t.weight) + ' g'}</b><span>${t.pieceW ? '1 pièce' : 'au total'}</span></div></div>
        <p class="hint">Toute la recette : ${fmt(t.kcal)} kcal · ${fmt(t.prot)} g prot. · ${fmt(t.k100)} kcal / 100 g${a ? ` · qualité <span class="qtxt ${a.verdict[0]}">${a.verdict[1]}</span>` : ''}</p>` : '';
    };
    const draw = () => { drawItems(); drawTotals(); };
    const drawSearch = () => {
      const w0 = qWords(q), box = $('#reRes'); let words = w0;
      if (!words.length) { box.innerHTML = ''; return; }
      const look = ws => { const known = Object.values(S.foods).filter(f => !f.home && f.base === 'g' && foodRel(f, ws) > 0).sort((a, b) => foodRel(b, ws) - foodRel(a, ws)), seen = new Set(known.map(f => f.key)); return { known, seen, ...genericMatches(ws, new Set(seen)) }; };
      let r0_ = look(words);
      if (!r0_.known.length && !r0_.bases.length && !r0_.cq.length) { const fx = fixTypos(words); if (fx) { words = fx; r0_ = look(words); } }
      const { known, seen, bases, cq } = r0_;
      // pour une recette on veut l'ingrédient brut : nom qui commence par le mot cherché, puis le plus court (« Beurre doux » avant « Beurre de cacahuète »)
      const plain = f => { const n = norm(f.name); return (n.startsWith(words[0]) ? 0 : 1000) + (/,|\bde (riz|cacahuete|soja|coco|mais|sarrasin|chataigne)/.test(n) ? 50 : 0) + n.length; };
      const pref = Object.entries({ farine: 'c:9440', beurre: 'c:16400', sucre: 'c:31016', cassonade: 'c:31017', levure: 'c:11046', sel: 'c:11017', chocolat: 'c:31005', pate: 'c:23414' })
        .filter(([w]) => w.startsWith(words[0]) || words[0].startsWith(w)).map(([, ref]) => ingFood(ref)).filter(f => f && !seen.has(f.key));
      const pk = new Set(pref.map(f => f.key));
      const res = [...pref, ...known.slice(0, 8), ...bases.filter(f => !pk.has(f.key)), ...cq.filter(f => !pk.has(f.key)).slice(0, 40).sort((a, b) => plain(a) - plain(b)).slice(0, 25)];
      box.innerHTML = res.length ? res.map((f, i) => `<button type="button" class="frow" data-add="${i}">${thumb(f)}<span class="info"><span class="name">${esc(f.name)}</span><span class="sub">${f.key.startsWith('cq:') ? 'Ciqual · ' : f.generic ? 'aliment de base · ' : 'mes aliments · '}${fmt(f.kcal)} kcal / 100 g</span></span><span class="side"><span class="k">${ico('plus', 16)}</span></span></button>`).join('')
        : `<p class="hint">${window.LB_CIQUAL ? 'Rien trouvé. Essaie un autre mot (ex : « farine », « beurre », « chocolat »).' : 'Chargement de la table d’aliments…'}</p>`;
      box._res = res;
    };
    openSheet(`<h3>${isNew ? 'Nouvelle recette' : 'Modifier la recette'}</h3>
      <label class="f">Nom<input id="reName" value="${esc(r.name)}" placeholder="ex : Cookies pépites chocolat" autocomplete="off"></label>
      <div class="sec" style="padding:4px 0 0"><h2 style="font-size:15px">Ingrédients</h2><span>quantités pour toute la recette</span></div>
      <div class="fgroup reitems" id="reItems"></div>
      <label class="searchbox">${ico('search', 18)}<input id="reSearch" type="search" placeholder="Ajouter un ingrédient (farine, beurre, œuf…)" autocomplete="off"></label>
      <div class="fgroup" id="reRes"></div>
      <div class="grid2 refields"><label class="f">Pièces / parts<input id="rePieces" type="number" inputmode="numeric" min="0" step="any" value="${r.pieces ?? ''}" placeholder="ex : 16"></label>
        <label class="f">Poids cuit (g)<input id="reCooked" type="number" inputmode="decimal" min="0" step="any" value="${r.cooked ?? ''}" placeholder="estimé"></label></div>
      <p class="hint" id="reEstHint"></p>
      <div id="reTotal"></div>
      <div class="sheetfoot">${isNew ? '' : `<button class="btn danger" type="button" id="reDel" aria-label="Supprimer la recette">${ico('trash')}</button>`}
        <button class="btn" type="button" id="reSave" style="flex:1">Enregistrer</button>
        <button class="btn primary" type="button" id="reEat" style="flex:1.3">Enregistrer et manger</button></div>`);
    $('#sheet').classList.add('tall');
    if (!window.LB_CIQUAL) loadCiqual().then(() => { if ($('#reRes')) drawSearch(); }).catch(() => {});
    draw();
    $('#reName').oninput = e => { r.name = e.target.value; };
    $('#rePieces').oninput = e => { r.pieces = e.target.value; drawTotals(); };
    $('#reCooked').oninput = e => { r.cooked = e.target.value; drawTotals(); };
    $('#reSearch').oninput = e => { q = e.target.value; drawSearch(); };
    $('#reItems').oninput = e => { const i = e.target.dataset.g; if (i == null) return; const it = r.items[+i];
      it.g = it.cnt && it.pw ? String(Math.round((num(e.target.value) || 0) * it.pw * 10) / 10) : e.target.value;
      const sub = e.target.closest('.reitem').querySelector('.sub');
      if (it.k != null) sub.querySelector('.ik').textContent = `${fmt((it.k || 0) * (num(it.g) || 0) / 100)} kcal`;
      const ig = sub.querySelector('.ig'); if (ig) ig.textContent = `${fmt(num(it.g))} g`;
      drawTotals(); };
    $('#reItems').onclick = e => { const u = e.target.closest('[data-u]'); if (u) { const it = r.items[+u.dataset.u]; it.cnt = !it.cnt; drawItems(); return; }
      const b = e.target.closest('[data-rm]'); if (!b) return; r.items.splice(+b.dataset.rm, 1); draw(); };
    $('#reRes').onclick = e => { const b = e.target.closest('[data-add]'); if (!b) return; const f = $('#reRes')._res[+b.dataset.add];
      r.items.push(Object.assign(ingItem(f, ingDefault(f)), f.pieceW ? { cnt: true } : {})); q = ''; $('#reSearch').value = ''; drawSearch(); draw(); toast(`${f.name} ajouté`); };
    const saveR = () => {
      r.name = $('#reName').value.trim();
      if (!r.name) { toast('Donne un nom à la recette'); $('#reName').focus(); return null; }
      if (!r.items.length) { toast('Ajoute au moins un ingrédient'); return null; }
      if (!r.items.some(it => num(it.g) > 0)) { toast('Mets une quantité à au moins un ingrédient'); return null; }
      r.items = r.items.filter(it => num(it.g) > 0); r.t = Date.now();
      (S.homeRecipes = S.homeRecipes || {})[r.id] = r;
      const hf = homeFood(r); S.foods[hf.key] = Object.assign(S.foods[hf.key] || {}, hf, { last: Date.now() });
      save(); render(); return S.foods[hf.key];
    };
    $('#reSave').onclick = () => { if (saveR()) { closeSheet(); toast('Recette enregistrée'); } };
    $('#reEat').onclick = () => { const f = saveR(); if (f) openFood(f); };
    $('#reDel')?.addEventListener('click', () => { delete S.homeRecipes[r.id]; delete S.foods['home:' + r.id]; save(); render(); closeSheet(); toastUndo('Recette supprimée'); });
  }

  // ---------- Photos d'évolution (face + côté), stockées dans IndexedDB : elles restent sur le téléphone ----------
  const PKINDS = { front: 'Face', side: 'Côté' };
  let pdbP = null;
  const pdb = () => pdbP || (pdbP = new Promise((res, rej) => {
    const r = indexedDB.open('lightbody-photos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('p');
    r.onsuccess = () => res(r.result); r.onerror = () => { pdbP = null; rej(r.error); };
  }));
  const ptx = async (mode, fn) => { const db = await pdb(); return new Promise((res, rej) => { const tx = db.transaction('p', mode); const r = fn(tx.objectStore('p')); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); }); };
  const purls = new Map();
  async function photoUrl(k) {
    if (purls.has(k)) return purls.get(k);
    const b = await ptx('readonly', st => st.get(k)).catch(() => null);
    const u = b ? URL.createObjectURL(b) : null; if (u) purls.set(k, u); return u;
  }
  async function photoSave(day, kind, blob) {
    await ptx('readwrite', st => st.put(blob, day + '|' + kind));
    const k = day + '|' + kind; if (purls.has(k)) { URL.revokeObjectURL(purls.get(k)); purls.delete(k); }
    S.photos[day] = Object.assign(S.photos[day] || {}, { [kind]: Date.now() }); save();
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  }
  async function photoDelete(day, kind) {
    await ptx('readwrite', st => st.delete(day + '|' + kind));
    const k = day + '|' + kind; if (purls.has(k)) { URL.revokeObjectURL(purls.get(k)); purls.delete(k); }
    if (S.photos[day]) { delete S.photos[day][kind]; if (!Object.keys(S.photos[day]).length) delete S.photos[day]; }
    save();
  }
  const photoDays = kind => Object.keys(S.photos || {}).filter(d => !kind || S.photos[d][kind]).sort();
  // Remplit les <img data-pk="jour|type"> après le rendu
  function hydratePhotos(root) {
    (root || document).querySelectorAll('img[data-pk]').forEach(async im => { const u = await photoUrl(im.dataset.pk); if (u) im.src = u; else im.closest('.pslot')?.classList.add('empty'); });
  }
  function canvasBlob(c) { return new Promise(r => c.toBlob(r, 'image/jpeg', .82)); }
  async function fileToPhoto(file) {
    const im = await loadImg(file), k = Math.min(1, 1100 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return canvasBlob(c);
  }
  const hhmm = t => t > 1 ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  function renderPhotos() {
    const today = todayKey(), tp = S.photos[today] || {}, days = photoDays();
    const slot = kind => `<button class="pslot ${tp[kind] ? '' : 'empty'}" data-act="pcap" data-arg="${kind}">
        ${tp[kind] ? `<img data-pk="${today}|${kind}" alt="">` : ''}<span>${tp[kind] ? `✓ ${PKINDS[kind]} · ${hhmm(tp[kind])}` : ico('cam', 16) + PKINDS[kind]}</span></button>`;
    const byMonth = {};
    [...days].reverse().forEach(d => { const x = parseKey(d), k = MONTHS[x.getMonth()] + ' ' + x.getFullYear(); (byMonth[k] = byMonth[k] || []).push(d); });
    const L0 = days.length ? latest(days[0]) : null, L1 = days.length ? latest(days[days.length - 1]) : null;
    const span = days.length >= 2 ? Math.round((parseKey(days[days.length - 1]) - parseKey(days[0])) / 864e5) : 0;
    const row = d => { const ph = S.photos[d], L = latest(d), m = S.measures.find(x => x.d === d);
      return `<button class="prow" data-act="pday" data-arg="${d}">
        <div class="pthumbs">${Object.keys(PKINDS).map(k => ph[k] ? `<img data-pk="${d}|${k}" alt="">` : '<i></i>').join('')}</div>
        <div class="info"><div class="name">${esc(dayLabel(d))}</div>
          <div class="sub">${Object.keys(PKINDS).filter(k => ph[k]).map(k => `${PKINDS[k]}${ph[k] > 1 ? ' ' + hhmm(ph[k]) : ''}`).join(' · ')}</div>
          ${m && m.w != null ? `<div class="sub">${fmt(m.w, 1)} kg${m.waist != null ? ` · taille ${fmt(m.waist, 1)} cm` : ''}</div>` : L.w != null ? `<div class="sub muted">≈ ${fmt(L.w, 1)} kg (dernière pesée)</div>` : ''}</div>
        <span class="chev">›</span></button>`; };
    $('#view-photos').innerHTML = `
      <div class="card">
        <div class="row"><h3>${tp.front && tp.side ? 'Photos de ce soir ✓' : 'Ce soir'}</h3><span class="muted">${esc(shortDate(today))}</span></div>
        <div class="grid2">${slot('front')}${slot('side')}</div>
        <p class="hint">Même endroit, même lumière, même tenue, vers la même heure. Ta dernière photo s’affiche en transparence pour te replacer pareil.</p>
      </div>
      ${days.length >= 2 ? `<div class="card"><div class="row"><h3>Avant / après</h3><span class="muted">${span} jours</span></div>
        <div class="grid2 pcomp">${[days[0], days[days.length - 1]].map(d => `<div class="pview"><img data-pk="${d}|${S.photos[d].front ? 'front' : 'side'}" alt=""><span class="soft">${esc(shortDate(d))}${latest(d).w != null ? ' · ' + fmt(latest(d).w, 1) + ' kg' : ''}</span></div>`).join('')}</div>
        ${L0?.w != null && L1?.w != null ? `<p class="soft" style="text-align:center">Poids ${sgn(L1.w - L0.w, 1)} kg${L0.waist != null && L1.waist != null ? ` · tour de taille ${sgn(L1.waist - L0.waist, 1)} cm` : ''}</p>` : ''}
        <button class="btn" data-act="pcompare">Comparer deux dates</button></div>` : ''}
      <div class="list">${days.length ? Object.entries(byMonth).map(([m, ds]) => `<div class="rayon">${m} · ${ds.length} jour${ds.length > 1 ? 's' : ''}</div>` + ds.map(row).join('')).join('')
        : '<div class="empty">Aucune photo pour l’instant. Prends la première ce soir : dans quelques semaines tu verras la différence.</div>'}</div>
      <p class="hint">Les photos restent uniquement sur ton téléphone.</p>`;
    hydratePhotos($('#view-photos'));
  }
  let pendingDel = null;
  const confirmDel = a => { if (pendingDel === a) { pendingDel = null; return true; } pendingDel = a; setTimeout(() => { if (pendingDel === a) pendingDel = null; }, 4000); toast('Touche encore pour supprimer'); return false; };
  const shortDate = d => { const x = parseKey(d); return x.getDate() + ' ' + ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'][x.getMonth()]; };
  let pcam = null;
  function stopPcam() { if (pcam) { clearInterval(pcam.tick); pcam.stream?.getTracks().forEach(t => t.stop()); pcam = null; } }
  async function openPhotoCam(kind, d) {
    d = d || todayKey();
    const prevDays = photoDays(kind).filter(x => x !== d), ghostK = prevDays.length ? prevDays[prevDays.length - 1] + '|' + kind : null;
    let facing = S.photoFacing || 'user', timer = S.photoTimer ?? 3, ghost = true;
    openSheet(`<h3>Photo ${PKINDS[kind].toLowerCase()} · ${d === todayKey() ? 'ce soir' : esc(shortDate(d))}</h3>
      <div class="seg" id="pKind">${Object.entries(PKINDS).map(([k, l]) => `<button type="button" data-k="${k}" class="${k === kind ? 'on' : ''}">${l}${(S.photos[d] || {})[k] ? ' ✓' : ''}</button>`).join('')}</div>
      <div class="pcam" id="pcamBox"><video id="pVideo" playsinline muted autoplay></video>${ghostK ? `<img id="pGhost" data-pk="${ghostK}" alt="">` : ''}<div class="pguide ${kind}"></div><div class="pcount" id="pCount"></div></div>
      <p class="hint" id="pMsg">${kind === 'front' ? 'De face, bras légèrement écartés, tout le corps dans le cadre.' : 'De profil, bras le long du corps ou croisés devant.'}${ghostK ? ' La silhouette transparente = ta dernière photo, aligne-toi dessus.' : ''}</p>
      <div class="grid3">
        <button class="btn sm" type="button" id="pFlip">${ico('flip', 16)}Caméra</button>
        <button class="btn sm" type="button" id="pTimer">${ico('clock', 16)}<span>${timer ? timer + ' s' : 'Sans'}</span></button>
        <button class="btn sm" type="button" id="pGhostBtn" ${ghostK ? '' : 'disabled'}>${ico('layers', 16)}Calque</button>
      </div>
      <button class="cta" type="button" id="pShoot">${ico('cam', 20)}Prendre la photo</button>
      <label class="btn ghost"><input type="file" accept="image/*" capture="${facing === 'user' ? 'user' : 'environment'}" id="pFile" hidden>Utiliser l’appareil photo du téléphone / une photo</label>`, stopPcam);
    $('#sheet').classList.add('tall');
    hydratePhotos($('#pcamBox'));
    const v = $('#pVideo');
    const start = async () => {
      stopPcam();
      if (!navigator.mediaDevices?.getUserMedia) { $('#pMsg').textContent = 'Caméra intégrée indisponible ici : utilise le bouton du dessous.'; return; }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 1706 } } });
        if (!$('#pVideo')) { stream.getTracks().forEach(t => t.stop()); return; }
        pcam = { stream }; v.srcObject = stream; v.classList.toggle('mirror', facing === 'user');
        $('#pGhost')?.classList.toggle('mirror', false);
      } catch { $('#pMsg').textContent = 'Accès caméra refusé : utilise le bouton du dessous, ou autorise la caméra dans Réglages → Safari.'; }
    };
    start();
    const finish = async blob => {
      if (!blob) return toast('Photo ratée, réessaie');
      try { await photoSave(d, kind, blob); } catch { return toast('⚠️ Impossible d’enregistrer la photo'); }
      const other = kind === 'front' ? 'side' : 'front';
      if (!(S.photos[d] || {})[other]) { toast(`${PKINDS[kind]} ✓ · maintenant ${PKINDS[other].toLowerCase()}`); openPhotoCam(other, d); }
      else { stopPcam(); closeSheet(); render(); toast('Photos du jour enregistrées'); }
    };
    const shoot = async () => {
      if (!pcam || !v.videoWidth) return toast('Caméra pas prête');
      const k = Math.min(1, 1100 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
      const g = c.getContext('2d'); if (facing === 'user') { g.translate(c.width, 0); g.scale(-1, 1); }
      g.drawImage(v, 0, 0, c.width, c.height); finish(await canvasBlob(c));
    };
    $('#pShoot').onclick = () => {
      if (!timer) return shoot();
      let n = timer; const el = $('#pCount'); el.textContent = n; $('#pShoot').disabled = true;
      const t = setInterval(() => { n--; if (!$('#pCount')) return clearInterval(t); if (n <= 0) { clearInterval(t); el.textContent = ''; $('#pShoot').disabled = false; shoot(); } else el.textContent = n; }, 1000);
      if (pcam) pcam.tick = t;
    };
    $('#pFlip').onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; S.photoFacing = facing; save(); start(); };
    $('#pTimer').onclick = () => { timer = { 0: 3, 3: 10, 10: 0 }[timer]; S.photoTimer = timer; save(); $('#pTimer span').textContent = timer ? timer + ' s' : 'Sans'; };
    $('#pGhostBtn').onclick = () => { ghost = !ghost; $('#pGhost')?.classList.toggle('off', !ghost); };
    $('#pKind').onclick = e => { const b = e.target.closest('[data-k]'); if (b && b.dataset.k !== kind) openPhotoCam(b.dataset.k, d); };
    $('#pFile').onchange = async e => { const f = e.target.files[0]; if (f) finish(await fileToPhoto(f).catch(() => null)); };
  }
  function openPhotoDay(d) {
    const tp = S.photos[d] || {}, L = latest(d);
    openSheet(`<h3>${esc(dayLabel(d))}</h3><p class="soft">${[L.w != null ? fmt(L.w, 1) + ' kg' : '', L.waist != null ? 'taille ' + fmt(L.waist, 1) + ' cm' : ''].filter(Boolean).join(' · ') || 'Pas de mesure'}</p>
      <div class="grid2">${Object.entries(PKINDS).map(([k, l]) => `<div class="pview">${tp[k] ? `<img data-pk="${d}|${k}" alt="${l}">` : '<div class="pslot empty"></div>'}<div class="row"><span class="soft">${l}${tp[k] > 1 ? ' · ' + hhmm(tp[k]) : ''}</span>
        <span><button class="btn sm ghost" data-act="pretake" data-arg="${d}|${k}">${tp[k] ? 'Refaire' : 'Prendre'}</button>${tp[k] ? ` <button class="btn sm danger" data-act="pdel" data-arg="${d}|${k}" aria-label="Supprimer">${ico('trash', 16)}</button>` : ''}</span></div></div>`).join('')}</div>`);
    hydratePhotos($('#sheetBody'));
  }
  function openCompare(kind, a, b) {
    const days = photoDays();
    kind = kind || 'front';
    const dk = photoDays(kind).length >= 2 ? photoDays(kind) : days;
    a = a || dk[0]; b = b || dk[dk.length - 1];
    const info = d => { const L = latest(d); return [L.w != null ? fmt(L.w, 1) + ' kg' : '', L.waist != null ? fmt(L.waist, 1) + ' cm' : ''].filter(Boolean).join(' · '); };
    const la = latest(a), lb = latest(b), dW = la.w != null && lb.w != null ? lb.w - la.w : null, dT = la.waist != null && lb.waist != null ? lb.waist - la.waist : null;
    const nDays = Math.round((parseKey(b) - parseKey(a)) / 864e5);
    const sel = (id, cur) => `<select id="${id}">${days.map(d => `<option value="${d}" ${d === cur ? 'selected' : ''}>${esc(shortDate(d))} ${parseKey(d).getFullYear()}</option>`).join('')}</select>`;
    openSheet(`<h3>Avant / après</h3>
      <div class="seg" id="cKind">${Object.entries(PKINDS).map(([k, l]) => `<button type="button" data-k="${k}" class="${k === kind ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="grid2"><label class="f">Avant${sel('cA', a)}</label><label class="f">Après${sel('cB', b)}</label></div>
      <div class="grid2 pcomp">${[a, b].map(d => `<div class="pview">${(S.photos[d] || {})[kind] ? `<img data-pk="${d}|${kind}" alt="">` : '<div class="pslot empty"><span>Pas de photo</span></div>'}<span class="soft">${info(d)}</span></div>`).join('')}</div>
      <p class="soft">${nDays} jour${nDays > 1 ? 's' : ''} d’écart${dW != null ? ` · poids ${sgn(dW, 1)} kg` : ''}${dT != null ? ` · tour de taille ${sgn(dT, 1)} cm` : ''}</p>`);
    $('#sheet').classList.add('tall');
    hydratePhotos($('#sheetBody'));
    $('#cKind').onclick = e => { const x = e.target.closest('[data-k]'); if (x) openCompare(x.dataset.k, $('#cA').value, $('#cB').value); };
    $('#cA').onchange = $('#cB').onchange = () => openCompare(kind, $('#cA').value, $('#cB').value);
  }

  let progTab = 'w';
  function renderProgress(C) {
    const p = S.profile, G = C.goal;
    const ringPct = G === 'masse' ? (C.w && C.targetW ? clamp(C.w / C.targetW, 0, 1) : 0) : G === 'maintien' ? (C.w ? 1 : 0) : C.bf != null && p.targetBf ? clamp((p.targetBf / C.bf), 0, 1) : 0;
    const circ = 2 * Math.PI * 42, tabs = [['w', 'Poids'], ['waist', 'Taille'], ...(C.goal === 'seche' || C.bf != null ? [['bf', '% de gras']] : [])], tab = tabs.some(x => x[0] === progTab) ? progTab : 'w';
    $('#view-progress').innerHTML = `
      <div class="card hero">
        <div class="ringbox">
          <div class="ring"><svg viewBox="0 0 100 100" role="img" aria-label="${C.bf != null ? fmt(C.bf, 1) + ' % de gras' : 'pas encore estimé'}"><circle class="t" cx="50" cy="50" r="42"/><circle class="b" cx="50" cy="50" r="42" stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - ringPct)}"/></svg>
            <div><strong>${C.bf != null ? fmt(C.bf, 1) : '–'}</strong><span>% de gras</span></div></div>
          <div style="display:flex;flex-direction:column;gap:4px">
            <span class="soft">${GOALS[G]}${G === 'seche' ? ` · objectif ${fmt(p.targetBf)} %` : G === 'masse' && C.targetW ? ` · objectif ${fmt(C.targetW, 1)} kg` : ''}</span>
            ${G === 'masse' ? (!C.w ? '<span class="soft">Ajoute ton poids ci-dessous.</span>'
              : C.toGain > 0 ? `<b class="sora" style="font-size:22px;line-height:1.15">+${fmt(C.toGain, 1)} kg à prendre</b><span class="muted">${C.weeks ? `≈ ${fmt(Math.ceil(C.weeks))} semaines au rythme choisi` : ''}</span>`
              : `<b class="sora green" style="font-size:20px">Objectif atteint 🎉</b><span class="muted">Monte ton poids visé dans le profil, ou passe en maintien.</span>`)
            : G === 'maintien' ? `<b class="sora" style="font-size:20px;line-height:1.15">Garde ton poids</b><span class="muted">À ±1 kg près, en gardant ou gagnant du muscle.</span>`
            : C.bf == null ? `<span class="soft">${!p.height ? 'Renseigne ta taille dans le profil, puis ' : ''}ajoute poids, tour de taille et tour de cou${p.sex === 'f' ? ' (+ hanches)' : ''}.</span>`
              : C.toLose == null ? '<span class="soft">Choisis le % de gras que tu vises dans ton profil pour voir le chemin restant.</span>'
              : C.toLose > 0 ? `<b class="sora" style="font-size:22px;line-height:1.15">−${fmt(C.toLose, 1)} kg de gras</b><span class="muted">${C.weeks ? `≈ ${fmt(Math.ceil(C.weeks))} semaines au rythme choisi` : ''}</span>`
              : `<b class="sora green" style="font-size:20px">Objectif atteint 🎉</b><span class="muted">Baisse ton % visé dans le profil pour continuer.</span>`}
          </div>
        </div>
        <div class="grid3">
          <div class="stat"><b>${C.w ? fmt(C.w, 1) : '–'}</b><span>kg actuel</span></div>
          <div class="stat"><b>${latest().waist != null ? (lastMeasure()?.waistEst ? '≈' : '') + fmt(latest().waist, 1) : '–'}</b><span>cm taille${lastMeasure()?.waistEst ? ' (estimé)' : ''}</span></div>
          <div class="stat"><b class="green">${C.targetW ? fmt(C.targetW, 1) : '–'}</b><span>kg cible</span></div>
        </div>
      </div>
      ${measureDue() ? '' : `<button class="btn" data-act="measure" data-arg="${todayKey()}">${ico('clock', 18)}Prochaine mesure dans ${daysBetween(todayKey(), nextMeasureDay())} jour${daysBetween(todayKey(), nextMeasureDay()) > 1 ? 's' : ''}</button>`}
      ${estimateHtml(C)}
      ${(() => { const L = insights(C).filter(x => !/mesure|force/i.test(x[1])), x = L.find(y => y[0] === 'bad' || y[0] === 'warn') || L[0]; return x ? `<div class="advice a-${x[0]}"><span class="ico">${ico({ good: 'check', warn: 'warn', bad: 'warn', info: 'bulb' }[x[0]], 20)}</span><div><b>${x[1]}</b><p>${x[2]}</p></div></div>` : ''; })()}
      <div class="card"><div class="seg progseg" role="tablist" aria-label="Courbe">${tabs.map(([v, l]) => `<button type="button" class="${tab === v ? 'on' : ''}" data-act="progtab" data-arg="${v}">${l}</button>`).join('')}</div><div class="chart" id="progChart"></div></div>
      ${bilansHtml()}
      ${S.measures.length ? `<details class="shopset"><summary><span class="info"><b>Toutes mes mesures</b></span><span class="muted">${S.measures.length}</span><i class="chev">›</i></summary><ul class="list mlist">${[...S.measures].sort((a, b) => b.d.localeCompare(a.d)).slice(0, 30).map(x => `
        <li><button class="item" data-act="measure" data-arg="${x.d}"><div class="info"><div class="name cap1">${esc(shortDay(x.d))}</div>
          <div class="sub">${[x.bf != null ? `${fmt(x.bf, 1)} % de gras` : '', x.waist != null ? `taille ${x.waistEst ? '≈ ' : ''}${fmt(x.waist, 1)} cm` : '', x.neck != null ? `cou ${fmt(x.neck, 1)} cm` : '', x.hip != null ? `hanches ${fmt(x.hip, 1)} cm` : ''].filter(Boolean).join(' · ') || '—'}</div></div>
          <span class="val">${x.w != null ? fmt(x.w, 1) + ' kg' : ''}</span></button></li>`).join('')}</ul></details>` : ''}`;
    const E = estimate(C);
    if (tab === 'waist') drawChart($('#progChart'), S.measures.filter(x => x.waist != null).map(x => ({ d: x.d, v: x.waist })), 'cm', false);
    else if (tab === 'bf') drawChart($('#progChart'), sortedM().map(x => ({ d: x.d, v: bfAt(x.d) })).filter(x => x.v != null), '%', false, E && E.n && E.bf != null ? [{ d: E.L.d, v: E.bf0 }, { d: todayKey(), v: E.bf }] : null);
    else drawChart($('#progChart'), S.measures.filter(x => x.w != null).map(x => ({ d: x.d, v: x.w })), 'kg', false, E && E.n ? [{ d: E.L.d, v: E.L.w }, { d: todayKey(), v: E.w }] : null);
  }

  function renderProfile(C) {
    const p = profDraft || S.profile;
    if (profDraft) C = compute(profDraft);
    const profOk = !!(p.age && p.height && (p._w ?? latest().w));
    const segBtns = (act, cur, opts) => opts.map(([v, l, s]) => `<button type="button" class="${String(cur) === String(v) ? 'on' : ''}" data-act="${act}" data-arg="${v}">${l}${s ? `<small>${s}</small>` : ''}</button>`).join('');
    const looks = `<div class="card"><h3>Apparence</h3>
        <div class="seg modes" role="group" aria-label="Mode d’affichage">${[['night', 'Nuit', 'moon'], ['day', 'Jour', 'sun'], ['auto', 'Auto', 'phone']].map(([m, l, i]) => `<button type="button" class="${(S.mode || 'night') === m ? 'on' : ''}" data-act="thememode" data-arg="${m}" aria-pressed="${(S.mode || 'night') === m}">${ico(i, 17)}${l}</button>`).join('')}</div>
        ${S.mode === 'auto' ? '<p class="hint">Auto suit le réglage clair ou sombre de ton téléphone.</p>' : ''}
        <div class="themes" role="group" aria-label="Couleur de l’appli">${THEMES.map(([id, l]) => `<button type="button" class="${(S.theme || 'violet') === id ? 'on' : ''}" data-act="theme" data-arg="${id}" aria-pressed="${(S.theme || 'violet') === id}"><span class="tprev" data-theme="${id}" data-mode="${modeNow()}" aria-hidden="true"><i class="a"></i><span class="b"><i></i></span><span class="c"><i class="on"></i><i></i><i class="plus"></i><i></i><i></i></span></span>${l}</button>`).join('')}</div></div>`;
    // Onglets : profil à remplir = directement « Infos »
    if (!profTab || (!profOk && profTab === 'bilan')) profTab = profOk ? 'bilan' : 'infos'; if (profDraft) profTab = 'infos';
    const T = [['bilan', 'Bilan'], ['infos', 'Infos'], ['theme', 'Thème'], ['appli', 'Appli']], pan = {
      bilan: () => `<div class="card hero">
        ${C.kcalAuto ? `<div class="grid2">
          <div><div class="sora acc" style="font-size:30px;font-weight:800">${fmt(C.kcal)}</div><div class="soft">kcal / jour${S.override.kcal ? ' (manuel)' : ''}</div></div>
          <div><div class="sora green" style="font-size:30px;font-weight:800">${fmt(C.prot)} g</div><div class="soft">protéines / jour${S.override.prot ? ' (manuel)' : ''}</div>${C.Pmin < C.P ? `<div class="muted">${fmt(C.Pmin)} g minimum</div>` : ''}</div>
          <div><b style="font-size:17px">${fmt(C.tdee)}</b><div class="soft">maintenance estimée</div></div>
          <div><b style="font-size:17px">${C.deficit > 0 ? '−' + fmt(C.deficit) : C.deficit < 0 ? '+' + fmt(-C.deficit) : '0'}</b><div class="soft">${C.deficit > 0 ? 'déficit' : C.deficit < 0 ? 'surplus' : 'écart'} / jour</div></div></div>
          ${C.goal === 'seche' && !C.lbm ? '<p class="warnline">En sèche, ton % de gras sert à calculer tes calories et tes protéines. Ajoute tour de taille et tour de cou dans Progrès › Mesures : en attendant, c’est une estimation selon ton poids.</p>' : ''}
          <details class="how"><summary>Comment c’est calculé ?</summary><p class="hint">${C.lbm ? 'Calories calculées avec ta masse maigre (% de gras). ' : C.goal !== 'seche' ? 'Calories calculées avec poids, taille et âge (ajoute ton % de gras pour affiner). ' : ''}${p.protLevel === 'modere' ? `Protéines : 1,6 g par kg de poids (modéré), assez pour la plupart des gens qui font de la muscu.${C.goal === 'maintien' ? ' Calories = ta maintenance.' : ''}` : C.goal === 'masse' ? `Protéines : ${C.lbm ? '2,2 g par kg de masse maigre' : '1,8 g par kg'}, pour construire du muscle. Surplus modéré pour limiter le gras.` : C.goal === 'maintien' ? `Protéines : ${C.lbm ? '2 g par kg de masse maigre' : '1,8 g par kg'}. Calories = ta maintenance.` : `Protéines : ${C.lbm ? '2,2 g par kg de masse maigre' : '1,8 g par kg (ajoute tes mensurations pour affiner)'}, pour garder tes muscles pendant la sèche.`}</p></details>`
        : '<p class="soft">Remplis âge, taille et poids juste en dessous pour voir ton bilan et calculer tes cibles.</p>'}
      </div>
      ${bilanHtml(C, p)}`,
      infos: () => `<form class="card" id="profileForm">
        <div class="f"><span class="soft">Sexe</span><div class="seg">${segBtns('psex', p.sex, [['m', 'Homme'], ['f', 'Femme']])}</div></div>
        <div class="grid3">
          <label class="f">Âge<input id="pAge" type="number" step="any" inputmode="numeric" value="${p.age ?? ''}"></label>
          <label class="f">Taille (cm)<input id="pHeight" type="number" step="any" inputmode="numeric" value="${p.height ?? ''}"></label>
          <label class="f">Poids (kg)<input id="pWeight" type="number" inputmode="decimal" step="any" value="${p._w ?? latest().w ?? ''}" ${S.measures.length ? 'readonly title="Se met à jour avec ta mesure de la semaine"' : ''}></label>
        </div>
        <div class="f"><span class="soft">Ton objectif</span><div class="seg">${segBtns('pgoal', p.goal || 'seche', [['seche', 'Sèche', 'perdre du gras'], ['maintien', 'Maintien', 'garder'], ['masse', 'Prise de masse', 'muscle']])}</div></div>
        <div class="grid2">
          ${(p.goal || 'seche') === 'masse' ? `<label class="f">Poids visé (kg)<input id="pTargetW" type="number" inputmode="decimal" step="any" value="${p.targetW ?? ''}" placeholder="${C.w && p.height ? fmt(Math.max(C.w + 3, 22 * (p.height / 100) ** 2), 0) : 'auto'}"></label>`
            : (p.goal || 'seche') === 'seche' ? `<label class="f">% de gras visé<input id="pTargetBf" type="number" step="any" inputmode="numeric" value="${p.targetBf ?? ''}"></label>` : ''}
        </div>
        ${(p.goal || 'seche') !== 'seche' ? '<p class="hint">Pas besoin du % de gras pour ton objectif : poids, taille, âge et activité suffisent. Les mensurations (Progrès) restent utiles pour surveiller le gras.</p>' : '<p class="hint">En sèche, ajoute tour de taille et tour de cou dans Progrès › Mesures : le % de gras affine tes protéines et ton poids cible.</p>'}
        <div class="f"><span class="soft">Activité</span><div class="seg">${segBtns('pact', p.activity, [[1.2, 'Sédent.'], [1.375, 'Léger'], [1.55, 'Modéré'], [1.725, 'Élevé']])}</div></div>
        ${(p.goal || 'seche') === 'seche' ? `<div class="f"><span class="soft">Rythme de perte</span><div class="seg">${segBtns('prate', p.weeksGoal ? '' : p.rate, [[0.0025, 'Doux', '−0,25 %/sem'], [0.005, 'Normal', '−0,5 %/sem'], [0.0075, 'Rapide', '−0,75 %/sem']])}</div></div>
          <label class="f">Ou en un nombre de semaines<input id="pWeeks" type="number" step="any" inputmode="numeric" min="2" max="52" placeholder="ex : 8" value="${p.weeksGoal || ''}"></label>
          ${p.weeksGoal && C.lbm && p.targetBf ? `<p class="hint" style="margin:-6px 0 0">${(() => { const r = effRate(p, C.w, C.lbm), raw = C.w && C.targetW ? 1 - Math.pow(C.targetW / C.w, 1 / p.weeksGoal) : r; return raw > 0.01 ? `⚠️ Trop rapide pour ${p.weeksGoal} semaines : rythme limité à −1 %/sem, il faudra plutôt ~${fmt(Math.ceil(Math.log(C.targetW / C.w) / Math.log(0.99)))} semaines.` : `Rythme calculé : −${fmt(r * 100, 2)} % du poids par semaine (≈ −${fmt(C.w * r, 2)} kg/sem).`; })()}</p>` : p.weeksGoal ? '<p class="hint" style="margin:-6px 0 0">Il faut ton % de gras (mesure de départ) et un % visé pour calculer le rythme.</p>' : ''}`
          : (p.goal || 'seche') === 'masse' ? `<div class="f"><span class="soft">Rythme de prise</span><div class="seg">${segBtns('pgrate', p.gainRate || 0.0025, [[0.0025, 'Lent', '+0,25 %/sem · peu de gras'], [0.005, 'Normal', '+0,5 %/sem']])}</div></div>` : ''}
        <div class="f"><span class="soft">Protéines</span><div class="seg">${segBtns('pprot', p.protLevel || 'standard', [['standard', 'Standard', C.lbm ? '2,2 g/kg maigre' : '1,8 g/kg'], ['modere', 'Modéré', '1,6 g/kg de poids']])}</div></div>
        <div class="grid2"><button class="btn ghost" type="button" data-act="discard">Annuler</button><button class="btn primary" type="submit">Enregistrer</button></div>
      </form>
      <details class="shopset" ${S.override.kcal || S.override.prot ? 'open' : ''}><summary><span class="info"><b>Objectifs manuels</b><span class="sub">${S.override.kcal || S.override.prot ? `fixés : ${[S.override.kcal ? fmt(S.override.kcal) + ' kcal' : '', S.override.prot ? fmt(S.override.prot) + ' g' : ''].filter(Boolean).join(' · ')}` : 'calcul automatique'}</span></span><span class="l">Modifier</span></summary>
      <form class="card" id="overrideForm">
        <div class="grid2">
          <label class="f">Calories / jour<input id="oKcal" type="number" step="any" inputmode="numeric" placeholder="auto" value="${S.override.kcal ?? ''}"></label>
          <label class="f">Protéines (g)<input id="oProt" type="number" step="any" inputmode="numeric" placeholder="auto" value="${S.override.prot ?? ''}"></label>
        </div>
        <div class="grid2"><button class="btn ghost" type="button" data-act="discard">Annuler</button><button class="btn" type="submit">Appliquer</button></div>
        <p class="hint">Laisse vide pour le calcul automatique.</p>
      </form></details>`,
      theme: () => looks,
      appli: () => `${APP ? `<button class="report bellc" data-act="notif"><span class="fi">${ico('bell', 24)}</span><span class="rx"><b>Rappels</b><span>${S.notif?.on ? `${NOTIFS.filter(x => S.notif[x[0]]).length} activés` : 'coupés'}</span></span><i class="chev">›</i></button>` : ''}
      ${ANDROID_WEB ? `<button class="report applic" data-act="appli"><span class="fi">${ico('phone', 24)}</span><span class="rx"><b>Installer l’appli Android</b><span>Rappels, réveil et pas automatiques</span></span><i class="chev">›</i></button>` : ''}
      <button class="report sharec" data-act="shareapp"><span class="fi">${ico('share', 24)}</span><span class="rx"><b>Partager l’appli</b><span>Un lien pour Android et iPhone</span></span><i class="chev">›</i></button>
      <button class="report" data-act="photos"><span class="fi">${ico('image', 24)}</span><span class="rx"><b>Photos des aliments</b><span>Vérifier et chercher celles qui manquent</span></span><i class="chev">›</i></button>
      <button class="report majc" data-act="checkmaj"><span class="fi">${ico('down', 24)}</span><span class="rx"><b>Rechercher une mise à jour</b><span>Tu as la version ${APP_VERSION}</span></span><i class="chev">›</i></button>
      <div class="card sharecard"><label class="toggle"><input type="checkbox" id="shareToggle" ${S.share !== false ? 'checked' : ''}><span><b>Partager avec la communauté lightBODY</b><br><span class="muted">Les produits à code-barres que tu complètes (valeurs, portions, photo) et leurs prix vont dans la base commune. Jamais ton journal, ton poids ni tes photos de corps.</span></span></label></div>
      <details class="shopset"><summary><span class="info"><b>Sauvegarde</b><span class="sub">sur ce téléphone</span></span><span class="l">Ouvrir</span></summary>
      <div class="card">
        <p class="hint">Exporte de temps en temps : ce fichier te rend tout si tu changes de téléphone ou d’appli.</p>
        <div class="grid2"><button class="btn" data-act="export">Exporter</button><label class="btn">Importer<input type="file" accept="application/json,.json" id="importFile" hidden></label></div>
      </div></details>` };
    const avant = $('#view-profile .proftabs')?.dataset.t;
    $('#view-profile').innerHTML = `<div class="subnav proftabs" role="tablist" aria-label="Profil" data-t="${profTab}">${T.map(([k, l]) => `<button type="button" role="tab" data-act="proftab" data-arg="${k}" class="${k === profTab ? 'on' : ''}" aria-selected="${k === profTab}">${l}</button>`).join('')}<i class="subline" aria-hidden="true"></i></div>
      ${APP && !profOk && !S.measures.length ? `<button class="report applic" data-act="importvite"><span class="fi">${ico('down', 24)}</span><span class="rx"><b>Tu utilisais déjà lightBODY ?</b><span>Importe ta sauvegarde</span></span><i class="chev">›</i></button>` : ''}
      <div class="profpan" role="tabpanel">${pan[profTab]()}</div>`;
    profLigne(avant);
  }
  let profTab = null;
  // Trait sous l'onglet ouvert : il glisse depuis l'ancien
  function profLigne(avant) {
    const el = $('#view-profile .proftabs'), ln = el?.querySelector('.subline'), b = el?.querySelector('button.on'); if (!b) return;
    const set = x => { ln.style.transform = `translateX(${x.offsetLeft}px)`; ln.style.width = x.offsetWidth + 'px'; }, a = avant && avant !== profTab && !RM() && el.querySelector(`[data-arg="${avant}"]`);
    if (a) { ln.style.transition = 'none'; set(a); void ln.offsetWidth; ln.style.transition = ''; } else { ln.style.transition = 'none'; requestAnimationFrame(() => { ln.style.transition = ''; }); } set(b);
  }
  document.fonts?.ready.then(() => { if (view === 'profile') profLigne(); });

  // ---------- Graphiques ----------
  const charts = new Map();
  function drawChart(el, pts, unit, smooth, est) { if (!el) return; for (const k of [...charts.keys()]) if (!k.isConnected) { ro.unobserve(k); charts.delete(k); } charts.set(el, { pts, unit, smooth, est, fresh: !RM() }); ro.observe(el); paintChart(el); }
  function paintChart(el) {
    const c = charts.get(el); if (!c || !el.isConnected) return;
    const { unit, smooth } = c, est = c.est && c.est[1].d > c.est[0].d ? c.est : null;
    const pts = [...c.pts].sort((a, b) => a.d.localeCompare(b.d));
    if (pts.length < 2 && !(pts.length && est)) { el.innerHTML = `<div class="nodata">${pts.length ? 'Encore une mesure pour voir la courbe' : 'Aucune mesure pour l’instant'}</div>`; return; }
    const W = el.clientWidth || 300, H = el.clientHeight || 150, padL = 36, padR = 8, padT = 10, padB = 22;
    const t = pts.map(p => parseKey(p.d).getTime()), te = est ? est.map(p => parseKey(p.d).getTime()) : [];
    const avg = pts.map((p, i) => { const w = pts.filter((q, j) => t[j] <= t[i] && t[j] > t[i] - 7 * 864e5); return w.reduce((s, q) => s + q.v, 0) / w.length; });
    const vs = pts.map(p => p.v), all = [...vs, ...(est ? est.map(p => p.v) : [])];
    let lo = Math.min(...all), hi = Math.max(...all);
    if (hi - lo < 2) { const mid = (hi + lo) / 2; lo = mid - 1; hi = mid + 1; }
    const span = hi - lo; lo -= span * .1; hi += span * .1;
    const tEnd = Math.max(t[t.length - 1], ...te), t0 = t[0], t1 = tEnd === t0 ? t0 + 1 : tEnd;
    const X = x => padL + (x - t0) / (t1 - t0) * (W - padL - padR), Y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    const main = smooth ? avg : vs;
    const line = main.map((v, i) => `${i ? 'L' : 'M'}${X(t[i]).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const dl = d => parseKey(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    const id = 'g' + Math.random().toString(36).slice(2, 7), fr = c.fresh; c.fresh = false;
    const ticks = [lo + (hi - lo) * .15, (lo + hi) / 2, hi - (hi - lo) * .15];
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="color:var(--accent)"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".3"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
      ${ticks.map(v => `<line x1="${padL}" x2="${W - padR}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--pill)" style="stroke:var(--pill)" stroke-dasharray="3 4"/><text x="${padL - 6}" y="${Y(v) + 4}" fill="currentColor" style="color:var(--muted)" font-size="11" text-anchor="end">${fmt(v, hi - lo < 6 ? 1 : 0)}</text>`).join('')}
      <path d="${line}L${X(t[t.length - 1])},${H - padB}L${X(t[0])},${H - padB}Z" fill="url(#${id})"/>
      ${smooth ? vs.map((v, i) => `<circle cx="${X(t[i])}" cy="${Y(v)}" r="2.5" fill="currentColor" style="color:var(--muted)" opacity=".6"/>`).join('') : ''}
      <path class="${fr ? 'cdraw' : ''}" pathLength="1" d="${line}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.length > 1 ? vs.map((v, i) => `<circle class="${fr ? 'cdot' : ''}" style="animation-delay:${(.3 + i / Math.max(1, vs.length - 1) * .9).toFixed(2)}s" cx="${X(t[i])}" cy="${Y(v)}" r="3.5" fill="currentColor"/>`).join('') : ''}
      ${est ? `<path class="${fr ? 'cest' : ''}" d="M${X(te[0]).toFixed(1)},${Y(est[0].v).toFixed(1)}L${X(te[1]).toFixed(1)},${Y(est[1].v).toFixed(1)}" style="stroke:var(--green)" stroke-width="2" stroke-dasharray="5 5" fill="none"/><circle class="${fr ? 'cdot' : ''}" style="animation-delay:1.6s;stroke:var(--green)" cx="${X(te[1])}" cy="${Y(est[1].v)}" r="4" fill="none" stroke-width="2"/>` : ''}
      <circle cx="${X(t[t.length - 1])}" cy="${Y(main[main.length - 1])}" r="4.5" fill="currentColor" style="stroke:var(--card)" stroke-width="2"/>
      <text x="${padL}" y="${H - 4}" fill="currentColor" style="color:var(--muted)" font-size="11">${dl(pts[0].d)}</text>
      <text x="${W - padR}" y="${H - 4}" fill="currentColor" style="color:var(--muted)" font-size="11" text-anchor="end">${est ? `estimé auj. ${fmt(est[1].v, 1)} ${unit}` : `${dl(pts[pts.length - 1].d)} · ${fmt(main[main.length - 1], 1)} ${unit}`}</text></svg>`;
  }
  const ro = new ResizeObserver(es => es.forEach(e => paintChart(e.target)));

  // ---------- Actions (délégation) ----------
  // Un bouton est en train d'être touché : on ne redessine pas l'écran à ce moment-là, sinon le premier appui est perdu
  let pressing = false;
  document.addEventListener('pointerdown', e => { pressing = !!e.target.closest?.('button'); }, true);
  ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => setTimeout(() => { pressing = false; }, 0), true));
  // Changement de couleurs en fondu (tout l'écran d'un coup, barre du bas comprise)
  let tapAt = null; document.addEventListener('pointerdown', e => { tapAt = [e.clientX, e.clientY]; }, true);
  function switchLook() {
    save(); const run = () => { applyTheme(); const y = window.scrollY; render(); window.scrollTo(0, y); };
    if (!document.startViewTransition || RM()) return run();
    const [x, y] = tapAt || [innerWidth / 2, innerHeight / 2], R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)), root = document.documentElement;
    root.classList.add('vt-look'); const vt = document.startViewTransition(run);
    vt.ready.then(() => root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${R}px at ${x}px ${y}px)`] }, { duration: 620, easing: 'cubic-bezier(.32,.72,0,1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
    vt.finished.catch(() => {}).finally(() => root.classList.remove('vt-look'));
  }
  const toData = b => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => rej(f.error); f.readAsDataURL(b); });
  async function exportFile(withPhotos) {
    const data = { ...S };
    if (withPhotos) { toast('Préparation…'); data.photoFiles = {}; for (const [d, x] of Object.entries(S.photos)) for (const k of ['front', 'side']) if (x[k]) { const b = await ptx('readonly', st => st.get(d + '|' + k)).catch(() => null); if (b) data.photoFiles[d + '|' + k] = await toData(b); } }
    const name = `lightbody-${todayKey()}.json`, txt = JSON.stringify(data);
    if (APP) return APP.post('save', { name, text: txt });
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const ACT = {
    scan: () => { stockMode = false; scanHook = null; openScanner(); }, search: () => { stockMode = false; openSearch(); }, manual: () => { stockMode = false; manualForm({}); },
    scanstock: () => { stockMode = true; scanHook = null; openScanner(); }, searchstock: () => { stockMode = true; openSearch(); }, manualstock: () => { stockMode = true; manualForm({}); },
    appli: () => proposeAppli(), importvite: () => { if (!$('#importFile')) { profTab = 'appli'; render(); } $('#importFile').click(); },
    checkmaj: () => { toast('Vérification…'); checkUpdate(true); }, stepson: () => { if (Number(APP.info().v || 0) < 2) { toast('Mets d’abord l’appli à jour'); return checkUpdate(true); } S.stepsAuto = null; APP.post('stepsask'); }, stepsante: () => APP.post('stepsante'), stepsoff: () => { S.stepsAuto = false; save(); openActivity(); toast('Tes pas ne sont plus comptés'); render(); },
    stepgoal: n => { S.stepGoal = clamp(STEP_GOAL() + Number(n), 3000, 30000); save(); buzz('tick'); render(); openActivity(); },
    notif: () => openNotif(), ntoff: () => { S.notif.on = false; save(); openNotif(); toast('Rappels coupés'); }, ntsettings: () => APP?.post('settings'), gorhythm: () => { closeSheet(); go('routine'); },
    nton: () => { S.notif = { ...(S.notif || Object.fromEntries(NOTIFS.map(x => [x[0], x[0] === 'photo' ? usesPhotos() : !!x[5]]))), on: true }; save(); APP.post('ask'); openNotif(); if (view === 'today') render(); },
    nttest: () => { APP.post('ask'); const p = notifPlan().find(x => !x.alarm); APP.post('test', { id: 'test', title: p?.title || 'lightBODY', text: p?.text || 'Les rappels marchent.', act: p?.act || '', ch: 'meals' }); toast('Verrouille ton téléphone : ça arrive dans 5 secondes'); },
    shareapp: async () => { const d = { title: 'lightBODY', text: 'lightBODY : suivi calories, protéines et muscu, gratuit.', url: INSTALL }; if (APP) return APP.post('share', { title: d.title, text: `${d.text} ${d.url}` }); try { if (navigator.share) await navigator.share(d); else { await navigator.clipboard.writeText(INSTALL); toast('Lien copié'); } } catch (e) { if (e?.name !== 'AbortError') toast(INSTALL); } },
    add: () => { stockMode = false; if (view !== 'today') day = todayKey(); openSearch(null, false); }, goideas: () => go('coach'), goprofile: () => { closeSheet(); go('profile'); }, gapsheet: () => openGap(), daydetail: () => openDayDetail(), activity: () => openActivity(),
    nowskip: id => { const k = todayKey(); S.nowSkip = { d: k, ids: [...(S.nowSkip?.d === k ? S.nowSkip.ids : []), id] }; save(); render(); toastUndo('Noté'); },
    recap: mon => { S.recapSeen = mon; save(); wkOpen = mon; ACT.gocal(addDays(mon, 6) > todayKey() ? todayKey() : addDays(mon, 6)); setTimeout(() => document.querySelector('.wk[open]')?.scrollIntoView({ block: 'center', behavior: RM() ? 'auto' : 'smooth' }), 350); },
    measure: k => openMeasure(k),
    proftab: t => { if (t === profTab) return window.scrollTo({ top: 0, behavior: 'smooth' }); const o = ['bilan', 'infos', 'theme', 'appli'], g = o.indexOf(t) > o.indexOf(profTab) ? 'slide-l' : 'slide-r'; profDraft = null; profTab = t; render(); window.scrollTo(0, 0); fixNav(); const pn = $('#view-profile .profpan'); if (pn && !RM()) { pn.classList.add(g); setTimeout(() => pn.classList.remove(g), 450); } },
    photos: () => photosSheet(), photocredits: () => photoCredits(), photoprod: c => ouvrirPourPhoto(c),
    theme: id => { S.theme = id; switchLook(); }, thememode: m => { S.mode = m; switchLook(); },
    bilan: d => { const b = (S.bilans || []).find(x => x.d === d); if (b) openBilan(b); },
    progtab: v => { progTab = v; const y = window.scrollY; render(); window.scrollTo(0, y); },
    foodsort: v => { foodSort = v; render(); },
    foodcat: v => { const back = v === 'tous'; foodCat = v; foodQual = 'tous'; if (back) foodQuery = ''; document.activeElement?.blur?.(); window.scrollTo(0, 0); render(); fixNav(); slideView(back ? 'slide-r' : 'slide-l'); },
    foodview: v => { foodView = v; try { localStorage.setItem('lightbody.foodview', v); } catch {} render(); const v2 = $('#view-foods'); if (!RM()) v2.querySelectorAll('.fgrid, .catgrid, .fgroup').forEach(el => el.animate([{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.32,.72,0,1)' })); },
    foodqual: v => { foodQual = v; render(); },
    discard: () => { profDraft = null; render(); toast('Modifications annulées'); },
    gofoods: () => go('foods'),
    actnone: () => { const a = actDay(); a.none = true; save(); closeSheet(); render(); toastUndo('Journée repos notée'); },
    actsession: () => openSession(),
    gympick: () => openGymPick(), gymlift: a => { const [ex, d] = a.split('|'); openLift(ex, d || todayKey()); }, gymhist: ex => openLiftHist(ex),
    gymact: () => { day = todayKey(); openSession({ type: 'muscu' }); },
    actsteps: () => openSteps(),
    actdel: i => { const a = actDay(); a.sessions.splice(Number(i), 1); if (!a.sessions.length && a.steps == null) a.none = true; save(); render(); if ($('#actSheet')) openActivity(); toastUndo('Séance retirée'); },
    actreset: () => { delete S.activity[day]; save(); render(); if ($('#actSheet')) openActivity(); toastUndo('Activité effacée'); },
    entry: a => { const [k, id] = a.split('|'); openEntry(k, id); },
    del: id => { S.log[day] = entries(day).filter(x => x.id !== id); if (!S.log[day].length) delete S.log[day]; save(); render(); toastUndo('Supprimé du journal'); },
    food: k => S.foods[k] && openFood(S.foods[k]),
    gapopen: i => { const x = gapNow[+i]; if (!x) return; openFood({ ...(S.foods[x.f.key] || x.f), ...gapFill(x) }); if (!x.p.pg) { $('#qty').value = x.p.g; $('#qty').dispatchEvent(new Event('input')); } },
    gapadd: i => { const x = gapNow[+i]; if (!x) return; const f = S.foods[x.f.key] = Object.assign(S.foods[x.f.key] || {}, x.f, gapFill(x), { last: Date.now() }), k = x.p.g / 100, cb = carbsOf(f);
      addEntry({ key: f.key, name: f.name, kcal: x.kcal, prot: x.prot, ...(cb ? { carbs: r1(cb.v * k) } : {}), ...(f.nut?.fat != null ? { fat: r1(f.nut.fat * k) } : {}), u: x.p.u, q: x.p.q, pg: x.p.pg, qtyLabel: x.p.lbl }); },
    fridge: () => openFridge(),

    recipe: a => { const [id, f] = a.split('|'); openRecipe(id, num(f) || 1); },
    gocal: k => { calSel = k; calMonth = new Date(parseKey(k).getFullYear(), parseKey(k).getMonth(), 1); go('calendar'); },
    calday: k => { calSel = k; render(); },
    calmonth: n => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + Number(n), 1); render(); const c = $('.cal'); c?.classList.add(Number(n) < 0 ? 'slide-r' : 'slide-l'); },
    openday: k => { day = k; go('today'); },
    level: v => { S.coachLevel = v; coachOffset = 0; save(); render(); },
    moreideas: () => { coachOffset++; render(); },
    reroll: () => { S.shop.seed++; buildPlan(); render(); toast('Nouveau menu (plats verrouillés gardés)'); },
    wdays: v => { S.shop.days = Number(v); tierCache = null; wizNext(); },
    wcustom: () => { wizCustom = true; render(); setTimeout(() => document.querySelector('.wother input')?.focus(), 80); },
    wgoal: v => { S.shop.goal = v; tierCache = null; wizNext(); },
    wtier: id => { const t = computeTiers()[id]; S.shop.tier = id; S.shop.budget = 0; S.shop.draftPlan = JSON.parse(JSON.stringify(t.plan)); wizNext(); },
    wstore: id => { S.shop.store = id; wizNext(); },
    wizback: () => { const sh = S.shop; wizCustom = false; if (sh.wiz > 0) sh.wiz--; else if (sh.plan) sh.wiz = null; save(); render(); slideView('slide-r'); },
    shopnew: () => { S.shop.wiz = 0; wizCustom = false; save(); window.scrollTo(0, 0); render(); fixNav(); slideView('slide-l'); },
    shopsettings: () => openShopSettings(),
    runstart: () => { const sh = S.shop; if (sh.run) sh.run.paused = false; else sh.run = { items: {}, t: Date.now() }; save(); window.scrollTo(0, 0); render(); fixNav(); slideView('slide-l'); },
    runpause: () => { S.shop.run.paused = true; save(); window.scrollTo(0, 0); render(); fixNav(); slideView('slide-r'); },
    runquick: id => { const it = S.shop.run.items; if (it[id]?.st && it[id].st !== 'skip') delete it[id]; else it[id] = Object.assign(it[id] || {}, { st: 'ok', t: Date.now() }); save(); buzz('light'); flipRender('.shopline[data-k]', it[id]?.st ? id : null); },
    runitem: id => openRunItem(id),
    rundone: () => { const n = runLines().filter(l => !S.shop.run.items[l.id]?.st).length; if (n && !confirmDone) { confirmDone = true; setTimeout(() => confirmDone = false, 4000); return toast(`${n} article${n > 1 ? 's' : ''} pas encore traité${n > 1 ? 's' : ''} : touche encore pour terminer`); } confirmDone = false; endRun(); },
    trends: () => openTrends(),
    swapmeal: a => { const [d, i] = a.split('|').map(Number); swapMeal(d, i); },
    lockmeal: a => { const [d, i] = a.split('|').map(Number), m = S.shop.plan.days[d][i]; m.lock = !m.lock; save(); render(); },
    price: a => { const [id, st] = a.split('|'); openPrice(id, st); },
    xgot: i => { const x = S.shop.extra[+i]; if (!x) return; x.got = !x.got; save(); const y = window.scrollY; render(); window.scrollTo(0, y); },
    xdel: i => { S.shop.extra.splice(+i, 1); save(); render(); toastUndo('Article retiré'); },
    shopshare: () => shareShopList(),
    psex: v => { draft().sex = v; render(); },
    pact: v => { draft().activity = Number(v); render(); },
    prate: v => { const d = draft(); d.rate = Number(v); d.weeksGoal = null; render(); },
    pgrate: v => { draft().gainRate = Number(v); render(); },
    pgoal: v => { draft().goal = v; render(); },
    pprot: v => { draft().protLevel = v; render(); },
    pcap: k => openPhotoCam(k),
    gfood: i => { const f = foodExtra[+i]; if (f.presetIdx != null) return openRecipeEditor(presetRecipe(HOME_PRESETS[f.presetIdx]), true); return f.viaCloud ? lookup(f.code) : openFood(f); },
    homerecipes: () => openHomeList(),
    stockmenu: () => openSheet(`<h3>Stocker des produits</h3><p class="soft">Enregistre tes courses sans les ajouter au journal : valeurs, photo et prix sont gardés pour plus tard.</p>
      <button class="cta" data-act="scanstock">${ico('scan', 22)}Scanner un produit</button>
      <div class="grid2"><button class="btn" data-act="searchstock">${ico('search')}Rechercher</button><button class="btn" data-act="manualstock">${ico('plus')}Manuel</button></div>`),
    gfoodall: () => { foodExtraAll = true; renderFoods(); },
    gsearch: q => openSearch(q),
    pskip: () => { S.photoSkip = todayKey(); save(); render(); },
    pday: d => openPhotoDay(d),
    pcompare: () => openCompare(),
    pretake: a => { const [d, k] = a.split('|'); openPhotoCam(k, d); },
    pdel: a => { const [d, k] = a.split('|'); if (!confirmDel(a)) return; photoDelete(d, k).then(() => { render(); S.photos[d] ? openPhotoDay(d) : closeSheet(); toast('Photo supprimée'); }); },
    export: () => { const n = Object.values(S.photos).reduce((a, x) => a + (x.front ? 1 : 0) + (x.side ? 1 : 0), 0); if (!n) return exportFile(false);
      openSheet(`<h3>Exporter tes données</h3><p class="soft">Tu as ${n} photo${n > 1 ? 's' : ''} de suivi. Avec elles, le fichier est plus lourd et contient tes photos de corps : garde-le pour toi.</p><div class="grid2"><button class="btn" id="exNo">Sans photos</button><button class="btn primary" id="exYes">Avec photos</button></div>`);
      $('#exNo').onclick = () => { closeSheet(); exportFile(false); }; $('#exYes').onclick = () => { closeSheet(); exportFile(true); }; }
  };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled || !ACT[el.dataset.act]) return;
    e.preventDefault();
    ACT[el.dataset.act](el.dataset.arg);
  });
  // Brouillon du profil : rien n'est enregistré avant « Enregistrer », « Annuler » revient en arrière
  let profDraft = null;
  function readProfileForm(target) {
    if (!$('#pAge')) return;
    let h = num($('#pHeight').value); if (h > 0 && h < 3) h = Math.round(h * 100); // « 1,78 » → 178 cm
    Object.assign(target, { age: num($('#pAge').value), height: h });
    if ($('#pWeight')) target._w = num($('#pWeight').value);
    if ($('#pTargetBf')) target.targetBf = num($('#pTargetBf').value);
    if ($('#pTargetW')) target.targetW = num($('#pTargetW').value);
    if ($('#pWeeks')) target.weeksGoal = num($('#pWeeks').value) ? clamp(Math.round(num($('#pWeeks').value)), 2, 52) : null;
  }
  function draft() { if (!profDraft) profDraft = { ...S.profile }; readProfileForm(profDraft); return profDraft; }
  document.addEventListener('submit', e => {
    const id = e.target.id; e.preventDefault();
    if (id === 'wDaysForm') { const v = clamp(Math.round(num($('#wDays').value) || 0), 1, 60); if (!v) return; S.shop.days = v; tierCache = null; wizNext(); }
    if (id === 'wBudgetForm') { const v = num($('#wBudget').value); if (!(v > 0)) return toast('Entre un montant'); const b = draftFromBudget(v); S.shop.tier = 'perso'; S.shop.budget = v; S.shop.draftPlan = b.plan; if (b.min > v) toast(`Minimum possible ≈ ${eur(b.min)} : je fais au plus serré`); wizNext(); }
    if (id === 'wStoreForm') { const name = $('#wStore').value.trim(); if (!name) return;
      let st = STORES.find(x => norm(x.name) === norm(name));
      if (!st) { st = { id: 'u-' + norm(name).replace(/[^a-z0-9]+/g, '-'), name, match: [norm(name)], factor: 1.0, color: '#a78bfa' }; STORES.push(st); (S.customStores = S.customStores || []).push(st); }
      S.shop.store = st.id; wizNext(); }
    if (id === 'extraForm') {
      const name = $('#xName').value.trim(); if (!name) return;
      (S.shop.extra = S.shop.extra || []).push({ name, price: num($('#xPrice').value), got: false });
      save(); const y = window.scrollY; render(); window.scrollTo(0, y); toast('Ajouté à la liste');
    }
    if (id === 'profileForm') {
      const d = { ...draft() }, w = d._w; delete d._w;
      if (d.age != null && (d.age < 12 || d.age > 100)) return toast('Âge : entre 12 et 100 ans');
      if (d.height != null && (d.height < 120 || d.height > 230)) return toast('Taille : entre 120 et 230 cm');
      if (w != null && (w < 30 || w > 300)) return toast('Poids : entre 30 et 300 kg');
      if (d.targetBf != null && (d.targetBf < (d.sex === 'f' ? 12 : 5) || d.targetBf > 50)) return toast(`% de gras visé : entre ${d.sex === 'f' ? 12 : 5} et 50`);
      if (w != null && !S.measures.length) S.measures.push({ d: todayKey(), w });
      S.profile = d; profDraft = null; save(); render(); toastUndo('Profil enregistré');
    }
    if (id === 'overrideForm') { const k = num($('#oKcal').value) || null, p = num($('#oProt').value) || null;
      if (k && (k < 1200 || k > 6000)) return toast('Calories : entre 1 200 et 6 000 par jour'); if (p && (p < 40 || p > 400)) return toast('Protéines : entre 40 et 400 g par jour');
      S.override = { kcal: k, prot: p }; save(); render(); toastUndo('Objectifs mis à jour'); }
  });
  document.addEventListener('change', e => { if (e.target.type === 'checkbox') e.target.classList.add('ticked'); }, true);
  document.addEventListener('change', e => {
    if (e.target.id === 'shareToggle') { S.share = e.target.checked; save(); toast(S.share ? 'Partage activé, merci !' : 'Partage désactivé'); return; }
    if (!['pAge', 'pHeight', 'pWeight', 'pWeeks', 'pTargetBf', 'pTargetW'].includes(e.target.id)) return;
    if (pressing) { draft(); return; }
    setTimeout(() => { const id = document.activeElement?.id; draft(); render(); if (id) $('#' + id)?.focus(); }, 0);
  });
  document.addEventListener('change', async e => {
    if (['tWake', 'tSleep', 'tTrain'].includes(e.target.id)) {
      S.timing = { wake: $('#tWake').value || '07:00', sleep: $('#tSleep').value || '23:00', train: $('#tTrain').value || '' };
      save(); const y = window.scrollY; render(); window.scrollTo(0, y); return;
    }
    if (e.target.id !== 'importFile') return;
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || typeof data !== 'object' || !data.profile || !data.log) throw 0;
      const files = data.photoFiles && typeof data.photoFiles === 'object' ? data.photoFiles : null; delete data.photoFiles;
      openSheet(`<h3>Importer la sauvegarde ?</h3><p class="soft">Tes données actuelles seront remplacées.${files ? ` ${Object.keys(files).length} photos seront ajoutées.` : ''}</p>
        <div class="grid2"><button class="btn" data-close>Annuler</button><button class="btn primary" id="confirmImport">Importer</button></div>`);
      $('#confirmImport').onclick = async () => { if (files) { toast('Import des photos…'); for (const [k, u] of Object.entries(files)) if (/^\d{4}-\d\d-\d\d\|(front|side)$/.test(k) && /^data:image\//.test(u)) try { const b = await (await fetch(u)).blob(); await ptx('readwrite', st => st.put(b, k)); } catch {} } if (!lostData) try { btx('readwrite', st => st.put(JSON.stringify(S), todayKey() + ' avant import')); } catch {} setTimeout(() => restoreState(data), 150); };
    } catch { toast('Fichier invalide'); }
    e.target.value = '';
  });

  // ---------- Feuille modale ----------
  let onClose = null;
  function openSheet(html, close) {
    const prev = onClose; onClose = null; if (prev) prev();
    $('#sheetBody').onclick = null; $('#sheetBody').innerHTML = html; $('#sheet').scrollTop = 0; $('#sheet').classList.remove('tall');
    stagger($('#sheetBody'), 'enter');
    $('#sheet').classList.add('open'); $('#sheetBg').classList.add('open');
    if (!document.documentElement.classList.contains('sheet-open')) $('main').style.setProperty('--oy', window.scrollY + innerHeight * .42 + 'px'); // l'écran recule derrière le panneau
    document.documentElement.classList.add('sheet-open'); // bloque la page derrière : seul le panneau défile
    onClose = close || null;
  }
  function closeSheet() {
    $('#sheet').classList.remove('open'); $('#sheetBg').classList.remove('open');
    document.documentElement.classList.remove('sheet-open');
    const f = onClose; onClose = null; if (f) f();
  }
  $('#sheetBg').addEventListener('click', closeSheet);
  // Clavier ouvert (iPhone) : le panneau remonte au-dessus du clavier et rétrécit au lieu de passer derrière
  if (window.visualViewport) {
    const vv = window.visualViewport, root = document.documentElement;
    const fit = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      root.style.setProperty('--kb', kb + 'px');
      root.style.setProperty('--vvh', vv.height + 'px');
      root.classList.toggle('kb-open', kb > 80);
    };
    // garde le champ actif au milieu de la zone visible du panneau (sans faire sauter la page)
    const keep = () => {
      const el = document.activeElement, sh = $('#sheet');
      if (!el || !sh || !sh.contains(el) || !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) return;
      const r = el.getBoundingClientRect(), sr = sh.getBoundingClientRect();
      const top = Math.max(sr.top, 0) + 60, bottom = Math.min(sr.bottom, vv.height) - 20;
      if (r.top < top || r.bottom > bottom) sh.scrollTop += r.top - (top + bottom) / 2 + r.height / 2;
      if (window.scrollY) window.scrollTo(0, 0);
    };
    vv.addEventListener('resize', () => { fit(); requestAnimationFrame(keep); });
    vv.addEventListener('scroll', fit); fit();
    document.addEventListener('focusin', e => { if (e.target.closest?.('#sheet')) setTimeout(keep, 320); });
  }
  // Glisser vers le bas depuis la barre du haut pour fermer le panneau
  (() => {
    const sheet = $('#sheet'), grab = $('#sheetGrab');
    if (!sheet || !grab) return;
    let y0 = null, t0 = 0, dy = 0;
    const start = y => { y0 = y; t0 = Date.now(); dy = 0; sheet.style.transition = 'none'; };
    const move = y => { if (y0 == null) return; dy = Math.max(0, y - y0); sheet.style.transform = `translateY(${dy}px)`; $('#sheetBg').style.opacity = String(Math.max(0.2, 1 - dy / 400)); };
    const end = () => {
      if (y0 == null) return;
      const v = dy / Math.max(1, Date.now() - t0); // px/ms
      sheet.style.transition = ''; $('#sheetBg').style.opacity = '';
      y0 = null;
      if (dy > 110 || v > 0.6) { sheet.style.transform = ''; closeSheet(); }
      else sheet.style.transform = '';
    };
    grab.addEventListener('touchstart', e => start(e.touches[0].clientY), { passive: true });
    grab.addEventListener('touchmove', e => { e.preventDefault(); move(e.touches[0].clientY); }, { passive: false });
    grab.addEventListener('touchend', end); grab.addEventListener('touchcancel', end);
    grab.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') return; start(e.clientY); grab.setPointerCapture(e.pointerId); });
    grab.addEventListener('pointermove', e => { if (e.pointerType !== 'touch') move(e.clientY); });
    grab.addEventListener('pointerup', e => { if (e.pointerType !== 'touch') end(); });
    grab.addEventListener('click', () => { if (!dy) closeSheet(); });
  })();
  document.addEventListener('toggle', e => {
    const d = e.target;
    if (d.tagName === 'DETAILS' && d.open && !d.dataset.quiet) setTimeout(() => d.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50);
  }, true);
  $('#sheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });

  function addEntry(entry, edit) {
    if (edit) { // modification d'une entrée existante : on garde son heure et son id
      const list = entries(edit.k), i = list.findIndex(x => x.id === edit.e.id);
      if (i >= 0) list[i] = Object.assign({}, list[i], entry);
      save(); closeSheet(); render(); toastUndo(`${entry.name} modifié · ${fmt(entry.kcal)} kcal`);
      return;
    }
    const time = nowHM();
    const nid = uid(); justAdded = nid;
    (S.log[day] = S.log[day] || []).push(Object.assign({ id: nid, time, at: Date.now() }, entry));
    save(); closeSheet(); render();
    toastUndo(`${entry.name} à ${time.replace(':', 'h')} · ${fmt(entry.kcal)} kcal · ${fmt(entry.prot, 1)} g prot.`);
  }
  function openMeasure(k) {
    const m = S.measures.find(x => x.d === k) || {}, f = S.profile.sex === 'f';
    if (!m.d && !canMeasureOn(k)) {
      const L = lastMeasure(), nx = nextMeasureDay(), left = daysBetween(todayKey(), nx);
      return openSheet(`<h3>Une mesure par semaine</h3>
        <p class="soft">Le poids bouge de ±1 kg d’un jour à l’autre (eau, sel, repas) : une mesure tous les 7 jours montre la vraie évolution.</p>
        <div class="verdict near"><b>Prochaine mesure : ${esc(longDay(nx))}</b><span>${left > 0 ? `dans ${left} jour${left > 1 ? 's' : ''}` : 'aujourd’hui'}. En attendant, l’estimation du jour te dit si tu es dans le rythme.</span></div>
        ${L ? `<button class="btn" data-act="measure" data-arg="${L.d}">Corriger la mesure du ${esc(shortDate(L.d))}</button>` : ''}
        <button class="btn primary" data-close>OK</button>`);
    }
    const need = NEEDS(), first = !S.measures.length || (m.d && sortedM()[0].d === m.d);
    openSheet(`
      <div><h3>${first ? 'Mesure de départ' : m.d ? `Mesure du ${esc(longDay(k))}` : 'Mesure de la semaine'}</h3><p class="soft">${GOAL() === 'seche' ? 'Poids, tour de taille et tour de cou : ils donnent ton % de gras.' : 'Ton poids suffit. Le tour de taille est conseillé pour surveiller le gras.'}</p></div>
      <form id="mEdit" class="grid2" style="gap:12px">
        <label class="f">Poids (kg)<input id="xW" type="number" step="any" inputmode="decimal" value="${m.w ?? ''}"></label>
        <label class="f">Masse grasse (%)<input id="xBf" type="number" step="any" inputmode="decimal" min="3" max="60" value="${m.bf ?? ''}" placeholder="optionnel"></label>
        <label class="f">Tour de taille (cm)<input id="xWaist" type="number" step="any" inputmode="decimal" value="${m.waist ?? ''}"></label>
        <label class="f">Tour de cou (cm)<input id="xNeck" type="number" step="any" inputmode="decimal" value="${m.neck ?? ''}" placeholder="${latest().neck != null ? fmt(latest().neck, 1) : ''}"></label>
        ${f ? `<label class="f">Tour de hanches (cm)<input id="xHip" type="number" step="any" inputmode="decimal" value="${m.hip ?? ''}"></label><span></span>` : ''}
      </form>
      <p class="hint" id="xEst" hidden></p>
      <p class="hint">Tu connais ta masse grasse (balance à impédance, DEXA, pince…) ? Mets-la : le tour de taille et le tour de cou deviennent optionnels. Prends toujours la même méthode d’une semaine à l’autre.</p>
      <p class="hint">Le matin, à jeun. Tour de taille : au nombril, ventre relâché. Tour de cou : juste sous la pomme d’Adam.${f ? ' Hanches : à l’endroit le plus large.' : ''}</p>
      <div class="sheetfoot">${m.d ? `<button class="btn danger" type="button" id="xDel" aria-label="Supprimer cette mesure">${ico('trash')}</button>` : '<button class="btn ghost" type="button" data-close>Annuler</button>'}<button class="btn primary" type="submit" form="mEdit" style="flex:1">Enregistrer</button></div>`);
    const prevL = latest(addDays(k, -1)), P = S.profile; let confirmW = false;
    const estW = () => { const bf = num($('#xBf').value), neck = num($('#xNeck').value) ?? prevL.neck, hip = ($('#xHip') ? num($('#xHip').value) : null) ?? prevL.hip;
      return bf != null && num($('#xWaist').value) == null ? { w: waistFromBf(P.sex, P.height, bf, neck, hip), neck, hip } : null; };
    const showEst = () => { const e = estW(), el = $('#xEst'); if (!e) { el.hidden = true; return; } el.hidden = false;
      el.textContent = e.w ? `→ Tour de taille estimé : ≈ ${fmt(e.w, 1)} cm (avec ton tour de cou de ${fmt(e.neck, 1)} cm). Il sera enregistré comme estimation.` : `Pas de tour de cou connu${P.sex === 'f' ? ' ni de hanches' : ''} : je ne peux pas estimer ton tour de taille. Mets-le une fois pour que je puisse le faire les semaines suivantes.`; };
    ['#xBf', '#xWaist', '#xNeck', '#xHip'].forEach(id => $(id)?.addEventListener('input', showEst)); showEst();
    $('#mEdit').addEventListener('submit', ev => {
      ev.preventDefault(); ev.stopPropagation();
      const vals = { w: num($('#xW').value), waist: num($('#xWaist').value), neck: num($('#xNeck').value), hip: $('#xHip') ? num($('#xHip').value) : (m.hip ?? null), bf: num($('#xBf').value) };
      for (const [x, lo, hi, l] of [['w', 30, 300, 'Poids : entre 30 et 300 kg'], ['waist', 45, 220, 'Tour de taille : entre 45 et 220 cm'], ['neck', 20, 80, 'Tour de cou : entre 20 et 80 cm'], ['hip', 50, 220, 'Hanches : entre 50 et 220 cm'], ['bf', 3, 60, 'Masse grasse : entre 3 et 60 %']])
        if (vals[x] != null && (vals[x] < lo || vals[x] > hi)) return toast(l);
      const gapW = vals.w != null && prevL.w != null ? Math.abs(vals.w - prevL.w) : 0;
      if (gapW > Math.max(4, prevL.w * .05) && !confirmW) { confirmW = true; setTimeout(() => { confirmW = false; }, 6000); return toast(`${fmt(gapW, 1)} kg d’écart avec ta dernière mesure : vérifie, puis touche encore pour valider`); }
      if (vals.bf == null) delete vals.bf;
      else if (vals.waist == null) { const e = estW(); if (e?.w) { vals.waist = e.w; vals.waistEst = true; } }
      if (m.waistEst && vals.waist === m.waist) vals.waistEst = true;
      const miss = need.filter(x => vals[x] == null && !(vals.bf != null && ['waist', 'neck', 'hip'].includes(x)));
      if (miss.length) return toast(`Il manque : ${miss.map(x => ({ w: 'poids', waist: 'tour de taille', neck: 'tour de cou', hip: 'hanches' })[x]).join(', ')}`);
      const isNew = !m.d;
      S.measures = S.measures.filter(x => x.d !== k);
      S.measures.push({ d: k, ...vals });
      const b = refreshBilan(k), nx = sortedM().find(x => x.d > k);
      if (nx) refreshBilan(nx.d);
      save(); closeSheet(); render();
      if (b && isNew) setTimeout(() => openBilan(b), 350); else toastUndo(isNew ? 'Mesure de départ enregistrée' : 'Mesure corrigée');
    });
    $('#xDel')?.addEventListener('click', () => { S.measures = S.measures.filter(x => x.d !== k); refreshBilan(k); const nx = sortedM().find(x => x.d > k); if (nx) refreshBilan(nx.d); save(); closeSheet(); render(); toastUndo('Mesure supprimée'); });
  }
  function openEntry(k, id) {
    const e = entries(k).find(x => x.id === id); if (!e) return;
    const food = e.key && S.foods[e.key], rec = e.key && e.key.startsWith('rec:') && RBY[e.key.slice(4)];
    openSheet(`
      <div><h3>Modifier</h3><p class="soft">${esc(longDay(k))}${e.time ? ` à ${esc(e.time.replace(':', 'h'))} (${esc(momentOf(e.time)[1].toLowerCase())})` : ''} · ${esc(e.qtyLabel || '')}</p></div>
      ${food || rec ? `<button class="btn" id="eQty">${ico('scan')}Changer la quantité ou l’unité</button>` : ''}
      <form id="entryForm" class="grid2" style="gap:12px">
        <label class="f full">Nom<input id="eName" value="${esc(e.name)}"></label>
        <label class="f">Calories (kcal)<input id="eKcal" type="number" step="any" inputmode="decimal" value="${e.kcal}"></label>
        <label class="f">Protéines (g)<input id="eProt" type="number" inputmode="decimal" step="any" value="${e.prot}"></label>
        <label class="f">Heure<input id="eTime" type="time" value="${esc(e.time || nowHM())}"></label>
        <label class="f">Jour<input id="eDay" type="date" value="${k}" max="${todayKey()}"></label>
      </form>
      <div class="sheetfoot"><button class="btn danger" type="button" id="eDel" aria-label="Supprimer du journal">${ico('trash')}</button><button class="btn primary" type="submit" form="entryForm" style="flex:1">Enregistrer</button></div>`);
    $('#eQty')?.addEventListener('click', () => food ? openFood(food, { k, e }) : openRecipe(rec.id, e.f || 1, { k, e }));
    $('#entryForm').addEventListener('submit', ev => {
      ev.preventDefault(); ev.stopPropagation();
      const name = $('#eName').value.trim(), kcal = num($('#eKcal').value), prot = num($('#eProt').value), t = $('#eTime').value, nk = $('#eDay').value;
      if (!name || kcal == null) return toast('Nom et calories requis');
      if (!/^\d{2}:\d{2}$/.test(t)) return toast('Heure invalide');
      Object.assign(e, { name, kcal: r0(kcal), prot: r1(prot ?? 0), time: t });
      if (/^\d{4}-\d{2}-\d{2}$/.test(nk) && nk !== k && nk <= todayKey()) { // déplacer vers un autre jour
        S.log[k] = entries(k).filter(x => x.id !== id); if (!S.log[k].length) delete S.log[k];
        (S.log[nk] = S.log[nk] || []).push(e);
      }
      save(); closeSheet(); render(); toastUndo('Modifié');
    });
    $('#eDel').addEventListener('click', () => {
      S.log[k] = entries(k).filter(x => x.id !== id); if (!S.log[k].length) delete S.log[k];
      save(); closeSheet(); render(); toastUndo('Supprimé du journal');
    });
  }


  // ---------- Cuisson (mode + matière grasse) ----------
  const COOK_MODES = [['none', 'Sans'], ['airfryer', 'Air fryer'], ['four', 'Four'], ['poele', 'Poêle']];
  const FATS = [['aucune', 'Aucune', 0], ['olive', 'Huile d\'olive', 9], ['huile', 'Autre huile', 9], ['beurre', 'Beurre', 7.45], ['spray', 'Spray', 9]];
  const FAT = Object.fromEntries(FATS.map(([id, n, k]) => [id, { n, k }]));
  const FAT_QTY = [[5, '1 c. à café', '5 g'], [10, '1 c. à soupe', '10 g'], [20, '2 c. à soupe', '20 g']];
  const COOK_DEFAULT = { none: ['aucune', 0], airfryer: ['aucune', 0], four: ['olive', 5], poele: ['olive', 10] };
  function newCook() { return { mode: 'none', fat: 'aucune', g: 0 }; }
  function cookKcal(c) {
    if (c.fat === 'aucune') return 0;
    if (c.fat === 'spray') return 9; // ~1 g pour quelques pulvérisations
    return r0(FAT[c.fat].k * c.g);
  }
  function cookLabel(c) {
    if (c.mode === 'none' && c.fat === 'aucune') return '';
    const m = COOK_MODES.find(x => x[0] === c.mode)[1];
    const fat = c.fat === 'aucune' ? 'sans matière grasse' : c.fat === 'spray' ? 'spray' : `${FAT[c.fat].n.toLowerCase()} ${FAT_QTY.find(q => q[0] === c.g)?.[1] || c.g + ' g'}`;
    return `${c.mode === 'none' ? '' : m + ', '}${fat} (+${cookKcal(c)} kcal)`;
  }
  function cookHtml(c) {
    const showQty = c.fat !== 'aucune' && c.fat !== 'spray';
    return `<div class="card cook">
      <div class="row"><h3>Cuisson</h3><span class="muted">${cookKcal(c) ? `+${cookKcal(c)} kcal` : 'rien en plus'}</span></div>
      <div class="seg">${COOK_MODES.map(([v, l]) => `<button type="button" class="${c.mode === v ? 'on' : ''}" data-ck="mode" data-v="${v}">${l}</button>`).join('')}</div>
      <div class="f"><span class="soft">Matière grasse</span>
        <div class="chips">${FATS.map(([v, l]) => `<button type="button" class="chip ${c.fat === v ? 'on' : ''}" data-ck="fat" data-v="${v}">${l}</button>`).join('')}</div></div>
      ${showQty ? `<div class="f"><span class="soft">Quantité</span><div class="seg">${FAT_QTY.map(([g, l, s]) => `<button type="button" class="${c.g === g ? 'on' : ''}" data-ck="g" data-v="${g}">${l}<small>${s}</small></button>`).join('')}</div></div>` : ''}
      ${c.mode === 'airfryer' && c.fat === 'aucune' ? '<p class="hint">Air fryer sans matière grasse : aucune calorie en plus.</p>' : ''}
      ${c.fat !== 'aucune' && c.fat !== 'spray' ? '<p class="hint">Compte seulement ce que tu mets dans la poêle ou sur le plat pour ta portion.</p>' : ''}
    </div>`;
  }
  // Branche le bloc cuisson dans la feuille ouverte ; onChange est appelé après chaque choix
  function bindCook(c, onChange) {
    const box = $('#cookBox'); if (!box) return;
    const paint = () => { box.innerHTML = cookHtml(c); };
    box.onclick = e => {
      const b = e.target.closest('[data-ck]'); if (!b) return;
      const k = b.dataset.ck, v = b.dataset.v;
      if (k === 'mode') {
        c.mode = v;
        const pref = (S.cookPrefs || {})[v] || COOK_DEFAULT[v];
        c.fat = pref[0]; c.g = pref[1];
      }
      if (k === 'fat') { c.fat = v; if (v !== 'aucune' && v !== 'spray' && !c.g) c.g = c.mode === 'poele' ? 10 : 5; }
      if (k === 'g') c.g = Number(v);
      paint(); onChange();
    };
    paint();
  }
  function rememberCook(c) {
    if (c.mode === 'none') return;
    (S.cookPrefs = S.cookPrefs || {})[c.mode] = [c.fat, c.g];
  }

  // Recette
  function openRecipe(id, f, edit) {
    const r = RBY[id]; if (!r) return;
    let fac = f;
    const cook = edit?.e.ck ? { ...edit.e.ck } : newCook();
    const draw = () => {
      const s0 = scaled(r, fac), extra = cookKcal(cook);
      const s = { ...s0, kcal: s0.kcal + extra };
      $('#sheetBody').innerHTML = `
        <div><h3>${esc(r.name)}</h3><div class="chips" style="margin-top:8px"><span class="badge">${ico('clock', 14)} ${r.time} min</span><span class="badge">${LEVEL_NAME[r.level]}</span><span class="badge">~${eur(s.cost)}</span></div></div>
        <div class="total"><b>${fmt(s.kcal)} kcal</b><span>${fmt(s.prot)} g de protéines${extra ? ` · dont ${extra} kcal de cuisson` : ''}</span></div>
        <div class="stepper"><button class="round" id="rMinus" aria-label="Moins">−</button><strong>×${fmt(fac, 2)} portion</strong><button class="round" id="rPlus" aria-label="Plus">+</button></div>
        <div class="card" style="gap:0;padding:6px 16px">${Object.entries(r.ing).map(([k, g]) => `<div class="ing"><span>${esc(ING[k].name)}</span><span>${gramsLabel(k, g * fac)}</span></div>`).join('')}</div>
        <ol class="steps">${r.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
        <div id="cookBox"></div>
        ${r.ing.huile ? '<p class="hint" style="margin-top:-8px">La recette compte déjà son huile : n\'ajoute ici que ce que tu mets en plus.</p>' : ''}
        ${edit ? '<div class="grid2"><button class="btn ghost" type="button" data-close>Annuler</button><button class="btn primary" id="rAdd">Enregistrer</button></div>' : `<button class="btn primary" id="rAdd">Ajouter à ${esc(dayLabel(day).toLowerCase())}</button>`}`;
      $('#rMinus').onclick = () => { fac = Math.max(0.25, roundF(fac - 0.1)); draw(); };
      $('#rPlus').onclick = () => { fac = Math.min(3, roundF(fac + 0.1)); draw(); };
      $('#rAdd').onclick = () => { rememberCook(cook); const cl = cookLabel(cook); addEntry({ key: 'rec:' + r.id, name: r.name, kcal: s.kcal, prot: s.prot, carbs: r1(r.carbs * fac), fat: r1(r.fat * fac + (cook.fat === 'aucune' ? 0 : cook.fat === 'spray' ? 1 : cook.g * (cook.fat === 'beurre' ? .82 : 1))), f: fac, ck: { ...cook }, qtyLabel: `Recette · ×${fmt(fac, 2)} portion${cl ? ' · ' + cl : ''}` }, edit); };
      bindCook(cook, () => { const y = $('#sheet').scrollTop; draw(); $('#sheet').scrollTop = y; });
    };
    openSheet(''); draw();
  }

  // Prix d'un ingrédient
  function openPrice(id, storeId) {
    const x = ING[id], st = STORES.find(s => s.id === storeId), pr = priceFor(id, storeId);
    const real = x.cat ? OP.cats[x.cat]?.stores || {} : {};
    const realList = STORES.filter(s => real[s.id]).map(s => `<div><span>${s.name}</span><span>${eur(real[s.id].perKg)}/kg · ${esc(new Date(real[s.id].date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))}</span></div>`).join('');
    openSheet(`
      <div><h3>${esc(x.name)}</h3><p class="soft">Paquet de ${packLabel(id)} chez ${st.name}</p></div>
      <div class="total"><b>${eur(pr.p)}</b>${srcBadge(pr.src)}</div>
      ${pr.src === 'estime' ? `<p class="hint">Prix estimé : moyenne nationale marque distributeur, ajustée pour ${st.name}. Entre le vrai prix si tu le connais.</p>` : ''}
      ${pr.src === 'reel' ? `<p class="hint">Prix réel relevé par la communauté Open Prices le ${esc(new Date(pr.date).toLocaleDateString('fr-FR'))} dans un magasin ${st.name}. Il peut varier selon le magasin.</p>` : ''}
      ${realList ? `<div class="card prices"><b style="font-size:14px">Prix réels trouvés</b>${realList}</div>` : ''}
      <form id="priceForm" class="qty"><label class="f">Ton prix pour ${packLabel(id)} (€)<input id="pVal" type="number" inputmode="decimal" step="0.01" value="${S.prices[id]?.[storeId]?.p ?? ''}" placeholder="${fmt(pr.p, 2)}"></label>
        <button class="btn primary" type="submit" style="height:52px">OK</button></form>
      <div class="grid2"><button class="btn ghost" type="button" data-close>Annuler</button>${S.prices[id]?.[storeId] ? '<button class="btn danger" id="pDel">Supprimer mon prix</button>' : ''}</div>
      <button class="btn ghost" type="button" id="pUn">${S.shop.unavail?.[storeId]?.[id] ? '✓ Remettre comme dispo chez ' + st.name : '❌ Pas dispo chez ' + st.name}</button>
      <button class="btn ghost" type="button" id="pBan">Je n’en veux pas dans mes menus</button>`);
    $('#pUn').addEventListener('click', () => { const u = S.shop.unavail = S.shop.unavail || {}; u[storeId] = u[storeId] || {};
      if (u[storeId][id]) delete u[storeId][id]; else u[storeId][id] = 1;
      save(); closeSheet(); render(); toast(u[storeId][id] ? `Noté : je t’indique où le trouver ailleurs` : `${x.name} remis chez ${st.name}`); });
    $('#pBan').addEventListener('click', () => { S.shop.ban = [...new Set([...(S.shop.ban || []), id])]; buildPlan(); closeSheet(); render(); toastUndo(`${x.name} retiré des menus`); });
    $('#priceForm').addEventListener('submit', e => {
      e.preventDefault(); e.stopPropagation();
      const v = num($('#pVal').value); if (!v || v <= 0) return toast('Prix invalide');
      (S.prices[id] = S.prices[id] || {})[storeId] = { p: v, d: todayKey() };
      save(); closeSheet(); render(); toastUndo('Prix enregistré');
    });
    $('#pDel')?.addEventListener('click', () => { delete S.prices[id][storeId]; save(); closeSheet(); render(); toastUndo('Prix perso supprimé'); });
  }


  // ---------- Mes prix par aliment (plusieurs magasins + comparaison) ----------
  const knownStores = () => [...new Set([...STORES.map(s => s.name), 'Carrefour', 'Intermarché', 'Super U', 'Monoprix', 'Casino', 'Franprix', 'Netto', 'Grand Frais', 'Picard',
    ...Object.values(S.foods).flatMap(f => (f.prices || []).map(p => p.store))])].sort((a, b) => a.localeCompare(b));
  function myPricesHtml(f) {
    const list = [...(f.prices || [])].sort((a, b) => a.price - b.price), min = list[0]?.price, max = list[list.length - 1]?.price;
    const pkg = f.pkg && f.base === 'g' ? f.pkg : null;
    return `<div class="row"><b style="font-size:15px">${ico('tag', 16)} Mes prix</b><span class="muted">${list.length ? list.length + ' magasin' + (list.length > 1 ? 's' : '') : 'aucun'}</span></div>
      ${(() => { const my = S.shop.store && stName(S.shop.store), mine = my && list.find(x => norm(x.store) === norm(my)); return mine && list.length >= 2 && mine.price > min * 1.03 ? `<p class="bestp">💡 Meilleur prix chez ${esc(list[0].store)} : ${eur(min)}, malgré ton magasin (${esc(my)} : ${eur(mine.price)}).</p>` : ''; })()}
      ${list.length >= 2 && max > min ? `<p class="soft" style="margin:0"><b class="green">${esc(list[0].store)}</b> est le moins cher : ${fmt((1 - min / max) * 100)} % de moins que ${esc(list[list.length - 1].store)} (${eur(max - min)} d’écart).</p>` : ''}
      ${list.map((x, i) => `<div class="mprow ${i === 0 && list.length > 1 ? 'best' : ''}"><div><b>${esc(x.store)}</b><span class="muted"> · ${esc(shortDate(x.d))}</span>
          ${pkg ? `<div class="muted" style="font-size:12px">${eur(x.price / pkg * 1000)}/${f.liquid ? 'L' : 'kg'}</div>` : ''}</div>
        <div style="text-align:right"><b>${eur(x.price)}</b><div style="font-size:12px" class="${i === 0 ? 'green' : 'muted'}">${list.length < 2 ? '' : i === 0 ? 'le moins cher' : '+' + fmt((x.price / min - 1) * 100) + ' %'}</div></div>
        <button class="iconbtn" type="button" data-mpedit="${esc(x.store)}" aria-label="Modifier ce prix">${ico('edit', 16)}</button>
        <button class="iconbtn" type="button" data-mpdel="${esc(x.store)}" aria-label="Supprimer">${ico('trash', 16)}</button></div>`).join('')}
      <form id="mpForm" class="mpform" hidden>
        <label class="btn ghost sm"><input type="file" accept="image/*" capture="environment" id="mpPic" hidden>${ico('cam')}Photo de l’étiquette prix</label>
        <p class="hint" id="mpMsg">Prends l’étiquette en rayon : je lis le prix, tu choisis juste le magasin.</p>
        <div class="grid2"><label class="f">Magasin<input id="mpStore" list="mpStores" value="${esc(S.lastStore || '')}" placeholder="ex : Lidl" required autocomplete="off"></label>
          <label class="f">Prix (€)<input id="mpPrice" type="number" inputmode="decimal" step="0.01" min="0" required placeholder="2,49"></label></div>
        <datalist id="mpStores">${knownStores().map(n => `<option value="${esc(n)}">`).join('')}</datalist>
        ${f.base === 'g' && !f.pkg ? `<label class="f">Poids du paquet (${U(f)}) <span class="muted">optionnel, pour le prix au kilo</span><input id="mpPkg" type="number" step="any" inputmode="decimal" placeholder="ex : 500"></label>` : ''}
        <div class="grid2"><button class="btn ghost sm" type="button" id="mpCancel">Annuler</button><button class="btn primary sm" type="submit">Enregistrer</button></div>
      </form>
      <button class="btn sm" type="button" id="mpAdd">${ico('plus', 16)}${list.length ? 'Ajouter un autre magasin' : 'Ajouter un prix'}</button>`;
  }
  function wireMyPrices(f, setF) {
    const box = $('#myPrices'); if (!box) return;
    const redraw = () => { box.innerHTML = myPricesHtml(f); wire(); const sm = $('#mpSum'), l = [...(f.prices || [])].sort((a, b) => a.price - b.price); if (sm) sm.innerHTML = l.length ? `<span class="green">${l.length > 1 ? 'dès ' : ''}${eur(l[0].price)} · ${esc(l[0].store)}</span>` : 'ajouter'; };
    const persist = mut => { S.foods[f.key] = Object.assign(S.foods[f.key] || {}, f); mut(S.foods[f.key]); f = S.foods[f.key]; setF(f); save(); };
    const wire = () => {
      let editing = null; // magasin du prix en cours de modification
      const openForm = () => { $('#mpForm').hidden = false; $('#mpAdd').hidden = true; $('#mpForm').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
      $('#mpAdd').onclick = () => { editing = null; $('#mpForm [type=submit]').textContent = 'Enregistrer'; openForm(); };
      box.querySelectorAll('[data-mpedit]').forEach(b => b.onclick = () => {
        const x = (f.prices || []).find(p => p.store === b.dataset.mpedit); if (!x) return;
        editing = x.store; $('#mpStore').value = x.store; $('#mpPrice').value = x.price; $('#mpMsg').textContent = `Modifie le prix ou le nom du magasin (${x.store}).`;
        $('#mpForm [type=submit]').textContent = 'Mettre à jour'; openForm(); $('#mpPrice').focus();
      });
      $('#mpCancel').onclick = () => { $('#mpForm').hidden = true; $('#mpAdd').hidden = false; };
      box.querySelectorAll('[data-mpdel]').forEach(b => b.onclick = () => { const st = b.dataset.mpdel; persist(x => x.prices = (x.prices || []).filter(p => p.store !== st)); cloud.deletePrice(f.code, st); redraw(); render(); toast('Prix supprimé'); });
      $('#mpPic').onchange = async e => {
        const file = e.target.files[0]; if (!file) return;
        $('#mpMsg').textContent = 'Lecture du prix…';
        try { const p = await ocrPrice(file); if (p) { $('#mpPrice').value = p.toFixed(2); $('#mpPrice').classList.add('ocr'); $('#mpMsg').textContent = `Prix lu : ${eur(p)}. Vérifie-le et choisis le magasin.`; if (!$('#mpStore').value) $('#mpStore').focus(); }
          else $('#mpMsg').textContent = 'Prix illisible. Reprends plus près, ou tape-le.'; }
        catch { $('#mpMsg').textContent = 'Lecture impossible, tape le prix.'; }
        e.target.value = '';
      };
      $('#mpForm').onsubmit = e => {
        e.preventDefault(); e.stopPropagation();
        const store = $('#mpStore').value.trim(), price = num($('#mpPrice').value), pkg = $('#mpPkg') ? num($('#mpPkg').value) : null;
        if (!store || !price || price <= 0) return toast('Magasin et prix ?');
        const name = knownStores().find(n => norm(n) === norm(store)) || store;
        const old = editing; editing = null;
        persist(x => { x.prices = (x.prices || []).filter(p => norm(p.store) !== norm(name) && p.store !== old); x.prices.push({ store: name, price, d: todayKey() }); if (pkg) x.pkg = pkg; });
        if (old && norm(old) !== norm(name)) cloud.deletePrice(f.code, old);
        cloud.sharePrice(f.code, name, price); if (pkg) cloud.shareProduct(f);
        S.lastStore = name; save(); redraw(); render(); toast(old ? `Prix ${name} mis à jour` : `Prix ${name} enregistré`);
      };
    };
    wire();
  }
  // Lit le prix principal d'une étiquette de rayon (le plus gros nombre « 2,49 » / « 2€49 », pas le prix au kilo)
  async function ocrPrice(file) {
    const { lines } = await ocrRead(toCanvas(await loadImg(file), 1600), { mode: 'num' }), L = lines.map(l => ({ t: l.t, h: l.h, x0: l.q[0][0], x1: l.q[1][0], y0: l.q[0][1], y1: l.q[3][1] })), out = [...L];
    // gros prix en deux morceaux : « 2€ » et « 49 » plus petit, juste à droite
    for (const a of L) { const m = a.t.trim().match(/^(\d{1,3})\s*[€,.°º'’]?$/); if (!m) continue; const b = L.find(o => o !== a && /^[,.€]?\s*\d{2}\s*€?$/.test(o.t.trim()) && o.h < a.h * 1.15 && o.x0 > a.x1 - a.h * .4 && o.x0 - a.x1 < a.h * .8 && o.y0 < a.y1 && o.y1 > a.y0); if (b) out.push({ t: `${m[1]},${b.t.replace(/\D/g, '')}€`, h: a.h }); }
    return pickPrice(out);
  }
  function pickPrice(lines) {
    let best = null;
    for (const { t, h } of lines) {
      const s = t.toLowerCase().replace(/[oO](?=\d)|(?<=\d)[oO]/g, '0');
      if (/\/\s*(kg|l)\b|le\s*kg|au\s*kg|prix\s*au|\bkg\b|litre/.test(s)) continue;
      const re = /(\d{1,3})\s*(?:[,.]|€)\s*(\d{2})(?!\d)/g; let m;
      while ((m = re.exec(s))) {
        const v = parseFloat(m[1] + '.' + m[2]); if (!(v > 0 && v < 500)) continue;
        const sc = h + (/€/.test(s) ? 2 : 0);
        if (!best || sc > best.sc) best = { v, sc };
      }
    }
    return best ? best.v : null;
  }


  // ---------- Base lightBODY partagée (Firebase Realtime Database, via REST, sans SDK) ----------
  // Partagé : uniquement les produits à code-barres (valeurs, portions, photo réduite) et les prix. Jamais le journal ni le profil.
  const FB = { key: 'AIzaSyBpzcVe7VAD9M19syIFIfOLeXleKc-iOSY', db: 'https://lightbody-db-default-rtdb.europe-west1.firebasedatabase.app' };
  const FB_LS = 'lightbody.fb', FB_Q = 'lightbody.fbq';
  const cloud = (() => {
    let sess = null, pending = null;
    const idx = { list: null, at: 0, p: null };
    try { sess = JSON.parse(localStorage.getItem(FB_LS) || 'null'); } catch {}
    const keep = () => { try { localStorage.setItem(FB_LS, JSON.stringify(sess)); } catch {} };
    async function token() {
      if (sess && sess.exp > Date.now() + 60e3) return sess;
      if (pending) return pending;
      pending = (async () => {
        let j;
        if (sess?.refresh) {
          const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${FB.key}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(sess.refresh) });
          if (r.ok) { const x = await r.json(); j = { idToken: x.id_token, refreshToken: x.refresh_token, localId: x.user_id, expiresIn: x.expires_in }; }
        }
        if (!j) {
          const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FB.key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"returnSecureToken":true}' });
          if (!r.ok) throw new Error('auth');
          j = await r.json();
        }
        sess = { token: j.idToken, refresh: j.refreshToken, uid: j.localId, exp: Date.now() + (Number(j.expiresIn) || 3600) * 1000 };
        keep(); return sess;
      })();
      try { return await pending; } finally { pending = null; }
    }
    async function req(method, path, body) {
      const t = await token();
      const r = await fetchT(`${FB.db}/${path}.json?auth=${t.token}`, 12000, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
      if (!r.ok) throw new Error('db ' + r.status);
      return r.json();
    }
    const okCode = c => /^\d{6,14}$/.test(String(c || ''));
    const slug = t => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'magasin';
    const n = v => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : undefined);
    // File d'attente hors ligne
    const queue = () => { try { return JSON.parse(localStorage.getItem(FB_Q) || '[]'); } catch { return []; } };
    const setQueue = q => { try { localStorage.setItem(FB_Q, JSON.stringify(q.slice(-200))); } catch {} };
    async function send(op) { return op.del ? req('DELETE', op.path) : req('PUT', op.path, op.body); }
    let flushing = null, again = false;
    async function flush() {
      if (!navigator.onLine) return;
      if (flushing) { again = true; return flushing; }
      flushing = (async () => {
        do {
          again = false;
          const q = queue(); if (!q.length) break;
          const failed = [];
          for (const op of q) { try { const u = (await token()).uid; await send({ ...op, path: op.path.replace('{uid}', u) }); } catch (e) { if (/db 401/.test(e.message) && sess) { sess.exp = 0; failed.push(op); } else if (!/db 4/.test(e.message)) failed.push(op); } }
          // garde ce qui a échoué + ce qui a été ajouté pendant l'envoi
          const sentPaths = new Set(q.filter(o => !failed.includes(o)).map(o => o.path + JSON.stringify(o.body)));
          setQueue(queue().filter(o => !sentPaths.has(o.path + JSON.stringify(o.body))));
          if (failed.length) break;
        } while (again);
      })();
      try { await flushing; } finally { flushing = null; }
    }
    function push(op) { const q = queue().filter(x => x.path !== op.path); q.push(op); setQueue(q); flush().catch(() => {}); }
    window.addEventListener('online', () => flush().catch(() => {}));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) flush().catch(() => {}); });
    setTimeout(() => flush().catch(() => {}), 4000);
    let offertes = 0, ajouts = 0; const on = () => S.share !== false;
    return {
      on, okCode,
      // Envoie la version de ce téléphone d'un produit (n'écrase jamais celle des autres)
      async shareProduct(f) {
        if (!on() || !f || !okCode(f.code) || f.kcal == null || !f.name) return;
        const sur = isChecked(f); if (!sur && !own(f.img)) return; // on ne diffuse que des valeurs vérifiées avec le paquet ou saisies à la main, et les photos prises avec le téléphone
        let body = this.payload(f); const sig = hashStr(JSON.stringify(body));
        if (!sur) try { const moi = (await req('GET', `products/${f.code}`))?.v?.[(await token()).uid]; if (moi && moi.cat !== 'photo') body = { ...moi, img: body.img }; } catch { return; } // j'avais déjà vérifié ce produit : je garde ces valeurs, j'ajoute juste la photo
        // photo venue d'Open Food Facts : une copie réduite part avec le produit, pour que la base ait sa propre image
        let sansPhoto = false;
        if (!body.img && /^https:/.test(f.img || '')) try { const m = await miniPhoto(f.img); if (m.length < 60000) body.img = m; else sansPhoto = true; } catch { sansPhoto = true; }
        if (sansPhoto && S.cloudSync?.[f.key] === 'v3-') return; // déjà envoyé, il ne manque que la photo
        push({ path: `products/${f.code}/v/{uid}`, body: { ...body, t: { '.sv': 'timestamp' } } });
        // entrée légère de l'index de recherche (nom, marque, kcal, protéines)
        if (sur) { const ix = { n: body.name, k: body.kcal, p: body.prot, g: body.base, l: body.liquid }; if (body.brand) ix.b = body.brand; push({ path: `index/${f.code}/{uid}`, body: ix }); }
        (S.cloudSync = S.cloudSync || {})[f.key] = sansPhoto ? 'v3-' : 'v3' + sig; save(); // « v3- » : photo à renvoyer à la prochaine ouverture
      },
      payload(f) {
        const nut = {}; for (const k of ['sugar', 'fat', 'sat', 'fiber', 'salt']) { const v = n(f.nut?.[k]); if (v != null && v >= 0 && v <= 100) nut[k] = v; }
        const body = { name: String(f.name).slice(0, 120), kcal: n(f.kcal), prot: n(f.prot) ?? 0, base: f.base === 'portion' ? 'portion' : 'g', liquid: !!f.liquid };
        if (f.brand) body.brand = String(f.brand).slice(0, 80);
        if (Object.keys(nut).length) body.nut = nut;
        if (f.ns && /^[a-e]$/.test(f.ns)) body.ns = f.ns;
        if ([1, 2, 3, 4].includes(f.nova)) body.nova = f.nova;
        if (f.cat) body.cat = String(f.cat).slice(0, 20);
        if (!isChecked(f)) body.cat = 'photo'; // photo partagée sans avoir vérifié les valeurs : seule l'image compte pour les autres
        for (const k of ['serving', 'pieceW', 'slice', 'tsp', 'pkg', 'pkgSlices', 'pkgPieces']) { const v = n(f[k]); if (v > 0 && v <= ({ serving: 5000, pieceW: 5000, slice: 1000, tsp: 100, pkg: 20000 }[k] || 500)) body[k] = v; }
        if (typeof f.img === 'string' && f.img.startsWith('data:image/') && f.img.length < 60000) body.img = f.img;
        return body;
      },
      // À l'ouverture : publie les produits à code-barres (et leurs prix) nouveaux ou modifiés depuis le dernier envoi
      syncAll() {
        if (!on() || !navigator.onLine) return 0;
        const done = S.cloudSync = S.cloudSync || {}; let sent = 0, suite = Promise.resolve(); // un produit à la fois
        for (const f of Object.values(S.foods)) {
          if (sent >= 20) break;
          if (!okCode(f.code) || f.kcal == null || !f.name || f.kcal > 3000 || (f.prot || 0) > 300) continue;
          const h = 'v3' + hashStr(JSON.stringify(this.payload(f)));
          if (done[f.key] !== h && (isChecked(f) || own(f.img))) { suite = suite.then(() => this.shareProduct(f)).catch(() => {}); sent++; }
          for (const pr of f.prices || []) {
            const pk = f.key + '|' + norm(pr.store), ph = hashStr(pr.price + '|' + pr.d);
            if (done[pk] !== ph) { this.sharePrice(f.code, pr.store, pr.price, pr.d); done[pk] = ph; }
          }
        }
        save(); return sent;
      },
      sharePrice(code, store, price, d) {
        if (!on() || !okCode(code) || !(price > 0) || price > 500 || !store) return;
        push({ path: `prices/${code}/{uid}/${slug(store)}`, body: { store: String(store).slice(0, 40), price: n(price), d: /^\d{4}-\d\d-\d\d$/.test(d || '') ? d : todayKey(), t: { '.sv': 'timestamp' } } });
      },
      report(code) { if (okCode(code)) push({ path: `reports/${code}/{uid}`, body: true }); },
      deletePrice(code, store) { if (on() && okCode(code) && store) push({ path: `prices/${code}/{uid}/${slug(store)}`, body: null, del: true }); },
      // Meilleure version d'un produit : celle que le plus de gens ont entrée à l'identique
      async product(code) {
        if (!okCode(code) || !navigator.onLine) return null;
        const [p, rep] = await Promise.all([req('GET', `products/${code}`).catch(() => null), req('GET', `reports/${code}`).catch(() => null)]);
        const tous = Object.values(p?.v || {}).filter(v => v && v.kcal != null && v.name), vs = tous.filter(v => v.cat !== 'photo'), pic = tous.filter(v => own(v.img)).sort((a, b) => (b.t || 0) - (a.t || 0))[0]?.img || null;
        if (!vs.length) return pic ? { photoOnly: true, img: pic } : null;
        const groups = new Map();
        for (const v of vs) { const k = Math.round(v.kcal) + '|' + Math.round(v.prot || 0); const g = groups.get(k) || []; g.push(v); groups.set(k, g); }
        const best = [...groups.values()].sort((a, b) => b.length - a.length || Math.max(...b.map(x => x.t || 0)) - Math.max(...a.map(x => x.t || 0)))[0];
        const v = [...best].sort((a, b) => (b.t || 0) - (a.t || 0))[0];
        const reports = Object.keys(rep || {}).length;
        if (reports >= 3 && reports > best.length) return null;
        const merged = { ...v };
        for (const x of vs) for (const k of ['img', 'pieceW', 'slice', 'tsp', 'pkg', 'pkgSlices', 'pkgPieces', 'serving', 'nut', 'ns', 'nova', 'cat']) if (merged[k] == null && x[k] != null) merged[k] = x[k];
        if (!merged.img && pic) merged.img = pic;
        return { ...merged, confirmations: best.length, contributors: vs.length };
      },
      // Photo d'un produit dans la base (la plus récente)
      async photo(code) {
        if (!okCode(code) || !navigator.onLine) return null;
        const p = await req('GET', `products/${code}`).catch(() => null);
        return Object.values(p?.v || {}).filter(v => typeof v?.img === 'string' && v.img.startsWith('data:image/')).sort((a, b) => (b.t || 0) - (a.t || 0))[0]?.img || null;
      },
      // Un produit de la base n'a pas de photo et ce téléphone l'a trouvée : une copie réduite est ajoutée pour tout le monde (60 par ouverture)
      async offrirPhoto(code, url) {
        const x = idx.list?.find(y => y.code === String(code)); if (!on() || !x || offertes >= 60) return; offertes++;
        try {
          const img = own(url) ? url : await miniPhoto(url); if (img.length >= 60000) return;
          const p = await req('GET', `products/${code}`), vs = p?.v || {}; if (Object.values(vs).some(v => own(v?.img))) return;
          const moi = vs[(await token()).uid]; // déjà une fiche à moi : je garde ses valeurs et j'ajoute la photo
          push({ path: `products/${code}/v/{uid}`, body: { ...(moi || { name: String(x.n).slice(0, 120), kcal: n(x.k), prot: n(x.p) ?? 0, base: x.g === 'portion' ? 'portion' : 'g', liquid: !!x.l, cat: 'photo' }), img, t: { '.sv': 'timestamp' } } }); ajouts++;
        } catch {}
      },
      get ajouts() { return ajouts; },
      // Index de recherche de toute la base (gardé 10 min en mémoire et sur le téléphone)
      async loadIndex(force) {
        const now = Date.now();
        if (!force && idx.list && now - idx.at < 600e3) return idx.list;
        if (!idx.list) { try { const c = JSON.parse(localStorage.getItem('lightbody.fbidx') || 'null'); if (c) { idx.list = c.list; idx.at = c.at; if (now - c.at < 600e3) return idx.list; } } catch {} }
        if (!navigator.onLine) return idx.list || [];
        if (idx.p) return idx.p;
        idx.p = req('GET', 'index').then(all => {
          const list = [];
          for (const [code, us] of Object.entries(all || {})) {
            const vs = Object.values(us || {}).filter(v => v && v.n && v.k != null); if (!vs.length) continue;
            const g = new Map(); for (const v of vs) { const k = Math.round(v.k) + '|' + Math.round(v.p || 0); g.set(k, [...(g.get(k) || []), v]); }
            const best = [...g.values()].sort((a, b) => b.length - a.length)[0], v = best[0];
            list.push({ code, n: v.n, b: v.b || '', k: v.k, p: v.p || 0, g: v.g || 'g', l: !!v.l, c: best.length, s: norm(v.n + ' ' + (v.b || '')) });
          }
          idx.list = list; idx.at = Date.now();
          try { localStorage.setItem('lightbody.fbidx', JSON.stringify({ list, at: idx.at })); } catch {}
          return list;
        }).catch(() => { idx.list = idx.list || []; idx.at = Date.now() - 540e3; return idx.list; }).finally(() => { idx.p = null; });
        return idx.p;
      },
      search(words) {
        if (!idx.list || !words.length) return [];
        return idx.list.filter(x => relevance(x.s, words) > 0)
          .map(x => ({ key: 'off:' + x.code, code: x.code, name: x.n, brand: x.b, kcal: x.k, prot: x.p, base: x.g, liquid: x.l, cloud: { n: x.c }, viaCloud: true, img: photoOf.get(x.code) || null }));
      },
      get indexReady() { return !!idx.list; }, get liste() { return idx.list || []; },
      // Dernier prix vu dans chaque magasin par la communauté
      async prices(code) {
        if (!okCode(code) || !navigator.onLine) return [];
        const all = await req('GET', `prices/${code}`).catch(() => null);
        const by = new Map();
        for (const u of Object.values(all || {})) for (const x of Object.values(u || {})) {
          if (!x || !(x.price > 0) || !x.store) continue;
          const k = slug(x.store), cur = by.get(k);
          if (!cur || (x.t || 0) > (cur.t || 0)) by.set(k, { ...x, n: (cur?.n || 0) + 1 }); else cur.n++;
        }
        return [...by.values()].sort((a, b) => a.price - b.price);
      }
    };
  })();
  function hashStr(t) { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return h.toString(36); }
  setTimeout(() => { try { cloud.syncAll(); } catch {} }, 5000);
  // Copie réduite d'une photo d'Open Food Facts (CC BY-SA) : 160 px, quelques Ko
  async function miniPhoto(url, ms = 9000) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
    try {
      const x = await fetch(url, { mode: 'cors', credentials: 'omit', signal: c.signal }); if (!x.ok) throw new Error('photo ' + x.status);
      const u = URL.createObjectURL(await x.blob());
      try {
        const im = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = u; });
        const k = Math.min(1, 160 / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k));
        const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(im, 0, 0, cv.width, cv.height);
        return cv.toDataURL('image/jpeg', .72);
      } finally { URL.revokeObjectURL(u); }
    } finally { clearTimeout(t); }
  }
  // Produit de la base lightBODY → fiche aliment de l'appli
  function fromCloud(code, c) {
    return { key: 'off:' + code, code, name: c.name, brand: c.brand || '', base: c.base || 'g', liquid: !!c.liquid, kcal: c.kcal, prot: c.prot ?? 0,
      nut: c.nut || {}, ns: c.ns || null, nova: c.nova || null, cat: c.cat || null, img: c.img || null, serving: c.serving || null,
      pieceW: c.pieceW, slice: c.slice, tsp: c.tsp, pkg: c.pkg, pkgSlices: c.pkgSlices, pkgPieces: c.pkgPieces, cloud: { n: c.confirmations } };
  }

  // ---------- Open Food Facts ----------
  const OFF = 'https://world.openfoodfacts.org';
  // fetch avec délai maximum (réseau faible en magasin ou à la salle)
  function fetchT(url, ms = 9000, opts = {}) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
    opts.signal?.addEventListener('abort', () => c.abort());
    return fetch(url, { ...opts, signal: c.signal }).then(async r => { const b = await r.text(); return { ok: r.ok, status: r.status, json: async () => JSON.parse(b) }; }).finally(() => clearTimeout(t));
  }
  const U = f => f.liquid ? 'ml' : 'g'; // unité d'un aliment : ml pour les boissons
  const per = f => f.base === 'g' ? `100 ${U(f)}` : 'portion';
  const FIELDS = 'code,product_name,product_name_fr,generic_name_fr,brands,nutriments,serving_quantity,image_front_small_url,image_front_url,categories_tags,product_quantity_unit,product_quantity,quantity,serving_size,nutriscore_grade,nova_group,image_nutrition_url,lang,lc,images,categories';
  function isDrink(p) {
    const u = (p.product_quantity_unit || '').toLowerCase();
    if (u === 'ml') return true;
    if (u === 'g') return false;
    if (/\d\s*(ml|cl|l)\b/i.test(p.quantity || '')) return true;
    return (p.categories_tags || []).includes('en:beverages');
  }
  // Poids d'une cuillère à soupe d'après la portion indiquée (« 2 cuillères à soupe (14 g) », « 15 g (1 c. à s.) »…)
  function pieceFromServing(p, re, min, max) {
    const txt = String(p.serving_size || ''), sq = num(p.serving_quantity);
    const m = txt.match(re);
    if (!m || !sq) return null;
    const n = num(m[1]) || 1, g = sq / n;
    return g >= min && g <= max ? r1(g) : null;
  }
  const RE_TBSP = /(\d+(?:[.,]\d+)?)?\s*(?:cuill[eè]res?\s*à\s*soupe|c\.?\s*à\s*s(?:oupe)?\.?|cas\b|tbsp|tablespoons?)/i;
  const RE_TSP = /(\d+(?:[.,]\d+)?)?\s*(?:cuill[eè]res?\s*à\s*caf[eé]|c\.?\s*à\s*c(?:af[eé])?\.?|cac\b|tsp|teaspoons?)/i;
  // Cuillère à café : lue sur la portion, sinon ≈ 1/3 d'une cuillère à soupe
  const tspFromOff = p => pieceFromServing(p, RE_TSP, 1, 15) || (() => { const t = pieceFromServing(p, RE_TBSP, 3, 40); return t ? r1(t / 3) : null; })();
  // Nombre de tranches du paquet (« 500 g - 24 tranches ») et poids d'une tranche qui en découle
  function slicesInPackage(p) {
    const m = String(p.quantity || '').match(/(\d+)\s*(?:tranches?|tr\.|slices?)/i);
    return m ? Number(m[1]) : null;
  }
  function sliceFromPackage(p) {
    const n = slicesInPackage(p), pq = num(p.product_quantity);
    if (!n || !pq) return null;
    const g = pq / n;
    return g >= 5 && g <= 120 ? r1(g) : null;
  }
  const RE_SLICE = /(\d+(?:[.,]\d+)?)?\s*(?:tranches?|tr\.|slices?)/i;
  // Calories cohérentes ? Les fiches collaboratives ont parfois des kJ à la place des kcal, ou rien du tout.
  // On compare avec 4 × protéines + 4 × glucides + 9 × lipides + 2 × fibres (+ alcool).
  function saneKcal(kcal, kj, m, alc = 0, sweet = false) {
    const known = m.prot != null && m.carbs != null && m.fat != null, est = known ? 4 * m.prot + 4 * m.carbs + 9 * m.fat + 2 * (m.fiber || 0) + alc : null;
    const near = v => v != null && est != null && Math.abs(v - est) <= Math.max(25, est * .2);
    if (kcal == null && kj != null) kcal = kj / 4.184;
    if (kcal != null && kcal < 0) kcal = null;
    if (kcal == null) return est != null && est > 0 ? { kcal: est, note: 'calc' } : { kcal: null };
    if (known && !near(kcal)) {
      if (near(kcal / 4.184)) return { kcal: kcal / 4.184, note: 'kj' };
      if (near(kcal * 4.184)) return { kcal: kcal * 4.184, note: 'kj' };
      if (kcal > 950) return { kcal: est, note: 'calc' };
      if (!sweet && Math.abs(kcal - est) > Math.max(60, est * .35)) return { kcal, note: 'doute' };
    }
    if (kcal > 950) return kcal / 4.184 <= 950 ? { kcal: kcal / 4.184, note: 'kj' } : { kcal: null };
    return { kcal };
  }
  const NOTES = { kj: 'Les calories de la fiche étaient dans la mauvaise unité (kJ / kcal) : je les ai converties.', calc: 'Calories absentes ou fausses sur la fiche : je les ai calculées avec les protéines, glucides et lipides.', estime: 'Cette fiche n’a pas les vraies valeurs de l’étiquette : Open Food Facts les a estimées d’après les ingrédients. Prends le tableau en photo pour avoir les bonnes.', doute: 'Les calories et les macros de cette fiche ne collent pas : compare avec l’étiquette.' };
  function fromOff(p) {
    if (!p.categories_tags && Array.isArray(p.categories)) p = { ...p, categories_tags: p.categories }; // leur nouveau moteur de recherche a renommé ce champ
    const n = p.nutriments || {};
    // Structure récente d'Open Food Facts : chaque valeur dit d'où elle vient. « estimate » = calculée d'après les ingrédients, pas lue sur le paquet : on l'écarte
    const ag = p.nutrition?.aggregated_set, A = ag && /^100/.test(ag.per || '') && ag.preparation !== 'prepared' && ag.nutrients && Object.keys(ag.nutrients).length ? ag.nutrients : null, guess = k => A?.[k]?.source === 'estimate';
    const estim = !!A && (guess('energy-kcal') || guess('energy-kj') || guess('energy') || guess('proteins')), ok3 = k => A && !estim ? (A[k] && !guess(k) ? num(A[k].value) : null) : undefined;
    const sq = num(p.serving_quantity), g100 = k => { const v = k === 'energy' ? ok3('energy-kj') ?? ok3('energy') : ok3(k); return v !== undefined ? v : old100(k); }, old100 = k => num(n[k + '_100g']) ?? (sq > 0 && num(n[k + '_serving']) != null ? Math.round(num(n[k + '_serving']) / sq * 1000) / 10 : null); // valeurs données seulement par portion
    const mc = { prot: g100('proteins'), carbs: g100('carbohydrates'), sugar: g100('sugars'), fat: g100('fat'), sat: g100('saturated-fat'), fiber: g100('fiber'), salt: g100('salt') };
    for (const k in mc) if (mc[k] != null && (mc[k] < 0 || mc[k] > 100)) mc[k] = null;
    if (mc.sat != null && mc.fat != null && mc.sat > mc.fat + .5) mc.sat = null;
    if (mc.sugar != null && mc.carbs != null && mc.sugar > mc.carbs + .5) mc.sugar = null;
    const { kcal, note } = saneKcal(g100('energy-kcal'), g100('energy'), mc, (num(n.alcohol_100g) || 0) * 5.5, /edulc|sans sucre|sugar.?free|zero|polyol|maltitol|xylitol|chewing/i.test([p.product_name, p.product_name_fr].map(txt).join(' ') + (p.categories_tags || []).join(' ')));
    const name = txt(p.product_name_fr) || txt(p.product_name) || txt(p.generic_name_fr);
    if (!name) return null;
    const ph = photosOff(p), lab = typeof p.image_nutrition_url === 'string' && /^https:\/\//.test(p.image_nutrition_url) ? p.image_nutrition_url : null;
    return { key: 'off:' + p.code, code: p.code, name: name.trim(), brand: txt(p.brands).split(',')[0].trim(), base: 'g',
      kcal: kcal != null ? r0(kcal) : null, prot: mc.prot != null ? r1(mc.prot) : null, ...(estim ? { note: 'estime' } : note ? { note } : {}), ...(lab ? { lab } : {}), serving: sq > 0 && sq < 3000 ? sq : null, ...(ph.copie ? { img2: ph.copie } : {}), img: ph.direct, liquid: isDrink(p), tsp: tspFromOff(p), slice: pieceFromServing(p, RE_SLICE, 5, 120) || sliceFromPackage(p), pkg: num(p.product_quantity) || null, pkgSlices: slicesInPackage(p), servingText: (p.serving_size || '').trim() || null,
      nut: { carbs: mc.carbs, sugar: mc.sugar, fat: mc.fat, sat: mc.sat, fiber: mc.fiber, salt: mc.salt },
      ns: /^[a-e]$/.test(p.nutriscore_grade || '') ? p.nutriscore_grade : null, nova: num(p.nova_group), cat: catFromTags(p.categories_tags) };
  }
  // UPC-A (12 chiffres) → EAN-13, comme sur Open Food Facts
  const cleanCode = c => { c = String(c).replace(/\D/g, ''); return c.length === 12 && validCode('0' + c) ? '0' + c : c; };
  const differ = (a, b) => Math.abs((a.kcal || 0) - (b.kcal || 0)) > Math.max(6, (b.kcal || 0) * .04) || Math.abs((a.prot || 0) - (b.prot || 0)) > Math.max(.35, (b.prot || 0) * .05);
  // Fiche complète d'un produit : v2 pour l'essentiel, v3 en plus pour savoir quelles valeurs viennent vraiment de l'étiquette
  async function offProduct(code) {
    const u = encodeURIComponent(code), [j, x] = await Promise.all([fetchT(`${OFF}/api/v2/product/${u}.json?fields=${FIELDS}`, 10000).then(r => { if (!r.ok && r.status !== 404) throw new Error('fiche ' + r.status); return r.json(); }).catch(e => offParRecherche(code).then(k => { if (k) return k; throw e; })),
      fetchT(`${OFF}/api/v3.5/product/${u}.json?fields=nutrition`, 7000).then(r => r.json()).catch(() => null)]);
    if (j.product && x?.product?.nutrition) j.product.nutrition = x.product.nutrition;
    return j;
  }
  // Fiche injoignable : le moteur de recherche d'Open Food Facts, sur un autre serveur, connaît les mêmes produits
  async function offParRecherche(code) {
    if (!/^\d{6,14}$/.test(code)) return null;
    const h = (await (await fetchT(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(`code:"${code}"`)}&page_size=1&langs=fr,en&fields=${FIELDS}`, 9000)).json().catch(() => ({}))).hits || [];
    return h[0] && String(h[0].code).replace(/^0+/, '') === String(code).replace(/^0+/, '') ? { status: 1, product: { ...h[0], code } } : null;
  }
  const isChecked = f => !!f.checked || f.note === null; // vérifié avec le paquet, ou saisi à la main
  async function lookup(code) {
    code = cleanCode(code);
    if (scanHook) { const h = scanHook; scanHook = null; return h(code); }
    if (S.foods['off:' + code]) return openFood(S.foods['off:' + code]);
    openSheet(`<h3>Recherche…</h3><p class="soft">Code ${esc(code)}</p><div class="spinner"></div>`);
    const tag = $('#sheetBody').firstElementChild; // si le panneau change entre-temps, on n'écrase pas ce que tu fais
    let f = null, offDown = false, c = null;
    const [j, cc] = await Promise.all([offProduct(code).catch(() => { offDown = true; return {}; }), cloud.product(code).catch(() => null)]);
    c = cc;
    if (!tag.isConnected || !$('#sheet').classList.contains('open')) return;
    try { f = j.status === 1 ? fromOff(j.product) : null; if (f) f.rv = Date.now(); } catch {}
    if (c?.photoOnly) { if (f && (!f.img || offKo)) f.img = c.img; }
    else if (c) {
      const cf = fromCloud(code, c), trust = !f || f.kcal == null || ['doute', 'calc', 'estime'].includes(f.note) || differ(cf, f); // une valeur différente dans notre base = quelqu'un l'a corrigée avec le paquet
      if (trust) f = { ...cf, name: cf.name || f?.name, brand: cf.brand || f?.brand || '', img: cf.img || f?.img || null, ...(f?.lab ? { lab: f.lab } : {}) };
      else for (const k of ['img', 'pieceW', 'slice', 'tsp', 'pkg', 'pkgSlices', 'pkgPieces', 'serving', 'cat']) if (f[k] == null && cf[k] != null) f[k] = cf[k];
    }
    if (f && f.kcal != null) return openFood(f);
    if (!f && offDown) return openSheet(`<h3>${navigator.onLine ? 'Pas de réponse' : 'Pas de connexion'}</h3>
      <p class="soft">Je n’ai pas pu vérifier le code ${esc(code)} : le produit existe peut-être, le réseau est juste trop faible ici.</p>
      <button class="btn primary" id="lkRetry">Réessayer</button>
      <div class="grid2"><button class="btn" data-act="search">${ico('search')}Chercher par nom</button><button class="btn" id="lkMan">${ico('plus')}Étiquette</button></div>`),
      $('#lkRetry').onclick = () => lookup(code), $('#lkMan').onclick = () => manualForm({ code, msg: 'Entre les valeurs de l’étiquette, elles seront mémorisées :' });
    // code qui commence par 2 : imprimé par le magasin (boucherie, fromage à la coupe…), il contient le poids ou le prix, pas les valeurs
    if (!f && /^2\d{12}$/.test(code)) return openSheet(`<h3>Produit pesé en magasin</h3>
      <p class="soft">Ce code est imprimé par le magasin (boucherie, fromage, fruits…) : il contient le prix ou le poids, pas les valeurs nutritionnelles.</p>
      <button class="btn primary" data-act="search">${ico('search')}Chercher l’aliment par son nom</button><button class="btn" id="lkMan">${ico('plus')}Entrer les valeurs</button>`),
      $('#lkMan').onclick = () => manualForm({ code });
    manualForm({ code, name: f?.name, brand: f?.brand, img: f?.img, liquid: f?.liquid, msg: f ? 'Produit trouvé mais sans valeurs nutritionnelles. Complète avec l’étiquette :' : 'Produit inconnu. Prends l’étiquette en photo ou entre les valeurs, il sera mémorisé pour la prochaine fois :' });
  }

  // ---------- Scanner (caméra en direct + photo + lecture des chiffres) ----------
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
  // Code EAN/UPC valide (longueur + chiffre de contrôle)
  function validCode(c) {
    if (!/^\d+$/.test(c) || ![8, 12, 13].includes(c.length)) return false;
    const d = c.split('').map(Number), check = d.pop();
    let sum = 0;
    for (let i = d.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += d[i] * w;
    return (10 - sum % 10) % 10 === check;
  }
  let detectorP = null;
  function getDetector() {
    if (detectorP) return detectorP;
    detectorP = (async () => {
      // Détecteur natif quand il gère les EAN (Android/Chrome), sinon ZXing en WebAssembly (iPhone)
      if ('BarcodeDetector' in window) {
        try {
          const ok = await window.BarcodeDetector.getSupportedFormats();
          if (FORMATS.every(f => ok.includes(f))) return new window.BarcodeDetector({ formats: FORMATS });
        } catch {}
      }
      const api = window.BarcodeDetectionAPI;
      if (!api) throw new Error('lib');
      const wasm = new URL('vendor/zxing_reader.wasm', location.href).href;
      api.setZXingModuleOverrides({ locateFile: (path, prefix) => path.endsWith('.wasm') ? wasm : prefix + path });
      return new api.BarcodeDetector({ formats: FORMATS });
    })();
    detectorP.catch(() => { detectorP = null; });
    return detectorP;
  }
  async function detectIn(src) {
    const det = await getDetector();
    const res = await det.detect(src);
    for (const r of res) {
      let v = String(r.rawValue || '').replace(/\D/g, '');
      if (v.length === 12 && validCode('0' + v)) v = '0' + v; // UPC-A → EAN-13
      if (validCode(v)) return v;
    }
    return null;
  }

  // Lecture des chiffres imprimés sous le code-barres (OCR, chargé seulement si besoin)
  function loadScript(src) {
    return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
  }
  // Lecture de texte sur le téléphone (ocr-worker.js) : rien n'est envoyé. ≈ 20 Mo téléchargés à la première photo, puis gardés.
  let ocrW = null, ocrN = 0, ocrIdle = 0; const ocrJobs = new Map();
  function ocrStop(err) { ocrW?.terminate(); ocrW = null; for (const j of ocrJobs.values()) j.ko(err || new Error('arrêt')); ocrJobs.clear(); }
  function ocrSend(msg, tr, prog) {
    if (!ocrW) {
      ocrW = new Worker('ocr-worker.js?v=' + APP_VERSION, { type: 'module' });
      ocrW.onerror = e => { e.preventDefault?.(); ocrStop(new Error('le moteur n’a pas démarré')); };
      ocrW.onmessage = ({ data: d }) => {
        if (d.load != null) return ocrJobs.forEach(j => j.prog?.('load', d.load));
        const j = ocrJobs.get(d.id); if (!j) return;
        if (d.prog != null) return j.prog?.('read', d.prog);
        ocrJobs.delete(d.id); d.ok ? j.ok(d.res) : j.ko(new Error(d.err));
        clearTimeout(ocrIdle); ocrIdle = setTimeout(() => { if (!ocrJobs.size) ocrStop(); }, 120e3); // libère la mémoire du téléphone
      };
    }
    clearTimeout(ocrIdle);
    return new Promise((ok, ko) => { const id = ++ocrN; ocrJobs.set(id, { ok, ko, prog }); ocrW.postMessage({ id, ...msg }, tr || []); });
  }
  const ocrWarm = prog => ocrSend({ warm: true }, null, prog);
  function ocrRead(canvas, opts, prog) {
    const w = canvas.width, h = canvas.height, d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    return ocrSend({ w, h, data: d, opts: opts || {} }, [d.buffer], prog);
  }
  // déjà téléchargé sur ce téléphone ?
  const ocrReady = async () => { try { return !!(await caches.match('vendor/ocr/fin.gz')); } catch { return false; } };
  // Cherche un code valide dans le texte lu (les chiffres sont souvent groupés : 3 017620 422003)
  function codeFromText(txt) {
    const lines = txt.split(/\n/).map(l => l.replace(/[^\d]/g, ''));
    const all = [...lines, lines.join('')];
    for (const len of [13, 8, 12]) for (const l of all) for (let i = 0; i + len <= l.length; i++) {
      const c = l.slice(i, i + len);
      if (validCode(c)) return len === 12 ? '0' + c : c;
    }
    return null;
  }
  function toCanvas(src, maxW) {
    const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height;
    const k = Math.min(1, maxW / w), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  // Partie centrale d'une image, agrandie (et tournée de 90° si besoin)
  function cropCanvas(src, fw, fh, W, rot) {
    const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height, cw = w * fw, ch = h * fh, k = Math.min(3, W / (rot ? ch : cw));
    const c = document.createElement('canvas'); c.width = Math.round((rot ? ch : cw) * k); c.height = Math.round((rot ? cw : ch) * k);
    const g = c.getContext('2d'); if (rot) { g.translate(c.width, 0); g.rotate(Math.PI / 2); }
    g.drawImage(src, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cw * k, ch * k); return c;
  }
  async function ocrCode(canvas, prog) {
    const { lines } = await ocrRead(canvas, { mode: 'num' }, prog), L = lines.filter(l => /\d/.test(l.t)).sort((a, b) => Math.abs(a.q[0][1] - b.q[0][1]) > a.h * .6 ? a.q[0][1] - b.q[0][1] : a.q[0][0] - b.q[0][0]);
    // d'abord ligne par ligne, puis les morceaux d'une même rangée recollés (« 3 » « 017620 » « 422003 »)
    const rows = []; for (const l of L) { const r = rows[rows.length - 1]; if (r && Math.abs(l.q[0][1] - r.y) < l.h * .6) r.t += l.t; else rows.push({ y: l.q[0][1], t: l.t }); }
    return codeFromText([...L.map(l => l.t), ...rows.map(r => r.t)].join('\n'));
  }

  // ——— Photo d'étiquette nutritionnelle → valeurs pour 100 g ———
  function loadImg(file) {
    return new Promise((res, rej) => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => { res(i); setTimeout(() => URL.revokeObjectURL(u), 60e3); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('image')); }; i.src = u; });
  }
  let etiP = null;
  const labelLib = () => etiP || (etiP = (window.lireEtiquette ? Promise.resolve() : loadScript('etiquette.js?v=' + APP_VERSION)).then(() => window.lireEtiquette).catch(e => { etiP = null; throw e; }));
  // src : image déjà chargée. Renvoie { vals, base, doubt, ok, per, portion…, crop : la zone du tableau remise droite }
  async function readLabel(src, prog) {
    const c = toCanvas(src, 3200 * Math.min(1, (src.naturalWidth || src.width) / (src.naturalHeight || src.height))), [res, lire] = await Promise.all([ocrRead(c, {}, prog), labelLib()]);
    const r = lire(res) || { vals: {}, doubt: [], n: 0 };
    try { r.crop = cropTurned(c, res, r.zone, r.H); } catch {}
    return r;
  }
  function cropTurned(c, { w, h, turned }, z, H = 20) { // la photo remise à l'endroit, recadrée sur ce qui a été lu
    const [x0, y0, x1, y1] = z ? [Math.max(0, z[0] - H), Math.max(0, z[1] - H * 2.2), Math.min(w, z[2] + H), Math.min(h, z[3] + H)] : [0, 0, w, h], k = Math.min(1.6, 900 / (x1 - x0)), o = document.createElement('canvas');
    o.width = Math.round((x1 - x0) * k); o.height = Math.round((y1 - y0) * k); const g = o.getContext('2d'); g.imageSmoothingQuality = 'high'; g.scale(k, k); g.translate(-x0, -y0);
    if (turned === 90) { g.translate(w, 0); g.rotate(Math.PI / 2); } else if (turned === 270) { g.translate(0, h); g.rotate(-Math.PI / 2); } else if (turned === 180) { g.translate(w, h); g.rotate(Math.PI); }
    g.drawImage(c, 0, 0); return o.toDataURL('image/jpeg', .8);
  }
  async function productThumb(file) {
    const im = await loadImg(file), w = im.naturalWidth, h = im.naturalHeight, s = Math.min(w, h), c = document.createElement('canvas');
    c.width = c.height = 200;
    c.getContext('2d').drawImage(im, (w - s) / 2, (h - s) / 2, s, s, 0, 0, 200, 200);
    return c.toDataURL('image/jpeg', .72);
  }

  let cam = null; // { stream, raf, timer, stopped }
  function stopScanner() {
    if (!cam) return;
    cam.stopped = true; clearTimeout(cam.timer);
    cam.stream?.getTracks().forEach(t => t.stop());
    cam = null;
  }
  var scanHook = null; // pendant les courses : le code scanné revient à l'article en cours au lieu d'ouvrir la fiche
  function found(code, how) {
    stopScanner();

    buzz('success');
    toast(`${how} : ${code}`);
    lookup(code);
  }
  let stockMode = false; // « stocker » depuis Aliments : on enregistre le produit sans l'ajouter au journal
  function openScanner() {
    openSheet(`<h3>Scanner un produit</h3>
      <div class="cam"><video id="camVideo" playsinline muted autoplay></video><div class="aim"></div></div>
      <div class="scan-status" id="scanStatus">Démarrage de la caméra…</div>
      <div class="grid2">
        <button class="btn" type="button" id="btnDigits">${ico('search')}Lire les chiffres</button>
        <label class="btn">${ico('scan')}Prendre une photo<input type="file" accept="image/*" capture="environment" id="photoInput" hidden></label>
      </div>
      <button class="btn sm ghost" type="button" id="btnTorch" hidden>Lampe</button>
      <form id="codeForm" class="qty"><label class="f">Ou tape le code<input id="codeInput" inputmode="numeric" placeholder="3017620422003"></label><button class="btn" type="submit" style="height:52px">OK</button></form>
      ${scanHook ? '' : `<div class="orrow"><span class="muted">Pas de code-barres ?</span><button type="button" class="linkbtn" data-act="${stockMode ? 'searchstock' : 'search'}">Chercher</button><button type="button" class="linkbtn" data-act="${stockMode ? 'manualstock' : 'manual'}">À la main</button></div>`}`, stopScanner);
    const status = t => { const s = $('#scanStatus'); if (s) s.textContent = t; };
    $('#codeForm').addEventListener('submit', e => {
      e.preventDefault(); e.stopPropagation();
      const c = $('#codeInput').value.replace(/\D/g, '');
      if (c.length < 6) return toast('Code trop court');
      if ([8, 12, 13].includes(c.length) && !validCode(c) && $('#codeInput').dataset.warn !== c) { $('#codeInput').dataset.warn = c; return toast('Il y a une erreur dans les chiffres : vérifie, ou touche encore OK'); }
      stopScanner(); lookup(c);
    });
    getDetector().catch(() => {}); // précharge le moteur pendant que la caméra démarre

    // Photo : code-barres d'abord, puis les chiffres
    $('#photoInput').addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      status('Analyse de la photo…');
      try {
        const img = await loadImg(file);
        let code = null;
        // image entière, puis centre agrandi, puis tournée d'un quart de tour (code photographié à la verticale)
        for (const mk of [() => toCanvas(img, 2000), () => cropCanvas(img, .6, .45, 1800), () => cropCanvas(img, .45, .6, 1800, true), () => toCanvas(img, 1100)]) { try { code = await detectIn(mk()); } catch {} if (code) break; }
        if (code) return found(code, 'Code-barres lu');
        status('Pas de code-barres net, lecture des chiffres…');
        code = await ocrCode(toCanvas(img, 1600));
        if (code) return found(code, 'Chiffres lus');
        status('Rien de lisible. Rapproche-toi du code, bien à plat et éclairé, ou tape les chiffres.');
      } catch { status('Impossible de lire la photo. Tape les chiffres sous le code-barres.'); }
      e.target.value = '';
    });

    // Chiffres depuis l'image de la caméra
    $('#btnDigits').addEventListener('click', async () => {
      const v = $('#camVideo');
      if (!cam || !v || !v.videoWidth) return toast('Utilise « Prendre une photo »');
      status('Lecture des chiffres… (la 1re fois peut prendre quelques secondes)');
      try {
        const code = await ocrCode(toCanvas(v, 1600));
        if (code) return found(code, 'Chiffres lus');
        status('Chiffres illisibles. Rapproche-toi des chiffres sous le code-barres et réessaie.');
      } catch { status('Lecture des chiffres indisponible. Tape le code.'); }
    });

    // Caméra en direct
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) return status('Caméra non disponible ici. Utilise « Prendre une photo » ou tape le code.');
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      } catch (err) {
        return status(/NotAllowed|Permission/i.test(err?.name + err?.message)
          ? 'Accès caméra refusé. Réglages iPhone → Safari → Caméra → Autoriser, ou utilise « Prendre une photo ».'
          : 'Caméra indisponible. Utilise « Prendre une photo » ou tape le code.');
      }
      const v = $('#camVideo');
      if (!v || !$('#sheet').classList.contains('open')) { stream.getTracks().forEach(t => t.stop()); return; }
      cam = { stream, stopped: false };
      v.srcObject = stream;
      try { await v.play(); } catch {}
      const track = stream.getVideoTracks()[0];
      try {
        if (track.getCapabilities?.().torch) {
          const tb = $('#btnTorch'); tb.hidden = false; let on = false;
          tb.onclick = async () => { on = !on; try { await track.applyConstraints({ advanced: [{ torch: on }] }); tb.textContent = on ? 'Éteindre la lampe' : 'Lampe'; } catch {} };
        }
        if (track.getCapabilities?.().focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      } catch {}
      try { await getDetector(); } catch { return status('Moteur de scan indisponible. Utilise « Lire les chiffres » ou tape le code.'); }
      status('Vise le code-barres, à 10–15 cm');
      const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
      let n = 0, misses = 0, prevShort = null;
      const tick = async () => {
        if (!cam || cam.stopped) return;
        if (v.readyState >= 2 && v.videoWidth) {
          const W = v.videoWidth, H = v.videoHeight;
          // alterne : bande centrale (rapide, précise), centre agrandi (petits codes, code un peu loin) et image entière
          const m = n++ % 4, full = m === 3, zoom = m === 1;
          const cw = full ? W : Math.round(W * (zoom ? .5 : .9)), ch = full ? H : Math.round(H * (zoom ? .3 : .5));
          const k = zoom ? Math.min(2, 1280 / cw) : Math.min(1, 1280 / cw);
          canvas.width = Math.round(cw * k); canvas.height = Math.round(ch * k);
          g.drawImage(v, (W - cw) / 2, (H - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
          try {
            const code = await detectIn(canvas);
            // un code court (8 chiffres) se lit plus facilement de travers : on attend de le voir deux fois
            if (code && code.length === 8 && prevShort !== code) prevShort = code;
            else if (code && cam && !cam.stopped) return found(code, 'Code-barres lu');
          } catch {}
          if (++misses === 60) status('Toujours rien ? Essaie « Lire les chiffres » ou « Prendre une photo ».');
        }
        if (cam && !cam.stopped) cam.timer = setTimeout(tick, 120);
      };
      tick();
    })();
  }

  // ---------- Recherche : mes aliments / nouveaux (aliments de base + Open Food Facts) ----------
  const norm = t => String(t || '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const BASE_CAT = { viande: 'viande', poisson: 'poisson', frais: 'laitier', surgele: 'fruitsleg', legumes: 'fruitsleg', epicerie: 'feculents' };
  const BASE_CAT_FIX = { oeufs: 'oeufs', tofu: 'autre', huile: 'mg', soja: 'mg', pb: 'mg', amandes: 'autre', miel: 'sucre', chocolat: 'sucre', creme: 'laitier', coulis: 'mg', coco: 'mg', lentilles: 'feculents', poischiches: 'feculents', haricotsr: 'feculents', pdt: 'feculents', patatedouce: 'feculents', fruitsrouges: 'fruitsleg' };
  // Portion courante des aliments de base (poids cru pour les féculents et la viande)
  const BASE_PORTION = { poulet: [130, 'filet'], dinde: [120, 'escalope'], boeuf: [125, 'steak'], blancdinde: [40, 'tranche'], jambon: [40, 'tranche'], porcfilet: [130, 'part'], lardons: [50, 'poignée'], saumon: [125, 'pavé'], cabillaud: [130, 'dos'], crevettes: [100, 'poignée'], thon: [112, 'boîte'],
    skyr: [150, 'pot'], fromblanc: [100, 'pot'], cottage: [100, 'demi-pot'], lait: [200, 'verre'], emmental: [20, 'poignée'], feta: [30, 'part'], mozza: [125, 'boule'], creme: [15, 'c. à soupe'], tofu: [100, 'demi-bloc'], riz: [70, 'portion crue'], pates: [80, 'portion crue'], avoine: [50, 'bol'], semoule: [70, 'portion crue'], quinoa: [70, 'portion crue'],
    lentilles: [70, 'portion crue'], poischiches: [130, 'demi-boîte'], haricotsr: [125, 'demi-boîte'], coulis: [100, 'louche'], huile: [10, 'c. à soupe'], soja: [10, 'c. à soupe'], pb: [15, 'c. à soupe'], amandes: [30, 'poignée'], noix: [30, 'poignée'], miel: [15, 'c. à soupe'], chocolat: [20, '2 carrés'], galettes: [8, 'galette'], pain: [40, 'tranche'], tortillas: [60, 'tortilla'],
    brocoli: [200, 'assiette'], hverts: [200, 'assiette'], epinards: [200, 'assiette'], poelee: [250, 'assiette'], choufleur: [200, 'assiette'], pois: [150, 'portion'], fruitsrouges: [100, 'bol'], pdt: [200, 'portion'], patatedouce: [200, 'portion'], salade: [50, 'assiette'], champignons: [100, 'poignée'], yaourt: [125, 'pot'], grec: [150, 'pot'], chevre: [30, 'part'], sardines: [85, 'boîte'], surimi: [16, 'bâtonnet'],
    steakhache: [100, 'steak'], merguez: [50, 'merguez'], mais: [70, 'petite boîte'], cacao: [10, 'c. à soupe'], whey: [30, 'dose'], gnocchis: [200, 'assiette'], nouilles: [70, 'portion crue'], pita: [60, 'pita'] };
  const PIECE_G = { oeufs: 60, banane: 120, pomme: 150, avocat: 170, citron: 100, tomate: 120, carotte: 80, oignon: 110, courgette: 250, concombre: 300, poivron: 160 };
  // Poids moyen d'une pièce deviné d'après le nom (œufs, fruits…)
  const PIECE_RE = [[/oeuf/, 60], [/banane/, 120], [/\bpommes?\b(?! de terre)/, 150], [/avocat/, 170], [/kiwi/, 75], [/orange/, 180],
    [/clementine|mandarine/, 70], [/citron/, 100], [/poire/, 170], [/peche|nectarine/, 150], [/abricot/, 45], [/tomate(?! cerise)/, 120], [/carotte/, 80]];
  function guessPiece(f) {
    if (f.pieceW) return f.pieceW;
    if (f.cat === 'oeufs') return 60;
    const n = norm(f.name);
    if (/coulis|jus|compote|sauce|confiture|sirop|puree|chips|biscuit|yaourt|gateau|tarte/.test(n)) return null;
    for (const [re, g] of PIECE_RE) if (re.test(n)) return g;
    return null;
  }
  // Aliments de base intégrés (non emballés : œufs, fruits, légumes, viandes…)
  function baseFood(id) {
    const x = ING[id];
    return { key: 'base:' + id, name: x.name, brand: '', base: 'g', kcal: x.kcal, prot: x.prot, liquid: LIQUID.includes(id),
      cat: BASE_CAT_FIX[id] || BASE_CAT[x.rayon] || 'autre', pieceW: PIECE_G[id] || null, generic: true, nut: { ...x.nut }, ...(BASE_PORTION[id] ? { serving: BASE_PORTION[id][0], servingLbl: BASE_PORTION[id][1] } : {}) };
  }
  // Texte d'un champ Open Food Facts qui peut être une chaîne, une liste ou un objet par langue
  const txt = v => v == null ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.map(txt).filter(Boolean).join(', ')
    : (v.fr || v.main || v.en || Object.values(v).find(x => typeof x === 'string') || '');
  // Recherche Open Food Facts : plusieurs moteurs en parallèle, les résultats s'affichent dès que le premier répond (onPart)
  const offCache = new Map();
  async function searchOFF(q, signal, page = 1, onPart) {
    const ck = norm(q) + '|' + page; if (offCache.has(ck)) return offCache.get(ck);
    const e = encodeURIComponent(q), clean = l => l.map(p => ({ ...p, brands: txt(p.brands), product_name: txt(p.product_name_fr) || txt(p.product_name), generic_name_fr: txt(p.generic_name_fr) }));
    const get = (url, ms) => fetchT(url, ms, { signal }).then(r => r.ok ? r.json() : Promise.reject(new Error('http ' + r.status))).then(j => clean(j.hits || j.products || []));
    const sal = pop => get(`https://search.openfoodfacts.org/search?q=${e}&page=${page}&page_size=60&langs=fr,en${pop ? '&sort_by=-unique_scans_n' : ''}&fields=${FIELDS}`, 9000);
    const cgi = fr => get(`${OFF}/cgi/search.pl?search_terms=${e}&search_simple=1&action=process&json=1&page=${page}&page_size=60&lc=fr&sort_by=unique_scans_n&tagtype_0=states&tag_contains_0=contains&tag_0=en:nutrition-facts-completed${fr ? '&tagtype_1=countries&tag_contains_1=contains&tag_1=en:france' : ''}&fields=${FIELDS}`, 14000);
    const wait = ms => new Promise(ok => setTimeout(ok, ms)), alive = () => { if (signal.aborted) throw new DOMException('abort', 'AbortError'); };
    const lists = [null, null, null, null];
    // alterne les sources pour ne rien perdre, sans doublons de code
    const merge = () => {
      const ls = lists.filter(Boolean), out = [], seen = new Set();
      for (let i = 0; i < Math.max(0, ...ls.map(l => l.length)); i++) for (const l of ls) { const p = l[i]; if (p && p.code && !seen.has(p.code)) { seen.add(p.code); out.push(p); } }
      return { items: out, more: ls.some(l => l.length >= 60) };
    };
    const run = (i, p) => p.then(l => { lists[i] = l; if (onPart && !signal.aborted && l.length) onPart(merge()); });
    // 0 : produits vendus en France, les plus scannés ; 1 : par popularité ; 2 : par pertinence. Le moteur classique (0) est limité en nombre de requêtes : on attend que tu aies fini de taper.
    const main = [run(1, sal(true)), run(2, sal(false)), wait(500).then(() => { alive(); return run(0, cgi(true)); })];
    await Promise.allSettled(main); alive();
    if (merge().items.length < 20) await run(3, cgi(false)).catch(() => {}); // peu de choses : on élargit au monde entier
    alive();
    if (!lists.some(Boolean)) throw new Error('offline');
    const res = merge(); offCache.set(ck, res); if (offCache.size > 40) offCache.delete(offCache.keys().next().value);
    return res;
  }
  // ---- Recherche : découpage en mots, singulier/pluriel, masculin/féminin, petits mots ignorés, synonymes ----
  const toks = t => norm(t).split(/[^a-z0-9]+/).filter(Boolean);
  const STOPW = new Set(['a', 'au', 'aux', 'le', 'la', 'les', 'l', 'de', 'du', 'des', 'd', 'un', 'une', 'en', 'et', 'ou', 'avec', 'mon', 'ma', 'mes', 'qui', 's', 'type']);
  // Racine d'un mot : « bananes » = « banane », « hachée » = « haché », « gâteaux » = « gâteau »
  const stem = w => {
    if (/^\d/.test(w)) return w;
    if (/^crues?$/.test(w)) return 'cru';
    if (w === 'pates') return w; // les pâtes ≠ la pâte ≠ le pâté
    if (w.length < 4) return w;
    let s = w.replace(/(eau|ou|eu)x$/, '$1').replace(/s$/, '').replace(/ee$/, 'e');
    if (s.length > 4) s = s.replace(/e$/, '');
    return s;
  };
  const tokCache = new Map(); // texte → mots + racines (les noms reviennent à chaque frappe)
  function tk(text) {
    let r = tokCache.get(text);
    if (!r) { const t = toks(text).filter(w => !STOPW.has(w)); r = { t, s: t.map(stem) }; if (tokCache.size > 9000) tokCache.clear(); tokCache.set(text, r); }
    return r;
  }
  // Mots d'une recherche (tableau de mots) + variantes avec les synonymes dans .alts
  function qWords(q) {
    const all = toks(q), w = all.filter(x => !STOPW.has(x)), words = w.length ? w : all, key = words.join(' ');
    words.alts = [];
    const add = s => { const v = toks(s).filter(x => !STOPW.has(x)); if (v.length && v.join(' ') !== key && !words.alts.some(a => a.join(' ') === v.join(' '))) words.alts.push(v); };
    for (const [re, to] of D.synonyms) if (words.alts.length < 6 && re.test(key)) { const v = key.replace(re, to); add(v); for (const [r2, t2] of D.synonyms) if (r2 !== re && r2.test(v) && words.alts.length < 6) add(v.replace(r2, t2)); }
    return words;
  }
  // Un mot tapé retrouvé dans un nom : 5 = même mot, 3 = début de mot, 0 = absent. Un nombre doit être identique (« 5 % » ≠ « 50 % »).
  function hitWord(T, w) {
    const s = stem(w); if (T.s.includes(s)) return 5;
    if (/^\d/.test(w) || w.length < 2) return 0;
    return T.t.some(x => x.startsWith(w)) || (s.length >= 5 && T.t.some(x => x.startsWith(s))) ? 3 : 0;
  }
  function relOne(T, words) {
    let sc = 0;
    for (const w of words) { const h = hitWord(T, w); if (!h) return 0; sc += h; }
    const first = T.s[0] === stem(words[0]) ? 2.5 : T.t[0]?.startsWith(words[0]) ? 1 : 0;
    return Math.max(0.1, sc / words.length * 2 + first - Math.min(4, (T.t.length - words.length) * 0.35));
  }
  // Pertinence d'un nom : 0 = ne correspond pas. Les noms simples et exacts passent devant ; une variante par synonyme compte un peu moins.
  function relevance(text, words) {
    if (!words.length) return 0;
    const T = tk(text); let best = relOne(T, words);
    for (const a of words.alts || []) { const r = relOne(T, a); if (r > 0) best = Math.max(best, Math.max(0.1, r - 1.5)); }
    return best;
  }
  const foodRel = (f, words) => { const a = relevance(f.name, words), b = f.brand || f.kw ? relevance(`${f.name} ${f.brand || ''} ${f.kw || ''}`, words) - .5 : 0; return Math.max(a, b, 0); };
  // Faute de frappe : si un mot n'existe nulle part, on propose le mot connu le plus proche (« yahourt », « brocolli »…)
  let vocab = null;
  function dist(a, b, max) { // distance d'édition (insertion, suppression, échange, inversion), arrêtée dès qu'elle dépasse max
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let p2 = null, p = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const c = [i]; let lo = i;
      for (let j = 1; j <= b.length; j++) {
        let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (p2 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
        c.push(v); if (v < lo) lo = v;
      }
      if (lo > max) return max + 1;
      p2 = p; p = c;
    }
    return p[b.length];
  }
  const phon = w => w.replace(/h/g, '').replace(/ph/g, 'f').replace(/qu|q/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/[cx]/g, 'k').replace(/eau|au/g, 'o').replace(/ai|ei/g, 'e').replace(/y/g, 'i').replace(/z/g, 's').replace(/(.)\1+/g, '$1').replace(/[es]+$/, '');
  // Rien avec tous les mots : on enlève les nombres, puis le mot le moins utile (« pizza 4 fromages » → « pizza fromages »)
  function loosen(words, count) {
    const tries = [words.filter(w => !/^\d/.test(w)), ...words.map((_, i) => words.filter((_, j) => j !== i)).reverse()];
    for (const t of tries) if (t.length && t.length < words.length) { const q = qWords(t.join(' ')); if (count(q)) return q; }
    return null;
  }
  function fixTypos(words) {
    if (!window.LB_CIQUAL) return null;
    if (!vocab || vocab.n !== Object.keys(S.foods).length) {
      const m = new Map(), add = (t, k) => { for (const w of tk(t).t) if (w.length >= 4 && !/^\d/.test(w)) m.set(w, (m.get(w) || 0) + k); };
      for (const r of window.LB_CIQUAL) add(r[1], 1);
      for (const x of Object.values(ING)) add(x.name, 20); for (const c of D.common) add(c.name + ' ' + c.kw, 10); for (const p of HOME_PRESETS) add(p.name, 5);
      for (const f of Object.values(S.foods)) add(f.name, 20);
      ['yaourt', 'chocolatine', 'coquillettes', 'spaghetti', 'macaroni', 'granola', 'kiri', 'danette'].forEach(w => add(w, 5));
      vocab = { n: Object.keys(S.foods).length, m, list: [...m] };
    }
    let changed = false;
    const out = words.map(w => {
      if (w.length < 4 || /^\d/.test(w)) return w;
      const sw = stem(w);
      if (vocab.m.has(w) || vocab.list.some(([v]) => v.startsWith(w) || stem(v) === sw)) return w;
      const max = w.length <= 5 ? 1 : 2, pw = phon(w); let best = null;
      for (const [v, n] of vocab.list) {
        const d = Math.min(phon(v) === pw ? .5 : 9, dist(w, v, max), v.length > w.length + 1 && w.length >= 6 ? dist(w, v.slice(0, w.length), 1) + .5 : 9);
        if (d > max) continue;
        const sc = d * 10 - Math.log(n + 1) - (v[0] === w[0] ? 3 : 0);
        if (!best || sc < best.sc) best = { v, sc };
      }
      if (best) { changed = true; return best.v; }
      return w;
    });
    return changed ? qWords(out.join(' ')) : null;
  }
  // Table Ciqual (Anses) : ~3 300 aliments génériques, chargée seulement à la première recherche
  let ciqualP = null;
  function loadCiqual() {
    if (window.LB_CIQUAL) return Promise.resolve(window.LB_CIQUAL);
    if (!ciqualP) ciqualP = new Promise((ok, ko) => {
      const sc = document.createElement('script'); sc.src = 'ciqual.js?v=' + APP_VERSION;
      sc.onload = () => ok(window.LB_CIQUAL || []); sc.onerror = () => { ciqualP = null; ko(); };
      document.head.appendChild(sc);
    });
    return ciqualP;
  }
  // Portion courante d'un aliment générique (1 pot, 1 verre, 1 tranche…)
  function applyPortion(f, rawName) {
    const n = norm(rawName || f.name), r = (D.portions[f.cat] || []).find(x => !x[0] || x[0].test(n)); if (!r) return f;
    if (r[3] === 'p') { if (!f.pieceW) f.pieceW = r[1]; } else if (!f.pieceW) f.serving = r[1];
    f.servingLbl = r[2]; return f;
  }
  // Aliments courants (fast-food, barres, boissons, produits protéinés…)
  function commonFood(c) {
    return { key: 'cm:' + c.id, name: c.name, brand: c.brand, base: 'g', kcal: c.kcal, prot: c.prot, cat: c.cat, liquid: c.liquid, nut: { ...c.nut }, generic: true, src: 'commun', est: c.est, kw: c.kw, ...(c.liquid || c.w >= 150 && c.unit !== 'burger' && c.unit !== 'wrap' && c.unit !== 'tacos' ? { serving: c.w } : { pieceW: c.w }), servingLbl: c.unit };
  }
  function ciqualFood(row) {
    const [code, name, cat, kcal, prot, sugar, fat, sat, fiber, salt, liquid] = row;
    const f = { key: 'cq:' + code, name: prettyName(row), brand: '', base: 'g', kcal, prot, cat, liquid: !!liquid, generic: true, src: 'ciqual',
      nut: { sugar, fat, sat, fiber, salt } };
    const pw = guessPiece(f); if (pw) f.pieceW = pw;
    return applyPortion(f, name);
  }
  const offFood = p => { try { return fromOff(p); } catch { return null; } }; // une fiche bancale ne doit pas casser toute la recherche
  // Fusionne les fiches en double (même nom + même marque) en gardant la plus complète
  function dedupeOff(list, prev = []) {
    const byName = new Map(prev.map(f => [norm(f.name + '|' + f.brand), f]));
    const keys = new Set(prev.map(f => f.key)), out = [...prev];
    for (const f of list) {
      if (keys.has(f.key)) continue;
      const k = norm(f.name + '|' + f.brand), old = byName.get(k);
      if (old) { if (old.kcal == null && f.kcal != null) out[out.indexOf(old)] = f, byName.set(k, f); continue; }
      byName.set(k, f); keys.add(f.key); out.push(f);
    }
    return out;
  }
  // Noms Ciqual plus lisibles (« Mangue, chair sans peau, sans noyau, crue » → « Mangue, crue »), sauf si deux aliments finissaient avec le même nom
  let pretty = null;
  const PRETTY = [[/ \(aliment moyen\)/, ''], [/, (sans|avec) (noyau|pépins)/g, ''], [/, (chair (et|sans) peau|chair|avec peau|sans peau)(?=,)/g, ''], [/, sans précision[^,(]*/, ''], [/, préemballée?s?/, ''], [/, rayon frais/, ''], [/, sans sel ajouté/, ''],
    [/(rôti|cuit)e?s?\/cuite?s? au four/, 'au four'], [/bouillie?s?\/cuite?s? à l['’]eau/, 'à l’eau'], [/(grillé|sauté)e?s?\/poêlée?s?/, 'à la poêle'], [/, appertisée?s?/, ', en conserve'], [/\bBoeuf/, 'Bœuf'], [/\bboeuf/g, 'bœuf'], [/\bOeuf/, 'Œuf'], [/\boeuf/g, 'œuf']];
  function prettyName(row) {
    if (!pretty) {
      const n = new Map(), clean = t => PRETTY.reduce((a, [re, to]) => a.replace(re, to), t).replace(/\s+,/g, ',').trim();
      const rows = window.LB_CIQUAL.map(r => [r[0], r[1], clean(r[1])]);
      for (const [, , c] of rows) n.set(c, (n.get(c) || 0) + 1);
      pretty = new Map(rows.map(([id, o, c]) => [id, n.get(c) > 1 && !/aliment moyen/.test(o) ? o : c]));
    }
    return pretty.get(row[0]) || row[1];
  }
  // Aliments génériques (base, courants, Ciqual) qui contiennent tous les mots tapés. all = classement général ; bases et cq = par source
  const DRY = /moulu|feuille|poudre|soluble|déshydrat/, ODD = /muscade|cheval|lapin|norvégienne|courge spaghetti/;
  function genericMatches(words, seen = new Set()) {
    if (!words.length) return { bases: [], cq: [], all: [] };
    const all = [], q = words.join(' '), sw = words.some(w => /^sandw|^burg|^piz/.test(w)), one = words.length === 1 ? stem(words[0]) : null;
    const push = (r, f, src, text) => {
      if (r <= 0) return;
      // mot déjà complet (« riz », « poire », « mars ») : ce qui commence seulement pareil (« poireau », « marsala ») passe après, ou disparaît si le mot est court
      all.push({ r, f, src, exact: !one || tk(text).s.includes(one) });
    };
    for (const id of Object.keys(ING)) { const x = ING[id], r = relevance(x.name, words); if (r > 0) push(r + 1.2, S.foods['base:' + id] || baseFood(id), 'b', x.name); }
    for (const c of D.common) { const [al, weak] = (c.kw + '|').split('|'), t = `${c.name} ${c.brand === 'Burger King' ? '' : c.brand} ${al}`;
      const r = Math.max(relevance(c.name, words), relevance(t, words)) || Math.max(0, relevance(`${t} ${c.brand} ${weak}`, words) - 3.5); if (r > 0) push(r + .5, S.foods['cm:' + c.id] || commonFood(c), 'b', `${t} ${weak}`); }
    for (const row of window.LB_CIQUAL || []) { const r = relevance(row[1], words); if (r > 0) push(Math.max(.1, r + (/aliment moyen/.test(row[1]) ? 1 : 0) - (ODD.test(row[1]) ? 2 : 0) - (DRY.test(row[1]) && !DRY.test(q) ? 2.5 : 0) - (!sw && /^Sandwich(?! grec)/.test(row[1]) ? 2.5 : 0)), S.foods['cq:' + row[0]] || row, 'c', row[1]); }
    const hasExact = all.some(x => x.exact), l = all.filter(x => x.exact || !hasExact || words[0].length > 4)
      .sort((a, b) => (hasExact ? b.exact - a.exact : 0) || b.r - a.r).map(x => ({ src: x.src, f: Array.isArray(x.f) ? ciqualFood(x.f) : x.f })).filter(x => !seen.has(x.f.key));
    return { bases: l.filter(x => x.src === 'b').map(x => x.f), cq: l.filter(x => x.src === 'c').map(x => x.f), all: l.map(x => x.f) };
  }
  let lastResults = [];
  // Recherche unique en temps réel : déjà connus (entourés de vert) + aliments de base + Open Food Facts
  function openSearch(prefill, focus = true) {
    let q = prefill || '', ctrl = null, timer = null, offList = [], offState = 'idle', showEmpty = false, showMoreCq = false, offPage = 1, offMore = false, offLoadingMore = false;
    loadCiqual().then(() => { if ($('#searchRes')) draw(); }).catch(() => {});
    openSheet(`<h3>${stockMode ? 'Enregistrer un produit' : 'Ajouter'}</h3>
      <div class="addrow"><label class="searchbox">${ico('search', 18)}<input id="searchInput" type="search" placeholder="œufs, banane, skyr…" autocomplete="off" enterkeyhint="search" aria-label="Chercher un aliment"></label><button type="button" class="sqbtn acc" data-act="${stockMode ? 'scanstock' : 'scan'}" aria-label="Scanner un code-barres">${ico('scan', 24)}</button></div>
      <div class="tiles3" id="srTiles">${stockMode ? '' : `<button type="button" class="tile3 c1" data-act="manual">${ico('edit', 24)}À la main</button><button type="button" class="tile3 c2" data-act="homerecipes">${ico('book', 24)}Mes recettes</button><button type="button" class="tile3 c3" data-act="activity">${ico('run', 24)}Activité</button>`}</div>
      <div class="chips scrollx" id="srRefine"></div>
      <ul class="list" id="searchRes"></ul>`);
    $('#sheet').classList.add('tall');
    const inp = $('#searchInput');
    if (q) { inp.value = q; setTimeout(() => runOFF(), 0); } else if (focus) setTimeout(() => inp.focus(), 250);
    const rel = foodRel;
    const matches = (f, words) => rel(f, words) > 0;
    const item = (f, i) => { const a = analyze(f), known = !!S.foods[f.key] && !!q.trim(); return `<li><button class="item ${known ? 'known' : ''}" data-res="${i}">${thumb(f)}
        <div class="info"><div class="name">${esc(f.name)}</div><div class="sub">${f.presetIdx != null ? `Recette maison · ${f.pieces > 1 ? `${f.pieces} ${f.pu} · ≈ ${fmt(f.kPiece)} kcal chacune` : `≈ ${fmt(f.kPiece)} kcal la portion`}` : `${esc([f.brand, f.generic ? (f.src === 'ciqual' ? 'Ciqual' : f.src === 'commun' ? (f.est ? 'valeur moyenne' : '') : 'aliment de base') : ''].filter(Boolean).join(' · '))}${f.brand || (f.generic && !(f.src === 'commun' && !f.est)) ? ' · ' : ''}${f.kcal == null ? 'valeurs manquantes · à compléter' : `${fmt(f.kcal)} kcal · ${fmt(f.prot, 1)} g prot. / ${per(f)}${portionLine(f)}`}`}</div>
        ${known ? `<span class="knowntag">${ico('check', 12)}Déjà connu</span>` : ''}</div>
        ${a ? `<span class="qb ${a.verdict[0]}">${a.verdict[1]}</span>` : ''}</button></li>`; };
    const draw = () => {
      const el = $('#searchRes'); if (!el) return;
      let words = qWords(q), fixed = null, near = null;
      const local = ws => { const kn = Object.values(S.foods).filter(f => matches(f, ws)); return { kn, ...genericMatches(ws, new Set(kn.map(f => f.key))), pre: window.LB_CIQUAL ? presetMatches(ws) : [] }; };
      let L = words.length ? local(words) : null;
      if (L && !L.kn.length && !L.bases.length && !L.cq.length && !L.pre.length) { fixed = fixTypos(words); if (fixed) { words = fixed; L = local(words); }
        else { near = loosen(words, w => { const x = local(w); return x.kn.length + x.all.length + x.pre.length; }); if (near) { words = near; L = local(words); } } }
      lastResults = [];
      const push = f => { lastResults.push(f); return item(f, lastResults.length - 1); };
      const seen = new Set();
      let html = '';
      // 1) déjà connus
      if (fixed) html += `<li class="hint typo">Rien pour « ${esc(q.trim())} » : résultats pour <b>${esc(fixed.join(' '))}</b>.</li>`;
      if (near) html += `<li class="hint typo">Rien d’exact dans les aliments courants : voici les plus proches (« ${esc(near.join(' '))} »).</li>`;
      $('#srTiles').hidden = !!words.length;
      const known = !words.length && !stockMode ? quickFoods(12) : (L ? L.kn : Object.values(S.foods)).sort((a, b) => (words.length ? rel(b, words) - rel(a, words) : 0) || (b.last || 0) - (a.last || 0)).slice(0, words.length ? 15 : 8);
      known.forEach(f => seen.add(f.key));
      if (known.length) html += `<li class="rayon">${words.length ? 'Déjà connus' : 'Tes habituels'}</li>` + known.map(push).join('');
      if (words.length) {
        // 2) aliments de base (œufs, fruits, légumes…) + table Ciqual (cru, cuit, plats, fruits, boissons…) : toutes les déclinaisons
        const TOP = 6, top = L.all.filter(f => !seen.has(f.key)).slice(0, TOP), pre = L.pre;
        const preFirst = pre.length && tk(pre[0].name).s[0] === stem(words[0]) && !(top[0] && !top[0].key.startsWith('cq:') && tk(top[0].name).s[0] === stem(words[0]));
        const debut = html; html = '';
        const preHtml = () => pre.length ? '<li class="rayon">Recettes maison · à ajuster</li>' + pre.map(push).join('') : '';
        if (preFirst) html += preHtml();
        top.forEach(f => seen.add(f.key));
        if (top.length) html += '<li class="rayon">Meilleurs résultats</li>' + top.map(push).join('');
        if (!preFirst) html += preHtml();
        const bases = L.bases.filter(f => !seen.has(f.key)), cqAll = L.cq.filter(f => !seen.has(f.key));
        bases.forEach(f => seen.add(f.key));
        if (bases.length) html += '<li class="rayon">Autres aliments courants</li>' + bases.map(push).join('');
        if (window.LB_CIQUAL) {
          const LIM = 30, cq = cqAll.slice(0, showMoreCq ? 400 : LIM);
          cq.forEach(f => seen.add(f.key));
          if (cq.length) {
            html += `<li class="rayon">Aliments (table Ciqual · Anses) · ${cqAll.length}</li>` + cq.map(push).join('');
            if (!showMoreCq && cqAll.length > LIM) html += `<li><button class="btn sm" id="srMoreCq" style="width:100%">Voir les ${cqAll.length - LIM} autres déclinaisons</button></li>`;
          }
        } else html += '<li class="empty">Chargement de la table Ciqual…</li>';
        // une marque dans la recherche (« jambon herta ») : les vrais produits passent avant les aliments génériques
        const generiques = html, mots = toks(q).filter(w => w.length > 2), noms = [...top, ...bases].map(f => norm(f.name)).join(' ');
        const marque = mots.some(w => !noms.includes(w) && offList.some(f => toks(f.brand || '').includes(w))); html = '';
        // 2 bis) base lightBODY (produits complétés par les utilisateurs)
        const lb = cloud.search(words).filter(f => !seen.has(f.key)).sort((a, b) => rel(b, words) - rel(a, words) || b.cloud.n - a.cloud.n).slice(0, 30);
        lb.forEach(f => seen.add(f.key));
        if (lb.length) { html += `<li class="rayon">Base lightBODY · ${lb.length}</li>` + lb.map(push).join(''); fillResults(lb); }
        // 3) Open Food Facts
        if (norm(q).trim().length >= 2) {
          // produits complets qui contiennent le nom tapé d'abord ; ceux sans valeurs sont cachés derrière un bouton
          const all = offList.filter(f => !seen.has(f.key)).map(f => S.foods[f.key] || f);
          const full = all.filter(f => f.kcal != null), empty = all.filter(f => f.kcal == null);
          // ordre du moteur conservé ; ceux qui ne contiennent pas le mot tapé passent à la fin
          const off = full.map((f, i) => ({ f, r: rel(f, words) > 0 ? 1 : 0, i })).sort((a, b) => b.r - a.r || a.i - b.i).map(x => x.f);
          if (showEmpty) off.push(...empty);
          html += '<li class="rayon">Produits (Open Food Facts)</li>';
          if (offState === 'loading' && !off.length) html += '<li class="empty"><div class="spinner" style="margin:0 auto"></div></li>';
          else if (offState === 'error') html += '<li class="empty">Open Food Facts ne répond pas (réseau faible ?).<br><button class="btn sm" id="srRetry" style="margin-top:10px">Réessayer</button></li>';
          else if (offState === 'done' && !off.length) html += '<li class="empty">Aucun autre produit trouvé. Essaie un autre mot ou une marque.</li>';
          else html += off.map(push).join('') + (offState === 'loading' ? '<li class="empty"><div class="spinner" style="margin:0 auto"></div></li>' : '');
          if (offState === 'done' && offMore) html += `<li><button class="btn sm" id="srMoreOff" style="width:100%" ${offLoadingMore ? 'disabled' : ''}>${offLoadingMore ? 'Chargement…' : 'Charger plus de produits'}</button></li>`;
          if (offState === 'done' && !showEmpty && empty.length) html += `<li><button class="btn sm ghost" id="srEmpty" style="width:100%">Voir aussi ${empty.length} produit${empty.length > 1 ? 's' : ''} sans valeurs (à compléter)</button></li>`;
          if (offState === 'done') html += `<li class="hint" style="text-align:center">${full.length} produit${full.length > 1 ? 's' : ''} Open Food Facts affiché${full.length > 1 ? 's' : ''}</li>`;
        }
        html = debut + (marque ? html + generiques : generiques + html);
      } else if (!known.length) html = '<li class="empty">Tape le nom d’un aliment : œufs, banane, poulet, pain de mie, coca…</li>';
      el.innerHTML = html;
      // pastilles pour affiner : les mots qui reviennent souvent avec ce que tu as tapé (blanc, filet, cuisse…)
      const rf = $('#srRefine');
      if (rf) {
        const STOP = new Set(['avec', 'sans', 'pour', 'dans', 'sauce', 'nature', 'cuit', 'cuite', 'cuits', 'crue', 'crus', 'cru', 'frais', 'fraiche', 'aliment', 'moyen', 'preemballe', 'france', 'origine', 'marque', 'type', 'pack', 'format', 'tranches', 'viande', 'peau', 'label', 'rouge', 'crues', 'cuites', 'roti', 'rotie', 'roties', 'rotis', 'grille', 'grillee', 'grilles', 'poele', 'poelee', 'poeles', 'four', 'bouilli', 'bouillie', 'vapeur', 'entier', 'entiere', 'morceaux', 'decongele', 'surgele', 'surgeles', 'appertise', 'egoutte', 'reconstitue', 'deshydrate', 'chair']);
        const cnt = new Map();
        if (words.length) for (const f of lastResults) {
          const toks = new Set(norm(f.name).split(/[^a-z]+/).filter(t => t.length >= 4 && !STOP.has(t) && !words.some(w => t.startsWith(w) || w.startsWith(t))));
          toks.forEach(t => cnt.set(t, (cnt.get(t) || 0) + 1));
        }
        const top = [...cnt].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t]) => t);
        rf.innerHTML = top.map(t => `<button type="button" class="chip" data-rf="${esc(t)}">${esc(t[0].toUpperCase() + t.slice(1))}</button>`).join('');
        rf.hidden = !top.length;
      }
    };
    const runOFF = () => {
      clearTimeout(timer); if (ctrl) ctrl.abort();
      const nq = q.trim();
      if (norm(nq).length < 2) { offState = 'idle'; offList = []; draw(); return; }
      offState = 'loading'; offList = []; draw();
      timer = setTimeout(async () => {
        ctrl = new AbortController();
        try {
          const sig = ctrl.signal, use = res => { offPage = 1; offMore = res.more; offList = dedupeOff(res.items.map(offFood).filter(Boolean), offList); }; // les nouveaux s'ajoutent après : la liste ne bouge pas sous le doigt
          const res = await searchOFF(nq, sig, 1, part => { if (sig.aborted || !$('#searchRes')) return; use(part); offMore = false; draw(); });
          use(res);
          // presque rien : le mot est peut-être mal écrit
          if (offList.filter(f => f.kcal != null).length < 3) { const fx = fixTypos(qWords(nq)); if (fx) { const r2 = await searchOFF(fx.join(' '), sig, 1); offList = dedupeOff(r2.items.map(offFood).filter(Boolean), offList); offMore = false; } }
          if (sig.aborted) return;
          offState = 'done';
        } catch (e) { if (e?.name === 'AbortError') return; offState = offList.length ? 'done' : 'error'; }
        if ($('#searchRes')) draw();
        // photos manquantes des premiers résultats, en arrière-plan
        fillResults(offList.filter(f => f.kcal != null).map(f => S.foods[f.key] || f));
      }, 350);
    };
    inp.addEventListener('input', () => { q = inp.value; showEmpty = false; showMoreCq = false; offMore = false; runOFF(); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    $('#srRefine').onclick = e => { const b = e.target.closest('[data-rf]'); if (!b) return; inp.value = q = b.dataset.rf + ' ' + q.trim(); showEmpty = false; showMoreCq = false; offMore = false; runOFF(); };
    $('#searchRes').onclick = e => {
      if (e.target.closest('#srEmpty')) { showEmpty = true; draw(); return; }
      if (e.target.closest('#srRetry')) { runOFF(); return; }
      if (e.target.closest('#srMoreCq')) { showMoreCq = true; draw(); return; }
      if (e.target.closest('#srMoreOff')) {
        if (offLoadingMore) return; offLoadingMore = true; draw();
        const c2 = new AbortController(); ctrl = c2;
        searchOFF(q.trim(), c2.signal, offPage + 1).then(res => {
          offPage++; offMore = res.more; offList = dedupeOff(res.items.map(offFood).filter(Boolean), offList);
        }).catch(() => {}).finally(() => { offLoadingMore = false; if ($('#searchRes')) draw(); });
        return;
      }
      const i = e.target.closest('[data-res]')?.dataset.res; if (i == null) return;
      if (ctrl) ctrl.abort();
      const f = lastResults[i];
      if (f.presetIdx != null) return openRecipeEditor(presetRecipe(HOME_PRESETS[f.presetIdx]), true);
      if (f.viaCloud) return lookup(f.code);
      if (f.kcal == null) manualForm({ code: f.code, name: f.name, brand: f.brand, img: f.img, liquid: f.liquid, msg: 'Ce produit n’a pas ses valeurs sur Open Food Facts. Recopie l’étiquette, il sera mémorisé :' });
      else openFood(f);
    };
    draw();
    cloud.loadIndex().then(() => { if ($('#searchRes')) draw(); }).catch(() => {});
  }

  function manualForm({ code, name, brand, img, msg, liquid, edit, back, label }) {
    if (edit) { code = edit.code; name = edit.name; brand = edit.brand; img = edit.img; liquid = edit.liquid; msg = 'Corrige les valeurs de l’étiquette. Les prochains ajouts utiliseront ces valeurs.'; }
    const withCode = !!code;
    openSheet(`<h3>${edit ? 'Modifier l’aliment' : withCode ? 'Nouveau produit' : 'Ajout manuel'}</h3><p class="soft">${esc(msg || 'Pour un plat maison, un resto… ou pour créer un aliment.')}</p>
      <form id="manForm" class="grid2" style="gap:12px">
        <div class="photoRow full">
          <label class="btn ghost"><input type="file" accept="image/*" capture="environment" id="manLabelPic" hidden>${ico('cam')}Photo de l’étiquette</label>
          <label class="btn ghost"><input type="file" accept="image/*" capture="environment" id="manProdPic" hidden>${ico('image')}<span id="manProdTxt">${img ? 'Changer la photo' : 'Photo du produit'}</span></label>
          <div class="full ocrbox"><p class="hint" id="manOcrMsg">Cadre le tableau nutritionnel, net et sans reflet : je remplis les valeurs pour 100 g.</p><div class="ocrbar" id="manOcrBar" hidden><i></i></div></div>
        </div>
        <img class="full labpic" id="manLabelImg" alt="Tableau lu sur la photo" hidden>
        <label class="f full">Nom<input id="manName" required value="${esc(name || '')}" placeholder="ex : Poulet riz"></label>
        <label class="f">Valeurs pour<select id="manBase"><option value="g" ${withCode ? 'selected' : ''}>100 g</option><option value="ml">100 ml (boisson)</option><option value="portion" ${withCode ? '' : 'selected'}>1 portion</option></select></label>
        <label class="f" id="manServWrap"><span id="manServLbl">Portion (g)</span><input id="manServ" type="number" step="any" inputmode="decimal" placeholder="optionnel"></label>
        <label class="f">Calories (kcal)<input id="manKcal" type="number" step="any" inputmode="decimal" required></label>
        <label class="f">Protéines (g)<input id="manProt" type="number" inputmode="decimal" step="any" required></label>
        <label class="f full">Catégorie<select id="manCat"><option value="">Automatique</option>${CATS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
        <details class="more full" id="manMore">
          <summary>Plus de détails (optionnel) : glucides, lipides, transformation…</summary>
          <p class="hint">Recopie l’étiquette si tu l’as. Ça rend la note de qualité plus juste. Valeurs pour 100 g (ou 100 ml).</p>
          <div class="grid2" style="gap:12px">
            <label class="f">Glucides (g)<input id="nCarbs" type="number" inputmode="decimal" step="any"></label>
            <label class="f">dont sucres (g)<input id="nSugar" type="number" inputmode="decimal" step="any"></label>
            <label class="f">Matières grasses (g)<input id="nFat" type="number" inputmode="decimal" step="any"></label>
            <label class="f">dont saturées (g)<input id="nSat" type="number" inputmode="decimal" step="any"></label>
            <label class="f">Fibres (g)<input id="nFiber" type="number" inputmode="decimal" step="any"></label>
            <label class="f">Sel (g)<input id="nSalt" type="number" inputmode="decimal" step="0.01"></label>
          </div>
          <div class="f"><span class="soft">Nutri-Score</span><div class="seg ns" id="manNs">${['', 'a', 'b', 'c', 'd', 'e'].map(v => `<button type="button" data-ns="${v}" class="${v ? 'n-' + v : ''}">${v ? v.toUpperCase() : '?'}</button>`).join('')}</div></div>
          <div class="f"><span class="soft">Niveau de transformation</span><div class="seg" id="manNova">${[['', '?'], ['1', 'Brut'], ['2', 'Cuisine'], ['3', 'Transf.'], ['4', 'Ultra']].map(([v, l]) => `<button type="button" data-nova="${v}">${l}</button>`).join('')}</div>
            <details class="novahelp"><summary>Comment savoir ?</summary><ul>
              <li><b>Brut</b> : tel quel ou presque. Fruits, légumes, viande, poisson, œufs, lait, riz, pâtes nature, flocons.</li>
              <li><b>Cuisine</b> : un ingrédient pour cuisiner. Huile, beurre, sucre, sel, farine, miel.</li>
              <li><b>Transformé</b> : peu d’ingrédients que tu connais. Pain, fromage, conserve de légumes, thon en boîte, jambon simple.</li>
              <li><b>Ultra</b> : longue liste avec des mots qu’on n’a pas en cuisine (E471, arôme, sirop de glucose, émulsifiant, amidon modifié…). Sodas, biscuits, céréales sucrées, plats préparés, nuggets.</li>
              <li>Pas sûr ? Laisse « ? » : ça ne change rien de grave.</li></ul></details></div>
        </details>
        ${edit ? '<button class="btn ghost" type="button" id="manCancel">Annuler</button><button class="btn primary" type="submit">Enregistrer</button>' : '<button class="btn primary full" type="submit">Continuer</button>'}
      </form>`);
    $('#manCancel')?.addEventListener('click', () => openFood(edit, back));
    if (code && !label) ocrReady().then(y => y && ocrWarm()).catch(() => {}); // moteur prêt avant la photo
    $('#manProdPic').addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      try { img = await productThumb(file); $('#manProdTxt').textContent = '✓ Photo ajoutée'; } catch { toast('Photo illisible'); }
    });
    // ids des champs ↔ valeurs lues
    const FLD = { kcal: ['#manKcal', 'calories'], prot: ['#manProt', 'protéines'], carbs: ['#nCarbs', 'glucides'], sugar: ['#nSugar', 'sucres'], fat: ['#nFat', 'matières grasses'], sat: ['#nSat', 'saturées'], fiber: ['#nFiber', 'fibres'], salt: ['#nSalt', 'sel'] };
    let readOk = false; // valeurs venues de l'étiquette : l'aliment sera marqué « vérifié »
    const readFrom = async src => {
      const msgEl = $('#manOcrMsg'), bar = $('#manOcrBar'), pic = $('#manLabelImg'), form = $('#manForm'), alive = () => form.isConnected; msgEl.className = 'hint'; msgEl.textContent = 'Lecture de l’étiquette…'; bar.hidden = false; bar.firstElementChild.style.width = '4%'; pic.hidden = true;
      const prog = (k, v) => { if (!alive()) return; bar.firstElementChild.style.width = Math.round(4 + v * 96) + '%'; msgEl.textContent = k === 'load' && v < 1 ? `Première fois : je télécharge le lecteur d’étiquettes (20 Mo, une seule fois)… ${Math.round(v * 100)} %` : 'Lecture de l’étiquette…'; };
      try {
        const r = await readLabel(src, prog); if (!alive()) return;
        bar.hidden = true; if (r.crop && r.n) { pic.src = r.crop; pic.hidden = false; }
        document.querySelectorAll('#manForm .ocr, #manForm .ocrchk').forEach(x => x.classList.remove('ocr', 'ocrchk'));
        const got = Object.keys(FLD).filter(k => r.vals[k] != null), was = {};
        if (got.length < 2 || (got.length < 4 && !got.includes('kcal'))) { msgEl.className = 'hint warn'; msgEl.textContent = 'Je n’ai pas trouvé le tableau nutritionnel. Rapproche-toi pour qu’il remplisse la photo, bien éclairé et sans reflet.'; return; }
        for (const k of got) { const el = $(FLD[k][0]); was[k] = num(el.value); el.value = r.vals[k]; el.classList.add(r.doubt.includes(k) ? 'ocrchk' : 'ocr'); }
        const b = $('#manBase'), one = r.per === -1; b.value = one ? 'portion' : r.base === '100 ml' || (liquid && r.base !== '100 g') || (b.value === 'ml' && !r.head) ? 'ml' : 'g'; sync();
        if (r.portion && r.how === 'portion' && !$('#manServ').value && !one) $('#manServ').value = r.portion;
        if (got.some(k => k !== 'kcal' && k !== 'prot')) { const m = $('#manMore'); m.dataset.quiet = '1'; m.open = true; }
        const chk = got.filter(k => r.doubt.includes(k)), miss = ['kcal', 'prot'].filter(k => !got.includes(k)), diff = edit ? got.filter(k => was[k] != null && Math.abs(was[k] - r.vals[k]) > (k === 'kcal' ? 3 : .15)) : [];
        readOk = !miss.length; $('#manForm').dataset.read = '1';
        msgEl.className = 'hint ' + (chk.length || miss.length ? 'warn' : 'good');
        msgEl.innerHTML = [miss.length ? `Pas trouvé : <b>${miss.map(k => FLD[k][1]).join(' et ')}</b>, à taper.` : '',
          chk.length ? `${got.length} valeurs lues, mais regarde bien celle${chk.length > 1 ? 's' : ''} en orange : ${chk.map(k => FLD[k][1]).join(', ')}.` : `<b>${got.length} valeurs lues</b>${r.coherent ? ', et les calories collent avec le reste' : ''}. Un coup d’œil avec la photo et c’est bon.`,
          r.calc ? 'Calories illisibles : calculées avec les macros.' : '', r.per > 0 ? `L’étiquette ne donne que la portion de ${fmt(r.per)} g : j’ai converti pour 100 g.` : one ? 'L’étiquette ne donne que les valeurs d’une portion : je les garde par portion.' : r.how === 'defaut' ? 'Plusieurs colonnes : vérifie que c’est bien celle pour 100 g.' : '',
          diff.length ? `<br>Corrigé : ${diff.map(k => `${FLD[k][1]} ${fmt(was[k], k === 'kcal' ? 0 : 1)} → <b>${fmt(r.vals[k], k === 'kcal' ? 0 : 1)}</b>`).join(', ')}.` : edit && got.length > 3 ? '<br>La fiche était déjà juste.' : ''].filter(Boolean).join(' ');
        confirmVal = false; msgEl.closest('.ocrbox').scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch (err) { if (!alive()) return; bar.hidden = true; msgEl.className = 'hint warn'; msgEl.textContent = /téléchargement|fetch|load|network|démarré/i.test(err?.message || '') ? (navigator.onLine ? 'Le lecteur d’étiquettes n’a pas pu se charger. Réessaie avec un meilleur réseau, ou tape les valeurs.' : 'Il faut du réseau pour la toute première lecture. Tape les valeurs, ou réessaie connecté.') : 'Photo illisible : reprends-la, ou tape les valeurs.'; }
    };
    $('#manLabelPic').addEventListener('change', async e => { const file = e.target.files[0]; if (!file) return; e.target.blur(); const im = await loadImg(file).catch(() => null); e.target.value = ''; im ? readFrom(im) : toast('Photo illisible'); });
    // une valeur corrigée à la main n'est plus « à vérifier »
    $('#manForm').addEventListener('input', e => e.target.classList?.remove('ocr', 'ocrchk'));
    let confirmVal = false, ns = edit?.ns || '', nova = edit?.nova ? String(edit.nova) : '';
    const paintNs = () => {
      $('#manNs').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.ns === ns));
      $('#manNova').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.nova === nova));
    };
    $('#manNs').onclick = e => { const b = e.target.closest('[data-ns]'); if (b) { ns = b.dataset.ns; paintNs(); } };
    $('#manNova').onclick = e => { const b = e.target.closest('[data-nova]'); if (b) { nova = b.dataset.nova; paintNs(); } };
    paintNs();
    if (edit?.nut) { const n = edit.nut; $('#nCarbs').value = n.carbs ?? ''; $('#nSugar').value = n.sugar ?? ''; $('#nFat').value = n.fat ?? ''; $('#nSat').value = n.sat ?? ''; $('#nFiber').value = n.fiber ?? ''; $('#nSalt').value = n.salt ?? ''; }
    if (edit && (edit.ns || edit.nova || Object.values(edit.nut || {}).some(v => v != null))) $('#manMore').open = true;
    if (edit) {
      $('#manCat').value = edit.cat || '';
      $('#manBase').value = edit.base === 'portion' ? 'portion' : edit.liquid ? 'ml' : 'g';
      $('#manKcal').value = edit.kcal ?? ''; $('#manProt').value = edit.prot ?? ''; $('#manServ').value = edit.serving ?? '';
    }
    const sync = () => {
      const b = $('#manBase').value;
      $('#manServWrap').style.visibility = b === 'portion' ? 'hidden' : 'visible';
      $('#manServLbl').textContent = b === 'ml' ? 'Portion (ml)' : 'Portion (g)';
    };
    if (liquid) $('#manBase').value = 'ml';
    $('#manBase').addEventListener('change', sync); sync();
    if (label) (label instanceof Blob ? loadImg(label) : Promise.resolve(label)).then(readFrom, () => toast('Photo illisible'));
    $('#manForm').addEventListener('submit', e => {
      e.preventDefault(); e.stopPropagation();
      const f = { key: edit ? edit.key : withCode ? 'off:' + code : 'man:' + uid(), code: code || null, name: $('#manName').value.trim(), brand: brand || '',
        base: $('#manBase').value === 'portion' ? 'portion' : 'g', liquid: $('#manBase').value === 'ml',
        kcal: num($('#manKcal').value), prot: num($('#manProt').value) ?? 0,
        serving: $('#manBase').value !== 'portion' ? num($('#manServ').value) : null, img: img || null, cat: $('#manCat').value || edit?.cat || null,
        ns: ns || null, nova: nova ? Number(nova) : null,
        nut: { carbs: num($('#nCarbs').value), sugar: num($('#nSugar').value), fat: num($('#nFat').value), sat: num($('#nSat').value), fiber: num($('#nFiber').value), salt: num($('#nSalt').value) } };
      if (!f.name || f.kcal == null) return toast('Nom et calories requis');
      if (f.kcal < 0 || f.prot < 0) return toast('Les valeurs ne peuvent pas être négatives');
      if (f.base === 'g') {
        if (f.kcal > 902) { const k = Math.round(f.kcal / 4.184); $('#manKcal').value = k; return toast(`Plus de 900 kcal pour 100 g, c’est impossible : tu avais mis des kJ ? J’ai converti en ${fmt(k)} kcal, vérifie puis valide`); }
        const n = f.nut, big = [['Protéines', f.prot], ['Glucides', n.carbs], ['Matières grasses', n.fat]].find(([, v]) => v > 100); if (big) return toast(`${big[0]} : plus de 100 g pour 100 g, vérifie la virgule`);
        if (f.prot * 4 > f.kcal * 1.25 + 10) return toast(`${fmt(f.prot, 1)} g de protéines font déjà ${fmt(f.prot * 4)} kcal : vérifie les calories ou les protéines`);
        const chk = saneKcal(f.kcal, null, { ...n, prot: f.prot }, f.liquid ? 40 : 0, false);
        if ((chk.note === 'doute' || chk.note === 'kj') && !f.liquid && !confirmVal) { confirmVal = true; return toast('Les calories et les macros ne collent pas : vérifie, puis valide encore si l’étiquette dit bien ça'); }
      }
      f.note = null; f.checked = readOk ? 'photo' : 'main';
      S.foods[f.key] = Object.assign(S.foods[f.key] || edit || {}, f); save();
      cloud.shareProduct(S.foods[f.key]);
      if (edit) toastUndo('Aliment mis à jour');
      openFood(S.foods[f.key], back);
    });
  }

  // Unités « à la pièce » : poids mémorisé par produit (Open Food Facts ou saisi)
  const PIECES = {
    portion: { label: 'portion', key: 'serving', last: 'lastPortions', qty: 'Portions', w: 'Poids d’1 portion', ph: 'ex : 125', one: 'portion', many: 'portions',
      none: 'Indique ce que pèse ta portion (une assiette, un bol, un pot…). Elle sera retenue pour cet aliment.' },
    tranche: { label: 'tranche', key: 'slice', last: 'lastSlices', qty: 'Tranches', w: 'Poids d’1 tranche', ph: 'ex : 25', one: 'tranche', many: 'tranches',
      none: 'Pas trouvé sur Open Food Facts : indique le poids d’une tranche (souvent écrit sur le paquet, sinon pèse-en une fois). Il sera retenu pour ce produit.' },
    piece: { label: 'pièce', key: 'pieceW', last: 'lastPieces', qty: 'Nombre', w: 'Poids d’1 pièce', ph: 'ex : 60', one: 'pièce', many: 'pièces',
      none: 'Indique le poids d’une pièce (pèse-en une fois). Il sera retenu pour cet aliment.' },
    cas: { label: 'c. à café', key: 'tsp', last: 'lastSpoons', qty: 'Cuillères à café', w: 'Poids d’1 c. à café', ph: 'ex : 5', one: 'c. à café', many: 'c. à café',
      none: 'Indique le poids d’une cuillère à café (souvent écrit sur l’étiquette, sinon pèse-en une fois, environ 5 g). Il sera retenu pour ce produit.' }
  };
  // Produit à code-barres : les fiches sont remplies par des bénévoles, donc on confirme une fois avec le paquet. Une tape, puis on n'en parle plus.
  const canCheck = f => !!f.code && f.base === 'g' && f.kcal != null && !f.recipeId;
  function vfyHtml(f, prop) {
    if (!canCheck(f)) return '';
    if (prop) return `<div class="vfy diff"><p><b>${prop.from}</b> : ${fmt(prop.kcal)} kcal · ${fmt(prop.prot, 1)} g de protéines, au lieu de ${fmt(f.kcal)} kcal · ${fmt(f.prot, 1)} g.</p>${prop.crop ? `<img src="${prop.crop}" alt="Tableau nutritionnel du produit">` : ''}
      <div class="grid2"><button type="button" class="btn" id="vfyKeep">Garder la fiche</button><button type="button" class="btn primary" id="vfyUse">Prendre celles-ci</button></div></div>`;
    if (f.checked) return `<p class="vfyok">${ico('check', 14)}${f.checked === 'off' ? 'Pareil que sur la photo de l’étiquette' : f.checked === 'main' ? 'Valeurs entrées par toi' : 'Vérifié avec l’étiquette'}</p>`;
    if (f.note === null) return '';
    return `<div class="vfy"><p><b>Pareil sur le paquet ?</b> ${fmt(f.kcal)} kcal et ${fmt(f.prot, 1)} g de protéines pour 100 ${U(f)}.</p>
      <div class="grid2"><button type="button" class="btn" id="vfyOk">${ico('check', 16)}Oui, pareil</button><label class="btn"><input type="file" accept="image/*" capture="environment" id="vfyPic" hidden>${ico('scan', 16)}Non, corriger</label></div></div>`;
  }
  const autoTried = new Set();
  // En arrière-plan : relit la photo du tableau nutritionnel que les gens ont mise sur Open Food Facts et la compare à la fiche. Seulement si le lecteur est déjà sur le téléphone.
  async function autoCheck(f, done) {
    if (!canCheck(f) || f.checked || f.kept || f.note === null || autoTried.has(f.code) || !navigator.onLine || navigator.connection?.saveData) return;
    autoTried.add(f.code);
    let lab = f.lab, fresh = null;
    if (!(f.rv > Date.now() - 30 * 864e5)) { // fiche enregistrée il y a longtemps : elle a peut-être été corrigée depuis
      const j = await offProduct(f.code).catch(() => null); if (j?.status === 1) { try { fresh = fromOff(j.product); } catch {} }
      if (fresh) { lab = fresh.lab || lab; if (!S.foods[f.key] && !f.cloud && (fresh.note === 'estime' || (fresh.kcal != null && differ(fresh, f)))) return done({ fresh: { ...fresh, rv: Date.now() } }); if (S.foods[f.key] === f) { f.rv = Date.now(); if (fresh.lab) f.lab = fresh.lab; if (fresh.note && !f.note) f.note = fresh.note; save(); } }
    }
    if (lab && await ocrReady()) {
      try {
        const im = await new Promise((ok, ko) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = ko; i.src = lab.replace(/\.(100|200|400)\.jpg/, '.full.jpg'); });
        const r = await readLabel(im);
        if (r.ok && r.vals.kcal != null && r.vals.prot != null) return done(differ(r.vals, f) ? { ...r.vals, crop: r.crop, from: 'La photo de l’étiquette dit', src: 'off' } : { same: true });
      } catch {}
    }
    if (fresh?.kcal != null && !fresh.note && differ(fresh, f)) done({ kcal: fresh.kcal, prot: fresh.prot, ...fresh.nut, from: 'La fiche a été mise à jour', src: 'maj' });
  }
  function openFood(f, edit) {
    const isG = f.base === 'g';
    const ee = edit?.e;
    // g et ml : même calcul (1 ml ≈ 1 g), seule l'unité affichée change
    const MU = u => u === 'g' || u === 'ml';
    const UNITS = isG ? [['g', 'g'], ['ml', 'ml'], ['portion', 'portion'], ['piece', 'pièce'], ['tranche', 'tranche'], ['cas', 'c. à café']] : [['portion', 'portion']];
    const fixMass = u => u === 'g' && f.liquid ? 'ml' : u;
    let unit = ee?.u && UNITS.some(u => u[0] === fixMass(ee.u)) ? fixMass(ee.u)
      : isG && f.unit && UNITS.some(u => u[0] === fixMass(f.unit)) ? fixMass(f.unit)
      : (isG ? (guessPiece(f) || /biscuit|gateau|cookie|madeleine|galette|sable|brownie|muffin|beignet|donut|croissant|viennoiserie|barre/.test(norm(f.name)) ? 'piece' : f.serving ? 'portion' : (f.liquid ? 'ml' : 'g')) : 'portion');
    const UU = () => MU(unit) ? unit : U(f);
    const pc = () => isG ? PIECES[unit] : null;
    const defQty = () => MU(unit) ? (f.serving || 100) : pc() ? (f[pc().last] || 1) : 1;
    openSheet(`
      <div class="head" id="foodHead">${f.key in S.foods ? `<label class="thumbPick" title="Photo du produit"><input type="file" accept="image/*" capture="environment" id="foodPic" hidden><span id="foodThumb">${thumb(f, true)}</span>${f.img ? '' : `<span class="camBadge">${ico('cam', 13)}</span>`}</label>` : thumb(f, true)}
        <div style="flex:1"><h3>${esc(f.name)}</h3><p class="soft">${esc(f.brand || '')}${f.brand ? ' · ' : ''}${f.key in S.foods ? `<button type="button" class="catlink" id="catBtn">${CAT_NAME[catOf(f)]} ▾</button>` : CAT_NAME[catOf(f)]}</p>${f.key in S.foods && !f.img ? '<p class="hint" id="foodPicHint" style="margin:2px 0 0">Touche l’image pour ajouter ta photo</p>' : ''}</div>
        <button class="star ${f.fav ? 'on' : ''}" id="favBtn" aria-label="Favori">${ico('star', 20, true)}</button></div>
      <div class="chips catpick" id="catPick" hidden>${CATS.map(([c, l]) => `<button type="button" class="chip ${catOf(f) === c ? 'on' : ''}" data-setcat="${c}">${l}</button>`).join('')}</div>
      ${f.cloud ? `<div class="cloudtag">${ico('check', 14)}Valeurs de la base lightBODY${f.cloud.n > 1 ? ` · vérifiées par ${f.cloud.n} personnes` : ' · ajoutées par 1 personne'}<button type="button" class="linkbtn" id="cloudReport">Signaler</button></div>` : ''}
      ${(() => { const a = analyze(f); return a ? `<details class="verdict2"><summary><span class="qb ${a.verdict[0]}">${a.verdict[1]}</span><span class="s">${esc(a.tags.filter(t => t[0] === 'good' || t[0] === 'bad').slice(0, 2).map(t => t[1]).join(', ') || 'Qualité pour ' + GOAL_FOR[GOAL()])}</span></summary>
        <div class="vin"><span class="soft">Qualité pour ${GOAL_FOR[GOAL()]}</span><div class="qscale">${['q1', 'q2', 'q3', 'q4', 'q5'].map(q => `<i class="${q} ${q === a.verdict[0] ? 'on' : ''}"></i>`).join('')}</div><p>${a.why}</p><div class="chips">${tagsHtml(a)}</div></div></details>` : ''; })()}
      <div class="grid3">
        <div class="stat"><b>${fmt(f.kcal)}</b><span>kcal / ${per(f)}</span></div>
        <div class="stat"><b class="green">${fmt(f.prot, 1)} g</b><span>prot. / ${per(f)}</span></div>
        <div class="stat"><b>${isG && f.serving ? fmt(f.serving) + ' ' + U(f) : '–'}</b><span>1 portion</span></div>
      </div>
      ${(() => { const cb = carbsOf(f), n = f.nut || {}; const parts = [cb ? `Glucides <b>${fmt(cb.v, 1)} g</b>${cb.est ? '*' : ''}` : '', n.sugar != null ? `dont sucres ${fmt(n.sugar, 1)} g` : '', n.fat != null ? `Lipides <b>${fmt(n.fat, 1)} g</b>` : '', n.fiber != null ? `Fibres ${fmt(n.fiber, 1)} g` : ''].filter(Boolean);
        return parts.length ? `<p class="macros">${parts.join(' · ')} <span class="muted">/ ${per(f)}</span>${cb?.est ? '<br><span class="muted">* estimé d’après les calories</span>' : ''}</p>` : ''; })()}
      ${f.note && NOTES[f.note] ? `<p class="warnline">⚠️ ${NOTES[f.note]}</p>` : ''}
      <div id="vfy">${vfyHtml(f)}</div>
      ${f.note && NOTES[f.note] ? '' : f.est ? '<p class="hint" style="margin-top:-6px">Valeurs moyennes : elles varient selon la marque ou le restaurant. Si le produit a un code-barres, scanne-le.</p>' : ''}
      ${f.servingText ? `<p class="hint" style="margin-top:-6px">Portion du fabricant : ${esc(f.servingText)}</p>` : ''}
      <div class="seg units" style="grid-template-columns: repeat(${UNITS.length <= 4 ? UNITS.length : 3}, minmax(0, 1fr))">${UNITS.map(([v, l]) => `<button type="button" data-u="${v}" class="${unit === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="qty"><label class="f"><span id="qtyLbl"></span><span class="stepq"><button type="button" class="sqbtn" id="qMinus" aria-label="Moins">−</button><input id="qty" type="number" inputmode="decimal" step="any" value="${ee?.q ?? defQty()}"><button type="button" class="sqbtn" id="qPlus" aria-label="Plus">+</button></span></label>
        <label class="f" id="pieceWrap" hidden><span id="pieceLbl"></span><input id="piece" type="number" inputmode="decimal" step="any"></label></div>
      <p class="hint" id="pieceHint" hidden></p>
      <div class="pkg" id="pkgCalc" hidden>
        <span class="soft">Ou calcule depuis le paquet :</span>
        <div class="qty"><label class="f"><span id="pkgNLbl">Tranches dans le paquet</span><input id="pkgN" type="number" step="any" inputmode="numeric" placeholder="ex : 24"></label>
          <label class="f">Poids du paquet (${UU()})<input id="pkgW" type="number" step="any" inputmode="decimal" value="${f.pkg ?? ''}" placeholder="ex : 500"></label></div>
      </div>
      <div class="opts">
        <details class="opt"><summary>${ico('tag', 18)}<span class="l">Mes prix</span><span class="v" id="mpSum">${(() => { const l = [...(f.prices || [])].sort((a, b) => a.price - b.price); return l.length ? `<span class="green">${l.length > 1 ? 'dès ' : ''}${eur(l[0].price)} · ${esc(l[0].store)}</span>` : 'ajouter'; })()}</span></summary>
          <div class="myprices" id="myPrices">${myPricesHtml(f)}</div>
          ${cloud.okCode(f.code) ? '<div class="cprices" id="cloudPrices"></div>' : ''}
          ${f.code ? '<div class="prices" id="realPrices"><b style="font-size:14px">Prix vus en magasin</b><span class="muted">Recherche…</span></div>' : ''}</details>
        <details class="opt"><summary>${ico('flame', 18)}<span class="l">Cuisson</span><span class="v" id="cookSum"></span></summary><div id="cookBox"></div></details>
        <button class="opt optbtn" type="button" id="editFood">${ico('edit', 18)}<span class="l">${f.recipeId ? 'Modifier la recette' : 'Modifier les valeurs'}</span><span class="v">›</span></button>
      </div>
      <div class="sheetfoot">
        ${edit ? `<button class="btn danger" id="delEntry" aria-label="Retirer du journal">${ico('trash')}</button>` : f.key in S.foods ? `<button class="btn danger" id="forget" aria-label="Oublier cet aliment">${ico('trash')}</button>` : ''}
        ${edit ? '<button class="btn ghost" type="button" data-close>Annuler</button>' : ''}
        ${stockMode && !edit ? `<button class="btn ${f.key in S.foods ? '' : 'primary'}" id="stockBtn" style="flex:1">${f.key in S.foods ? '✓ Déjà dans mes aliments' : 'Enregistrer sans manger'}</button>` : ''}
        <button class="btn ${stockMode && !edit ? '' : 'primary'} addbig" id="addBtn" style="flex:1"><span>${edit ? 'Enregistrer' : stockMode ? 'Et l’ajouter au jour' : `Ajouter à ${esc(dayLabel(day).toLowerCase())}`}</span><span class="total" id="total"></span></button></div>`);
    const stepQ = d => { const st = MU(unit) ? (unit === 'ml' ? 25 : 10) : unit === 'portion' ? 0.5 : 1; const v = Math.max(0, Math.round(((num($('#qty').value) || 0) + d * st) / st) * st); $('#qty').value = v; $('#qty').dispatchEvent(new Event('input')); };
    $('#qMinus').onclick = () => stepQ(-1); $('#qPlus').onclick = () => stepQ(1);
    $('#stockBtn')?.addEventListener('click', () => {
      const P = pc(), extra = { unit, stocked: Date.now() };
      if (P && pieceG() && pieceG() !== (unit === 'piece' ? guessPiece(f) : f[P.key])) { extra[P.key] = pieceG(); extra[P.key + 'Src'] = 'perso'; }
      S.foods[f.key] = Object.assign(S.foods[f.key] || {}, f, extra); save(); closeSheet(); render();
      toastScanMore(f.name);
    });
    wireMyPrices(f, nf => { f = nf; });
    // confirmation avec le paquet
    const reopen = nf => { S.foods[f.key] = Object.assign(S.foods[f.key] || f, nf); save(); if (nf.checked) cloud.shareProduct(S.foods[f.key]); };
    const wireVfy = prop => {
      const box = $('#vfy'); if (!box) return;
      $('#vfyOk')?.addEventListener('click', () => { f.checked = 'oui'; f.note = null; if (S.foods[f.key]) reopen({ checked: 'oui', note: null }); box.innerHTML = vfyHtml(f); document.querySelector('#sheet .warnline')?.remove(); buzz('light'); });
      $('#vfyPic')?.addEventListener('change', e => { const file = e.target.files[0]; if (file) manualForm({ edit: f, back: edit, label: file }); });
      $('#vfyKeep')?.addEventListener('click', () => { f.kept = 1; if (S.foods[f.key]) reopen({ kept: 1 }); box.innerHTML = vfyHtml(f); wireVfy(); });
      $('#vfyUse')?.addEventListener('click', () => { const { kcal, prot, carbs, sugar, fat, sat, fiber, salt } = prop, nut = { ...(f.nut || {}) }; for (const [k, v] of Object.entries({ carbs, sugar, fat, sat, fiber, salt })) if (v != null) nut[k] = v;
        const nf = { kcal: r0(kcal), prot: r1(prot), nut, ...(prop.src === 'off' ? { checked: 'off', note: null } : { note: undefined }) }; if (S.foods[f.key]) reopen(nf); else Object.assign(f, nf); openFood(S.foods[f.key] || f, edit); toast('Valeurs corrigées'); });
    };
    wireVfy();
    const stay = $('#vfy'), q0 = $('#qty').value; if (stay) autoCheck(f, x => {
      if (x.fresh) { if (stay.isConnected && $('#qty').value === q0 && document.activeElement?.id !== 'qty') openFood({ ...f, ...x.fresh }, edit); return; } // ouvert depuis la recherche : la fiche complète remplace l'aperçu
      if (x.same) { f.checked = 'off'; f.note = null; if (S.foods[f.key]) reopen({ checked: 'off', note: null }); if (stay.isConnected) { stay.innerHTML = vfyHtml(f); document.querySelector('#sheet .warnline')?.remove(); } }
      else if (stay.isConnected && !stay.contains(document.activeElement)) { stay.innerHTML = vfyHtml(f, x); wireVfy(x); }
    });
    $('#cloudReport')?.addEventListener('click', () => { cloud.report(f.code); $('#cloudReport').replaceWith(Object.assign(document.createElement('span'), { className: 'muted', textContent: 'Signalé, merci' })); });
    if (cloud.okCode(f.code)) cloud.prices(f.code).then(list => {
      const box = $('#cloudPrices'); if (!box) return;
      if (!list.length) { box.innerHTML = '<p class="hint">Aucun prix partagé pour ce produit dans la communauté lightBODY.</p>'; return; }
      const min = list[0].price, max = list[list.length - 1].price;
      box.innerHTML = `<b style="font-size:14px">Prix lightBODY <span class="muted" style="font-weight:500">· communauté</span></b>
        ${list.length >= 2 && max > min ? `<p class="soft" style="margin:0"><b class="green">${esc(list[0].store)}</b> : ${fmt((1 - min / max) * 100)} % moins cher que ${esc(list[list.length - 1].store)}.</p>` : ''}
        ${list.map((x, i) => `<div class="mprow ${i === 0 && list.length > 1 ? 'best' : ''}"><div><b>${esc(x.store)}</b><span class="muted"> · ${esc(shortDate(x.d))}${x.n > 1 ? ` · ${x.n} relevés` : ''}</span></div>
          <div style="text-align:right"><b>${eur(x.price)}</b><div style="font-size:12px" class="${i === 0 ? 'green' : 'muted'}">${list.length < 2 ? '' : i === 0 ? 'le moins cher' : '+' + fmt((x.price / min - 1) * 100) + ' %'}</div></div></div>`).join('')}`;
      const sm = $('#mpSum'); if (sm && !(f.prices || []).length) sm.innerHTML = `<span class="green">dès ${eur(min)} · ${esc(list[0].store)}</span>`;
    }).catch(() => {});
    if (!f.img && f.code) fetchPhoto(f);
    const pieceG = () => num($('#piece').value);
    const PKG = u => ({ tranche: 'pkgSlices', piece: 'pkgPieces' })[u];
    const calc = () => {
      const q = num($('#qty').value) || 0;
      const grams = MU(unit) ? q : pc() ? q * (pieceG() || 0) : null;
      const factor = grams != null ? grams / 100 : q;
      return { kcal: r0(f.kcal * factor), prot: r1((f.prot || 0) * factor), q, grams };
    };
    const syncUnit = () => {
      const P = pc();
      $('#qtyLbl').textContent = MU(unit) ? `Quantité (${unit})${unit === 'ml' ? ' · 1 cl = 10 ml' : ''}` : P ? P.qty : 'Portions';
      $('#pieceWrap').hidden = !P; $('#pieceHint').hidden = !P;
      $('#pkgCalc').hidden = !PKG(unit);
      if (PKG(unit)) { $('#pkgNLbl').textContent = unit === 'tranche' ? 'Tranches dans le paquet' : 'Nombre dans le paquet'; $('#pkgN').value = f[PKG(unit)] ?? ''; $('#pkgN').placeholder = unit === 'tranche' ? 'ex : 24' : 'ex : 12'; }
      if (!P) return;
      $('#pieceLbl').textContent = `${P.w} (${UU()})`;
      const known = unit === 'piece' ? guessPiece(f) : f[P.key];
      $('#piece').value = known ?? '';
      $('#piece').placeholder = unit === 'cas' && f.liquid ? '15' : P.ph;
      const lbl = f.servingLbl && f[P.key + 'Src'] !== 'perso' && (unit === 'portion' ? f.serving : unit === 'piece' && f.pieceW) ? f.servingLbl : null;
      $('#pieceHint').textContent = known
        ? (lbl ? `${/^\d/.test(lbl) ? lbl[0].toUpperCase() + lbl.slice(1) : `1 ${lbl}`} ≈ ${fmt(known, known % 1 ? 1 : 0)} ${UU()} en moyenne. Change le poids si la tienne est différente : je le retiens.`
          : f[P.key + 'Src'] === 'perso' ? 'Poids que tu as indiqué pour ce produit, modifiable.'
          : unit === 'piece' && f.pkg && f.pkgPieces && f.pieceWSrc !== 'perso' ? `Calculé depuis le paquet : ${fmt(f.pkg)} ${UU()} ÷ ${f.pkgPieces} pièces.`
          : unit === 'piece' && !f.pieceW ? 'Poids moyen d’une pièce (œuf moyen ≈ 60 g), modifiable si les tiens sont plus gros ou plus petits.'
          : unit === 'portion' ? (f.cloud ? 'Portion partagée par la communauté, modifiable.' : 'Portion indiquée par le fabricant, modifiable : je retiens la tienne.')
          : unit === 'piece' && f.generic ? 'Poids moyen d’une pièce, modifiable si la tienne est plus grosse ou plus petite.'
          : unit === 'tranche' && f.pkg && f.pkgSlices && !f.servingText?.match(/tranche|slice/i) ? `Calculé depuis le paquet : ${fmt(f.pkg)} ${UU()} ÷ ${f.pkgSlices} tranches.`
          : (f.cloud ? 'Poids partagé par la communauté lightBODY, modifiable si besoin.' : 'Poids trouvé sur Open Food Facts, modifiable si besoin.'))
        : unit === 'piece' ? 'Entre le poids d’une pièce (gâteau, biscuit…), ou le nombre dans le paquet et le poids du paquet juste en dessous. Il sera retenu pour ce produit.'
        : unit === 'tranche' ? 'Pas trouvé sur Open Food Facts : entre le poids d’une tranche, ou le nombre de tranches et le poids du paquet juste en dessous. Il sera retenu pour ce produit.' : P.none;
    };
    const cook = ee?.ck ? { ...ee.ck } : newCook();
    const upd = () => {
      if (pc() && !pieceG()) { $('#total').textContent = `poids d’une ${{ cas: 'c. à café', tranche: 'tranche', piece: 'pièce', portion: 'portion' }[unit]} ?`; return; }
      const c = calc(), x = cookKcal(cook);
      $('#total').innerHTML = `${fmt(c.kcal + x)} kcal · ${fmt(c.prot, 1)} g prot.${pc() ? ` · ${fmt(c.grams)} ${UU()}` : ''}`;
      const cs = $('#cookSum'); if (cs) cs.textContent = cook.mode === 'none' && !cookKcal(cook) ? 'sans' : `${cook.mode === 'none' ? FATS.find(f => f[0] === cook.fat)?.[1] : COOK_MODES.find(m => m[0] === cook.mode)[1]}${cookKcal(cook) ? ` · +${cookKcal(cook)} kcal` : ''}`;
    };
    bindCook(cook, upd);
    $('#qty').addEventListener('input', upd); $('#piece').addEventListener('input', upd);
    const fromPkg = () => {
      const n = num($('#pkgN').value), w = num($('#pkgW').value);
      if (n > 0 && w > 0) { const P = pc(); $('#piece').value = r1(w / n); $('#pieceHint').textContent = `${fmt(w)} ${UU()} ÷ ${fmt(n)} ${P.many} = ${fmt(w / n, 1)} ${UU()} par ${P.one}.`; upd(); }
    };
    $('#pkgN').addEventListener('input', fromPkg); $('#pkgW').addEventListener('input', fromPkg);
    syncUnit(); if (ee?.pg && pc()) $('#piece').value = ee.pg; upd();
    if (!ee && (!num($('#qty').value) || num($('#qty').value) <= 0)) { $('#qty').value = 1; upd(); }
    $('#editFood').addEventListener('click', () => f.recipeId && S.homeRecipes?.[f.recipeId] ? openRecipeEditor(JSON.parse(JSON.stringify(S.homeRecipes[f.recipeId])), false) : manualForm({ edit: f, back: edit }));
    $('#foodPic')?.addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const img = await productThumb(file);
        S.foods[f.key] = Object.assign(S.foods[f.key] || f, { img }); f = S.foods[f.key]; save(); cloud.shareProduct(f);
        $('#foodThumb').innerHTML = thumb(f, true); $('#foodHead .camBadge')?.remove(); $('#foodPicHint')?.remove();
        toast('Photo ajoutée'); render();
      } catch { toast('Photo illisible'); }
      e.target.value = '';
    });
    // Mode (cuillère, tranche…) et poids retenus tout de suite pour un aliment déjà enregistré
    const keepPrefs = () => {
      if (!(f.key in S.foods) || edit) return;
      const P = pc(), o = { unit }, w = pieceG();
      if (P && w && w !== (unit === 'piece' ? guessPiece(f) : f[P.key])) { o[P.key] = w; o[P.key + 'Src'] = 'perso'; }
      if (PKG(unit)) { const n = num($('#pkgN').value), pw = num($('#pkgW').value); if (n) o[PKG(unit)] = n; if (pw) o.pkg = pw; }
      Object.assign(S.foods[f.key], o); f = S.foods[f.key]; save();
      if (o[P?.key + 'Src'] === 'perso' || o.pkg) cloud.shareProduct(f);
    };
    $('#piece').addEventListener('change', keepPrefs); $('#pkgN').addEventListener('change', keepPrefs); $('#pkgW').addEventListener('change', keepPrefs);
    document.querySelectorAll('#sheet .seg [data-u]').forEach(b => b.addEventListener('click', () => {
      unit = b.dataset.u; document.querySelectorAll('#sheet .seg [data-u]').forEach(x => x.classList.toggle('on', x === b));
      $('#qty').value = defQty(); syncUnit(); upd(); keepPrefs();
      if (pc() && !pieceG()) $('#piece').focus();
    }));
    $('#catBtn')?.addEventListener('click', () => { const p = $('#catPick'); p.hidden = !p.hidden; });
    $('#catPick').addEventListener('click', e => { const b = e.target.closest('[data-setcat]'); if (!b) return;
      S.foods[f.key] = Object.assign(S.foods[f.key] || f, { catUser: b.dataset.setcat }); f = S.foods[f.key]; save();
      $('#catPick').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); $('#catBtn').textContent = CAT_NAME[b.dataset.setcat] + ' ▾';
      $('#catPick').hidden = true; toast('Rangé dans ' + CAT_NAME[b.dataset.setcat]); });
    $('#favBtn').addEventListener('click', () => {
      S.foods[f.key] = Object.assign(S.foods[f.key] || f, { fav: !f.fav }); f = S.foods[f.key]; save();
      $('#favBtn').classList.toggle('on', !!f.fav); toast(f.fav ? 'Ajouté aux favoris' : 'Retiré des favoris');
    });
    $('#delEntry')?.addEventListener('click', () => { S.log[edit.k] = entries(edit.k).filter(x => x.id !== edit.e.id); if (!S.log[edit.k].length) delete S.log[edit.k]; save(); closeSheet(); render(); toastUndo(`${edit.e.name} retiré du journal`); });
    $('#forget')?.addEventListener('click', () => { delete S.foods[f.key]; save(); closeSheet(); render(); toastUndo('Aliment supprimé'); });
    $('#addBtn').addEventListener('click', () => {
      const c = calc(), P = pc(); if (!(c.q > 0)) return toast('Quantité ?');
      if ((c.grams || 0) > 5000 || c.kcal > 6000) return toast('Quantité trop grande : vérifie l’unité (g, pièce, portion)');
      if (P && !pieceG()) { $('#piece').focus(); return toast(`Indique le poids d’une ${{ cas: 'cuillère à café', tranche: 'tranche', piece: 'pièce', portion: 'portion' }[unit]}`); }
      const extra = { last: Date.now(), unit };
      if (unit === 'ml') extra.liquid = true; else if (unit === 'g') extra.liquid = false;
      if (P) { extra[P.last] = c.q; if (pieceG() !== (unit === 'piece' ? guessPiece(f) : f[P.key])) { extra[P.key] = pieceG(); extra[P.key + 'Src'] = 'perso'; } else if (unit === 'piece' && !f.pieceW) extra.pieceW = pieceG(); }
      if (PKG(unit)) { const n = num($('#pkgN').value), w = num($('#pkgW').value); if (n) extra[PKG(unit)] = n; if (w) extra.pkg = w; }
      S.foods[f.key] = Object.assign(S.foods[f.key] || {}, f, extra);
      if ((P && extra[P.key + 'Src'] === 'perso') || extra.pkg) cloud.shareProduct(S.foods[f.key]);
      rememberCook(cook); const cl = cookLabel(cook);
      const ql = MU(unit) ? `${fmt(c.q)} ${UU()}`
        : P ? `${fmt(c.q, c.q % 1 ? 1 : 0)} ${c.q > 1 ? P.many : P.one} (${fmt(c.grams)} ${UU()})`
        : `${fmt(c.q, c.q % 1 ? 1 : 0)} portion${c.q > 1 ? 's' : ''}`;
      const cbx = carbsOf(f), fx = c.grams != null ? c.grams / 100 : null;
      addEntry({ key: f.key, name: f.name, kcal: c.kcal + cookKcal(cook), prot: c.prot, ...(cbx && fx != null ? { carbs: r1(cbx.v * fx) } : {}), ...(f.nut?.fat != null && fx != null ? { fat: r1(f.nut.fat * fx + (cook.fat === 'aucune' ? 0 : cook.fat === 'spray' ? 1 : cook.g * (cook.fat === 'beurre' ? .82 : 1))) } : {}), u: unit, q: c.q, pg: P ? pieceG() : null, ck: { ...cook }, qtyLabel: ql + (cl ? ' · ' + cl : '') }, edit);
    });
    if (f.code) fetchProductPrices(f.code).then(res => {
      const el = $('#realPrices'); if (!el) return;
      el.innerHTML = '<b style="font-size:14px">Prix vus en magasin</b>' + (res.list.length
        ? res.list.map(x => `<div><span>${esc(x.store)}${x.city ? ` <span class="muted">· ${esc(x.city)}</span>` : ''}</span><span>${eur(x.price)} <span class="muted">${esc(new Date(x.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))}</span></span></div>`).join('')
        : '<span class="muted">Aucun prix relevé pour ce produit sur Open Prices.</span>');
    }).catch(() => { const el = $('#realPrices'); if (el) el.innerHTML = '<b style="font-size:14px">Prix vus en magasin</b><span class="muted">Prix indisponibles pour le moment.</span>'; });
  }

  function toastScanMore(name) {
    const t = $('#toast');
    t.innerHTML = `<span>${esc(name)} stocké</span><button type="button" id="undoBtn">Scanner le suivant</button>`;
    t.classList.add('show', 'undo');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show', 'undo'), 6000);
    $('#undoBtn').onclick = () => { t.classList.remove('show', 'undo'); stockMode = true; openScanner(); };
  }

  // ---------- Démarrage ----------
  if (!S.profile.age && !S.measures.length) setTimeout(() => go('profile'), 0);
  if (lostData) lastBackup().then(b => {
    if (!b?.data?.profile) return;
    openSheet(`<h3>Retrouver tes données ?</h3><p class="soft">Ton journal n’est plus dans la mémoire principale, mais j’ai une copie de secours du ${esc(longDay(b.d.slice(0, 10)))} (${Object.keys(b.data.log || {}).length} jours de journal).</p>
      <div class="grid2"><button class="btn" data-close>Repartir à zéro</button><button class="btn primary" id="doRestore">Restaurer</button></div>`);
    $('#doRestore').onclick = () => restoreState(b.data);
  });
  requestAnimationFrame(() => stagger($('#view-' + view), 'enter'));
  let lastToday = todayKey();
  const newDay = () => {
    if (document.hidden || todayKey() === lastToday) return;
    if (day === lastToday) day = todayKey(); if (calSel === lastToday) calSel = todayKey(); lastToday = todayKey();
    if (!document.documentElement.classList.contains('sheet-open')) render();
  };
  document.addEventListener('visibilitychange', newDay); setInterval(() => { newDay(); tickNow(); }, 30e3); document.addEventListener('visibilitychange', tickNow);
  // ---------- Mises à jour : vérifiées sur GitHub à chaque ouverture, installées seulement si tu dis oui ----------
  const swReg = 'serviceWorker' in navigator ? navigator.serviceWorker.register('sw.js').catch(() => null) : Promise.resolve(null);
  const askSW = (sw, msg) => new Promise(ok => { const ch = new MessageChannel(), t = setTimeout(() => ok(null), 4000); ch.port1.onmessage = e => { clearTimeout(t); ok(e.data); }; sw.postMessage(msg, [ch.port2]); });
  let majAt = 0;
  async function checkUpdate(manual) {
    if (!manual && Date.now() - majAt < 30 * 60e3) return; majAt = Date.now();
    let V; try { const r = await fetch('versions.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw 0; V = await r.json(); } catch { if (manual) toast('Pas de connexion : réessaie plus tard'); return; }
    const web = Number(V.web) > Number(APP_VERSION), shell = !web && APP && Number(V[APP.os]?.v || 0) > Number(APP.info().v || 0) ? V[APP.os] : null;
    if (!web && !shell) { if (manual) openSheet(`<div class="maj"><span class="mi ok">${ico('check', 34)}</span><h3>Tu es à jour</h3><p class="soft">Version ${APP_VERSION}, la dernière en date.</p></div><button class="btn primary" data-close>OK</button>`); return; }
    const show = () => {
      if (!manual && (document.documentElement.classList.contains('sheet-open') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || ''))) return setTimeout(show, 4000); // jamais au milieu d'une saisie
      openSheet(`<div class="maj"><span class="mi">${ico('down', 34)}</span><h3>Mise à jour disponible</h3><p class="soft">${web ? `Version ${esc(V.web)} (tu as la ${APP_VERSION})` : `Nouvelle version de l’appli Android`}. Tes données ne bougent pas.</p></div>
        ${(web ? V.notes : shell.notes)?.length ? `<ul class="actions">${(web ? V.notes : shell.notes).slice(0, 6).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        <p class="soft" style="text-align:center"><b>Tu veux la faire maintenant ?</b></p><div class="grid2"><button class="btn" data-close>Non, plus tard</button><button class="btn primary" id="majOui">Oui</button></div>`);
      $('#majOui').onclick = () => {
        if (!web) { closeSheet(); return APP.post('update', { url: shell.url }); }
        $('#majOui').disabled = true; $('#majOui').textContent = 'Téléchargement…'; applyUpdate(V.web);
      };
    };
    show();
  }
  // ---------- Appli Android proposée dans le navigateur : à l'ouverture, deux fois au plus, puis seulement dans le Profil ----------
  const APKEY = 'lightbody.appli', aDesDonnees = () => !!(S.profile.age || S.measures.length || Object.keys(S.log).length);
  const appliVu = x => { try { localStorage.setItem(APKEY, JSON.stringify({ ...load(APKEY, {}), ...x })); } catch {} };
  function proposeAppli() {
    openSheet(`<div class="maj"><span class="mi">${ico('phone', 34)}</span><h3>Installe l’appli Android</h3><p class="soft">Avec les rappels, le réveil et tes pas comptés tout seuls. Gratuite et légère.</p></div>
      <div class="grid2"><button class="btn" data-close>Plus tard</button><a class="btn primary" id="apkOui" href="installer/lightBODY.apk" download="lightBODY.apk">Installer</a></div>`);
    $('#apkOui').onclick = () => { appliVu({ ok: 1 }); setTimeout(appliEtapes, 350); };
  }
  function appliEtapes() {
    openSheet(`<h3>Le téléchargement est lancé</h3>
      <ol class="actions etapes"><li>Ouvre <b>lightBODY.apk</b> depuis tes téléchargements.</li><li>Si Android le demande, autorise ton navigateur à installer des applis.</li><li>Touche <b>Installer</b>.</li></ol>
      ${aDesDonnees() ? `<div class="card transfert"><b>Garde tes données</b><p class="soft">Elles ne passent pas toutes seules. Exporte-les ici, puis importe le fichier à l’ouverture de l’appli.</p><button class="btn primary" data-act="export">Exporter mes données</button></div>` : ''}
      <button class="btn" data-close>OK</button><p class="hint" style="text-align:center">Rien ne se télécharge ? <a href="installer/">Page d’installation</a></p>`);
  }
  if (ANDROID_WEB) {
    const vu = load(APKEY, {}), debut = Date.now();
    const essai = () => {
      if (Date.now() - debut > 20e3) return; // on ne coupe jamais quelqu'un qui a commencé à utiliser l'appli
      if (document.hidden || document.documentElement.classList.contains('sheet-open') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return setTimeout(essai, 2500);
      appliVu({ n: (vu.n || 0) + 1, t: Date.now() }); proposeAppli();
    };
    if (!vu.ok && (vu.n || 0) < 2 && Date.now() - (vu.t || 0) > 7 * 864e5) setTimeout(essai, 1800);
  }
  async function applyUpdate(v) {
    const fail = () => { closeSheet(); toast('La nouvelle version est prête : ferme complètement l’appli, puis rouvre-la'); };
    try {
      const reg = await swReg; if (!reg) { location.reload(); return; }
      reg.update().catch(() => {});
      for (let i = 0; i < 45; i++) { // le nouveau service worker télécharge tout avant de se déclarer prêt
        const sw = reg.active; if (sw && !reg.installing && !reg.waiting && await askSW(sw, 'version') === String(v)) { if (await askSW(sw, 'accepter') === 'ok') return location.reload(); return fail(); }
        // la nouvelle version est là, mais l'ancienne attend encore un serveur : on bascule sans elle
        if (i > 4 && reg.waiting && await caches.has('lightbody-v' + v) && await askSW(reg.waiting, 'version') === String(v)) { await (await caches.open('lightbody-meta')).put(new URL('./version', reg.scope).href, new Response('lightbody-v' + v)); return location.reload(); }
        if (i === 15) reg.update().catch(() => {});
        await new Promise(r => setTimeout(r, 700));
      }
      fail();
    } catch { fail(); }
  }
  setTimeout(() => checkUpdate(false), 1500); document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(false); });
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; // toujours ouvrir en haut de l'écran
  render(); notifSoon();
  const boot = $('#boot');
  if (boot && !document.documentElement.classList.contains('booting')) boot.remove();
  else if (boot) { const t = Math.max(0, 900 - performance.now()); if (RM()) boot.remove(); else setTimeout(() => { boot.classList.add('out'); document.documentElement.classList.remove('booting'); buzz('light'); setTimeout(() => boot.remove(), 620); }, t); }
  if (APP) { document.documentElement.classList.add('inapp', APP.os); document.addEventListener('visibilitychange', () => { if (!document.hidden) { notifSoon(); readSteps(); } }); setInterval(() => { if (!document.hidden) readSteps(); }, 20e3); readSteps(); APP.post('ready'); }
})();
