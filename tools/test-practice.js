// Test funkcji „inżyniera”: analiza zakrętów (trening), komplety opon, prognoza pogody, ERS na okrążenie,
// cele paliwowe i silnik komunikatów. Symulator wstrzykuje znane błędy w zakrętach, a test sprawdza,
// czy analiza z samych pakietów UDP wskazuje te same zakręty i te same straty.

import assert from 'node:assert/strict';
import { createSim, TEST_LAYOUT } from './sim.js';
import { createState, parsePacket, buildFast, buildSlow } from '../lib/parser.js';
import { analyze, summarize } from '../lib/analysis.js';
import { createAlerts, widgetLevels } from '../public/alerts.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const ranks = (a) => { const o = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]); const r = new Array(a.length); o.forEach((e, k) => { r[e[1]] = k; }); return r; };
const spearman = (a, b) => { const ra = ranks(a), rb = ranks(b), n = a.length; return 1 - (6 * ra.reduce((s, _, i) => s + (ra[i] - rb[i]) ** 2, 0)) / (n * (n * n - 1)); };
const snap = (st) => JSON.parse(JSON.stringify({ t: buildFast(st), s: buildSlow(st), a: analyze(st), h: { ageMs: 10 } }));

// ================================================================ 1) trening z błędami w zakrętach
{
  const sim = createSim({ rate: 10, laps: 12, type: 1, seed: 5, cornerNoise: true, rainIn: 20 });
  const st = createState();
  const P = sim.S.playerIdx;
  for (let f = 0; f < 400000 && sim.S.cars[P].lap < 10; f++) for (const p of sim.tick().packets) parsePacket(p, st);
  const a = analyze(st), c = a.corners;
  assert.ok(c && c.corners.length >= 8, `wykryte zakręty: ${c && c.corners.length}`);
  assert.ok(c.laps >= 5, `okrążeń w analizie: ${c.laps}`);
  assert.ok(!st.cornerLaps.some((l) => l.n % 7 === 0), 'okrążenia z ostrzeżeniem (nieważne) nie trafiają do analizy');
  assert.ok(c.ideal <= c.refMs / 1000 + 1e-6 && c.potential >= 0, 'idealne okrążenie nie wolniejsze od najlepszego');
  assert.equal(c.refMs, Math.min(...st.cornerLaps.map((l) => l.ms)), 'odniesieniem jest najlepsze okrążenie');

  // prawda z symulatora: czas odcinka = suma bazowych czasów / współczynnik błędu kierowcy na danym okrążeniu
  const trk = sim.S.trk, M = trk.M, ap = sim.S.apexes, laps = st.cornerLaps.map((l) => l.n);
  const cd = (x, y) => { const d = Math.abs(x - y) % M; return Math.min(d, M - d); };
  const fOf = (L, k) => { let f = 1; ap.forEach((x, i) => { const d = cd(k, x); if (d < 150) f += sim.S.noiseHist[L].eps[i] * Math.exp(-((d / 45) ** 2)); }); return f; };
  const segT = (L, from, to) => { let s = 0; for (let k = 0; k < M; k++) if (trk.cum[k] >= from && trk.cum[k] < to) s += (trk.T[k + 1] - trk.T[k]) / fOf(L, k); return s; };
  const got = [], truth = [];
  for (const r of c.corners) {
    const ts = laps.map((L) => segT(L, r.from, r.from + r.len));
    got.push(r.lossLast); truth.push(ts[ts.length - 1] - Math.min(...ts));
  }
  const rho = spearman(got, truth), mae = got.reduce((s, x, i) => s + Math.abs(x - truth[i]), 0) / got.length;
  assert.ok(rho > 0.85, `korelacja strat w zakrętach z prawdą: ${rho.toFixed(2)}`);
  assert.ok(mae < 0.02, `średni błąd straty w zakręcie: ${mae.toFixed(3)} s`);
  const top = new Set(truth.map((x, i) => [x, c.corners[i].k]).sort((x, y) => y[0] - x[0]).slice(0, 5).map((x) => x[1]));
  assert.ok(c.worst.length >= 1 && c.worst.every((k) => top.has(k)), `najgorsze zakręty ${c.worst} wśród 5 najgorszych wg prawdy`);
  assert.ok(c.corners.some((r) => r.tip), 'wskazówki dla zakrętów ze stratą');
  assert.ok(c.traces.length === c.corners.length && c.traces.every((t) => t.last.length === t.ref.length && t.last.length > 5), 'wykresy prędkości');

  // komplety opon (pakiet 12)
  assert.ok(st.tyreSets && st.tyreSets.sets.length === 10, 'komplety opon z pakietu 12');
  const fitted = a.tsets.sets.find((x) => x.fitted);
  assert.ok(fitted && fitted.vis === sim.S.cars[P].vis, 'założony komplet = mieszanka na aucie');
  assert.equal(a.tsets.rec, null, 'na treningu bez polecanego kompletu do mety');

  // prognoza pogody: próbki tylko dla bieżącej sesji, posortowane
  const fc = st.session.fc;
  assert.ok(fc.length === 7 && fc.every((x, i) => x.st === 1 && (!i || x.t >= fc[i - 1].t)), 'prognoza pogody');

  // ERS na okrążenie: wydatek w granicach przepisów (do 4 MJ)
  const pe = Object.values(st.cars[P].pe);
  assert.ok(pe.length >= 8 && pe.every((x) => x.d > 2e6 && x.d <= 4.01e6 && x.h > 1e6), 'ERS: zużycie i odzysk na okrążenie');
  assert.ok(a.energy && a.energy.lapsLeft > 0 && a.energy.ers && Number.isFinite(a.energy.ers.net), 'paliwo i bilans ERS');

  // komunikaty: deszcz za ok. 5 minut (prognoza), brak alarmów wyścigowych na treningu
  const al = createAlerts();
  let S = snap(st);
  al.step(S, 0);
  const r = al.step(S, 600);
  assert.ok(r.active.some((x) => x.id === 'rain'), 'komunikat o nadchodzącym deszczu');
  assert.ok(!r.active.some((x) => x.id === 'fuel'), 'brak alarmu paliwa poza wyścigiem');

  // podsumowanie zawiera zakręty
  const sum = summarize(st);
  assert.ok(sum.corners && sum.corners.corners.length === c.corners.length, 'raport: zakręty');
  console.log(`OK  zakręty: ${c.corners.length} zakrętów, ${c.laps} okr., potencjał ${c.potential} s, rho=${rho.toFixed(2)}, błąd ${(mae * 1000).toFixed(0)} ms, najgorsze Z${c.worst.join('/Z')}`);
}

// ================================================================ 1b) tor o znanej liczbie zakrętów (geometria)
{
  const sim = createSim({ rate: 20, laps: 6, type: 5, seed: 2, layout: TEST_LAYOUT.segs });
  const st = createState();
  const P = sim.S.playerIdx;
  for (let f = 0; f < 400000 && sim.S.cars[P].lap < 4; f++) for (const p of sim.tick().packets) parsePacket(p, st);
  const c = analyze(st).corners;
  assert.ok(c, 'analiza zakrętów na torze testowym');
  assert.equal(c.corners.length, TEST_LAYOUT.corners, `zakręty na torze testowym: ${c.corners.map((x) => `Z${x.k}@${x.at}${x.flat ? '(flat)' : ''}`).join(' ')}`);
  assert.ok(c.corners.some((x) => x.flat), 'szybkie zagięcie pokonywane bez hamowania jest wykryte i oznaczone');
  assert.ok(st.trackDefs && st.trackDefs.pts.length > 100 && st.zones.length === TEST_LAYOUT.corners + 1, 'geometria toru i granice odcinków');
  // ten sam tor w kolejnej sesji: numeracja z zapisanych definicji jest identyczna
  const defs = JSON.parse(JSON.stringify(st.trackDefs));
  const st2 = createState(); st2.trackDefs = defs; st2.zones = defs.zones;
  for (const l of st.cornerLaps.slice(1)) st2.cornerLaps.push(l);
  const c2 = analyze(st2).corners;
  assert.deepEqual(c2.corners.map((x) => x.at), c.corners.map((x) => x.at), 'stała numeracja z zapisanych definicji');
  // mini-sektory na żywo: po kolejnym okrążeniu odcinki pochodzą z geometrii (zakręt + prosta)
  for (let f = 0; f < 400000 && sim.S.cars[P].lap < 5; f++) for (const p of sim.tick().packets) parsePacket(p, st);
  const ms = buildSlow(st).ms;
  assert.deepEqual(ms.b, st.zones, 'mini-sektory = odcinki zakrętów');
  assert.ok(ms && ms.prev && ms.prev.s.length === TEST_LAYOUT.corners && ms.prev.s.every((x) => x >= 1 && x <= 3), 'mini-sektory poprzedniego okrążenia');
  console.log(`OK  tor testowy: ${c.corners.length}/${TEST_LAYOUT.corners} zakrętów (${c.corners.filter((x) => x.flat).length} bez hamowania), mini-sektory ${ms.prev.s.join('')}`);
}

// ================================================================ 2) wyścig: brak analizy zakrętów, komunikaty
{
  const LAPS = 14;
  const sim = createSim({ rate: 10, laps: LAPS, sc: [6, 7], seed: 3 });
  const st = createState();
  const P = sim.S.playerIdx;
  const al = createAlerts();
  let now = 0;
  const banners = [];
  let S = null;
  const tick = () => {
    for (const p of sim.tick().packets) parsePacket(p, st);
    if (sim.S.frame % 5 === 0) { // co 0.5 s czasu gry, jak w przeglądarce
      now += 500; S = snap(st);
      const r = al.step(S, now);
      banners.push(...r.fresh.map((x) => ({ ...x, lap: S.t.lap })));
    }
  };
  for (let f = 0; f < 600000 && !st.ended; f++) tick();
  // zakręty liczymy także w wyścigu (porównanie z najlepszym przejazdem w tym wyścigu)
  assert.ok(st.cornerLaps.length >= 8, 'w wyścigu kanały do analizy zakrętów też są zapisywane');
  assert.ok(analyze(st).corners.corners.length >= 8, 'analiza zakrętów w wyścigu');

  const ids = banners.map((b) => b.id);
  assert.equal(ids.filter((x) => x === 'sc').length, 1, 'baner SC dokładnie raz');
  assert.ok(ids.includes('green'), 'baner końca neutralizacji');
  const warnB = banners.filter((b) => b.id === 'warn');
  assert.equal(warnB.length, sim.S.warns, `baner przy każdym ostrzeżeniu (${sim.S.warns})`);
  // rywale zjeżdżający do alei w pobliżu: baner z miejscem wyjazdu
  const pitB = banners.filter((b) => b.id.startsWith('pit'));
  assert.ok(pitB.length >= 1 && pitB.every((b) => /wyjedzie/.test(b.text)), `banery o zjazdach rywali: ${pitB.length}`);
  // każdy baner o zjeździe dotyczy auta w odległości do 3 pozycji
  for (const b of pitB) assert.ok(/^P\d+/.test(b.text), 'pozycja rywala w treści');

  // cele paliwowe: obcinamy paliwo w stanie i sprawdzamy rachunek oszczędzania
  const st2 = createState();
  const sim2 = createSim({ rate: 10, laps: 20, seed: 9 });
  for (let f = 0; f < 400000 && sim2.S.cars[sim2.S.playerIdx].lap < 6; f++) for (const p of sim2.tick().packets) parsePacket(p, st2);
  const e0 = analyze(st2).energy;
  assert.ok(e0.margin != null && e0.need > 10, 'zapas paliwa w wyścigu');
  st2.sta.fuel = e0.burn * (e0.need - 1.5); st2.sta.fuelLaps = -1.5; // brakuje ~1,5 okr.
  const e1 = analyze(st2).energy;
  near(e1.margin, -1.5, 0.1, 'niedobór paliwa');
  near(e1.save, (1.5 * e1.burn) / e1.need, 0.01, 'kg/okr. do zaoszczędzenia');
  assert.ok(e1.save > 0 && e1.savePct > 0);
  const al2 = createAlerts(), S2 = snap(st2);
  al2.step(S2, 0); const r2 = al2.step(S2, 500);
  const fa = r2.active.find((x) => x.id === 'fuel');
  assert.ok(fa && fa.lvl === 'crit' && /Oszczędzaj/.test(fa.text), 'komunikat o paliwie');
  assert.equal(widgetLevels(r2.active).fuel, 'crit', 'podświetlenie widżetu paliwa');
  // polecany komplet opon na zjazd
  const ts = analyze(st2).tsets;
  assert.ok(ts && ts.rec != null && typeof ts.covers === 'boolean', 'polecany komplet na zjazd');

  // limit ostrzeżeń: przy ustawieniu „kara co 3” komunikat podaje, ile zostało
  const al3 = createAlerts(), S3 = snap(st2);
  S3.t.warn = 1; S3.t.ccw = 1; al3.step(S3, 0, { warnLimit: 3 });
  S3.t.warn = 2; S3.t.ccw = 2;
  const r3 = al3.step(S3, 500, { warnLimit: 3 });
  const w3 = r3.fresh.find((x) => x.id === 'warn');
  assert.ok(w3 && /do kary: 1/.test(w3.text) && w3.lvl === 'crit', 'ostrzeżenie z licznikiem do kary');
  assert.ok(r3.active.some((x) => x.id === 'tl1'), 'trwały komunikat: jedno ostrzeżenie do kary');
  // strona otwarta w trakcie sesji: stare kary nie trafiają na baner
  const al4 = createAlerts(), S4 = snap(st2); S4.t.pen = 5;
  assert.equal(al4.step(S4, 0).fresh.length, 0);
  S4.t.pen = 10;
  assert.ok(al4.step(S4, 500).fresh.some((x) => x.id === 'pen' && /\+5 s/.test(x.title)), 'nowa kara na banerze');
  if (process.env.VERBOSE) for (const b of banners) console.log('   ', b.lap, b.lvl, b.title, '|', b.text);
  console.log(`OK  komunikaty: ${banners.length} banerów w wyścigu (SC, zielona flaga, ${warnB.length} ostrz., ${pitB.length} zjazdów rywali), paliwo ${e1.save} kg/okr.`);
}
