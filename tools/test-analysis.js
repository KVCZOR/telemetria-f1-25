// Test analizy strategii: symulator ma znane parametry (paliwo, degradacja, strata w alei),
// a analiza ma je odtworzyć wyłącznie z pakietów UDP. Sprawdza też bramkowanie wg typu sesji.

import assert from 'node:assert/strict';
import { createSim, WORLD } from './sim.js';
import { createState, parsePacket, sessionComplete } from '../lib/parser.js';
import { analyze, summarize, median, theilSen } from '../lib/analysis.js';

// --- statystyka pomocnicza
assert.ok(Math.abs(median([3, 1, 2]) - 2) < 1e-9 && Math.abs(median([1, 2, 3, 10]) - 2.5) < 1e-9, 'mediana');
const ts = theilSen([0, 1, 2, 3, 4, 5], [1, 1.1, 1.2, 9, 1.4, 1.5]); // jeden odstający punkt nie psuje nachylenia
assert.ok(Math.abs(ts.b - 0.1) < 0.02, `Theil-Sen ${ts.b}`);

const LAPS = 30, PI = 3;
const sim = createSim({ rate: 10, laps: LAPS, sc: [17, 18], seed: 11 });
const st = createState();
const run = (cond, max = 400000) => {
  for (let f = 0; f < max; f++) {
    for (const p of sim.tick().packets) parsePacket(p, st);
    if (cond()) return;
  }
  throw new Error('warunek nie został spełniony');
};
const lapOf = (i) => sim.S.cars[i].lap;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

// ---- 1) środek wyścigu (okr. 13): tempo, model paliwa, nachylenie degradacji gracza
run(() => lapOf(PI) === 13 && sim.S.t > 0);
for (let k = 0; k < 40; k++) for (const p of sim.tick().packets) parsePacket(p, st);
let a = analyze(st);
near(a.fuel.burn, WORLD.burn, 0.12, 'zmierzone spalanie');
assert.equal(a.fuel.src, 'pomiar');
assert.ok(a.race, 'sesja wyścigowa');
const pace = a.pace;
assert.ok(pace.n >= 6, `czystych okrążeń w stincie: ${pace.n}`);
near(pace.slope, WORLD.deg[16], 0.04, 'nachylenie degradacji gracza (miękkie)');
assert.ok(['warn', 'cliff'].includes(pace.verdict), `werdykt ${pace.verdict}`);
assert.ok(pace.avg5 > 85 && pace.avg5 < 100, 'średnia 5 okr.');
assert.ok(pace.laps.length === 12 && pace.laps.every((l) => l.t > 80), 'wykres okrążeń');
assert.equal(a.stints.length, 1); assert.equal(a.stints[0].vis, 16); assert.ok(a.stints[0].open);
assert.ok(a.wear && a.wear.rate > 0, 'zużycie opon');
near(a.wear.rate, WORLD.wear[16] * 1.25, 0.6, 'tempo zużycia najgorszego koła');
assert.ok(a.wear.left > 0 && a.wear.left < 30, `okrążeń do progu ${a.wear.left}`);
assert.ok(a.strat.length === 20 && a.strat.every((s) => s.s.length >= 1), 'strategia stawki');
assert.ok(pace.ahead && pace.behind, 'rywale przed i za');

// ---- 1a) plan postojów: trzy warianty, dokładnie jeden najszybszy, zjazdy w pozostałej części wyścigu, komplet starcza do mety
{
  const p = a.plan;
  assert.ok(p && p.opts.length === 3, 'plan postojów: bez postoju, 1 i 2 postoje');
  assert.equal(p.opts.filter((x) => x.best).length, 1, 'jeden wariant najszybszy');
  assert.ok(p.opts.every((x) => Number.isFinite(x.d) && (x.d >= 0 || x.risk)), 'różnice czasu względem najszybszego (ujemna tylko przy wariancie, w którym opony nie dojadą)');
  assert.equal(p.left, LAPS - 13);
  for (const x of p.opts.filter((y) => y.stops > 0)) {
    assert.ok(x.at.every((l, i) => l >= 13 && l < LAPS && (i === 0 || l > x.at[i - 1])), `okrążenia zjazdu ${x.at}`);
    assert.equal(x.sets.length, x.stops);
  }
  // przy miękkich oponach z wyraźną degradacją dojechanie 17 okrążeń bez postoju nie może być najszybsze
  assert.ok(!p.opts[0].best, 'bez postoju nie jest najszybszym wariantem na zużytych miękkich');
  assert.equal(analyze(st).plan, p, 'plan liczony raz na okrążenie (pamięć podręczna)');
}

// ---- 1b) restart sesji w trakcie wyścigu: gra wysyła SEND, ale sesja nie jest pełna, więc raportu ma nie być
{
  assert.equal(sessionComplete(st), false, 'wyścig w toku nie jest pełną sesją');
  st.ended = true; st.endLeft = st.session.left;
  assert.equal(sessionComplete(st), false, 'SEND w połowie wyścigu (powtórzenie sesji) nie daje pełnej sesji');
  const mid = summarize(st);
  assert.equal(mid.meta.complete, false);
  assert.ok(!mid.insights[0].t.startsWith('Meta'), 'przerwany wyścig nie jest opisany jako meta');
  st.ended = false; st.endLeft = null;
  // trening: koniec czasu = pełna sesja, wyjście przed czasem = niepełna
  const stP = createState(); stP.session.type = 1; stP.ended = true; stP.endLeft = 900;
  assert.equal(sessionComplete(stP), false, 'trening przerwany przed końcem czasu');
  stP.endLeft = 0; assert.equal(sessionComplete(stP), true, 'trening po upływie czasu');
  stP.session.type = 18; assert.equal(sessionComplete(stP), false, 'Time Trial nie ma końca');
}

// ---- 2) tablica pit stopów (przed SC): spójność z gapami i bramkowanie
const slow = (st.cars).map((c, i) => ({ i, c })).filter((e) => e.c.pos > 0);
const me = st.cars[PI], T = me.dl / 1000 + a.pit.loss;
const expectAfter = 1 + slow.filter((e) => e.i !== PI && e.c.dl / 1000 < T).length;
assert.equal(a.pit.after, expectAfter, 'przewidywana pozycja po zjeździe');
assert.equal(a.pit.now, me.pos);

// ---- 2b) auto zdublowane (dystans w sesji o okrążenie mniejszy) nie jest liczone przed tobą po zjeździe,
// nawet gdy gra poda dla niego mały odstęp do lidera
{
  const back = slow.filter((e) => e.c.pos > me.pos).sort((x, y) => y.c.dl - x.c.dl)[0]; // ostatnie auto: po zjeździe i tak za tobą
  assert.ok(back.c.dl / 1000 >= me.dl / 1000 + a.pit.loss, 'założenie testu: auto jest za punktem wyjazdu');
  const save = { td: back.c.tdist, dl: back.c.dl };
  back.c.tdist = me.tdist - st.session.len * 1.3; back.c.dl = 0;
  const aL = analyze(st);
  assert.equal(aL.pit.after, a.pit.after, 'zdublowane auto nie zmienia przewidywanej pozycji');
  back.c.tdist = save.td; back.c.dl = save.dl;
}

// ---- 3) neutralizacja: koszt zjazdu spada, a okrążenia SC nie psują oceny tempa
run(() => sim.S.sc === 1 && st.session.sc === 1);
const aSc = analyze(st);
assert.equal(aSc.pit.sc, 1); assert.equal(aSc.pit.factor, 0.5);
near(aSc.pit.loss, aSc.pit.base * 0.5, 0.11, 'strata pod SC');

// ---- 4) koniec wyścigu: obserwowana strata w alei, degradacja mieszanek, ranking tempa
run(() => st.ended);
const sum = summarize(st);
assert.equal(sum.meta.race, true);
assert.equal(sessionComplete(st), true, 'wyścig dojechany do mety jest pełną sesją');
assert.equal(sum.meta.complete, true);
near(sum.pits.field, WORLD.pitLoss, 2, 'strata w alei (mediana stawki)');
assert.ok(sum.pits.nField >= 6, `liczba obserwowanych postojów ${sum.pits.nField}`);
const deg = Object.fromEntries(sum.deg.map((d) => [d.vis, d.slope]));
for (const v of [16, 17, 18]) near(deg[v], WORLD.deg[v], 0.03, `degradacja mieszanki ${v}`);

// ranking tempa koreluje z prawdziwym tempem aut (Spearman)
const truthOff = (i) => sim.S.cars[i].off;
const byTruth = [...sim.S.cars].sort((x, y) => x.off - y.off).map((c) => c.i);
const byAnal = sum.pace.map((r) => r.i);
const rank = (arr) => new Map(arr.map((i, k) => [i, k]));
const rt = rank(byTruth), ra = rank(byAnal);
const common = byAnal.filter((i) => rt.has(i));
const n = common.length;
const d2 = common.reduce((s, i) => s + (rt.get(i) - ra.get(i)) ** 2, 0);
// rangi liczone tylko po wspólnych autach
const rtc = rank(byTruth.filter((i) => common.includes(i))), rac = rank(byAnal.filter((i) => common.includes(i)));
const d2c = common.reduce((s, i) => s + (rtc.get(i) - rac.get(i)) ** 2, 0);
const rho = 1 - (6 * d2c) / (n * (n * n - 1));
assert.ok(n >= 18 && rho > 0.8, `korelacja rankingu tempa ${rho.toFixed(3)} (n=${n}, ${d2})`);
void truthOff;

// powtarzalność ~ szum symulatora (po odjęciu degradacji)
const sig = sum.pace.filter((r) => r.sigma != null).map((r) => r.sigma);
near(median(sig), WORLD.noise, 0.05, 'mediana σ w stawce');

// stinty gracza i wykres pozycji
assert.equal(sum.stints.length, 2, 'dwa stinty gracza');
assert.equal(sum.stints[0].vis, 16); assert.equal(sum.stints[1].vis, WORLD.next[16]);
assert.equal(sum.stints[0].to, sim.S.cars[PI].stints[0].end, 'koniec pierwszego stintu = zjazd z symulatora');
assert.ok(sum.bestStint !== null, 'najlepszy stint');
assert.equal(sum.chart.series.length, 20);
for (const s of sum.chart.series) assert.equal(s.pos[0], sim.S.cars[s.i].grid, `pozycja startowa auta ${s.i}`);
assert.equal(sum.chart.laps, LAPS + 1, 'wykres ma punkt mety');
for (const s of sum.chart.series) assert.equal(s.pos[LAPS], st.cars[s.i].pos, `pozycja końcowa auta ${s.i} na wykresie`);
assert.equal(sum.result.grid, sim.S.cars[PI].grid);
assert.equal(sum.result.pos, st.cars[PI].pos);
assert.ok(sum.insights.length >= 4 && sum.insights.every((x) => typeof x.t === 'string' && x.t.length > 10 && 'gbn'.includes(x.tone)), 'wnioski');

// ---- 4b) dane raportu po wyścigu
assert.equal(sum.lapsMe.length, LAPS, 'czasy wszystkich okrążeń gracza');
assert.ok(sum.lapsMe.filter((l) => l.k === 'pit').length === 2 * sum.pitReview.length, 'okrążenia wjazdu i wyjazdu oznaczone');
assert.ok(sum.lapsMe.some((l) => l.k === 'sc') && sum.neutral.length >= 1, 'okrążenia pod SC oznaczone');
assert.ok(sum.fieldMed.length >= LAPS - 6, 'mediana stawki na okrążenie');
// historia wyścigu: lider kończy na zerze, gracz jest na wykresie
const lead = sum.history.series.find((x) => x.i === sum.history.lead);
assert.ok(lead && lead.g.every((x) => x === 0), 'historia wyścigu: zwycięzca na zerze');
assert.equal(st.cars[sum.history.lead].pos, 1, 'odniesieniem jest zwycięzca');
assert.ok(sum.rivals.every((r) => r.laps === LAPS), 'rywale mają pełną historię (także ostatnie okrążenie)');
assert.ok(sum.stints[sum.stints.length - 1].to === LAPS, 'ostatni stint kończy się na mecie');
assert.ok(sum.history.series.some((x) => x.me), 'historia wyścigu zawiera gracza');
// rozbicie straty: składowe sumują się do różnicy łącznego czasu z historii okrążeń
const tot = (i) => st.cars[i].laps.reduce((a, l) => a + l.t, 0) / 1000;
for (const r of sum.rivals) {
  near(r.start + r.pit + r.sc + r.race, r.total, 0.05, `składowe straty do ${r.n}`);
  if (r.laps === LAPS) near(r.total, tot(PI) - tot(r.i), 0.05, `łączna różnica do ${r.n}`);
}
assert.ok(sum.rivals.some((r) => r.role === 'ahead') || sum.result.pos === 1, 'rywal przed graczem');
// sektory i idealne okrążenie
assert.ok(sum.ultimate <= sum.bestLap + 1e-6, 'idealne okrążenie nie wolniejsze od najlepszego');
for (const x of sum.sectors) assert.ok(x.me >= x.best && x.rank >= 1 && x.rank <= x.of, 'sektory');
assert.ok(sum.fastestLap && sum.bestLapRank >= 1, 'najszybsze okrążenie wyścigu');
// przegląd pit stopów
assert.equal(sum.pitReview.length, 1);
// postój gracza wypada tuż przed SC: strata nie jest wtedy mierzona (okrążenie częściowo pod neutralizacją)
if (sum.pitReview[0].sc) assert.equal(sum.pitReview[0].loss, null, 'postój pod SC nie jest mierzony');
else near(sum.pitReview[0].loss, WORLD.pitLoss, 3, 'strata na postoju gracza');
assert.ok(sum.pitReview[0].before && sum.pitReview[0].after, 'pozycje wokół postoju');
assert.equal(sum.pitReview[0].from, 16); assert.equal(sum.pitReview[0].to, WORLD.next[16]);
assert.ok(sum.dirty === null || Math.abs(sum.dirty.cost) < 0.4, 'jazda w cudzym powietrzu (symulator nie modeluje ruchu)');
assert.ok(JSON.stringify(sum).length < 60000, 'rozmiar podsumowania');

// ---- 4c) prawdziwa gra podaje koniec stintu o okrążenie wcześniej niż symulator (wolne są okrążenia end+1 i end+2).
// Analiza ma sama rozpoznać ten wariant: ze statusu alei widzianego na żywo albo, po restarcie serwera, z czasów okrążeń.
{
  const closed = [];
  for (const c of st.cars) for (let k = 0; k < c.stints.length - 1; k++) closed.push(c.stints[k]);
  assert.ok(closed.length >= 6, 'założenie testu: w stawce są zamknięte stinty');
  for (const s of closed) s.end -= 1;
  const live = summarize(st);
  const savedPit = st.cars.map((c) => c.pitl);
  assert.ok(savedPit.some((p) => p && p.size >= 2), 'parser zapamiętał okrążenia w alei');
  for (const c of st.cars) c.pitl = null;
  const cold = summarize(st);
  st.cars.forEach((c, i) => { c.pitl = savedPit[i]; });
  for (const s of closed) s.end += 1;
  for (const [name, x] of [['status alei na żywo', live], ['czasy okrążeń', cold]]) {
    assert.equal(x.pits.nField, sum.pits.nField, `przesunięty koniec stintu (${name}): liczba zmierzonych postojów`);
    near(x.pits.field, sum.pits.field, 0.01, `przesunięty koniec stintu (${name}): strata w alei`);
    assert.equal(x.stints[0].to, sum.stints[0].to, `przesunięty koniec stintu (${name}): okrążenie zjazdu gracza`);
    assert.deepEqual(x.lapsMe.map((l) => l.k), sum.lapsMe.map((l) => l.k), `przesunięty koniec stintu (${name}): rodzaje okrążeń`);
  }
}

// ---- 5) bramkowanie: poza wyścigiem nie liczymy tablicy pit stopów
st.session.type = 10; // Sprint Shootout
const aq = analyze(st);
assert.equal(aq.race, false); assert.equal(aq.pit, undefined, 'brak tablicy pit stopów poza wyścigiem');
assert.ok(aq.pace && aq.stints, 'tempo i stinty działają w każdej sesji');

// ---- 6) odporność: pusty stan i pakiet historii z obciętą częścią stintów
assert.doesNotThrow(() => analyze(createState()));
assert.doesNotThrow(() => summarize(createState()));
const trunc = Buffer.from(sim.packets.history(5)).subarray(0, 36 + 14 * 6);
assert.doesNotThrow(() => parsePacket(trunc, createState()));

// ---- 7) koszt: pełna analiza stawki po wyścigu mieści się w ułamku okresu 1 s
st.session.type = 15;
const t0 = process.hrtime.bigint();
for (let k = 0; k < 20; k++) analyze(st);
const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 20;
assert.ok(ms < 40, `analyze() ${ms.toFixed(1)} ms`);

console.log(`OK  analiza: strata w alei ${sum.pits.field} s (prawda ${WORLD.pitLoss}), degradacja S/M/H ${[16, 17, 18].map((v) => deg[v]).join('/')}, rho=${rho.toFixed(2)}, ${ms.toFixed(1)} ms/analizę`);
console.log('    wnioski:'); for (const x of sum.insights) console.log(`     ${x.tone}`, x.t);
