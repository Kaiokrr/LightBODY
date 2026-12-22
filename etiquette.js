/* lightBODY — comprendre un tableau nutritionnel à partir des lignes lues sur la photo (texte + position).
   lireEtiquette({ lines: [{ t, c, q, h, a, p }] }) → { base: '100 g' | '100 ml' | null, vals, doubt: [champs à vérifier], ok, portion }
   vals : kcal, prot, carbs, sugar, fat, sat, fiber, salt — toujours pour 100 g ou 100 ml. */
(root => {
  'use strict';
  const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/ł/g, 'l');
  // même longueur que l'original : les positions des caractères restent valables
  const same = t => [...t].map(ch => { const p = plain(ch); return p.length === 1 ? p : p[0] || ' '; }).join('');
  const KW = [
    ['autre', /insatur|unsatur|ungesatt|onverzad|insat|polyinsat|monoinsat|polyol|amidon|starch|starke|zetmeel|almidon|lactose|trans\b|omega|calcium|magnes|potass|phosph|vitamin|vit\.|\bfer\b|\biron\b|zinc|iode|cholest|creatin|caffein|cafeine|taurin|alcool|bcaa|leucin|glutam|carnitin|chlorid|manganes|copper|cuivre|selenium/],
    ['energie', /energ|enerij|enerji|brennwert|calori[ec]|valeurs? cal/],
    ['sat', /satur|gesatt|verzadig|zasic|nasycen|satirana|mattede|mattat|tyydytt|a\.? ?g\.? ?s\b/],
    ['fat', /mati\w{0,5} ?gras|m\. ?grasse|lipid|graisse|\bfats?\b|\bfett\b|grassi\b|grasas|gorduras?|lipidos|vetten|\bvet\b|\bmasti\b|grasimi|tluszcz|tuky|\bzsir\b|rasva|\bfedt\b/],
    ['sugar', /sucres?\b|sugars?\b|zucker|suikers?|zuccheri|azucar|acucar|zaharuri|\bsecer|cukr|cukier|sukker|socker|sokereita/],
    ['carbs', /glucid|carbohydr|carbo-hydr|hydrates? de carb|kohlenhydr|koolhydr|carboidrat|hidratos|carbohidr|ugljikohid|ugljeni|weglowod|sacharid|szenhidr|kulhydr|kolhydr/],
    ['fiber', /fibres?\b|fibers?\b|ballaststoff|vezels?|\bfibra|vlakn|blonnik|kuitu/],
    ['prot', /protei|eiweiss|eiweis|eiwit|bjelancev|belancevin|bialk|bilkov|feherj/],
    ['sodium', /sodium|natrium/],
    ['salt', /\bsel\b|\bsalt\b|\bsalz\b|\bzout\b|\bsale\b|\bsal\b|\bsol\b|\bsare\b|\bso\b\/?$/]
  ];
  // mots mal lus : on tolère une ou deux lettres fausses
  const FZ = { energie: ['energie', 'energy', 'energia', 'energetique'], sat: ['saturates', 'satures', 'saturated'], fat: ['grasses', 'lipides', 'matieres'], sugar: ['sucres', 'sugars'], carbs: ['glucides', 'carbohydrate', 'carbohydrates'], fiber: ['fibres', 'fibre', 'fiber', 'alimentaires'], prot: ['proteines', 'protein', 'proteins'] };
  const lev = (a, b, max) => { if (Math.abs(a.length - b.length) > max) return max + 1; let r = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(r[j] + 1, n[j - 1] + 1, r[j - 1] + (a[i - 1] !== b[j - 1])); r = n; } return r[b.length]; };
  const fuzzy = w => { let best = null; if (w.length < 5) return null; for (const [k, L] of Object.entries(FZ)) for (const x of L) { const max = x.length >= 8 || (x.length >= 7 && w[0] === x[0]) ? 2 : 1, d = lev(w, x, max); if (d <= max && (!best || d < best.d)) best = { k, d }; } return best?.k || null; };
  const RI = /8 ?4\d\d ?k|2 ?000 ?k|reference intake|apport.{0,12}reference|referentie|referenzmenge|adulte|average adult/, INGR = /ingredient|ingredienti|zutaten|ingredienten|contient des|peut contenir|traces|conserver|a consommer|emulsifiant|colorant/;

  // ---------- nombres ----------
  function digits(t) { // chiffres confondus avec des lettres (1 caractère → 1 caractère)
    return t.replace(/[oO°](?=\s?[.,]\s?\d)/g, '0').replace(/(^|[\s:;<(…|])[oO](?=\s*m?g\b)/g, '$10').replace(/(\d|[.,])[oO](?=[\d.,\s]|m?g\b|$)/g, '$10').replace(/(\d|[.,])[oO](?=[\d.,\s]|m?g\b|$)/g, '$10')
      .replace(/(^|[\s:;<(])[lI|](?=\s?[.,]\s?\d)/g, '$11').replace(/(\d)[lI|](?=[\d.,])/g, '$11').replace(/(\d[.,])[lI|]/g, '$11').replace(/(\d[.,]?)S(?=\d|\s?g\b)/g, '$15').replace(/(\d)\s([.,])(?=\s?\d)/g, ' $1$2');
  }
  const NUM = /([<≤~]\s*)?(\d{1,3}(?:[ .]\d{3}(?=\s*k))|\d+)((?:\s?[.,]\s?)(\d+))?\s*(%|k\s*[jJ3il\]]?[jJ3\])}/|]?(?![a-z])|k\s*[ceoa]\s*[a-z]{0,3}l?\b|kcal|cal\b|µg|ug\b|mcg|m[gq]\b|mg|m[lL1]\b|c[lL]\b|g(?![a-z]{2})|q\b|9(?=\s|$|\)))?/g;
  function tokens(line) {
    const raw = digits(line.t), t = same(raw), out = []; NUM.lastIndex = 0; let m;
    while ((m = NUM.exec(t))) {
      const i0 = m.index, before = t.slice(0, i0); if (!m[2]) { NUM.lastIndex++; continue; }
      if (/[a-z]-?$/.test(before) && !/(kj|kcal|soit|dont|pour|\bg)\s?$/.test(before) && !/k[jc]\w*$/.test(before)) continue; // « omega3 », « B12 »
      let u = (m[5] || '').replace(/\s/g, ''), int = m[2], dec = m[4] || '', kind = '';
      if (u === '%') kind = '%'; else if (/^k\s*(c|e|o|a)|cal/.test(u)) kind = 'kcal'; else if (/^k/.test(u)) kind = 'kj'; else if (/^m[gq]/.test(u)) kind = 'mg'; else if (/^(µ|u|mc)g/.test(u)) kind = 'ug'; else if (/^m[l1]/.test(u)) kind = 'ml'; else if (/^cl/.test(u)) kind = 'cl'; else if (u === 'g' || u === 'q') kind = 'g'; else if (u === '9') kind = '9';
      if (kind === 'kcal' || kind === 'kj') { int = int.replace(/[ .]/g, ''); if (dec.length === 3) { int += dec; dec = ''; } }
      else if (/[ .]/.test(int)) { const s = int.split(/[ .]/); int = s[0]; dec = dec || s[1]; }
      const at = (i, d) => { const n = line.p?.length; return n ? line.p[Math.min(n - 1, Math.max(0, i))] : d; }, len = m[0].trimEnd().length;
      const lead = m[0].length - m[0].trimStart().length;
      out.push({ int, dec, kind, lt: !!m[1], i: i0 + lead, e: i0 + len, u0: at(i0 + lead, i0 / t.length), u1: at(i0 + len - 1, (i0 + len) / t.length), txt: m[0].trim(), c: line.c, line });
    }
    return out;
  }
  // toutes les lectures plausibles d'un nombre : [valeur, coût]
  function readings(k, unitRate, salt) {
    const v = (a, b) => parseFloat(a + (b ? '.' + b : '')), out = [], add = (x, c) => { if (isFinite(x) && x >= 0 && x <= 100.5 && !out.some(o => Math.abs(o[0] - x) < 1e-9)) out.push([x, c]); };
    let { int, dec, kind } = k; const f = kind === 'mg' ? .001 : kind === 'ug' ? 1e-6 : 1;
    if (int.length > 1 && int[0] === '0' && !dec) { dec = int.slice(1); int = '0'; }
    // règle d'arrondi européenne : jamais deux décimales au-dessus de 0,5 g (sauf le sel sous 1 g) → « 15,19 » est un « 15,1 g » dont le g est lu 9
    if (dec.length === 2 && (dec[1] === '9' || (!kind && /[068]/.test(dec[1]) && unitRate > .5)) && f === 1 && v(int, dec) > (salt ? 1 : .5)) { add(v(int, dec[0]), 0); add(v(int, dec), 1.5); }
    else if (kind === '9') { add(v(int, dec), 0); if (dec) add(v(int, dec + '9'), 3); else add(v(int + '9', ''), 2); }
    else if (!kind && /9$/.test(dec || int) && (dec ? dec.length > 1 : int.length > 1)) { const s = dec ? [int, dec.slice(0, -1)] : [int.slice(0, -1), '']; if (unitRate > .5) { add(v(...s), .5); add(v(int, dec), 1.5); } else { add(v(int, dec), 0); add(v(...s), 2.5); } }
    else add(v(int, dec) * f, 0);
    if (!kind && !dec && int.length > 2 && int.endsWith('9')) add(v(int.slice(0, -2), int.slice(-2, -1)), 3.4); // « 719 » = 7,1 g : virgule perdue et g lu 9
    if (!dec && f === 1 && int.length > 1) { add(v(int.slice(0, -1), int.slice(-1)), 4); if (int.length > 2) add(v(int.slice(0, -2), int.slice(-2)), 5); }
    return out;
  }

  // Plusieurs inclinaisons sont essayées (photo prise de travers, pot rond) : on garde celle où libellés et valeurs s'alignent le mieux et où les calories collent aux macros
  function lire(res) {
    let best = null;
    for (const k of [0, .015, -.015, .03, -.03, .05, -.05, .075, -.075, .1, -.1]) {
      const r = essai(res, k); if (!r) return null;
      r.score = (r.cost || 0) + Math.abs(k) * 8 - r.n * 1.1; if (!best || r.score < best.score - 1e-6) best = r;
      if (r.ok && r.fit < .25 && r.n >= 7) break;
    }
    return best;
  }
  function essai(res, tilt) {
    let L = (res?.lines || []).filter(l => l.t); if (!L.length) return null;
    // ---------- remise à plat ----------
    const wide = L.filter(l => l.t.length > 5), W = l => Math.hypot(l.q[1][0] - l.q[0][0], l.q[1][1] - l.q[0][1]);
    const med = (a, d) => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : d, A = med((wide.length ? wide : L).map(l => l.a), 0), ca = Math.cos(A), sa = Math.sin(A);
    const pt = (x, y) => [x * ca + y * sa, -x * sa + y * ca];
    L = L.map(l => {
      const m = (i, j) => pt((l.q[i][0] + l.q[j][0]) / 2, (l.q[i][1] + l.q[j][1]) / 2), [x0, ya] = m(0, 3), [x1, yb] = m(1, 2), s = same(digits(l.t));
      return { ...l, s, x0, x1, ya, yb, y: (ya + yb) / 2, W: W(l) };
    });
    // photo en perspective ou emballage rond : l'inclinaison des lignes change d'un endroit à l'autre, on la modélise (a + b·x + c·y) et on redresse
    const HH = med(L.map(l => l.h), 10), P0 = L.filter(l => l.W > l.h * 3.5).map(l => { let a = Math.atan2(l.yb - l.ya, l.x1 - l.x0); return { x: (l.x0 + l.x1) / 2, y: l.y, a, w: Math.min(l.W / HH, 12) ** 2 }; }).filter(o => Math.abs(o.a) < .35);
    const mx = med(P0.map(o => o.x), 0), my = med(P0.map(o => o.y), 0), sx = Math.max(HH * 10, ...P0.map(o => Math.abs(o.x - mx))), sy = Math.max(HH * 10, ...P0.map(o => Math.abs(o.y - my)));
    let fit = [0, 0, 0]; if (P0.length > 3) for (let it = 0; it < 3; it++) { // moindres carrés, repondérés pour ignorer les lignes mal mesurées
      const M = [[1e-6, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let tw = 0; for (const o of P0) { const e = o.a - fit[0] - fit[1] * (o.x - mx) / sx - fit[2] * (o.y - my) / sy, w = o.w * (it ? 1 / (1 + (e / .02) ** 2) : 1), f = [1, (o.x - mx) / sx, (o.y - my) / sy]; tw += w; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) M[i][j] += w * f[i] * f[j]; M[i][3] += w * f[i] * o.a; } }
      M[1][1] += tw * .03; M[2][2] += tw * .03; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== j) { const q = M[j][i] / M[i][i]; for (let c = 0; c < 4; c++) M[j][c] -= q * M[i][c]; } fit = M.map((r, i) => r[3] / r[i]);
    }
    const flat = (x, y) => { const u = x - mx; return y - (fit[0] + tilt) * u - fit[1] / sx * u * u / 2 - fit[2] * (y - my) / sy * u; };
    for (const l of L) { l.ya = flat(l.x0, l.ya); l.yb = flat(l.x1, l.yb); l.y = (l.ya + l.yb) / 2; l.at = u => [l.x0 + (l.x1 - l.x0) * u, l.ya + (l.yb - l.ya) * u]; }
    const H = med(L.filter(l => /\d/.test(l.t)).map(l => l.h), med(L.map(l => l.h), 10));
    // ---------- mots-clés et nombres de chaque ligne ----------
    const keys = [], nums = [];
    for (const l of L) {
      if (RI.test(l.s)) { l.ri = true; continue; }
      const found = []; // [début, fin, champ]
      for (const [k, re] of KW) { const g = new RegExp(re.source, 'g'); let m; while ((m = g.exec(l.s))) { if (!m[0]) { g.lastIndex++; continue; } if (!found.some(f => m.index < f[1] && m.index + m[0].length > f[0])) found.push([m.index, m.index + m[0].length, k]); } }
      if (!found.length) for (const m of l.s.matchAll(/[a-z]{5,}/g)) { const k = fuzzy(m[0]); if (k) found.push([m.index, m.index + m[0].length, k, 1]); }
      found.sort((a, b) => a[0] - b[0]);
      const tk = tokens(l).filter(t => { const [x, y] = l.at((t.u0 + t.u1) / 2); t.x = x; t.y = y; t.x0 = l.at(t.u0)[0]; t.x1 = l.at(t.u1)[0]; return true; }); l.tk = tk;
      // « acides gras saturés » contient « gras » ; « dont acides gras » sans suite = saturés
      let segs = []; for (const f of found) { const p = segs[segs.length - 1]; if (p && !tk.some(t => t.i >= p.e && t.i < f[0])) { if (p.k === f[2]) { p.e = f[1]; continue; } if (p.k === 'autre' || f[2] === 'autre') { p.e = f[1]; if (f[2] === 'autre') p.k = 'autre'; continue; } if ((p.k === 'fat' && f[2] === 'sat')) { p.k = 'sat'; p.e = f[1]; continue; } if (p.k === 'sat' && f[2] === 'fat') { p.e = f[1]; continue; } if (l.s.slice(p.e, f[0]).length < 4 && p.fz) { p.e = f[1]; continue; } } segs.push({ k: f[2], i: f[0], e: f[1], l, fz: !!f[3] }); }
      if (!segs.length && /acides gras|fatty acids|fettsaur|vetzuren/.test(l.s)) segs = [{ k: 'sat', i: 0, e: l.s.length, l }];
      if (INGR.test(l.s) && !tk.some(t => /g|kcal|kj/.test(t.kind))) segs = [];
      for (const s of segs) { const [x, y] = l.at(.5); Object.assign(s, { x: l.at(l.p?.[s.i] ?? 0)[0], y, h: l.h }); keys.push(s); }
      l.segs = segs; nums.push(...tk);
    }
    // ---------- en-têtes : « pour 100 g », « par portion de 30 g » ----------
    const heads = [], isHead = t => (t.kind === 'g' || t.kind === 'ml' || t.kind === 'cl' || t.kind === '' || t.kind === '9') && !t.dec && (+t.int === 100);
    const firstY = Math.min(...keys.filter(k => k.k !== 'autre' && k.k !== 'salt').map(k => k.y), Infinity), lastY = Math.max(...keys.map(k => k.y), -Infinity);
    for (const l of L) {
      if (l.ri) continue;
      const m = l.s.match(/100 ?(g|ml|m1|9)?/), por = /portion|\bpot|porti|porc|potje|tranche|piece|biscuit|barre|\bverre|\bbol\b|serving|stuck|\bdose|galette|gateau|crepe|sachet|unite|tablette|barrette|cuill|scoop|\bpar (?!100)|\bper (?!100)|\bpro (?!100)|pezzo|racion/.test(l.s);
      const inTable = l.y > firstY - H * .7;
      for (const t of l.tk) {
        const mass = t.kind === 'g' || t.kind === 'ml' || t.kind === 'cl', before = l.s.slice(Math.max(0, t.i - 12), t.i);
        if (isHead(t) && (!l.segs.length || /(pour|per|par|pro|je|por|na|la|\bza)\s*[(]?\s*$/.test(before) || (!inTable && t.kind)) && (!inTable || /pour|per|par|pro|valeur|\/ ?100|moyen/.test(l.s) || t.kind === 'ml')) { heads.push({ q: 100, ml: t.kind === 'ml' || /ml/.test(l.s.slice(t.e, t.e + 12)) && !/100 ?g/.test(l.s), x: l.tk.length > 1 && l.W > H * 14 ? t.x : (l.x0 + l.x1) / 2, y: t.y, t, l }); t.head = true; }
        else if (mass && (!inTable || por) && !l.segs.length && (por || !inTable) && !t.dec | (mass && !inTable && !l.segs.length)) { const q = +(t.int + (t.dec ? '.' + t.dec : '')) * (t.kind === 'cl' ? 10 : 1); if (q >= 3 && q <= 1000) heads.push({ q, x: l.tk.length > 1 && l.W > H * 14 ? t.x : (l.x0 + l.x1) / 2, y: t.y, t, l, por }); t.head = true; }
      }
      if (por && !inTable && !l.tk.some(t => t.head)) heads.push({ q: null, x: (l.x0 + l.x1) / 2, y: l.y, l, por });
      if (m && !l.tk.some(t => t.head) && !inTable) heads.push({ q: 100, ml: /m/.test(m[1] || ''), x: (l.x0 + l.x1) / 2, y: l.y, l });
    }
    // ---------- texte au fil des lignes (« matières grasses : 37 g, dont… ») ----------
    const vals = {}; // champ → [{ col, tokens }]
    const flowLines = L.filter(l => l.segs?.filter(s => l.tk.some(t => t.i >= s.e && !t.head)).length >= 2);
    const FIELDS = ['energie', 'fat', 'sat', 'carbs', 'sugar', 'fiber', 'prot', 'salt', 'sodium'];
    let cols = 1, rows = [], fitCost = 0; const sure = {};
    const inline = flowLines.length >= 1 && (flowLines.reduce((a, l) => a + l.segs.length, 0) >= 4 || L.filter(l => new Set((l.segs || []).map(s => s.k)).size >= 2 && l.tk.some(t => /g|k/.test(t.kind))).length >= 2);
    if (inline) {
      const seq = []; for (const l of [...L].sort((a, b) => a.y - b.y)) { if (l.ri) continue; for (const s of l.segs || []) seq.push({ o: l.y * 1e4 + s.i, s }); for (const t of l.tk || []) if (!t.head && t.kind !== '%') seq.push({ o: l.y * 1e4 + t.i, t }); }
      seq.sort((a, b) => a.o - b.o); let cur = null, y = 0; const iE = seq.findIndex(e => e.s?.k === 'energie' && e.s.l.tk.some(t => /k/.test(t.kind))); if (iE > 0) seq.splice(0, iE); // avant « Énergie » : la liste des ingrédients
      for (const e of seq) { if (e.s) { cur = e.s; y = cur.l.y; } else if (cur && e.t.line && Math.abs(e.t.y - y) < H * 2.6) { const r = vals[cur.k] = vals[cur.k] || []; if (cur.k === 'energie' ? r.length < 4 && /k/.test(e.t.kind) : !/k|ml|cl/.test(e.t.kind) && !r.length) r.push(e.t); if (cur.k !== 'energie') cur = null; } }
      rows = FIELDS.filter(k => vals[k]?.length).map(k => ({ k, t: vals[k] }));
    } else {
      // ---------- tableau : blocs de libellés à gauche, valeurs à droite ----------
      let blocks = []; for (const s of [...keys].sort((a, b) => a.y - b.y)) { const p = blocks.slice(-2).find(b => b.k === s.k && s.y - b.y1 < H * 2.1 && Math.abs(b.x - s.x) < H * 9); if (p) { p.y1 = s.y; p.x = Math.min(p.x, s.x); p.l.push(s.l); p.fz = p.fz && s.fz; } else blocks.push({ k: s.k, y0: s.y, y1: s.y, x: s.x, h: s.h, l: [s.l], fz: s.fz, len: s.l.s.length, a: s.l.a - A }); }
      const prose = l => !l.segs.length && l.s.replace(/kcal|kj|environ|soit|\bg\b/g, '').replace(/[^a-z]/g, '').length > 6; // une phrase à côté du tableau, pas une valeur
      const V = nums.filter(t => !t.head && t.kind !== 'ml' && t.kind !== 'cl' && t.int.replace(/\D/g, '').length < 5 && !prose(t.line));
      if (blocks.filter(b => b.len <= 40).length >= 4) blocks = blocks.filter(b => b.len <= 60 || b.l.some(l => l.tk.some(t => /g|k/.test(t.kind))));
      // on garde le meilleur bloc quand un nutriment apparaît deux fois (liste d'ingrédients, autre langue)
      const near = b => V.filter(t => t.x > b.x && t.y > b.y0 - H * .8 && t.y < b.y1 + H * .8).length, core = blocks.filter(b => near(b) && b.k !== 'autre').map(b => b.y0), mid = med(core, 0);
      { // un mot isolé loin du tableau (« sel » dans les ingrédients) n'en fait pas partie
        const s = [...blocks].sort((a, b) => a.y0 - b.y0), gr = []; for (const b of s) { const g = gr[gr.length - 1]; if (g && b.y0 - g[g.length - 1].y1 < H * 5) g.push(b); else gr.push([b]); }
        const pts = g => new Set(g.filter(b => b.k !== 'autre' && near(b)).map(b => b.k)).size, top = gr.sort((a, b) => pts(b) - pts(a))[0]; if (top && pts(top) >= 3) blocks = top; }
      for (const k of FIELDS) { const B = blocks.filter(b => b.k === k); if (B.length > 1) { const best = B.sort((a, b) => (near(b) > 0) - (near(a) > 0) || (a.fz - b.fz) || (a.len > 40) - (b.len > 40) || Math.abs(a.y0 - mid) - Math.abs(b.y0 - mid))[0]; blocks = blocks.filter(b => b.k !== k || b === best); } }
      blocks.sort((a, b) => a.y0 - b.y0);
      const minX = Math.min(...blocks.map(b => b.x)), y0 = Math.min(...blocks.map(b => b.y0)) - H * 1.6, y1 = Math.max(...blocks.map(b => b.y1)) + H * 1.6;
      for (const l of L) if (/^[9gq]$/.test(l.s.trim())) { const c = (l.x0 + l.x1) / 2, a = V.filter(t => t.line !== l && Math.abs(t.y - l.y) < H * .6 && l.x0 - t.x1 > -H * .4 && l.x0 - t.x1 < H * 1.1).sort((p, q) => q.x1 - p.x1)[0]; if (a && (!a.kind || a.kind === '9')) { a.kind = 'g'; const i = V.findIndex(t => t.line === l); if (i >= 0) V.splice(i, 1); } }
      const R = []; for (const t of V.filter(t => t.x > minX && t.y > y0 && t.y < y1).sort((a, b) => a.y - b.y)) { const p = R[R.length - 1]; if (p && t.y - p.y < H * .55) { p.t.push(t); p.y = p.t.reduce((a, x) => a + x.y, 0) / p.t.length; } else R.push({ y: t.y, t: [t] }); }
      // alignement dans l'ordre : chaque ligne de valeurs va au libellé le plus proche, sans jamais croiser
      const nB = blocks.length, isE = r => r.t.some(t => /k/.test(t.kind)), cost = (r, b) => {
        const own = r.t.some(t => b.l.some(l => l === t.line || l.t === t.line.t)), d = own ? 0 : Math.max(0, b.y0 - r.y, r.y - b.y1) / H; if (d > 1.9 || !r.t.some(t => t.x > b.x)) return 9;
        return d + (isE(r) !== (b.k === 'energie') ? (r.t.some(t => ['g', 'mg', 'kcal', 'kj'].includes(t.kind)) || b.k === 'energie' ? 3 : 1) : 0);
      };
      const F = Array.from({ length: R.length + 1 }, () => Array(nB + 1).fill(Infinity)), P = F.map(r => r.map(() => null)); for (let j = 0; j <= nB; j++) F[0][j] = 0;
      for (let i = 1; i <= R.length; i++) for (let j = 0; j <= nB; j++) {
        const upd = (v, from) => { if (v < F[i][j]) { F[i][j] = v; P[i][j] = from; } }; upd(F[i - 1][j] + 1.6, [i - 1, j, 0]);
        if (j) { upd(F[i][j - 1], [i, j - 1, 0]); const c = cost(R[i - 1], blocks[j - 1]); if (c < 9) { upd(F[i - 1][j - 1] + c, [i - 1, j - 1, 1]); const p = P[i - 1][j]; if (p && p[2]) upd(F[i - 1][j] + c + (blocks[j - 1].k === 'energie' ? .1 : 1.2), [i - 1, j, 1]); } }
      }
      fitCost = F[R.length].reduce((a, b) => Math.min(a, b), Infinity) / Math.max(1, R.length); let i = R.length, j = F[R.length].indexOf(Math.min(...F[R.length])); while (i > 0 && P[i][j]) { const [a, b, u] = P[i][j]; if (u) { const bl = blocks[j - 1]; (bl.r = bl.r || []).unshift(R[i - 1]); R[i - 1].used = true; } i = a; j = b; }
      // le sel est toujours la dernière ligne du tableau : si son nom n'a pas été vu mais que sa valeur est là, juste sous les protéines, on la prend (à vérifier)
      const bp = blocks.find(b => b.k === 'prot' && b.r); if (bp && !blocks.some(b => ['salt', 'sodium'].includes(b.k) && b.r)) { const q = bp.r[bp.r.length - 1], n = R.find(r => !r.used && r.y > q.y + H * .5 && r.y < q.y + H * 2.4 && r.t.some(t => /g/.test(t.kind)) && r.t.length <= q.t.length + 1); if (n) { rows.push({ k: 'salt', t: n.t }); sure.salt = false; } }
      for (const b of blocks) if (b.r && FIELDS.includes(b.k)) { const best = b.k === 'energie' ? b.r.flatMap(r => r.t) : [...b.r].sort((p, q) => cost(p, b) - cost(q, b))[0].t; rows.push({ k: b.k, t: best.filter(t => t.x > b.x), b }); }
    }
    if (!rows.length) return { vals: {}, base: null, doubt: [], n: 0, cost: 50 };
    // ---------- colonnes ----------
    const mass = rows.filter(r => r.k !== 'energie').map(r => ({ ...r, g: r.t.filter(t => !/%|k/.test(t.kind)).sort((a, b) => a.x - b.x) }));
    const units = mass.flatMap(r => r.g), unitRate = units.length ? units.filter(t => t.kind === 'g' || t.kind === 'mg').length / Math.max(1, units.filter(t => t.kind || !/9$/.test(t.dec || t.int)).length) : 0;
    // un nombre sans unité, dans une colonne de « % », n'est pas une valeur ; « 0,5 | g » séparés : l'unité est ailleurs
    const cnt = {}; for (const r of mass) cnt[r.g.length] = (cnt[r.g.length] || 0) + 1;
    cols = inline ? 1 : Math.min(4, +(Object.entries(cnt).filter(([n]) => +n > 0).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 1));
    // une seule grande colonne lue mais des lignes en ont deux : deux colonnes, si leurs positions sont stables
    const X = []; { const full = mass.filter(r => r.g.length === cols); for (let c = 0; c < cols; c++) X.push(med(full.map(r => r.g[c].x), 0)); }
    const pick = (list, c) => { if (!list.length) return null; if (list.length === cols) return list[c]; const b = [...list].sort((a, z) => Math.abs(a.x - X[c]) - Math.abs(z.x - X[c]))[0]; return X.every((x, o) => o === c || Math.abs(b.x - X[c]) <= Math.abs(b.x - x)) ? b : null; };
    const E = rows.find(r => r.k === 'energie'), eK = (E?.t || []).filter(t => t.kind === 'kcal').sort((a, b) => a.x - b.x), eJ = (E?.t || []).filter(t => t.kind === 'kj').sort((a, b) => a.x - b.x), num = t => t ? +(t.int + (t.dec ? '.' + t.dec : '')) : null;
    // sans unité lisible : « Énergie (kcal) 250 »
    if (E && !eK.length && !eJ.length) { const bare = E.t.filter(t => !t.kind || t.kind === '9'), s = E.b ? E.b.l.map(l => l.s).join(' ') : ''; if (bare.length) (/kcal/.test(s) && !/kj/.test(s) ? eK : /kj/.test(s) && !/kcal/.test(s) ? eJ : []).push(...bare.sort((a, b) => a.x - b.x)); }
    const table = []; for (let c = 0; c < cols; c++) { const o = { kcal: eK.length === cols ? eK[c] : pick(eK, c), kj: eJ.length === cols ? eJ[c] : pick(eJ, c) }; if (cols === 1) { o.kcal = eK[0]; o.kj = eJ[0]; } for (const r of mass) o[r.k] = inline || cols === 1 ? r.g[0] : pick(r.g, c); table.push(o); }
    // ---------- quelle colonne est « pour 100 g » ? ----------
    const h100 = heads.filter(h => h.q === 100), hPor = heads.filter(h => h.q !== 100), quick = (o, k) => { const t = o[k]; return t ? num(t) * (t.kind === 'mg' ? .001 : 1) : null; };
    const ratio = (a, b) => { const r = []; for (const k of ['kcal', 'kj', 'fat', 'carbs', 'sugar', 'prot', 'sat', 'fiber']) { const p = quick(a, k), q = quick(b, k); if (p >= 1 && q >= 1) r.push(q / p); } return r.length > 1 ? med(r) : null; };
    let base = 0, how = cols === 1 ? 'seule' : '';
    if (cols > 1) {
      const xs = table.map((o, c) => { const v = Object.values(o).filter(Boolean).map(t => t.x); return med(v, X[c]); }), closest = h => xs.map((x, c) => [Math.abs(x - h.x), c]).sort((a, b) => a[0] - b[0])[0], votes = Array(cols).fill(0);
      for (const h of h100) { const [d, c] = closest(h); if (d < H * 12) votes[c] += 2 - Math.min(1, d / (H * 12)); } for (const h of hPor) { const [d, c] = closest(h); if (d < H * 8) votes[c] -= h.q ? 1 : .6; }
      // la quantité de la portion confirme : valeurs portion / valeurs 100 g = quantité / 100
      for (let a = 0; a < cols; a++) for (let b = 0; b < cols; b++) if (a !== b) { const r = ratio(table[a], table[b]); if (r) { if (hPor.some(h => h.q && Math.abs(h.q / 100 - r) < .035 + r * .04)) { votes[a] += 2.5; votes[b] -= 1; how = 'portion'; } } }
      base = votes.indexOf(Math.max(...votes)); if (!how) how = votes[base] > 0 ? 'titre' : 'defaut';
    }
    const inTxt = L.some(l => !l.ri && /100 ?(g|ml|9\b|$)/.test(l.s)), ml = (h100.length ? h100.every(h => h.ml) : L.some(l => /100 ?ml/.test(l.s))) && !L.some(l => /100 ?g/.test(l.s));
    // colonne unique « par portion » : on convertit
    let scale = 1, per = null; if (cols === 1 && !h100.length && !inTxt) { const p = hPor.find(h => h.q && h.por); if (p) { per = p.q; scale = 100 / p.q; } else if (hPor.some(h => h.por)) per = -1; }
    // ---------- valeurs : la combinaison la plus cohérente ----------
    const T = table[base], other = cols > 1 ? table.map((o, c) => [o, c]).filter(([, c]) => c !== base).map(([o]) => ({ o, r: ratio(T, o) })).find(x => x.r > .03 && x.r < 30) : null;
    const kc = num(T.kcal), kj = num(T.kj), K = []; const okK = v => v != null && v >= 0 && v * scale <= 950;
    if (okK(kc)) K.push([kc, 0]); if (kj != null && okK(kj / 4.184) && !(okK(kc) && Math.abs(kc - kj / 4.184) <= Math.max(5, kc * .035))) K.push([Math.round(kj / 4.184), K.length ? 1.5 : 0]);
    if (other && num(other.o.kcal) && !K.some(([v]) => Math.abs(v * other.r - num(other.o.kcal)) < 3 + v * .04)) K.push([Math.round(num(other.o.kcal) / other.r), 3]);
    const F8 = ['prot', 'carbs', 'sugar', 'fat', 'sat', 'fiber', 'salt'], opt = {}, unsure = new Set(); if (sure.salt === false) unsure.add('salt');
    for (const k of F8) {
      let t = T[k], f = 1; if (k === 'salt' && !t && T.sodium) { t = T.sodium; f = 2.5; } if (!t) { const o = other?.o[k]; if (o) { const v = num(o) * (o.kind === 'mg' ? .001 : 1) / other.r; if (v <= 100) { opt[k] = [[Math.round(v * 10) / 10, 2]]; unsure.add(k); } } continue; }
      opt[k] = readings(t, unitRate, k === 'salt'); if (!opt[k].length) { delete opt[k]; continue; } opt[k] = opt[k].map(([v, c]) => [v * f, c + (t.c < .8 ? 0 : v === 0 ? 0 : 0)]);
      // l'autre colonne (portion) doit donner la même chose à la proportion près : elle confirme une lecture, ou propose la bonne
      const o = other?.o[k]; if (o) { const r = other.r, R2 = readings(o, unitRate, k === 'salt'), same = (v, v2) => Math.abs(v * r - v2) <= .06 + Math.max(.05, v * r * .06), seen = [...opt[k]];
        for (const q of seen) { const m = R2.filter(([v2]) => same(q[0], v2)).sort((a, b) => a[1] - b[1])[0]; if (m && m[1] < 1) q[1] -= .8; else if (!m) q[1] += 2.4; }
        const [v2, c2] = R2[0] || [null, 9]; if (v2 != null && !c2 && !seen.some(([v]) => same(v, v2))) opt[k].push([Math.round(v2 / r * 10) / 10, 3.2]); }
    }
    const ks = Object.keys(opt), pickd = {}; let best = null; const lim = 100.6 / scale;
    const rec = (i, c) => {
      if (best && c > best.s) return;
      if (i === ks.length) {
        const v = pickd, sug = v.carbs ?? v.sugar ?? 0; let s = c; if ((v.prot || 0) + sug + (v.fat || 0) + (v.fiber || 0) + (v.salt || 0) > lim + 1) s += 8; if (v.sat > v.fat + .11 && !T.sat?.lt) s += 4; if (v.sugar > v.carbs + .11 && !T.sugar?.lt) s += 4; if (v.salt * scale > 25) s += 1.5;
        const est = 4 * (v.prot || 0) + 4 * sug + 9 * (v.fat || 0) + 2 * (v.fiber || 0), full = v.prot != null && v.carbs != null && v.fat != null;
        for (const [k, kcst] of K.length ? K : [[null, 0]]) { const e = k == null || !full ? 0 : Math.max(0, Math.abs(k - est) - 6 / scale) / Math.max(25, k), sc = s + kcst + Math.min(6, e * 14); if (!best || sc < best.s) best = { s: sc, v: { ...v }, k, est, full, e }; }
        return;
      }
      for (const [v, cst] of opt[ks[i]]) { pickd[ks[i]] = v; rec(i + 1, c + Math.max(0, cst)); } delete pickd[ks[i]];
    };
    rec(0, 0); if (!best) return { vals: {}, base: null, doubt: [], n: 0, cost: 50 };
    const out = {}, r2 = (v, d) => Math.round(v * 10 ** d) / 10 ** d; for (const k of ks) out[k] = scale === 1 ? r2(best.v[k], 3) : r2(best.v[k] * scale, k === 'salt' ? 2 : 1);
    let calc = false; if (best.k != null) out.kcal = Math.round(best.k * scale); else if (best.full && best.est > 0) { out.kcal = Math.round(best.est * scale); calc = true; }
    const zs = [...new Set(rows.flatMap(r => [...r.t.map(t => t.line), ...(r.b?.l || [])]))].flatMap(l => l.q), zone = zs.length ? [Math.min(...zs.map(p => p[0])), Math.min(...zs.map(p => p[1])), Math.max(...zs.map(p => p[0])), Math.max(...zs.map(p => p[1]))] : null;
    // ---------- ce qui reste à vérifier ----------
    const doubt = new Set(unsure), kjOk = kc != null && kj != null && Math.abs(kc - kj / 4.184) <= Math.max(5, kc * .035), coherent = best.full && best.k != null && Math.abs(best.k - best.est) <= Math.max(9, best.k * .09);
    for (const k of ks) { const t = T[k]; if (t && ((t.c < .75 && !coherent) || best.v[k] !== opt[k][0][0] && !coherent)) doubt.add(k); if (t && t.c < .6) doubt.add(k); if (t && !t.kind && unitRate > .8 && !coherent) doubt.add(k); }
    if (!best.full) for (const k of Object.keys(out)) if (k !== 'kcal' || !kjOk) doubt.add(k);
    if (T.salt && !T.salt.dec && T.salt.kind !== 'mg' && out.salt >= 3) doubt.add('salt'); // le sel n'entre pas dans les calories : une virgule perdue ne se voit pas autrement
    if (best.v.sat > best.v.fat + .11 && !T.sat?.lt) doubt.add('sat'), doubt.add('fat'); if (best.v.sugar > best.v.carbs + .11 && !T.sugar?.lt) doubt.add('sugar'), doubt.add('carbs');
    if (out.kcal != null && !kjOk && !coherent) doubt.add('kcal'); if (best.full && best.k != null && !coherent) ['prot', 'carbs', 'fat', 'kcal'].forEach(k => { if (!(k === 'kcal' && kjOk)) doubt.add(k); });
    return { vals: out, zone, H, cost: best.s + fitCost * 12, fit: fitCost, tilt, base: ml ? '100 ml' : '100 g', doubt: [...doubt], n: Object.keys(out).length, ok: coherent && !doubt.size, coherent, calc, cols, how, per, ml, portion: hPor.find(h => h.q)?.q || null, head: h100.length > 0 || inTxt };
  }
  root.lireEtiquette = lire; if (typeof module !== 'undefined') module.exports = lire;
})(typeof self !== 'undefined' ? self : globalThis);
