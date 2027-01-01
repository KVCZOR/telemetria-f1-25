// Analiza wyścigu / sesji na podstawie historii okrążeń WSZYSTKICH aut (pakiet Session History).
// Wszystko liczone z danych, które gra i tak wysyła; nic nie działa w pętli 30 Hz:
//   analyze(st)   - lekki ładunek na żywo (wołany co ~1 s i tylko gdy ktoś ogląda),
//   summarize(st) - pełne podsumowanie (wołane na żądanie, np. po wyścigu).
//
// Stałe (wpływ paliwa, progi degradacji, strata w alei) to przybliżenia z ogólnodostępnych źródeł,
// a w grze mogą wyglądać inaczej, więc można je nadpisać zmiennymi środowiskowymi.

import { activeCars, sessionComplete } from './parser.js';
import { analyzeCorners } from './corners.js';
import { fuelMargin } from '../public/fmt.js';

const num = (v, d) => { const x = Number(v); return v !== undefined && v !== '' && Number.isFinite(x) ? x : d; };
const env = process.env;

export const CFG = {
  kFuel: num(env.FUEL_S_PER_KG, 0.03),        // s czasu okrążenia na 1 kg paliwa
  burnDefault: num(env.FUEL_BURN_KG, 1.7),    // kg/okr., gdy nie da się zmierzyć
  pitLossDefault: num(env.PIT_LOSS_S, 22),    // s, zanim zobaczymy pierwsze postoje w sesji
  scFactor: 0.5,                              // koszt zjazdu pod samochodem bezpieczeństwa (x normalny)
  vscFactor: 0.6,                             // koszt zjazdu pod VSC
  slopeWarn: num(env.SLOPE_WARN, 0.08),       // s/okr. - wyraźna degradacja
  slopeCliff: num(env.SLOPE_CLIFF, 0.15),     // s/okr. - załamanie opon
  slopeGain: -0.05,                           // s/okr. - tempo rośnie
  wearLimit: num(env.WEAR_LIMIT, 70),         // % zużycia uznawany za próg wymiany
  gapNear: 3.0,                               // s - "w zasięgu" przy undercucie (heurystyka)
  slowLap: 1.07,                              // okrążenia wolniejsze niż 107% mediany nie liczą się do tempa
};

const isRaceType = (t) => t >= 15 && t <= 17;

// ------------------------------------------------------------------ statystyka
export const median = (a) => {
  if (!a.length) return NaN;
  const b = [...a].sort((x, y) => x - y), m = b.length >> 1;
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
};
export const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
export const sd = (a) => {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
// Theil-Sen: mediana nachyleń par punktów; odporna na pojedyncze wolne okrążenia
export function theilSen(xs, ys) {
  const sl = [];
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) if (xs[j] !== xs[i]) sl.push((ys[j] - ys[i]) / (xs[j] - xs[i]));
  if (!sl.length) return null;
  const b = median(sl);
  return { b, a: median(ys.map((y, i) => y - b * xs[i])) };
}
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);

// ------------------------------------------------------------------ model paliwa
// Spalanie mierzymy z paliwa gracza na starcie kolejnych okrążeń; zakładamy je także dla rywali.
export function fuelModel(st) {
  const pf = st.cars[st.playerIdx].pf || {};
  const all = Object.keys(pf).map(Number).sort((a, b) => a - b)
    .filter((l) => pf[l].fuel != null && pf[l].fuel > 0).map((l) => [l, pf[l].fuel]);
  // tylko odcinek od ostatniego wzrostu paliwa (tankowanie w garażu na treningu/kwalifikacjach)
  let from = 0;
  for (let k = 1; k < all.length; k++) if (all[k][1] > all[k - 1][1] + 0.5) from = k;
  const pts = all.slice(from).slice(-8);
  if (pts.length >= 3) {
    const fit = theilSen(pts.map((p) => p[0]), pts.map((p) => p[1]));
    if (fit && -fit.b > 0.3 && -fit.b < 5) return { burn: -fit.b, src: 'pomiar' };
  }
  return { burn: CFG.burnDefault, src: 'domyślne' };
}
// poprawka na paliwo: doprowadza czas okrążenia n do masy paliwa z okrążenia 1
const fuelAdd = (model, n) => CFG.kFuel * model.burn * (n - 1);

// ------------------------------------------------------------------ stinty i czyste okrążenia
// Które okrążenie jest zjazdem względem „końca stintu” z gry (Session History)?
// Według opisu formatu stint kończy się na okrążeniu zjazdu (przesunięcie 0, tak też działa symulator), ale w zapisach
// z prawdziwej gry wolne były dwa okrążenia PO podanym końcu stintu (przesunięcie 1). Nie zgadujemy: głosuje cała stawka.
// Najpierw status alei widziany na żywo (dokładny), a gdy go brak (np. restart serwera), czasy okrążeń:
// z dwóch okrążeń odległych o 2 wolniejsze jest to, które należy do postoju.
const PIT_VOTE_MS = 1500;
function pitOffset(cars) {
  let v0 = 0, v1 = 0;
  for (const [, c] of cars) {
    if (c.stints.length < 2) continue;
    let byN = null;
    for (let k = 0; k < c.stints.length - 1; k++) {
      const e = c.stints[k].end;
      if (!e || e === 255) continue;
      const live = c.pitl;
      if (live && (live.has(e) || live.has(e + 2))) {
        if (!live.has(e + 2)) v0++; else if (!live.has(e)) v1++;
        continue;
      }
      if (c.neutral && (c.neutral.has(e) || c.neutral.has(e + 1) || c.neutral.has(e + 2))) continue;
      if (!byN) byN = new Map(c.laps.map((l) => [l.n, l.t]));
      const a = byN.get(e), b = byN.get(e + 2);
      if (!a || !b) continue;
      if (b - a > PIT_VOTE_MS) v1++; else if (a - b > PIT_VOTE_MS) v0++;
    }
  }
  return v1 > v0 ? 1 : 0;
}

// off = wynik pitOffset(): `to` zamkniętego stintu to zawsze okrążenie zjazdu, a następny stint zaczyna się od wyjazdu
function stintsOf(c, cap = 0, off = 0) {
  const done = c.laps.length ? c.laps[c.laps.length - 1].n : 0;
  const cur = Math.min(Math.max(done + 1, c.lap || 0), cap || Infinity); // po mecie nie ma okrążenia "następnego"
  const out = [];
  if (!c.stints.length) {
    out.push({ k: 0, from: 1, to: cur, open: true, vis: c.vis });
    return out;
  }
  let prev = 0;
  c.stints.forEach((s, k) => {
    const last = k === c.stints.length - 1;
    const open = last && (s.end === 255 || s.end === 0 || s.end >= cur);
    const to = open ? cur : Math.max(prev + 1, Math.min(s.end + off, cur));
    out.push({ k, from: prev + 1, to, open, vis: s.vis || (open ? c.vis : 0) });
    prev = to;
  });
  return out;
}

// Zwraca stinty z czystymi okrążeniami: bez okrążenia 1, wjazdu/wyjazdu z alei, neutralizacji,
// nieważnych i wyraźnie wolnych (ruch, błąd). Czasy w sekundach, 'c' = po korekcie na paliwo.
function prepare(c, model, cap = 0, off = 0) {
  const stints = stintsOf(c, cap, off);
  const pitLaps = new Set();
  for (const s of stints) if (!s.open) { pitLaps.add(s.to); pitLaps.add(s.to + 1); }
  const neutral = (n) => !!(c.neutral && c.neutral.has(n));
  const structural = c.laps.filter((l) => l.n > 1 && l.ok && !pitLaps.has(l.n) && !neutral(l.n));
  const withC = structural.map((l) => ({ n: l.n, t: l.t / 1000, c: l.t / 1000 + fuelAdd(model, l.n) }));
  const ref = median(withC.map((l) => l.c));
  const clean = withC.filter((l) => l.c <= ref * CFG.slowLap);
  for (const l of clean) {
    const s = stints.find((x) => l.n >= x.from && l.n <= x.to) || stints[stints.length - 1];
    l.k = s.k; l.age = l.n - s.from;
  }
  for (const s of stints) {
    s.clean = clean.filter((l) => l.k === s.k);
    s.laps = s.to - s.from + 1;
    s.avg = s.clean.length ? mean(s.clean.map((l) => l.c)) : NaN;
    s.best = s.clean.length ? Math.min(...s.clean.map((l) => l.t)) : NaN;
    const fit = s.clean.length >= 5 ? theilSen(s.clean.map((l) => l.age), s.clean.map((l) => l.c)) : null;
    s.slope = fit ? fit.b : NaN;
    s.fit = fit;
  }
  return { stints, clean, pitLaps, neutral };
}

const lastAvg = (laps, n = 5, min = 3) => {
  const w = laps.slice(-n);
  return w.length >= min ? mean(w.map((l) => l.c)) : NaN;
};

// ------------------------------------------------------------------ obserwowana strata w alei
// strata = (wjazd + wyjazd) - 2 x tempo odniesienia (z okrążeń przed i po), po korekcie na paliwo
function pitObservations(per, model, cars) {
  const obs = [];
  for (const [i, c] of cars) {
    const P = per.get(i);
    if (!P) continue;
    const byN = new Map(c.laps.map((l) => [l.n, l]));
    for (const s of P.stints) {
      if (s.open) continue;
      const e = s.to, a = byN.get(e), b = byN.get(e + 1);
      if (!a || !b || P.neutral(e) || P.neutral(e + 1)) continue;
      const near = P.clean.filter((l) => (l.n >= e - 3 && l.n < e) || (l.n >= e + 2 && l.n <= e + 4));
      if (near.length < 2) continue;
      const loss = (a.t / 1000 + fuelAdd(model, e)) + (b.t / 1000 + fuelAdd(model, e + 1)) - 2 * mean(near.map((l) => l.c));
      if (loss > 8 && loss < 45) obs.push({ i, lap: e, loss });
    }
  }
  return obs;
}

// ------------------------------------------------------------------ zużycie opon gracza
function wearInfo(st, me, P) {
  const pf = me.pf || {};
  const laps = Object.keys(pf).map(Number).sort((a, b) => a - b).filter((l) => pf[l].wear);
  if (laps.length < 2 || !st.damage) return null;
  // seria od końca wstecz, dopóki zużycie nie spada (spadek = nowe opony)
  const ser = [];
  for (let k = laps.length - 1; k >= 0; k--) {
    const w = pf[laps[k]].wear, m = Math.max(...w);
    if (ser.length && m > ser[0].m + 0.3) break;
    ser.unshift({ l: laps[k], m, w });
  }
  if (ser.length < 2) return null;
  const per = [0, 1, 2, 3].map((j) => {
    const f = theilSen(ser.map((p) => p.l), ser.map((p) => p.w[j]));
    return f ? f.b : NaN;
  });
  const fmax = theilSen(ser.map((p) => p.l), ser.map((p) => p.m));
  const rate = fmax ? fmax.b : NaN;
  const now = Math.max(...st.damage.wear);
  const left = rate > 0.05 ? (CFG.wearLimit - now) / rate : null;
  const raceLeft = isRaceType(st.session.type) && st.session.laps ? Math.max(0, st.session.laps - (me.lap || 0)) : null;
  return {
    rate: r2(rate), per: per.map(r2), now: r1(now), limit: CFG.wearLimit,
    left: left == null ? null : Math.max(0, Math.round(left * 10) / 10),
    raceLeft, short: left != null && raceLeft != null && left < raceLeft,
    worst: per.indexOf(Math.max(...per.filter(Number.isFinite))),
  };
}

// ------------------------------------------------------------------ degradacja mieszanek w stawce
function fieldDeg(per) {
  const by = new Map();
  for (const P of per.values()) for (const s of P.stints) {
    if (Number.isFinite(s.slope) && s.vis) (by.get(s.vis) || by.set(s.vis, []).get(s.vis)).push(s.slope);
  }
  return [...by].map(([vis, a]) => ({ vis, slope: r3(median(a)), n: a.length })).filter((x) => x.n >= 2).sort((a, b) => a.vis - b.vis);
}

// ------------------------------------------------------------------ tempo gracza
const KIND = (P, l, c) => {
  if (l.n === 1) return 'skip'; // start z miejsca nie jest reprezentatywny
  if (!l.ok) return 'inv';
  if (P.pitLaps.has(l.n)) return 'pit';
  if (P.neutral(l.n)) return 'sc';
  return c.has(l.n) ? 'ok' : 'slow';
};

function tempo(me, P, model, meCars, st, per) {
  const cur = P.stints[P.stints.length - 1];
  const w = cur.clean;
  const out = { n: w.length, verdict: 'wait', avg5: null, prev5: null, d5: null, slope: null, dStart: null, ref: null };
  if (w.length >= 3) {
    const last = w.slice(-5), prev = w.slice(-10, -5);
    out.avg5 = r3(mean(last.map((l) => l.c)));
    if (prev.length >= 3) { out.prev5 = r3(mean(prev.map((l) => l.c))); out.d5 = r3(out.avg5 - out.prev5); }
    if (w.length >= 6) out.dStart = r3(out.avg5 - mean(w.slice(0, 3).map((l) => l.c)));
    out.ref = r3(Math.min(...w.map((l) => l.c)));
  }
  if (w.length >= 5) {
    const t8 = w.slice(-8), fit = theilSen(t8.map((l) => l.age), t8.map((l) => l.c));
    if (fit) {
      out.slope = r3(fit.b);
      out.verdict = fit.b >= CFG.slopeCliff ? 'cliff' : fit.b >= CFG.slopeWarn ? 'warn' : fit.b <= CFG.slopeGain ? 'gain' : 'ok';
    }
  }
  const cs = new Set(P.clean.map((l) => l.n));
  out.laps = me.laps.slice(-12).map((l) => ({ n: l.n, t: r3(l.t / 1000), c: r3(l.t / 1000 + fuelAdd(model, l.n)), k: KIND(P, l, cs) }));
  // rywale: auto przed i za
  const mine = lastAvg(P.clean);
  const nb = (pos) => meCars.find(([, c]) => c.pos === pos);
  // odstęp na starcie kolejnych okrążeń (z różnicy do lidera zapisanej przy przecięciu linii)
  const gapHist = (r, ahead) => {
    const out = [];
    for (let n = Math.max(2, (me.lap || 0) - 8); n <= (me.lap || 0); n++) {
      const a = me.ph[n], b = r.ph[n];
      if (!a || !b) continue;
      const g = (ahead ? a.dl - b.dl : b.dl - a.dl) / 1000;
      if (g > 0 && g < 60) out.push([n, g]);
    }
    return out;
  };
  const rival = (entry, ahead) => {
    if (!entry) return null;
    const [i, c] = entry, R = per.get(i);
    const theirs = R ? lastAvg(R.clean) : NaN;
    const gap = ahead ? me.d1 / 1000 : c.d1 / 1000;
    const rel = theirs - mine; // ujemne = rywal szybszy
    const hist = gapHist(c, ahead);
    const fit = hist.length >= 3 ? theilSen(hist.slice(-5).map((h) => h[0]), hist.slice(-5).map((h) => h[1])) : null;
    const o = {
      i, n: c.name, tm: c.team, gap: r2(gap), rel: Number.isFinite(rel) ? r3(rel) : null, comp: c.vis, age: c.age, pits: c.pits,
      last: c.last ? r3(c.last / 1000) : null, lastD: c.last && me.last ? r3((c.last - me.last) / 1000) : null,
      hist: hist.map((h) => r2(h[1])), trend: fit ? r3(fit.b) : null,
    };
    // tempo zbliżania: najpierw z faktycznych odstępów, a gdy ich za mało, z różnicy tempa
    const close = fit ? -fit.b : Number.isFinite(rel) ? (ahead ? rel : -rel) : NaN; // dodatnie = odległość maleje
    if (Number.isFinite(close) && gap > 0) {
      o.close = r3(close);
      if (close > 0.03) { o.eta = r1(gap / close); o.drs = gap > 1 ? r1((gap - 1) / close) : 0; }
    }
    return o;
  };
  out.ahead = me.pos > 1 ? rival(nb(me.pos - 1), true) : null;
  out.behind = rival(nb(me.pos + 1), false);
  out.mine = Number.isFinite(mine) ? r3(mine) : null;
  return out;
}

// ------------------------------------------------------------------ tablica pit stopów (tylko wyścig)
function pitBoard(st, me, cars, per, model) {
  const obs = pitObservations(per, model, cars);
  const base = obs.length >= 2 ? median(obs.map((o) => o.loss)) : CFG.pitLossDefault;
  const sc = st.session.sc;
  const factor = sc === 1 ? CFG.scFactor : sc === 2 ? CFG.vscFactor : 1;
  const loss = base * factor;
  // auta zdublowane (lub dublujące) wg dystansu w sesji nie zmieniają kolejności po zjeździe w ten sam sposób
  const len = st.session.len || 0;
  const lapped = (c) => len > 0 && me.tdist - c.tdist > len * 0.9;
  const lapping = (c) => len > 0 && c.tdist - me.tdist > len * 0.9;
  const others = cars.filter(([i, c]) => i !== st.playerIdx && !lapped(c));
  const T = me.dl / 1000 + loss;
  const dl = (c) => c.dl / 1000;
  const ahead = others.filter(([, c]) => lapping(c) || dl(c) < T).sort((a, b) => dl(b[1]) - dl(a[1]));
  const behind = others.filter(([, c]) => !lapping(c) && dl(c) >= T).sort((a, b) => dl(a[1]) - dl(b[1]));
  const after = 1 + ahead.length;
  const tag = (e, gap) => (e ? { i: e[0], n: e[1].name, gap: r1(gap), comp: e[1].vis, age: e[1].age } : null);
  const nbAhead = cars.find(([, c]) => c.pos === me.pos - 1);
  const nbBehind = cars.find(([, c]) => c.pos === me.pos + 1);
  const gAhead = me.d1 / 1000, gBehind = nbBehind ? nbBehind[1].d1 / 1000 : null;
  return {
    loss: r1(loss), base: r1(base), factor, src: obs.length >= 2 ? 'obs' : 'def', n: obs.length, sc,
    now: me.pos, after, lost: after - me.pos,
    rejoinAhead: tag(ahead[0], ahead[0] ? T - dl(ahead[0][1]) : 0),
    rejoinBehind: tag(behind[0], behind[0] ? dl(behind[0][1]) - T : 0),
    threat: nbBehind && gBehind > 0 && gBehind <= CFG.gapNear ? tag(nbBehind, gBehind) : null,
    opp: nbAhead && gAhead > 0 && gAhead <= CFG.gapNear ? tag(nbAhead, gAhead) : null,
    stops: obs.filter((o) => o.i === st.playerIdx).map((o) => ({ lap: o.lap, loss: r1(o.loss) })),
    // rywale w pobliżu, którzy właśnie są w alei: gdzie wyjadą względem ciebie (dodatnie = za tobą)
    inPit: cars.filter(([i, c]) => i !== st.playerIdx && c.pit > 0 && Math.abs(c.pos - me.pos) <= 4 && !lapped(c))
      .map(([i, c]) => ({ i, n: c.name, pos: c.pos, ahead: c.pos < me.pos, comp: c.vis, gap: r1(c.dl / 1000 + (c.pit === 1 ? base : base * 0.5) - me.dl / 1000) })),
  };
}

// ------------------------------------------------------------------ paliwo i ERS: cele do mety
function energy(st, me, model) {
  const s = st.sta;
  if (!s) return null;
  const out = { fuel: r2(s.fuel), burn: r2(model.burn), src: model.src };
  const race = isRaceType(st.session.type) && st.session.laps > 0 && me.lap > 0;
  let need = null;
  if (race) {
    const frac = st.session.len > 0 ? Math.min(1, Math.max(0, me.dist / st.session.len)) : 0;
    need = Math.max(0, st.session.laps - me.lap + 1 - frac);
    const margin = fuelMargin(s.fuelLaps, s.fuel, model.burn, need);
    out.need = r1(need); out.margin = r2(margin);
    // ile kg na okrążenie trzeba zaoszczędzić (ujemne: tyle można zużyć więcej)
    if (need >= 1) { out.save = r3((-margin * model.burn) / need); out.savePct = r1((out.save / model.burn) * 100); }
  } else out.lapsLeft = r1(s.fuel / model.burn);
  // ERS: bilans z ostatnich okrążeń (odzysk - zużycie) i prognoza baterii
  const pe = me.pe || {}, keys = Object.keys(pe).map(Number).sort((a, b) => a - b).slice(-3);
  const store = s.ers / 1e6, MAX = 4;
  const ers = { store: r2(store), pct: Math.round((store / MAX) * 100) };
  if (keys.length) {
    const lastL = pe[keys[keys.length - 1]];
    ers.lastD = r2(lastL.d / 1e6); ers.lastH = r2(lastL.h / 1e6);
    ers.net = r2(mean(keys.map((k) => (pe[k].h - pe[k].d) / 1e6)));
    if (ers.net < -0.05) ers.lapsToEmpty = r1(store / -ers.net);
    if (need != null) ers.atFinish = r2(Math.max(0, Math.min(MAX, store + ers.net * need)));
  }
  out.ers = ers;
  return out;
}

// ------------------------------------------------------------------ komplety opon (wg gry) i polecany na zjazd
function tyreSetsView(st, me) {
  const ts = st.tyreSets;
  if (!ts || !ts.sets.length) return null;
  const race = isRaceType(st.session.type) && st.session.laps > 0;
  const need = race ? Math.max(0, st.session.laps - (me.lap || 0)) : null;
  const sets = ts.sets.map((x) => ({ k: x.k, vis: x.vis, wear: x.wear, avail: !!x.avail, fitted: x.k === ts.fitted, life: x.life, usable: x.usable, delta: r3(x.delta / 1000), rec: x.rec }));
  // polecany komplet na zjazd: najszybszy, który dojedzie do mety; jeśli żaden nie wystarczy, ten z najdłuższym życiem
  let rec = null, covers = null;
  if (race && need > 0) {
    const free = sets.filter((x) => x.avail && !x.fitted);
    const full = free.filter((x) => x.life >= need).sort((a, b) => a.delta - b.delta || a.wear - b.wear);
    const pick = full[0] || free.sort((a, b) => b.life - a.life || a.delta - b.delta)[0];
    if (pick) { rec = pick.k; covers = pick.life >= need; }
  }
  return { sets, rec, covers, need };
}

// ------------------------------------------------------------------ planer postojów (szacunek, tylko wyścig)
// Porównuje dojechanie do mety bez postoju, z jednym i z dwoma postojami. Wszystko liczone względem obecnego tempa:
//   zostanie na torze przez m okrążeń kosztuje degradacja x (1 + 2 + … + m),
//   nowy komplet na n okrążeń kosztuje n x różnica tempa kompletu (wg gry) + degradacja x (0 + 1 + … + n−1),
//   postój kosztuje zmierzoną stratę w alei (zjazd na tym okrążeniu pod SC/VSC: stratę pomniejszoną).
// Degradacja mieszanek pochodzi z pomiaru w stawce, a gdy go jeszcze nie ma, z wartości domyślnych.
const DEG_DEFAULT = { 16: 0.1, 17: 0.06, 18: 0.04, 7: 0.05, 8: 0.05 };
let planMemo = { key: '', val: null };
function planner(st, me, P, deg, pit, tsets, wear, pace) {
  const total = st.session.laps, lap = me.lap;
  if (!total || !lap || !pit || !tsets || st.ended) return null;
  const L = total - lap; // pełne okrążenia po bieżącym
  if (L < 2) return null;
  const degOf = (vis) => { const d = deg.find((x) => x.vis === vis); return Math.max(0.01, d && d.slope > 0 ? d.slope : DEG_DEFAULT[vis] ?? 0.06); };
  const cur = P.stints[P.stints.length - 1];
  const degCur = Math.max(0.01, pace && pace.slope > 0 && pace.n >= 6 ? pace.slope : degOf(cur.vis));
  // identyczne komplety liczymy raz
  const seen = new Set(), sets = [];
  for (const x of tsets.sets) {
    if (!x.avail || x.fitted) continue;
    const id = `${x.vis}:${x.wear}:${x.life}:${x.delta}`;
    if (seen.has(id)) { sets.find((y) => y.id === id).n++; continue; }
    seen.add(id); sets.push({ id, n: 1, k: x.k, vis: x.vis, wear: x.wear, life: x.life || 99, d: x.delta || 0, deg: degOf(x.vis) });
  }
  const key = `${st.uid}:${lap}:${pit.base}:${pit.factor}:${r3(degCur)}:${wear ? wear.left : ''}:${sets.map((x) => x.id + x.n).join('|')}`;
  if (planMemo.key === key) return planMemo.val;
  const stay = (m) => (degCur * m * (m + 1)) / 2;
  const fresh = (x, n) => n * x.d + (x.deg * n * (n - 1)) / 2;
  const maxStay = wear && wear.left != null ? Math.max(0, Math.ceil(wear.left)) : L;
  const stop = (m) => (m === 0 ? pit.loss : pit.base);
  const tag = (x) => ({ k: x.k, vis: x.vis, wear: x.wear });
  const opts = [{ stops: 0, cost: stay(L), risk: maxStay < L }];
  let b1 = null, b2 = null;
  for (let m = 0; m < L && m <= maxStay; m++) {
    for (const a of sets) {
      const n = L - m;
      if (a.life >= n) { const c = stay(m) + stop(m) + fresh(a, n); if (!b1 || c < b1.cost) b1 = { stops: 1, cost: c, at: [lap + m], sets: [tag(a)] }; }
      for (let n1 = 1; n1 < n && n1 <= a.life; n1++) {
        const n2 = n - n1, head = stay(m) + stop(m) + fresh(a, n1) + pit.base;
        for (const b of sets) {
          if ((b === a && a.n < 2) || b.life < n2) continue;
          const c = head + fresh(b, n2);
          if (!b2 || c < b2.cost) b2 = { stops: 2, cost: c, at: [lap + m, lap + m + n1], sets: [tag(a), tag(b)] };
        }
      }
    }
  }
  if (b1) opts.push(b1);
  if (b2) opts.push(b2);
  const ok = opts.filter((o) => !o.risk), best = (ok.length ? ok : opts).reduce((x, y) => (y.cost < x.cost ? y : x));
  const val = {
    lap, left: L, degCur: r3(degCur), pit: pit.base, degSrc: deg.length ? 'pomiar' : 'domyślne',
    opts: opts.map((o) => ({ ...o, cost: undefined, d: r1(o.cost - best.cost), best: o === best })),
  };
  planMemo = { key, val };
  return val;
}

// analiza zakrętów: liczona tylko po dojściu nowego okrążenia (wynik w pamięci podręcznej).
// Definicje zakrętów toru (st.trackDefs) są wczytywane z pliku przez serwer; gdy ich brak, powstają z najlepszego
// okrążenia, a serwer zapisuje je (st.defsNew), żeby numeracja zakrętów była stała w kolejnych sesjach.
const cornerCache = new WeakMap();
function cornersOf(st) {
  if (!st.cornerLaps.length) return null;
  const last = st.cornerLaps[st.cornerLaps.length - 1];
  const key = `${st.cornerLaps.length}:${last.n}:${last.ms}:${st.trackDefs ? st.trackDefs.n : 0}`;
  const hit = cornerCache.get(st.cornerLaps);
  if (hit && hit.key === key) return hit.val;
  const res = analyzeCorners(st.cornerLaps, st.trackDefs);
  let val = null;
  if (res) {
    const { defs, ...rest } = res;
    val = rest;
    if (defs !== st.trackDefs) { st.trackDefs = defs; st.zones = defs.zones; st.defsNew = true; }
  }
  cornerCache.set(st.cornerLaps, { key: `${st.cornerLaps.length}:${last.n}:${last.ms}:${st.trackDefs ? st.trackDefs.n : 0}`, val });
  return val;
}

// ------------------------------------------------------------------ ładunek na żywo
export function analyze(st) {
  const model = fuelModel(st);
  const cars = activeCars(st);
  const per = new Map(), cap = isRaceType(st.session.type) ? st.session.laps : 0;
  const off = pitOffset(cars);
  for (const [i, c] of cars) per.set(i, prepare(c, model, cap, off));
  const me = st.cars[st.playerIdx];
  const out = { race: isRaceType(st.session.type), fuel: { burn: r2(model.burn), k: CFG.kFuel, src: model.src }, lap: me.lap, tot: isRaceType(st.session.type) ? st.session.laps : 0 };
  const P = per.get(st.playerIdx) || prepare(me, model, cap, off);
  if (!me.laps.length) return { ...out, empty: true, energy: energy(st, me, model), tsets: tyreSetsView(st, me), corners: cornersOf(st) };
  out.pace = tempo(me, P, model, cars, st, per);
  out.stints = P.stints.map((s) => ({
    k: s.k, vis: s.vis, from: s.from, to: s.to, open: s.open, laps: s.laps, n: s.clean.length,
    avg: r3(s.avg), slope: r3(s.slope), best: r3(s.best),
  }));
  out.wear = wearInfo(st, me, P);
  out.deg = fieldDeg(per);
  out.strat = cars.slice().sort((a, b) => a[1].pos - b[1].pos).map(([i, c]) => ({
    i, n: c.name, pos: c.pos, tm: c.team, pits: c.pits, comp: c.vis, age: c.age, pit: c.pit,
    s: per.get(i).stints.map((s) => [s.vis, s.from, s.to, s.open ? 1 : 0]),
  }));
  if (out.race) out.pit = pitBoard(st, me, cars, per, model);
  out.energy = energy(st, me, model);
  out.tsets = tyreSetsView(st, me);
  if (out.race) out.plan = planner(st, me, P, out.deg, out.pit, out.tsets, out.wear, out.pace);
  out.corners = cornersOf(st);
  return out;
}

// ------------------------------------------------------------------ podsumowanie (na żądanie)
const fmtLap = (s) => {
  if (!Number.isFinite(s)) return '-';
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}:${(s - m * 60).toFixed(3).padStart(6, '0')}` : s.toFixed(3);
};
const sg = (x, d = 2) => `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(d)}`;

// odchylenia od trendu stintu (tempo bez degradacji opon) -> miara powtarzalności
function residuals(P) {
  const res = [];
  for (const s of P.stints) {
    if (s.clean.length >= 4 && s.fit) for (const l of s.clean) res.push({ n: l.n, r: l.c - (s.fit.a + s.fit.b * l.age) });
    else if (s.clean.length >= 3) { const m = s.avg; for (const l of s.clean) res.push({ n: l.n, r: l.c - m }); }
  }
  return res;
}

export function summarize(st) {
  const model = fuelModel(st);
  const cars = activeCars(st);
  const per = new Map(), cap = isRaceType(st.session.type) ? st.session.laps : 0;
  const off = pitOffset(cars);
  for (const [i, c] of cars) per.set(i, prepare(c, model, cap, off));
  const pi = st.playerIdx, me = st.cars[pi];
  const P = per.get(pi) || prepare(me, model, cap, off);
  const race = isRaceType(st.session.type);

  const rows = cars.map(([i, c]) => {
    const R = per.get(i), res = residuals(R);
    const med = R.clean.length >= 3 ? median(R.clean.map((l) => l.c)) : NaN;
    return {
      i, n: c.name, pos: c.pos, me: i === pi, clean: R.clean.length, med, sigma: res.length >= 6 ? sd(res.map((x) => x.r)) : NaN,
      best: R.clean.length ? Math.min(...R.clean.map((l) => l.t)) : NaN, stints: R.stints.length,
    };
  });
  const ranked = rows.filter((r) => Number.isFinite(r.med)).sort((a, b) => a.med - b.med);
  const fastest = ranked.length ? ranked[0].med : NaN;
  const sigmaRanked = rows.filter((r) => Number.isFinite(r.sigma)).sort((a, b) => a.sigma - b.sigma);
  const myRow = rows.find((r) => r.me);
  const paceRank = ranked.findIndex((r) => r.me) + 1;
  const sigmaRank = sigmaRanked.findIndex((r) => r.me) + 1;

  // najlepszy stint = najniższa średnia po korekcie (min. 5 czystych okrążeń)
  const stintRows = P.stints.map((s) => ({
    k: s.k, vis: s.vis, from: s.from, to: s.to, open: s.open, laps: s.laps, n: s.clean.length,
    avg: s.avg, slope: s.slope, best: s.best,
  }));
  const eligible = stintRows.filter((s) => s.n >= 5);
  const bestStint = eligible.length ? eligible.reduce((a, b) => (b.avg < a.avg ? b : a)) : null;

  // pit stopy
  const obs = pitObservations(per, model, cars);
  const fieldLoss = obs.length ? median(obs.map((o) => o.loss)) : NaN;
  const myStops = obs.filter((o) => o.i === pi);

  // jazda w cudzym powietrzu: reszty od trendu na okrążeniach za autem (<=1.5 s) vs w czystym powietrzu (>=3 s)
  let dirty = null;
  if (race) {
    const pos = (n) => me.ph[n];
    const structural = me.laps.filter((l) => l.n > 1 && l.ok && !P.pitLaps.has(l.n) && !P.neutral(l.n));
    const sc = structural.map((l) => ({ n: l.n, c: l.t / 1000 + fuelAdd(model, l.n) }));
    const ref = median(sc.map((x) => x.c));
    const pts = sc.filter((x) => x.c <= ref * CFG.slowLap).map((x) => {
      const s = P.stints.find((q) => x.n >= q.from && x.n <= q.to) || P.stints[P.stints.length - 1];
      return { ...x, k: s.k, age: x.n - s.from };
    });
    const dirt = [], free = [];
    for (const s of P.stints) {
      const g = pts.filter((x) => x.k === s.k);
      if (g.length < 4) continue;
      const fit = theilSen(g.map((x) => x.age), g.map((x) => x.c));
      if (!fit) continue;
      for (const x of g) {
        const a = pos(x.n), b = pos(x.n + 1);
        if (!a || !b) continue;
        const r = x.c - (fit.a + fit.b * x.age);
        if (a.d1 > 0 && a.d1 <= 1500 && b.d1 > 0 && b.d1 <= 1500) dirt.push(r);
        else if ((a.pos === 1 && b.pos === 1) || (a.d1 >= 3000 && b.d1 >= 3000)) free.push(r);
      }
    }
    if (dirt.length >= 3 && free.length >= 3) dirty = { cost: r3(mean(dirt) - mean(free)), nDirty: dirt.length, nFree: free.length };
  }

  // wykres pozycji: pozycja na starcie każdego okrążenia (1 = start)
  let maxLap = 0;
  for (const [, c] of cars) maxLap = Math.max(maxLap, c.laps.length ? c.laps[c.laps.length - 1].n + 1 : 0);
  const total = race ? st.session.laps || 0 : 0;
  // po zakończeniu wyścigu dodajemy punkt "meta" (pozycja końcowa), żeby wykres nie urywał się na starcie ostatniego okrążenia
  if (total && (st.ended || maxLap > total)) maxLap = total + 1;
  maxLap = Math.min(maxLap, 101);
  const chart = cars.map(([i, c]) => {
    const pos = Array.from({ length: maxLap }, (_, k) => (c.ph[k + 1] ? c.ph[k + 1].pos : null));
    if (total && st.ended && maxLap === total + 1 && pos[total] == null && c.pos) pos[total] = c.pos;
    return { i, n: c.name, me: i === pi, pos };
  });

  const grid = me.grid || (me.ph[1] ? me.ph[1].pos : 0);

  // ---------------- raport: czasy okrążeń na tle stawki
  const cleanSet = new Set(P.clean.map((l) => l.n));
  const kindOf = (R, l) => (l.n === 1 ? 'start' : R.pitLaps.has(l.n) ? 'pit' : R.neutral(l.n) ? 'sc' : !l.ok ? 'inv' : 'race');
  const lapsMe = me.laps.map((l) => ({ n: l.n, t: r3(l.t / 1000), c: r3(l.t / 1000 + fuelAdd(model, l.n)), k: kindOf(P, l), cl: cleanSet.has(l.n) ? 1 : 0 }));
  const byLap = new Map();
  for (const [i] of cars) for (const l of per.get(i).clean) (byLap.get(l.n) || byLap.set(l.n, []).get(l.n)).push(l.c);
  const fieldMed = [...byLap].filter(([, a]) => a.length >= 3).map(([n, a]) => [n, r3(median(a))]).sort((a, b) => a[0] - b[0]);

  // ---------------- raport: historia wyścigu (strata do średniego tempa zwycięzcy, okrążenie po okrążeniu)
  let history = null;
  const cum = new Map();
  for (const [i, c] of cars) {
    const arr = []; let sum = 0;
    for (let k = 0; k < c.laps.length && c.laps[k].n === k + 1; k++) { sum += c.laps[k].t / 1000; arr.push(sum); }
    if (arr.length) cum.set(i, arr);
  }
  if (race && cum.size) {
    // odniesienie: zwycięzca (P1); gdy brak jego pełnej historii, auto z największą liczbą okrążeń
    const w = cars.find(([i, c]) => c.pos === 1 && cum.has(i));
    const lead = w ? [w[0], cum.get(w[0])] : [...cum].sort((a, b) => b[1].length - a[1].length || a[1][a[1].length - 1] - b[1][b[1].length - 1])[0];
    const ref = lead[1], L = ref.length;
    const show = new Set(cars.filter(([, c]) => c.pos > 0 && c.pos <= 10).map(([i]) => i)); show.add(pi);
    history = {
      lead: lead[0], laps: L, refName: st.cars[lead[0]].name,
      series: [...cum].filter(([i]) => show.has(i)).map(([i, arr]) => ({ i, n: st.cars[i].name, pos: st.cars[i].pos, me: i === pi, g: arr.slice(0, L).map((x, k) => r2(x - ref[k])) })),
    };
  }

  // ---------------- raport: skąd różnica czasu do rywali (start / pit stopy / neutralizacje / tempo na torze)
  const decompose = (j) => {
    const r = st.cars[j], R = per.get(j);
    if (!r || !R) return null;
    const mine = new Map(me.laps.map((l) => [l.n, l])), theirs = new Map(r.laps.map((l) => [l.n, l]));
    const n = Math.min(me.laps.length, r.laps.length);
    const parts = { start: 0, pit: 0, sc: 0, race: 0 }; let raceLaps = 0;
    for (let Lp = 1; Lp <= n; Lp++) {
      const a = mine.get(Lp), b = theirs.get(Lp);
      if (!a || !b) return null;
      const k = Lp === 1 ? 'start' : (P.pitLaps.has(Lp) || R.pitLaps.has(Lp)) ? 'pit' : (P.neutral(Lp) || R.neutral(Lp)) ? 'sc' : 'race';
      parts[k] += (a.t - b.t) / 1000; if (k === 'race') raceLaps++;
    }
    if (!n) return null;
    const total = parts.start + parts.pit + parts.sc + parts.race;
    return { i: j, n: r.name, pos: r.pos, laps: n, total: r2(total), start: r2(parts.start), pit: r2(parts.pit), sc: r2(parts.sc), race: r2(parts.race), perLap: raceLaps ? r3(parts.race / raceLaps) : null };
  };
  const byPos = (p) => cars.find(([, c]) => c.pos === p);
  const rivals = [];
  if (race && me.pos) {
    const w = byPos(1), a = byPos(me.pos - 1), b = byPos(me.pos + 1);
    if (w && w[0] !== pi && (!a || a[0] !== w[0])) rivals.push({ role: 'winner', ...decompose(w[0]) });
    if (a) rivals.push({ role: 'ahead', ...decompose(a[0]) });
    if (b) rivals.push({ role: 'behind', ...decompose(b[0]) });
  }
  const rivalsOk = rivals.filter((x) => x.laps);

  // ---------------- raport: sektory i idealne okrążenie
  const bestSec = (c) => {
    const o = [Infinity, Infinity, Infinity];
    for (const l of c.laps) if (l.ok) [l.s1, l.s2, l.s3].forEach((v, k) => { if (v > 0 && v < o[k]) o[k] = v; });
    return o.map((v) => (Number.isFinite(v) ? v / 1000 : NaN));
  };
  const allSec = cars.map(([i, c]) => [i, bestSec(c)]);
  const mySec = bestSec(me);
  const sectors = [0, 1, 2].map((k) => {
    const valid = allSec.filter(([, b]) => Number.isFinite(b[k])).sort((x, y) => x[1][k] - y[1][k]);
    const top = valid[0];
    return {
      me: r3(mySec[k]), best: top ? r3(top[1][k]) : null, who: top ? st.cars[top[0]].name : null,
      gap: top && Number.isFinite(mySec[k]) ? r3(mySec[k] - top[1][k]) : null,
      rank: Number.isFinite(mySec[k]) ? valid.filter(([, b]) => b[k] < mySec[k]).length + 1 : null, of: valid.length,
    };
  });
  const okLaps = me.laps.filter((l) => l.ok && l.n > 1);
  const myBestLap = okLaps.length ? Math.min(...okLaps.map((l) => l.t)) / 1000 : NaN;
  const ultimate = mySec.every(Number.isFinite) ? mySec[0] + mySec[1] + mySec[2] : NaN;
  const fieldBest = cars.map(([i, c]) => [i, Math.min(...c.laps.filter((l) => l.ok).map((l) => l.t), Infinity) / 1000]).filter(([, t]) => Number.isFinite(t)).sort((a, b) => a[1] - b[1]);
  const fastestLap = fieldBest.length ? { n: st.cars[fieldBest[0][0]].name, t: r3(fieldBest[0][1]), me: fieldBest[0][0] === pi } : null;
  const bestLapRank = Number.isFinite(myBestLap) ? fieldBest.filter(([, t]) => t < myBestLap - 1e-6).length + 1 : null;

  // ---------------- raport: przegląd pit stopów (pozycja przed / po wyjeździe / 5 okr. później)
  const pitReview = P.stints.filter((s) => !s.open).map((s) => {
    const e = s.to, next = P.stints.find((x) => x.k === s.k + 1), o = myStops.find((x) => x.lap === e);
    const at = (n) => (me.ph[n] ? me.ph[n].pos : null);
    return { lap: e, from: s.vis, to: next ? next.vis : 0, loss: o ? r1(o.loss) : null, before: at(e), after: at(e + 2), later: at(e + 6), sc: P.neutral(e) || P.neutral(e + 1) };
  });

  const insights = [];
  const say = (t, tone = 'n') => insights.push({ t, tone });
  const complete = sessionComplete(st);
  if (race && me.pos) {
    const d = grid ? grid - me.pos : 0;
    const head = complete ? 'Meta' : `Po ${me.laps.length} z ${st.session.laps || '?'} okr.:`;
    say(`${head} P${me.pos}${grid ? ` ze startu P${grid} (${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)} ${Math.abs(d) === 1 ? 'miejsce' : 'miejsc'})` : ''}; wyprzedzenia: ${st.ovt.made} wykonane, ${st.ovt.lost} stracone.`, d > 0 ? 'g' : d < 0 ? 'b' : 'n');
  }
  if (paceRank) say(`Tempo wyścigowe ${paceRank}. w stawce na ${ranked.length}${paceRank === 1 ? ' (najszybszy)' : `, ${sg(myRow.med - fastest)} s/okr. do najszybszego`} (mediana czystych okrążeń po korekcie na paliwo).`, paceRank <= 3 ? 'g' : paceRank > ranked.length / 2 ? 'b' : 'n');
  const ah = rivalsOk.find((r) => r.role === 'ahead');
  if (ah) {
    const comp = [['tempo na torze', ah.race], ['pit stopy', ah.pit], ['start', ah.start], ['neutralizacje', ah.sc]].sort((x, y) => y[1] - x[1]);
    const perLap = ah.perLap != null ? `${sg(ah.perLap, 2)} s/okr.` : '';
    if (ah.total > 0) say(`Do ${ah.n} (P${ah.pos}) zabrakło ${ah.total.toFixed(1)} s. Najwięcej kosztowało: ${comp[0][0]} (${sg(comp[0][1], 1)} s${comp[0][0] === 'tempo na torze' && perLap ? `, czyli ${perLap}` : ''})${comp[0][0] !== 'tempo na torze' && perLap ? `; samo tempo na torze: ${perLap}` : '.'}`, 'b');
  }
  if (Number.isFinite(ultimate) && Number.isFinite(myBestLap)) {
    const worst = sectors.map((x, k) => [k, x.gap]).filter(([, g]) => g != null).sort((x, y) => y[1] - x[1])[0];
    say(`Idealne okrążenie z twoich najlepszych sektorów: ${fmtLap(ultimate)}, czyli ${(myBestLap - ultimate).toFixed(3)} s szybciej niż twoje najlepsze.${worst && worst[1] > 0.05 ? ` Najwięcej do stawki tracisz w S${worst[0] + 1} (${sg(worst[1], 3)} s, ${sectors[worst[0]].rank}. miejsce).` : ''}`, 'n');
  }
  if (bestStint) say(`Najlepszy stint: okr. ${bestStint.from}–${bestStint.to}, średnio ${fmtLap(bestStint.avg)}${Number.isFinite(bestStint.slope) ? `, degradacja ${sg(bestStint.slope, 3)} s/okr` : ''}.`, 'g');
  if (sigmaRank) say(`Powtarzalność: σ ${myRow.sigma.toFixed(3)} s po odjęciu degradacji, ${sigmaRank}. w stawce na ${sigmaRanked.length}.`, sigmaRank <= sigmaRanked.length / 3 ? 'g' : sigmaRank > (2 * sigmaRanked.length) / 3 ? 'b' : 'n');
  for (const s of myStops) say(`Pit stop na okr. ${s.lap}: strata ${s.loss.toFixed(1)} s${Number.isFinite(fieldLoss) ? ` (mediana stawki ${fieldLoss.toFixed(1)} s)` : ''}.`, Number.isFinite(fieldLoss) && s.loss > fieldLoss + 1 ? 'b' : Number.isFinite(fieldLoss) && s.loss < fieldLoss - 0.5 ? 'g' : 'n');
  if (dirty && dirty.cost > 0.05) say(`W cudzym powietrzu (do 1,5 s za autem) tracisz średnio ${dirty.cost.toFixed(2)} s/okr. (${dirty.nDirty} okr.) względem jazdy w czystym powietrzu.`, 'b');

  const clean = (x) => (Number.isFinite(x) ? r3(x) : null);
  return {
    meta: {
      uid: st.uid, track: st.session.track, type: st.session.type, laps: st.session.laps, lapsDone: me.laps.length,
      player: { i: pi, n: me.name }, at: new Date().toISOString(), race, complete, fuel: { burn: r2(model.burn), k: CFG.kFuel, src: model.src },
    },
    result: { grid, pos: me.pos, ovt: { ...st.ovt }, best: myRow ? clean(myRow.best) : null },
    pace: ranked.map((r) => ({ i: r.i, n: r.n, pos: r.pos, me: r.me, med: r3(r.med), d: r3(r.med - fastest), sigma: clean(r.sigma), best: clean(r.best), n_clean: r.clean, stints: r.stints })),
    sigmaRank, paceRank,
    stints: stintRows.map((s) => ({ ...s, avg: clean(s.avg), slope: clean(s.slope), best: clean(s.best) })),
    bestStint: bestStint ? bestStint.k : null,
    pits: { field: Number.isFinite(fieldLoss) ? r1(fieldLoss) : null, mine: myStops.map((s) => ({ lap: s.lap, loss: r1(s.loss) })), nField: obs.length },
    dirty, deg: fieldDeg(per), chart: { laps: maxLap, series: chart }, insights,
    v: 2,
    lapsMe, fieldMed, history, rivals: rivalsOk, pitReview,
    sectors, ultimate: clean(ultimate), bestLap: clean(myBestLap), bestLapRank, fastestLap,
    neutral: lapsMe.filter((l) => l.k === 'sc').map((l) => l.n),
    corners: cornersOf(st),
  };
}
