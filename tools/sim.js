// Symulator gry: generuje binarne pakiety UDP w układzie F1 25 (format 2025).
// Używany do trybu --demo, do testów i do sprawdzenia całego łańcucha bez uruchamiania gry.
//
//   node tools/sim.js [host] [port] [--rate 30]

import dgram from 'node:dgram';
import { fileURLToPath } from 'node:url';

const H = 29, N = 22;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

const NAMES = ['VERSTAPPEN', 'NORRIS', 'LECLERC', 'PIASTRI', 'RUSSELL', 'HAMILTON', 'SAINZ', 'ALONSO', 'ALBON', 'GASLY',
  'OCON', 'TSUNODA', 'HULKENBERG', 'STROLL', 'BORTOLETO', 'ANTONELLI', 'LAWSON', 'BEARMAN', 'HADJAR', 'COLAPINTO'];
const TEAMS = [2, 8, 1, 8, 0, 1, 3, 4, 3, 5, 7, 6, 9, 4, 9, 0, 6, 7, 6, 5];

// Model "świata" symulatora (prawda odniesienia dla testów analizy):
const WORLD = {
  fuelK: 0.03, burn: 1.65,                    // s/kg, kg/okr.
  deg: { 16: 0.11, 17: 0.06, 18: 0.04 },      // s/okr. na mieszankę (S, M, H)
  cliff: { 16: [14, 0.12] },                  // miękkie: po 14 okr. dodatkowo +0.12 s za każde kolejne
  off: { 16: -0.6, 17: 0, 18: 0.5 },          // przewaga/strata mieszanki na świeżych oponach
  life: { 16: 11, 17: 17, 18: 23 },           // planowana długość stintu
  next: { 16: 18, 17: 18, 18: 17 },           // mieszanka po zjeździe
  wear: { 16: 3.2, 17: 2.0, 18: 1.4 },        // %/okr. (najgorsze koło x1.25)
  pitLoss: 22,                                // s straty w alei (połowa na wjeździe, połowa na wyjeździe)
  noise: 0.12,                                // s odchylenia standardowego
};
export { WORLD };

// Tor testowy o znanej liczbie zakrętów (11): nawrót, szykana, szybkie zagięcie, esy, szybki prawy.
export const TEST_LAYOUT = {
  corners: 11,
  segs: [700, [90, 50], 250, [-45, 90], [45, 90], 600, [25, 600], 400, [120, 110], 350, [40, 200], [-40, 200], [40, 200], 500, [-30, 400], 300, [60, 70], 450, [55, 130]],
};

function makeRng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Tor z odcinków: liczba = prosta (m), [kąt°, promień m] = łuk (kąt dodatni = w lewo). Suma kątów musi dać 360°.
// Błąd domknięcia pętli rozkładamy liniowo. Służy do testów wykrywania zakrętów (znana liczba zakrętów).
function layoutPoints(layout, M) {
  const raw = [[0, 0]]; let x = 0, y = 0, h = 0;
  for (const seg of layout) {
    const len = Array.isArray(seg) ? Math.abs(seg[0]) * Math.PI / 180 * seg[1] : seg;
    const dh = Array.isArray(seg) ? (seg[0] * Math.PI / 180) / len : 0;
    for (let s = 0; s < len; s += 1) { h += dh; x += Math.cos(h); y += Math.sin(h); raw.push([x, y]); }
  }
  const N = raw.length - 1, [ex, ey] = raw[N];
  const fixed = raw.slice(0, N).map(([px, py], i) => [px - (ex * i) / N, py - (ey * i) / N]);
  return Array.from({ length: M }, (_, k) => fixed[Math.floor((k * N) / M)]);
}

function buildTrack(lengthM = 5300, layout = null) {
  const M = 4000;
  let pts = [];
  if (layout) pts = layoutPoints(layout, M);
  else for (let k = 0; k < M; k++) {
    const t = (2 * Math.PI * k) / M;
    const R = 1 + 0.26 * Math.sin(3 * t + 0.4) + 0.1 * Math.cos(5 * t + 1.1) + 0.07 * Math.sin(7 * t) + 0.055 * Math.sin(11 * t + 2.1) + 0.04 * Math.cos(15 * t + 0.7);
    pts.push([R * Math.cos(t), R * Math.sin(t) * 0.62]);
  }
  let len0 = 0;
  for (let k = 0; k < M; k++) { const a = pts[k], b = pts[(k + 1) % M]; len0 += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  const sc = layout ? 1 : lengthM / len0;
  const P = pts.map(([x, y]) => [x * sc, y * sc]);
  const ds = new Float64Array(M), cum = new Float64Array(M + 1);
  for (let k = 0; k < M; k++) { const a = P[k], b = P[(k + 1) % M]; ds[k] = Math.hypot(b[0] - a[0], b[1] - a[1]); cum[k + 1] = cum[k] + ds[k]; }
  const th = new Float64Array(M);
  for (let k = 0; k < M; k++) { const a = P[(k + M - 1) % M], b = P[(k + 1) % M]; th[k] = Math.atan2(b[1] - a[1], b[0] - a[0]); }
  const kap = new Float64Array(M);
  for (let k = 0; k < M; k++) {
    let d = th[(k + 1) % M] - th[(k + M - 1) % M];
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    kap[k] = d / (ds[k] + ds[(k + M - 1) % M]);
  }
  const ks = new Float64Array(M), W = 12;
  for (let k = 0; k < M; k++) { let a = 0; for (let j = -W; j <= W; j++) a += kap[(k + j + M) % M]; ks[k] = a / (2 * W + 1); }
  // profil prędkości
  const vLim = new Float64Array(M);
  for (let k = 0; k < M; k++) vLim[k] = clamp(Math.sqrt(34 / Math.max(Math.abs(ks[k]), 1e-5)), 24, 92);
  const v = Float64Array.from(vLim);
  for (let pass = 0; pass < 3; pass++) {
    for (let k = 0; k < M; k++) { const j = (k + 1) % M; const acc = Math.max(2, 11 - 0.09 * v[k]); v[j] = Math.min(v[j], Math.sqrt(v[k] * v[k] + 2 * acc * ds[k])); }
    for (let k = M - 1; k >= 0; k--) { const j = (k + 1) % M; v[k] = Math.min(v[k], Math.sqrt(v[j] * v[j] + 2 * 48 * ds[k])); }
  }
  const T = new Float64Array(M + 1);
  for (let k = 0; k < M; k++) T[k + 1] = T[k] + ds[k] / ((v[k] + v[(k + 1) % M]) / 2);
  return { M, P, ds, cum, ks, v, T, len: cum[M], total: T[M], accel: (k) => (v[(k + 1) % M] ** 2 - v[k] ** 2) / (2 * ds[k]) };
}

function idxAtTime(trk, u) {
  let lo = 0, hi = trk.M;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (trk.T[mid] <= u) lo = mid; else hi = mid; }
  return lo;
}

export function createSim(opts = {}) {
  const playerIdx = opts.playerIdx ?? 3;
  const nCars = opts.cars ?? 20;
  const rate = opts.rate ?? 30;
  const trk = buildTrack(opts.length ?? 5300, opts.layout || null);
  const rnd = makeRng(opts.seed ?? 7);
  const dt = 1 / rate;
  const uid = 0x1234567890abcdefn;

  const raceLaps = opts.laps ?? 5;
  const speed = opts.speed ?? 1;
  const scWin = opts.sc ?? null;               // [od okr. lidera, do okr. lidera]
  const rainIn = opts.rainIn ?? null;          // prognoza: deszcz za tyle minut od startu sesji
  const cornerNoise = !!opts.cornerNoise;      // gracz popełnia różne błędy w zakrętach na kolejnych okrążeniach
  // wierzchołki zakrętów toru symulatora (minima prędkości) do modelu błędów kierowcy
  const apexes = [];
  {
    const Wn = 60, M = trk.M;
    for (let k = 0; k < M; k++) {
      const vk = trk.v[k]; let isMin = true;
      for (let j = -Wn; j <= Wn && isMin; j++) if (trk.v[(k + j + M) % M] < vk) isMin = false;
      if (!isMin) continue;
      let peak = 0; for (let j = 1; j <= 300; j++) peak = Math.max(peak, trk.v[(k - j + M) % M]);
      if (peak - vk >= 5 && (!apexes.length || k - apexes[apexes.length - 1] > Wn)) apexes.push(k);
    }
  }
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.7;
  const cars = [];
  for (let i = 0; i < nCars; i++) {
    const grid = i; // pozycje startowe 0..n-1
    const vis = [16, 17, 18][i % 3];
    cars.push({
      i, tau: (nCars - grid) * 0.45, pace: 1, grid: grid + 1,
      lap: 1, lapStartT: 0, vis, last: 0,
      off: i === playerIdx ? 0.55 : ((i * 7) % nCars) * 0.09 - 0.3,   // przewaga tempa (s), rozłożona po stawce
      stintStart: 1, age: 0, pits: 0, nextStop: WORLD.life[vis] + ((i * 3) % 5), inLap: 0, outLap: 0, loss: 0,
      hist: [], stints: [{ end: 255, act: vis, vis }], target: 0, finished: false, finIdx: 0, pitPhase: 0,
    });
  }
  const pc = cars[playerIdx];
  const S = {
    t: 0, frame: 0, trk, rate, dt, playerIdx, nCars, cars, uid, laps: raceLaps, type: opts.type ?? 15, sc: 0, finishedN: 0, speed,
    hist: pc.hist, bestMs: 0, warns: 0, warnLap: 0, apexes, noise: null, noiseHist: {}, ers: 2.4e6, ersH: 0, ersD: 0, brT: [350, 350, 350, 350], tsT: [88, 88, 88, 88],
    gLast: { lat: 0, lon: 0 }, events: [], truth: null, lapStartTime: 0,
  };

  function carState(c) {
    const k = idxAtTime(trk, c.tau % trk.total);
    const f = ((c.tau % trk.total) - trk.T[k]) / Math.max(1e-6, trk.T[k + 1] - trk.T[k]);
    const a = trk.P[k], b = trk.P[(k + 1) % trk.M];
    return { k, x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, s: trk.cum[k] + trk.ds[k] * f, v: trk.v[k] };
  }

  // czas docelowy okrążenia = baza toru + tempo auta + mieszanka + degradacja - paliwo + szum (+ aleja, + SC)
  function planLap(c) {
    const L = c.lap, age = L - c.stintStart;
    let T = trk.total + c.off + WORLD.off[c.vis] - WORLD.fuelK * WORLD.burn * (L - 1);
    T += WORLD.deg[c.vis] * age;
    const cl = WORLD.cliff[c.vis];
    if (cl && age > cl[0]) T += cl[1] * (age - cl[0]);
    T += gauss() * WORLD.noise * (c.i === playerIdx ? 1.2 : 1);
    if (L === 1) T += 12; // start z miejsca i ścisk w pierwszych zakrętach
    if (L === c.nextStop) { c.inLap = L; c.loss = WORLD.pitLoss * (S.sc ? 0.5 : 1); }
    if (c.inLap === L) T += c.loss / 2;
    if (c.outLap === L) T += c.loss / 2;
    c.target = T; c.pace = trk.total / T;
  }
  for (const c of cars) { if (c.nextStop > raceLaps - 3) c.nextStop = 1e9; planLap(c); }

  // błędy gracza w zakrętach: na każdym okrążeniu inna prędkość w zakręcie (eps) i punkt hamowania (shift)
  function newNoise(L) {
    S.noise = { eps: apexes.map(() => (rnd() - 0.7) * 0.08), shift: apexes.map(() => Math.round((rnd() - 0.5) * 16)) };
    S.noiseHist[L] = S.noise;
  }
  const cdist = (a, b) => { const d = Math.abs(a - b) % trk.M; return Math.min(d, trk.M - d); };
  function noiseF(k) {
    if (!cornerNoise || !S.noise) return 1;
    let f = 1;
    apexes.forEach((a, c) => { const d = cdist(k, a); if (d < 150) f += S.noise.eps[c] * Math.exp(-((d / 45) ** 2)); });
    return f;
  }
  function shiftedIdx(k) {
    if (!cornerNoise || !S.noise) return k;
    let best = -1, bd = 151;
    apexes.forEach((a, c) => { const d = cdist(k, a); if (d < bd) { bd = d; best = c; } });
    return best < 0 ? k : (k + S.noise.shift[best] + trk.M) % trk.M;
  }
  if (cornerNoise) newNoise(1);

  function step() {
    const dtE = dt * speed;
    S.t += dtE; S.frame++;
    const done = [];
    const leaderLap = Math.max(...cars.map((c) => c.lap));
    const wasSc = S.sc;
    S.sc = scWin && leaderLap >= scWin[0] && leaderLap <= scWin[1] ? 1 : 0;
    if (wasSc && !S.sc) for (const c of cars) c.pace = trk.total / c.target; // koniec SC: wracamy do tempa wyścigowego
    if (S.sc) {
      // samochód bezpieczeństwa: wszyscy jadą ok. 40% wolniej, auta z tyłu dojeżdżają do poprzedników (stawka się zbija)
      const scPace = 1 / 1.4, ord = cars.filter((c) => !c.finished).sort((a, b) => b.tau - a.tau);
      ord.forEach((c, k) => {
        let f = 1;
        if (k > 0) { const gapS = (ord[k - 1].tau - c.tau) / scPace; f = gapS < 0.9 ? 0.97 : 1 + Math.min(0.3, (gapS - 0.9) / 25); }
        if (c.inLap === c.lap || c.outLap === c.lap) f *= 0.96; // wjazd do alei pod SC kosztuje mniej niż normalnie
        c.pace = scPace * f;
      });
    }
    for (const c of cars) {
      if (c.finished) continue;
      const tau0 = c.tau;
      c.tau += dtE * c.pace * (c === pc && cornerNoise ? noiseF(idxAtTime(trk, c.tau % trk.total)) : 1);
      const lapNow = Math.floor(c.tau / trk.total) + 1;
      if (lapNow > c.lap) {
        const L = c.lap;
        // dokładny moment przecięcia linii (interpolacja w kroku); okr. 1 liczone od startu wyścigu, jak w grze
        const tc = S.t - dtE * (c.tau - L * trk.total) / Math.max(1e-9, c.tau - tau0);
        c.last = Math.round((tc - c.lapStartT) * 1000);
        c.lapStartT = tc;
        const T = c.last, s1 = Math.round(T * (0.31 + (rnd() - 0.5) * 0.01)), s2 = Math.round(T * (0.36 + (rnd() - 0.5) * 0.01));
        c.hist.push({ t: T, s1, s2, s3: T - s1 - s2, ok: L % 7 !== 0 || c.i !== playerIdx });
        if (c.inLap === L) { // zjazd: koniec stintu, nowa mieszanka
          c.stints[c.stints.length - 1].end = L;
          c.vis = WORLD.next[c.vis]; c.stints.push({ end: 255, act: c.vis, vis: c.vis });
          c.stintStart = L + 1; c.age = 0; c.pits++; c.outLap = L + 1; c.inLap = 0;
          const nx = L + 1 + WORLD.life[c.vis] + ((c.i * 3) % 5);
          c.nextStop = nx <= S.laps - 3 ? nx : 1e9;
        } else c.age++;
        c.lap = lapNow;
        if (L >= S.laps) { // meta: auto staje na linii
          c.finished = true; c.finIdx = ++S.finishedN; c.tau = S.laps * trk.total;
          if (S.finishedN === 1) S.events.push({ code: 'CHQF' });
          if (S.finishedN === nCars) S.events.push({ code: 'SEND' });
        } else planLap(c);
        if (c === pc && cornerNoise) newNoise(c.lap);
        done.push(c);
      }
      c.pitPhase = (c.inLap === c.lap && ((c.tau % trk.total) / trk.total) > 0.85) || (c.outLap === c.lap && ((c.tau % trk.total) / trk.total) < 0.15) ? 1 : 0;
    }
    const ps = carState(pc);
    // ostrzeżenie za limity toru na okrążeniach oznaczonych jako nieważne
    if (pc.lap % 7 === 0 && S.warnLap !== pc.lap && ps.s > trk.len * 0.5) { S.warns++; S.warnLap = pc.lap; }
    const acc = trk.accel(shiftedIdx(ps.k)), kap = trk.ks[ps.k], v = ps.v * noiseF(ps.k);
    let thr, brk;
    if (acc <= -2) { thr = 0; brk = clamp(-acc / 48 + 0.1, 0, 1); }
    else if (acc >= 0.5) { thr = clamp(0.5 + acc / 8, 0.5, 1); brk = 0; }
    else { thr = 0.35; brk = 0; }
    const kmh = v * 3.6;
    const gearTh = [0, 70, 105, 140, 180, 220, 265, 300];
    let gear = 1; for (let g = 0; g < gearTh.length; g++) if (kmh >= gearTh[g]) gear = g + 1;
    const lo = gearTh[gear - 1], hi = gear < 8 ? gearTh[gear] : 345;
    const rpm = Math.round(8200 + clamp((kmh - lo) / (hi - lo), 0, 1) * 4300);
    const revP = Math.round(clamp((rpm - 10500) / 1500, 0, 1) * 100);
    const gLat = clamp((v * v * kap) / 9.81, -5, 5);
    const gLon = clamp(acc / 9.81, -5, 3);
    for (let w = 0; w < 4; w++) {
      const left = (w === 0 || w === 2), front = w >= 2;
      const load = clamp((left ? gLat : -gLat) / 4, 0, 1) * 18 + (front ? 6 : 3) * brk * 4;
      const tgt = 88 + load + Math.min(14, (pc.lap - 1) * 1.2);
      S.tsT[w] += (tgt - S.tsT[w]) * 0.05;
    }
    for (let w = 0; w < 4; w++) S.brT[w] += ((front(w) ? 320 : 260) + brk * (front(w) ? 700 : 450) - S.brT[w]) * 0.06;
    function front(w) { return w >= 2; }
    // ERS jak w przepisach: MGU-K do 120 kW, maks. 4 MJ wydane na okrążenie; MGU-H ładuje przy pełnym gazie
    const dg = dt * speed; // czas gry na klatkę (tryb DEMO bywa przyspieszony)
    const harvest = brk * 1.2e5 * dg + (thr > 0.95 ? 3.6e4 * dg : 0);
    const deploy = (thr > 0.9 && kmh > 120 && S.ersD < 3.8e6 && S.ers > 2e5) ? 1.2e5 * dg : 0;
    S.ers = clamp(S.ers + harvest - deploy, 0, 4e6); S.ersH += harvest; S.ersD += deploy;
    if (done.includes(pc)) { S.ersH = 0; S.ersD = 0; }
    const dist = pc.tau / trk.total * trk.len;
    const lapFrac = ps.s / trk.len;
    const wearBase = (pc.lap - pc.stintStart + lapFrac) * WORLD.wear[pc.vis];
    const lapTimeNow = (S.t - pc.lapStartT) * 1000;
    const sector = ps.s < trk.len * 0.31 ? 0 : (ps.s < trk.len * 0.67 ? 1 : 2);

    if (done.includes(pc)) {
      const last = pc.hist[pc.hist.length - 1];
      if (last.ok && (!S.bestMs || last.t < S.bestMs)) { S.bestMs = last.t; S.events.push({ code: 'FTLP', a: playerIdx, v: last.t / 1000 }); }
    }
    S.truth = { spd: Math.round(kmh), gear, rpm, thr, brk, revP, lap: pc.lap, ps, sector, lapTimeNow, wearBase };
    S.cur = { ps, thr, brk, kmh, gear, rpm, revP, gLat, gLon, kap, acc, dist, lapFrac, wearBase, lapTimeNow, sector, harvest };
    return done;
  }

  // ---- budowa pakietów
  function header(id, size) {
    const b = Buffer.alloc(size);
    b.writeUInt16LE(2025, 0); b[2] = 25; b[3] = 1; b[4] = 0; b[5] = 1; b[6] = id;
    b.writeBigUInt64LE(uid, 7); b.writeFloatLE(S.t, 15); b.writeUInt32LE(S.frame, 19); b.writeUInt32LE(S.frame, 23);
    b[27] = playerIdx; b[28] = 255;
    return b;
  }

  function order() {
    const arr = cars.map((c) => ({ c, d: c.finished ? 1e9 - c.finIdx : c.tau })).sort((a, b) => b.d - a.d);
    const pos = new Map(); arr.forEach((e, n) => pos.set(e.c.i, n + 1));
    return { arr, pos };
  }

  function motion() {
    const b = header(0, H + N * 60);
    for (const c of cars) {
      const st = carState(c), o = H + c.i * 60;
      b.writeFloatLE(st.x, o); b.writeFloatLE(0, o + 4); b.writeFloatLE(st.z, o + 8);
      if (c.i === playerIdx) { b.writeFloatLE(S.cur.gLat, o + 36); b.writeFloatLE(S.cur.gLon, o + 40); b.writeFloatLE(1.0, o + 44); }
    }
    return b;
  }

  function lap() {
    const b = header(2, H + N * 57 + 2);
    const { arr, pos } = order();
    for (const c of cars) {
      const o = H + c.i * 57, st = carState(c);
      const cur = Math.round((S.t - c.lapStartT) * 1000);
      b.writeUInt32LE(c.last, o); b.writeUInt32LE(cur, o + 4);
      const p = pos.get(c.i), ahead = arr[p - 2], lead = arr[0];
      const tauOf = (e) => (e.c.finished ? S.laps * trk.total : e.c.tau);
      const dFront = ahead && !c.finished ? Math.max(0, Math.round((tauOf(ahead) - c.tau) / c.pace * 1000)) : 0;
      const dLead = c.finished ? 0 : Math.max(0, Math.round((tauOf(lead) - c.tau) / c.pace * 1000));
      const sec = st.s < trk.len * 0.31 ? 0 : (st.s < trk.len * 0.67 ? 1 : 2);
      if (sec >= 1) b.writeUInt16LE(Math.round(c.last * 0.31) % 60000, o + 8);
      if (sec >= 2) b.writeUInt16LE(Math.round(c.last * 0.36) % 60000, o + 11);
      b.writeUInt16LE(Math.min(dFront, 59999), o + 14); b[o + 16] = Math.floor(dFront / 60000);
      b.writeUInt16LE(Math.min(dLead % 60000, 59999), o + 17); b[o + 19] = Math.floor(dLead / 60000);
      b.writeFloatLE(st.s, o + 20); b.writeFloatLE(c.tau / trk.total * trk.len, o + 24); b.writeFloatLE(0, o + 28);
      b[o + 32] = p; b[o + 33] = Math.min(c.lap, S.laps); b[o + 34] = c.pitPhase; b[o + 35] = c.pits; b[o + 36] = sec;
      b[o + 37] = (c.i === playerIdx && c.lap % 7 === 0 && st.s > trk.len * 0.5) ? 1 : 0;
      b[o + 38] = c.i === playerIdx && c.lap > 2 ? 5 : 0; b[o + 43] = c.grid; b[o + 45] = c.finished ? 3 : 2;
      if (c.i === playerIdx) { b[o + 39] = S.warns; b[o + 40] = S.warns; }
    }
    return b;
  }

  function telemetry() {
    const b = header(6, H + N * 60 + 3);
    const o = H + playerIdx * 60, k = S.cur;
    b.writeUInt16LE(Math.round(k.kmh), o); b.writeFloatLE(k.thr, o + 2);
    b.writeFloatLE(clamp(k.kap * 60, -1, 1), o + 6); b.writeFloatLE(k.brk, o + 10);
    b[o + 14] = 0; b.writeInt8(k.gear, o + 15); b.writeUInt16LE(k.rpm, o + 16);
    b[o + 18] = (k.kmh > 285 && k.thr > 0.9) ? 1 : 0; b[o + 19] = k.revP;
    b.writeUInt16LE(Math.round(Math.round(k.revP / 100 * 15) ? (1 << Math.round(k.revP / 100 * 15)) - 1 : 0), o + 20);
    for (let w = 0; w < 4; w++) {
      b.writeUInt16LE(Math.round(S.brT[w]), o + 22 + w * 2);
      b[o + 30 + w] = Math.round(S.tsT[w]); b[o + 34 + w] = Math.round(S.tsT[w] + 8);
      b.writeFloatLE(22.2 + (S.tsT[w] - 88) * 0.04, o + 40 + w * 4);
    }
    b.writeUInt16LE(104, o + 38);
    return b;
  }

  function status() {
    const b = header(7, H + N * 55);
    for (const c of cars) {
      const o = H + c.i * 55;
      b[o + 26] = c.vis; b[o + 27] = c.age;
      if (c.i === playerIdx) {
        // wyścig: paliwo na dystans + ok. 1,2 okr. zapasu (jak strategia w grze); poza wyścigiem stały ładunek
        const fuel0 = S.type >= 15 && S.type <= 17 ? Math.min(110, (S.laps + 1.2) * 1.65) : 45;
        const fuel = Math.max(0, fuel0 - (pc.tau / trk.total) * 1.65);
        b[o] = 3; b[o + 1] = 1; b[o + 2] = 1; b[o + 3] = 57; b[o + 4] = 0;
        // „paliwo w okrążeniach (wartość z MFD)”: jak w grze, zapas względem pozostałego dystansu wyścigu
        const remaining = Math.max(0, S.laps - pc.tau / trk.total);
        b.writeFloatLE(fuel, o + 5); b.writeFloatLE(110, o + 9); b.writeFloatLE(fuel / 1.65 - remaining, o + 13);
        b.writeUInt16LE(13000, o + 17); b.writeUInt16LE(4000, o + 19); b[o + 21] = 8; b[o + 22] = pc.lap > 1 ? 1 : 0;
        b[o + 25] = c.vis;
        b.writeFloatLE(S.ers, o + 37); b[o + 41] = S.cur.kmh > 285 ? 3 : 1;
        b.writeFloatLE(S.ersH * 0.7, o + 42); b.writeFloatLE(S.ersH * 0.3, o + 46); b.writeFloatLE(S.ersD, o + 50);
      }
    }
    return b;
  }

  function damage() {
    const b = header(10, H + N * 46), o = H + playerIdx * 46, w = S.cur.wearBase;
    const wear = [w * 1.0, w * 1.05, w * 1.2, w * 1.25];
    for (let i = 0; i < 4; i++) { b.writeFloatLE(wear[i], o + i * 4); b[o + 16 + i] = Math.round(wear[i] * 0.6); b[o + 20 + i] = Math.round(10 + i * 3); b[o + 24 + i] = 0; }
    const v = [pc.lap > 2 ? 14 : 0, 0, 4, 7, 3, 2, 0, 0, 8, 12, 20, 15, 15, 22, 18, 17];
    for (let i = 0; i < v.length; i++) b[o + 28 + i] = v[i];
    return b;
  }

  function session() {
    const b = header(1, 753);
    b[29] = 0; b.writeInt8(34, 30); b.writeInt8(22, 31); b[32] = S.laps; b.writeUInt16LE(Math.round(trk.len), 33);
    b[35] = S.type; b.writeInt8(7, 36); b[37] = 0; b.writeUInt16LE(Math.max(0, 1800 - Math.round(S.t)), 38); b.writeUInt16LE(1800, 40);
    b[42] = 80; b[153] = S.sc;
    // prognoza: próbki co 5-15 min; deszcz od rainIn minut od startu sesji
    const offs = [0, 5, 10, 15, 30, 45, 60], el = S.t / 60;
    b[29] = rainIn != null && el >= rainIn ? 3 : 1;
    b[155] = offs.length;
    offs.forEach((off, k) => {
      const o = 156 + k * 8, at = el + off;
      const wet = rainIn != null && at >= rainIn, soon = rainIn != null && at >= rainIn - 5;
      b[o] = S.type; b[o + 1] = off; b[o + 2] = wet ? 3 : soon ? 2 : 1; b.writeInt8(34, o + 3); b.writeInt8(22, o + 5);
      b[o + 7] = wet ? 70 : soon ? 40 : 10;
    });
    return b;
  }

  // komplety opon gracza (id 12): 20 slotów po 10 B, potem indeks założonego kompletu
  const SETS = [16, 16, 16, 17, 17, 18, 18, 7, 7, 8];
  const USABLE = { 16: 15, 17: 25, 18: 35, 7: 30, 8: 40 }, OFF = { 16: -0.6, 17: 0, 18: 0.5, 7: 2, 8: 4 };
  function tyreSets() {
    const b = header(12, 231);
    b[29] = playerIdx;
    const fittedIdx = SETS.indexOf(pc.vis) + (pc.pits > 0 && pc.vis === 18 ? 1 : 0);
    const curWear = Math.min(100, Math.round((pc.lap - pc.stintStart) * (WORLD.wear[pc.vis] || 2) * 1.25));
    SETS.forEach((vis, k) => {
      const o = 30 + k * 10, fitted = k === fittedIdx;
      const wear = fitted ? curWear : k === 1 ? 24 : k === 3 ? 18 : 0;
      const rate = (WORLD.wear[vis] || 1.5) * 1.25;
      b[o] = vis; b[o + 1] = vis; b[o + 2] = wear; b[o + 3] = wear < 75 ? 1 : 0; b[o + 4] = vis === 16 && k === 2 ? 5 : 15;
      b[o + 5] = Math.max(0, Math.round((75 - wear) / rate)); b[o + 6] = USABLE[vis];
      b.writeInt16LE(Math.round((OFF[vis] - OFF[pc.vis] + (wear - curWear) * 0.01) * 1000), o + 7); b[o + 9] = fitted ? 1 : 0;
    });
    b[230] = fittedIdx;
    return b;
  }

  function participants() {
    const stride = 57, b = header(4, H + 1 + N * stride); // F1 25: 1284 B
    b[29] = nCars;
    for (const c of cars) {
      const o = 30 + c.i * stride;
      b[o] = c.i === playerIdx ? 0 : 1; b[o + 3] = TEAMS[c.i % TEAMS.length]; b[o + 5] = 1 + c.i * 3 % 99;
      const name = c.i === playerIdx ? 'Dominik' : NAMES[c.i % NAMES.length];
      b.write(name, o + 7, 31, 'utf8');
    }
    return b;
  }

  function history(idx = playerIdx) {
    const b = header(11, 1460);
    b[29] = idx;
    const c = cars[idx];
    if (!c) return b;
    const laps = c.hist;
    const n = Math.min(laps.length + (c.finished ? 0 : 1), 100); // gra dopisuje też trwające okrążenie (t = 0)
    b[30] = n; b[31] = Math.min(c.stints.length, 8);
    let best = 0, b1 = 0, b2 = 0, b3 = 0;
    laps.slice(0, 100).forEach((l, i) => {
      const o = 36 + i * 14;
      b.writeUInt32LE(l.t, o); b.writeUInt16LE(l.s1 % 60000, o + 4); b[o + 6] = Math.floor(l.s1 / 60000);
      b.writeUInt16LE(l.s2 % 60000, o + 7); b[o + 9] = Math.floor(l.s2 / 60000);
      b.writeUInt16LE(l.s3 % 60000, o + 10); b[o + 12] = Math.floor(l.s3 / 60000); b[o + 13] = l.ok ? 0x0f : 0x0e;
      if (l.ok && (!best || l.t < laps[best - 1].t)) best = i + 1;
      if (!b1 || l.s1 < laps[b1 - 1].s1) b1 = i + 1;
      if (!b2 || l.s2 < laps[b2 - 1].s2) b2 = i + 1;
      if (!b3 || l.s3 < laps[b3 - 1].s3) b3 = i + 1;
    });
    b[32] = best; b[33] = b1; b[34] = b2; b[35] = b3;
    c.stints.slice(0, 8).forEach((s2, k) => { const o = 36 + 100 * 14 + k * 3; b[o] = s2.end; b[o + 1] = s2.act; b[o + 2] = s2.vis; });
    return b;
  }

  function eventPkt(ev) {
    const b = header(3, 45);
    b.write(ev.code, 29, 4, 'latin1');
    if (ev.code === 'FTLP') { b[33] = ev.a; b.writeFloatLE(ev.v, 34); }
    else if (ev.code === 'OVTK') { b[33] = ev.a; b[34] = ev.b; }
    return b;
  }

  // Zwraca listę pakietów do wysłania w tym kroku symulacji.
  function tick() {
    const done = step();
    const out = [motion(), lap(), telemetry(), status()];
    if (S.frame % 6 === 0) out.push(damage());
    if (S.frame % 30 === 0) out.push(session(), history(playerIdx));
    if (S.frame % 60 === 15) out.push(tyreSets());
    if (S.frame % 3 === 0) out.push(history((S.frame / 3) % nCars));
    if (S.frame === 1 || S.frame % 150 === 0) out.push(participants());
    for (const ev of S.events.splice(0)) out.push(eventPkt(ev));
    if (S.frame % 400 === 200) out.push(eventPkt({ code: 'OVTK', a: playerIdx, b: (playerIdx + 1) % nCars }));
    return { packets: out, done };
  }

  return { S, tick, step, carState, packets: { motion, lap, telemetry, status, damage, session, participants, history, eventPkt, tyreSets } };
}

export function startSim({ host = '127.0.0.1', port = 20777, rate = 30, ...opts } = {}) {
  const sim = createSim({ rate, ...opts });
  const sock = dgram.createSocket('udp4');
  const timer = setInterval(() => {
    const { packets } = sim.tick();
    for (const p of packets) sock.send(p, port, host);
  }, 1000 / rate);
  return { stop: () => { clearInterval(timer); sock.close(); }, sim };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const rateIdx = process.argv.indexOf('--rate');
  const rate = rateIdx > 0 ? Number(process.argv[rateIdx + 1]) : 30;
  const host = args[0] || '127.0.0.1', port = Number(args[1] || 20777);
  console.log(`Symulator F1 25 -> ${host}:${port} (${rate} Hz). Ctrl+C aby zatrzymać.`);
  startSim({ host, port, rate });
}
