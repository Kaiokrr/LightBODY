/* lightBODY — suivi calories / protéines / body fat
   Données stockées en local (localStorage). Produits via Open Food Facts. */
(() => {
  'use strict';

  // ---------- Stockage ----------
  const KEY = 'lightbody.v1';
  const blank = () => ({
    profile: { sex: 'm', age: null, height: null, activity: 1.375, rate: 0.005, targetBf: 15 },
    override: { kcal: null, prot: null },
    measures: [],   // {d, w, waist, neck, hip}
    foods: {},      // key -> {key, code, name, brand, base:'g'|'portion', kcal, prot, serving, img, fav, last}
    log: {}         // 'YYYY-MM-DD' -> [{id, key, name, kcal, prot, qtyLabel}]
  });
  let S;
  try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || 'null') || {}); }
  catch { S = blank(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { toast('⚠️ Sauvegarde impossible'); } };
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------- Utilitaires ----------
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
  const r0 = n => Math.round(n);
  const r1 = n => Math.round(n * 10) / 10;
  const fmt = (n, d = 0) => n == null ? '–' : n.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });
  const pad = n => String(n).padStart(2, '0');
  const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const todayKey = () => dkey(new Date());
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  let toastT;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // ---------- Calculs ----------
  // Dernière valeur connue de chaque mesure
  function latest() {
    const out = {};
    const sorted = [...S.measures].sort((a, b) => a.d.localeCompare(b.d));
    for (const m of sorted) for (const k of ['w', 'waist', 'neck', 'hip']) if (m[k] != null) out[k] = m[k];
    return out;
  }

  // Méthode US Navy (cm)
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

  function compute() {
    const p = S.profile, L = latest();
    const w = L.w ?? null;
    const bf = bodyFat(p.sex, p.height, L.waist, L.neck, L.hip);
    const lbm = w && bf != null ? w * (1 - bf / 100) : null;
    let bmr = null, tdee = null, kcal = null, prot = null, deficit = null;
    if (w && p.height && p.age) {
      bmr = 10 * w + 6.25 * p.height - 5 * p.age + (p.sex === 'f' ? -161 : 5);
      tdee = bmr * p.activity;
      deficit = w * p.rate * 7700 / 7;
      const floor = Math.max(bmr, p.sex === 'f' ? 1200 : 1500);
      kcal = Math.round(Math.max(tdee - deficit, floor) / 10) * 10;
    }
    if (lbm) prot = Math.round(lbm * 2.2 / 5) * 5;
    else if (w) prot = Math.round(w * 1.8 / 5) * 5;
    const tBf = p.targetBf;
    const targetW = lbm && tBf ? lbm / (1 - tBf / 100) : null;
    const toLose = targetW && w ? w - targetW : null;
    const weeks = toLose > 0 ? Math.log(targetW / w) / Math.log(1 - p.rate) : null;
    return {
      w, bf, lbm, bmr, tdee, deficit, targetW, toLose, weeks,
      kcalAuto: kcal, protAuto: prot,
      kcal: S.override.kcal || kcal,
      prot: S.override.prot || prot
    };
  }

  // ---------- Navigation ----------
  let day = todayKey();
  let view = 'today';

  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
    view = b.dataset.view;
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
    render();
    window.scrollTo(0, 0);
  }));

  $('#prevDay').addEventListener('click', () => shiftDay(-1));
  $('#nextDay').addEventListener('click', () => shiftDay(1));
  function shiftDay(n) {
    const d = parseKey(day); d.setDate(d.getDate() + n);
    const k = dkey(d);
    if (k > todayKey()) return;
    day = k; render();
  }
  function dayLabel(k) {
    const t = todayKey();
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (k === t) return "Aujourd'hui";
    if (k === dkey(y)) return 'Hier';
    return parseKey(k).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  // ---------- Rendu ----------
  function render() {
    $('#dayLabel').textContent = dayLabel(day);
    $('#nextDay').disabled = day >= todayKey();
    $('#nextDay').style.opacity = day >= todayKey() ? .3 : 1;
    const C = compute();
    if (view === 'today') renderToday(C);
    if (view === 'progress') renderProgress(C);
    if (view === 'profile') renderProfile(C);
  }

  function renderToday(C) {
    const entries = S.log[day] || [];
    const kcal = entries.reduce((s, e) => s + e.kcal, 0);
    const prot = entries.reduce((s, e) => s + e.prot, 0);

    const circ = 2 * Math.PI * 52;
    const ring = $('#kcalRing');
    if (C.kcal) {
      const left = C.kcal - kcal;
      $('#kcalLeft').textContent = fmt(Math.abs(left));
      $('#kcalLeftLbl').textContent = left >= 0 ? 'kcal restantes' : 'kcal en trop';
      ring.style.strokeDashoffset = circ * (1 - Math.min(kcal / C.kcal, 1));
      ring.classList.toggle('over', left < 0);
    } else {
      $('#kcalLeft').textContent = fmt(kcal);
      $('#kcalLeftLbl').textContent = 'kcal (pas de cible)';
      ring.style.strokeDashoffset = circ;
    }
    $('#kcalVal').textContent = `${fmt(kcal)} / ${fmt(C.kcal)}`;
    $('#protVal').textContent = `${fmt(prot)} / ${fmt(C.prot)} g`;
    const kb = $('#kcalBar'), pb = $('#protBar');
    kb.style.width = C.kcal ? Math.min(kcal / C.kcal * 100, 100) + '%' : '0';
    kb.classList.toggle('over', C.kcal && kcal > C.kcal);
    pb.style.width = C.prot ? Math.min(prot / C.prot * 100, 100) + '%' : '0';

    $('#logList').innerHTML = entries.length ? entries.map(e => `
      <li>
        <div class="info"><div class="name">${esc(e.name)}</div><div class="sub">${esc(e.qtyLabel || '')}</div></div>
        <div class="kcal">${fmt(e.kcal)} kcal<small>${fmt(e.prot, 1)} g prot.</small></div>
        <button class="x" data-del="${esc(e.id)}" aria-label="Supprimer">×</button>
      </li>`).join('')
      : `<li class="empty">${C.kcal ? 'Rien pour l’instant — scanne ton premier aliment' : 'Commence par remplir ton profil et une mesure'}</li>`;

    const foods = Object.values(S.foods)
      .sort((a, b) => (b.fav - a.fav) || ((b.last || 0) - (a.last || 0)))
      .slice(0, 15);
    $('#quickList').innerHTML = foods.length ? foods.map(f => `
      <li class="tap" data-food="${esc(f.key)}">
        ${f.img ? `<img class="thumb" src="${esc(f.img)}" alt="" loading="lazy">` : ''}
        <div class="info"><div class="name">${f.fav ? '★ ' : ''}${esc(f.name)}</div>
        <div class="sub">${esc(f.brand || '')}${f.brand ? ' · ' : ''}${fmt(f.kcal)} kcal / ${f.base === 'g' ? '100 g' : 'portion'}</div></div>
        <div class="kcal">＋</div>
      </li>`).join('')
      : '<li class="empty">Tes aliments scannés apparaîtront ici</li>';
  }

  $('#logList').addEventListener('click', e => {
    const id = e.target.closest('[data-del]')?.dataset.del;
    if (!id) return;
    S.log[day] = (S.log[day] || []).filter(x => x.id !== id);
    if (!S.log[day].length) delete S.log[day];
    save(); render(); toast('Supprimé');
  });
  $('#quickList').addEventListener('click', e => {
    const k = e.target.closest('[data-food]')?.dataset.food;
    if (k && S.foods[k]) openFood(S.foods[k]);
  });

  function renderProgress(C) {
    const p = S.profile;
    $('#hipWrap').style.display = p.sex === 'f' ? '' : 'none';
    $('#measureDate').textContent = dayLabel(day);
    const m = S.measures.find(x => x.d === day) || {};
    $('#mWeight').value = m.w ?? ''; $('#mWaist').value = m.waist ?? '';
    $('#mNeck').value = m.neck ?? ''; $('#mHip').value = m.hip ?? '';

    let html;
    if (C.bf == null) {
      html = `<div class="s"><b class="v">${C.w ? fmt(C.w, 1) : '–'}</b><span>kg</span></div>
        <div class="s"><b>–</b><span>% de gras</span></div>
        <div class="s"><b>–</b><span>poids cible</span></div>
        <p>${!p.height ? 'Renseigne ta taille dans Profil, puis ' : ''}ajoute ton poids, ton tour de taille et ton cou${p.sex === 'f' ? ' (et hanches)' : ''} pour estimer ton % de gras.</p>`;
    } else {
      const done = C.toLose != null && C.toLose <= 0;
      html = `<div class="s"><b class="v">${fmt(C.bf, 1)}</b><span>% de gras</span></div>
        <div class="s"><b>${fmt(C.lbm, 1)}</b><span>kg maigre</span></div>
        <div class="s"><b class="g">${C.targetW ? fmt(C.targetW, 1) : '–'}</b><span>kg à ${fmt(p.targetBf)} %</span></div>
        <p>${done ? `🎉 Tu es déjà à ton objectif de ${fmt(p.targetBf)} %. Baisse-le dans Profil si tu veux aller plus loin.`
          : C.toLose ? `Environ <b>${fmt(C.toLose, 1)} kg</b> de gras à perdre${C.weeks ? `, soit ~<b>${fmt(Math.ceil(C.weeks))} semaines</b> au rythme choisi` : ''}. Estimation US Navy (±3–4 %) : regarde surtout la tendance.` : ''}</p>`;
    }
    $('#bfCard').innerHTML = html;

    drawChart($('#weightChart'), S.measures.filter(x => x.w != null).map(x => ({ d: x.d, v: x.w })), 'kg', true);
    drawChart($('#waistChart'), S.measures.filter(x => x.waist != null).map(x => ({ d: x.d, v: x.waist })), 'cm', false);

    const days = Object.keys(S.log).sort().reverse().slice(0, 30);
    $('#historyList').innerHTML = days.length ? days.map(k => {
      const es = S.log[k], kc = es.reduce((s, e) => s + e.kcal, 0), pr = es.reduce((s, e) => s + e.prot, 0);
      const ok = C.kcal ? (kc <= C.kcal ? '✅' : '🔺') : '';
      return `<li class="tap" data-day="${k}"><div class="info"><div class="name">${ok} ${esc(dayLabel(k))}</div>
        <div class="sub">${es.length} aliment${es.length > 1 ? 's' : ''}</div></div>
        <div class="kcal">${fmt(kc)} kcal<small>${fmt(pr)} g prot.</small></div></li>`;
    }).join('') : '<li class="empty">Pas encore d’historique</li>';
  }

  $('#historyList').addEventListener('click', e => {
    const k = e.target.closest('[data-day]')?.dataset.day;
    if (!k) return;
    day = k;
    document.querySelector('.tabs [data-view="today"]').click();
  });

  $('#measureForm').addEventListener('submit', e => {
    e.preventDefault();
    const vals = { w: num($('#mWeight').value), waist: num($('#mWaist').value), neck: num($('#mNeck').value), hip: num($('#mHip').value) };
    if (Object.values(vals).every(v => v == null)) return toast('Entre au moins une valeur');
    let m = S.measures.find(x => x.d === day);
    if (!m) { m = { d: day }; S.measures.push(m); }
    Object.assign(m, vals);
    save(); render(); toast('Mesure enregistrée');
  });

  // Graphique : points bruts + moyenne glissante 7 jours
  const charts = new Map();
  function drawChart(el, pts, unit, smooth) {
    charts.set(el, { pts, unit, smooth });
    paintChart(el);
  }
  function paintChart(el) {
    let { pts, unit, smooth } = charts.get(el) || {};
    if (!pts) return;
    pts = [...pts].sort((a, b) => a.d.localeCompare(b.d));
    if (pts.length < 2) {
      el.innerHTML = `<div class="nodata">${pts.length ? 'Encore une mesure pour voir la courbe' : 'Aucune mesure pour l’instant'}</div>`;
      return;
    }
    const W = el.clientWidth || 300, H = el.clientHeight || 170, padL = 34, padR = 8, padT = 10, padB = 22;
    const t = pts.map(p => parseKey(p.d).getTime());
    const avg = pts.map((p, i) => {
      const win = pts.filter((q, j) => t[j] <= t[i] && t[j] > t[i] - 7 * 864e5);
      return win.reduce((s, q) => s + q.v, 0) / win.length;
    });
    const vs = pts.map(p => p.v);
    let lo = Math.min(...vs), hi = Math.max(...vs);
    if (hi - lo < 2) { const m = (hi + lo) / 2; lo = m - 1; hi = m + 1; }
    const span = hi - lo; lo -= span * .1; hi += span * .1;
    const t0 = t[0], t1 = t[t.length - 1] === t0 ? t0 + 1 : t[t.length - 1];
    const X = x => padL + (x - t0) / (t1 - t0) * (W - padL - padR);
    const Y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    const ticks = [lo + (hi - lo) * .15, (lo + hi) / 2, hi - (hi - lo) * .15];
    const line = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${X(t[i]).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const main = smooth ? avg : vs;
    const area = line(main) + `L${X(t[t.length - 1])},${H - padB}L${X(t[0])},${H - padB}Z`;
    const dl = d => parseKey(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    const id = 'g' + Math.random().toString(36).slice(2, 7);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a879ff" stop-opacity=".35"/><stop offset="1" stop-color="#a879ff" stop-opacity="0"/></linearGradient></defs>
      ${ticks.map(v => `<line x1="${padL}" x2="${W - padR}" y1="${Y(v)}" y2="${Y(v)}" stroke="#2e2447" stroke-dasharray="3 4"/>
        <text x="${padL - 6}" y="${Y(v) + 4}" fill="#9a8fb8" font-size="11" text-anchor="end">${fmt(v, hi - lo < 6 ? 1 : 0)}</text>`).join('')}
      <path d="${area}" fill="url(#${id})"/>
      ${smooth ? vs.map((v, i) => `<circle cx="${X(t[i])}" cy="${Y(v)}" r="2.5" fill="#9a8fb8" opacity=".6"/>`).join('') : ''}
      <path d="${line(main)}" fill="none" stroke="#a879ff" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(t[t.length - 1])}" cy="${Y(main[main.length - 1])}" r="4.5" fill="#a879ff" stroke="#171126" stroke-width="2"/>
      <text x="${padL}" y="${H - 4}" fill="#9a8fb8" font-size="11">${dl(pts[0].d)}</text>
      <text x="${W - padR}" y="${H - 4}" fill="#9a8fb8" font-size="11" text-anchor="end">${dl(pts[pts.length - 1].d)} · ${fmt(main[main.length - 1], 1)} ${unit}</text>
    </svg>`;
  }
  const ro = new ResizeObserver(entries => entries.forEach(en => paintChart(en.target)));
  ro.observe($('#weightChart')); ro.observe($('#waistChart'));

  function renderProfile(C) {
    const p = S.profile;
    $('#pSex').value = p.sex; $('#pAge').value = p.age ?? ''; $('#pHeight').value = p.height ?? '';
    $('#pActivity').value = String(p.activity); $('#pRate').value = String(p.rate); $('#pTargetBf').value = p.targetBf ?? '';
    $('#oKcal').value = S.override.kcal ?? ''; $('#oProt').value = S.override.prot ?? '';
    const tc = $('#targetsCard');
    if (!C.kcalAuto) {
      tc.innerHTML = `<h2>Tes cibles</h2><p class="hint" style="margin:0">Remplis âge, taille et ajoute ton poids dans Progrès pour calculer tes cibles.</p>`;
      return;
    }
    tc.innerHTML = `<h2>Tes cibles</h2><div class="targets">
      <div><b>${fmt(C.kcal)}</b><span>kcal / jour${S.override.kcal ? ' (manuel)' : ''}</span></div>
      <div><b>${fmt(C.prot)} g</b><span>protéines / jour${S.override.prot ? ' (manuel)' : ''}</span></div>
      <div><b>${fmt(C.tdee, 0)}</b><span>maintenance estimée</span></div>
      <div><b>−${fmt(C.deficit, 0)}</b><span>déficit / jour</span></div></div>
      <p class="hint">Protéines : ${C.lbm ? '2,2 g par kg de masse maigre' : '1,8 g par kg (ajoute tes mensurations pour affiner)'}, pour garder tes muscles pendant la sèche. Si ton poids moyen ne baisse pas après 2–3 semaines, retire ~150 kcal.</p>`;
  }

  $('#profileForm').addEventListener('submit', e => {
    e.preventDefault();
    Object.assign(S.profile, {
      sex: $('#pSex').value,
      age: num($('#pAge').value),
      height: num($('#pHeight').value),
      activity: num($('#pActivity').value),
      rate: num($('#pRate').value),
      targetBf: num($('#pTargetBf').value)
    });
    save(); render(); toast('Profil enregistré');
  });
  $('#overrideForm').addEventListener('submit', e => {
    e.preventDefault();
    S.override = { kcal: num($('#oKcal').value), prot: num($('#oProt').value) };
    save(); render(); toast('Objectifs mis à jour');
  });

  // ---------- Sauvegarde ----------
  $('#btnExport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lightbody-${todayKey()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  $('#importFile').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || typeof data !== 'object' || !data.profile || !data.log) throw 0;
      openSheet(`<h3>Importer la sauvegarde ?</h3><div class="sub">Tes données actuelles seront remplacées.</div>
        <div class="row"><button class="btn" data-close>Annuler</button><button class="btn primary" id="confirmImport">Importer</button></div>`);
      $('#confirmImport').onclick = () => { S = Object.assign(blank(), data); save(); closeSheet(); render(); toast('Sauvegarde importée'); };
    } catch { toast('Fichier invalide'); }
    e.target.value = '';
  });

  // ---------- Feuille modale ----------
  let onClose = null;
  function openSheet(html, close) {
    $('#sheet').innerHTML = html;
    $('#sheet').classList.add('open'); $('#sheetBg').classList.add('open');
    onClose = close || null;
  }
  function closeSheet() {
    $('#sheet').classList.remove('open'); $('#sheetBg').classList.remove('open');
    const f = onClose; onClose = null; if (f) f();
  }
  $('#sheetBg').addEventListener('click', closeSheet);
  $('#sheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });

  // ---------- Open Food Facts ----------
  const OFF = 'https://world.openfoodfacts.org';
  const FIELDS = 'code,product_name,product_name_fr,generic_name_fr,brands,nutriments,serving_quantity,image_front_small_url';

  function fromOff(p) {
    const n = p.nutriments || {};
    let kcal = n['energy-kcal_100g'];
    if (kcal == null && n.energy_100g != null) kcal = n.energy_100g / 4.184;
    const name = p.product_name_fr || p.product_name || p.generic_name_fr;
    if (!name) return null;
    return {
      key: 'off:' + p.code, code: p.code,
      name: name.trim(), brand: (p.brands || '').split(',')[0].trim(),
      base: 'g', kcal: kcal != null ? r0(kcal) : null, prot: n.proteins_100g != null ? r1(n.proteins_100g) : null,
      serving: num(p.serving_quantity) || null, img: p.image_front_small_url || null
    };
  }

  async function lookup(code) {
    code = String(code).trim();
    const key = 'off:' + code;
    if (S.foods[key]) return openFood(S.foods[key]);
    openSheet(`<h3>Recherche…</h3><div class="sub">Code ${esc(code)}</div><div class="spinner"></div>`);
    try {
      const r = await fetch(`${OFF}/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`);
      const j = await r.json();
      const f = j.status === 1 ? fromOff(j.product) : null;
      if (f && f.kcal != null) return openFood(f);
      manualForm({ code, name: f?.name, brand: f?.brand, img: f?.img, msg: f ? 'Produit trouvé mais sans valeurs nutritionnelles. Complète avec l’étiquette :' : 'Produit inconnu. Entre les valeurs de l’étiquette, il sera mémorisé pour la prochaine fois :' });
    } catch {
      manualForm({ code, msg: 'Pas de connexion. Entre les valeurs de l’étiquette :' });
    }
  }

  // ---------- Scanner ----------
  let scanner = null;
  $('#btnScan').addEventListener('click', openScanner);
  function stopScanner() {
    if (!scanner) return;
    const s = scanner; scanner = null;
    s.stop().then(() => s.clear()).catch(() => {});
  }
  function openScanner() {
    openSheet(`<h3>Scanner un code-barres</h3>
      <div id="reader"></div>
      <div class="scan-status" id="scanStatus">Démarrage de la caméra…</div>
      <form id="codeForm" class="qty"><label>Ou tape le code<input id="codeInput" inputmode="numeric" pattern="[0-9]*" placeholder="3017620422003"></label>
      <button class="btn" type="submit" style="flex:none">OK</button></form>`, stopScanner);
    $('#codeForm').addEventListener('submit', e => {
      e.preventDefault();
      const c = $('#codeInput').value.replace(/\D/g, '');
      if (c.length >= 6) { stopScanner(); lookup(c); }
    });
    if (typeof Html5Qrcode === 'undefined') { $('#scanStatus').textContent = 'Scanner indisponible, tape le code.'; return; }
    const F = Html5QrcodeSupportedFormats;
    scanner = new Html5Qrcode('reader', {
      formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E],
      experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      verbose: false
    });
    let done = false;
    scanner.start({ facingMode: 'environment' },
      { fps: 12, qrbox: (w, h) => ({ width: Math.min(w * .85, 320), height: Math.min(h * .45, 150) }) },
      text => {
        if (done) return; done = true;
        if (navigator.vibrate) navigator.vibrate(60);
        stopScanner(); lookup(text);
      }, () => {}
    ).then(() => { const s = $('#scanStatus'); if (s) s.textContent = 'Vise le code-barres'; })
     .catch(err => {
       const s = $('#scanStatus');
       if (s) s.textContent = /Permission|NotAllowed/i.test(String(err)) ? 'Accès caméra refusé : autorise-le dans les réglages du navigateur.' : 'Caméra indisponible, tape le code.';
       scanner = null;
     });
  }

  // ---------- Recherche ----------
  $('#btnSearch').addEventListener('click', () => {
    openSheet(`<h3>Rechercher un aliment</h3>
      <form id="searchForm" class="qty"><label>Nom du produit<input id="searchInput" placeholder="ex : skyr nature" autocomplete="off"></label>
      <button class="btn primary" type="submit" style="flex:none">🔎</button></form>
      <ul class="list" id="searchRes" style="margin-top:12px"></ul>`);
    const inp = $('#searchInput');
    setTimeout(() => inp.focus(), 250);
    inp.addEventListener('input', () => showResults(localSearch(inp.value), false));
    $('#searchForm').addEventListener('submit', async e => {
      e.preventDefault();
      const q = inp.value.trim(); if (!q) return;
      const loc = localSearch(q);
      $('#searchRes').innerHTML = (loc.length ? resultsHtml(loc) : '') + '<li class="empty"><div class="spinner" style="margin:0"></div></li>';
      try {
        const r = await fetch(`${OFF}/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=25&lc=fr&cc=fr&fields=${FIELDS}`);
        const j = await r.json();
        const off = (j.products || []).map(fromOff).filter(f => f && f.kcal != null && !S.foods[f.key]);
        showResults([...loc, ...off], true);
      } catch { showResults(loc, true, 'Recherche en ligne impossible'); }
    });
  });
  let lastResults = [];
  function localSearch(q) {
    q = q.trim().toLowerCase(); if (!q) return [];
    return Object.values(S.foods).filter(f => (f.name + ' ' + (f.brand || '')).toLowerCase().includes(q)).slice(0, 10);
  }
  function resultsHtml(list) {
    return list.map((f, i) => `<li class="tap" data-res="${i}">
      ${f.img ? `<img class="thumb" src="${esc(f.img)}" alt="" loading="lazy">` : ''}
      <div class="info"><div class="name">${esc(f.name)}</div><div class="sub">${esc(f.brand || '')}${f.brand ? ' · ' : ''}${fmt(f.kcal)} kcal · ${fmt(f.prot, 1)} g prot. / ${f.base === 'g' ? '100 g' : 'portion'}</div></div></li>`).join('');
  }
  function showResults(list, final, err) {
    lastResults = list;
    const el = $('#searchRes'); if (!el) return;
    el.innerHTML = resultsHtml(list) + (final && !list.length ? `<li class="empty">${err || 'Aucun résultat'}</li>` : '');
    el.onclick = e => { const i = e.target.closest('[data-res]')?.dataset.res; if (i != null) openFood(lastResults[i]); };
  }

  // ---------- Saisie manuelle ----------
  $('#btnManual').addEventListener('click', () => manualForm({}));
  function manualForm({ code, name, brand, img, msg }) {
    const withCode = !!code;
    openSheet(`<h3>${withCode ? 'Nouveau produit' : 'Ajout manuel'}</h3>
      <div class="sub">${esc(msg || 'Pour un plat maison, un resto… ou pour créer un aliment.')}</div>
      <form id="manForm" class="grid2">
        <label style="grid-column:1/-1">Nom<input id="manName" required value="${esc(name || '')}" placeholder="ex : Poulet riz"></label>
        <label>Valeurs pour
          <select id="manBase"><option value="g"${withCode ? ' selected' : ''}>100 g</option><option value="portion"${withCode ? '' : ' selected'}>1 portion</option></select>
        </label>
        <label id="manServWrap">Portion (g, optionnel)<input id="manServ" type="number" inputmode="decimal"></label>
        <label>Calories (kcal)<input id="manKcal" type="number" inputmode="decimal" required></label>
        <label>Protéines (g)<input id="manProt" type="number" inputmode="decimal" step="0.1" required></label>
        <button class="btn full primary" type="submit">Continuer</button>
      </form>`);
    const sync = () => { $('#manServWrap').style.visibility = $('#manBase').value === 'g' ? 'visible' : 'hidden'; };
    $('#manBase').addEventListener('change', sync); sync();
    $('#manForm').addEventListener('submit', e => {
      e.preventDefault();
      const f = {
        key: withCode ? 'off:' + code : 'man:' + uid(), code: code || null,
        name: $('#manName').value.trim(), brand: brand || '',
        base: $('#manBase').value, kcal: num($('#manKcal').value), prot: num($('#manProt').value) ?? 0,
        serving: $('#manBase').value === 'g' ? num($('#manServ').value) : null, img: img || null
      };
      if (!f.name || f.kcal == null) return toast('Nom et calories requis');
      S.foods[f.key] = Object.assign(S.foods[f.key] || {}, f); save();
      openFood(S.foods[f.key]);
    });
  }

  // ---------- Fiche aliment ----------
  function openFood(f) {
    const isG = f.base === 'g';
    let unit = isG ? (f.serving ? 'portion' : 'g') : 'portion';
    const defQty = () => unit === 'g' ? (f.serving || 100) : 1;
    openSheet(`<div style="display:flex;gap:12px;align-items:center">
        ${f.img ? `<img class="thumb" src="${esc(f.img)}" alt="" style="width:56px;height:56px;border-radius:12px;background:#fff;object-fit:contain">` : ''}
        <div style="flex:1"><h3>${esc(f.name)}</h3><div class="sub" style="margin:0">${esc(f.brand || '')}</div></div>
        <button class="star ${f.fav ? 'on' : ''}" id="favBtn" aria-label="Favori">★</button>
      </div>
      <div class="per100" style="margin-top:14px">
        <div><b>${fmt(f.kcal)}</b><span>kcal / ${isG ? '100 g' : 'portion'}</span></div>
        <div><b>${fmt(f.prot, 1)} g</b><span>prot. / ${isG ? '100 g' : 'portion'}</span></div>
        ${isG && f.serving ? `<div><b>${fmt(f.serving)} g</b><span>1 portion</span></div>` : ''}
      </div>
      <div class="qty">
        <label>Quantité<input id="qty" type="number" inputmode="decimal" step="any" value="${defQty()}"></label>
        ${isG ? `<div class="seg"><button type="button" data-u="g" class="${unit === 'g' ? 'on' : ''}">g</button>${f.serving ? `<button type="button" data-u="portion" class="${unit === 'portion' ? 'on' : ''}">portion</button>` : ''}</div>` : '<div class="seg"><button class="on" type="button">portion</button></div>'}
      </div>
      <div class="total" id="total"></div>
      <div class="row">
        ${f.key.startsWith('man:') || f.key in S.foods ? '<button class="btn danger" id="forget" style="flex:none">🗑</button>' : ''}
        <button class="btn primary" id="addBtn">Ajouter à ${esc(dayLabel(day).toLowerCase())}</button>
      </div>`);
    const calc = () => {
      const q = num($('#qty').value) || 0;
      const factor = unit === 'g' ? q / 100 : (isG ? q * f.serving / 100 : q);
      return { kcal: r0(f.kcal * factor), prot: r1((f.prot || 0) * factor), q };
    };
    const upd = () => { const c = calc(); $('#total').innerHTML = `<b>${fmt(c.kcal)} kcal</b> · ${fmt(c.prot, 1)} g de protéines`; };
    $('#qty').addEventListener('input', upd); upd();
    document.querySelectorAll('.seg [data-u]').forEach(b => b.addEventListener('click', () => {
      unit = b.dataset.u;
      document.querySelectorAll('.seg [data-u]').forEach(x => x.classList.toggle('on', x === b));
      $('#qty').value = defQty(); upd();
    }));
    $('#favBtn').addEventListener('click', () => {
      S.foods[f.key] = Object.assign(S.foods[f.key] || f, { fav: !f.fav });
      f = S.foods[f.key]; save();
      $('#favBtn').classList.toggle('on', !!f.fav);
      toast(f.fav ? 'Ajouté aux favoris' : 'Retiré des favoris');
    });
    $('#forget')?.addEventListener('click', () => {
      delete S.foods[f.key]; save(); closeSheet(); render(); toast('Aliment oublié');
    });
    $('#addBtn').addEventListener('click', () => {
      const c = calc();
      if (!c.q) return toast('Quantité ?');
      S.foods[f.key] = Object.assign(S.foods[f.key] || {}, f, { last: Date.now() });
      (S.log[day] = S.log[day] || []).push({
        id: uid(), key: f.key, name: f.name, kcal: c.kcal, prot: c.prot,
        qtyLabel: unit === 'g' ? `${fmt(c.q)} g` : `${fmt(c.q, 1)} portion${c.q > 1 ? 's' : ''}`
      });
      save(); closeSheet(); render(); toast(`+${c.kcal} kcal`);
    });
  }

  // ---------- Démarrage ----------
  // Premier lancement : direction le profil
  if (!S.profile.age && !S.measures.length) {
    setTimeout(() => document.querySelector('.tabs [data-view="profile"]').click(), 0);
  }
  // Recalcule "aujourd'hui" quand l'app revient au premier plan le lendemain
  let lastToday = todayKey();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && todayKey() !== lastToday) { if (day === lastToday) day = todayKey(); lastToday = todayKey(); render(); }
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  render();
})();
