// Données d'exemple pour les captures de test (jamais utilisées par l'appli)
(() => {
  const d = n => { const x = new Date(Date.now() - n * 864e5); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const e = (t, n, k, p) => ({ id: t + n, time: t, name: n, kcal: k, prot: p, qtyLabel: '1 portion' }), log = {};
  for (let i = 0; i < 15; i++) log[d(i)] = [e('07:45', 'Skyr et avoine', 420, 32), e('12:50', 'Poulet riz', 720, 52), ...(i ? [e('16:30', 'Whey', 120, 25), e('20:00', 'Saumon légumes', 640, 42)] : [])];
  localStorage.setItem('lightbody.v1', JSON.stringify({ weeklyMigrated: true, profile: { sex: 'm', age: 25, height: 178, activity: 1.375, goal: 'seche', targetBf: 12, rate: .005 }, measures: [{ d: d(10), w: 80.6, waist: 88, neck: 38.8 }, { d: d(3), w: 80, waist: 87.5, neck: 38.8 }], log, foods: {}, notif: { on: true, meals: true, goal: true, bed: true, wake: true, measure: true, train: true, recap: true }, timing: { wake: '07:00', sleep: '23:00', train: '18:00' }, theme: 'violet', mode: 'day' }));
  location.reload();
  return 'ok';
})()
