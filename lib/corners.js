// Analiza zakrętów i geometria toru.
//
// Wejście: ważne okrążenia gracza zapisane co 10 m dystansu (czas, prędkość, gaz, hamulec, pozycja X/Z).
//
// Wykrywanie zakrętów (detectCorners): przede wszystkim z GEOMETRII toru, czyli z krzywizny toru jazdy
// policzonej z pozycji auta (pakiet Motion). Dzięki temu łapiemy też szybkie zakręty i kombinacje, przez które
// jedzie się bez dużego spadku prędkości (np. Bahrajn Z2–Z3, Z12, Suzuka Esy, 130R). Minima prędkości służą tylko
// do wskazania wierzchołka i jako zapas, gdy pozycji brak.
//
// Okrążenie dzielimy na odcinki „zakręt + prosta za nim”: granica między zakrętami leży w punkcie najwyższej
// prędkości (zwykle tuż przed hamowaniem). Suma odcinków = czas okrążenia, więc idealne okrążenie i straty się sumują.
//
// Definicje zakrętów (defs) zapisujemy per tor (data/tracks), żeby numeracja była stała między sesjami.

export const B = 10;            // m na kubełek
export const DEFS_V = 3;        // wersja definicji (zmiana algorytmu = ponowne wykrycie)

const K_ON = 1 / 1000;          // 1/m: krzywizna rozpoczynająca zakręt (promień do ok. 1 km: tor jazdy „prostuje” łuki)
const K_OFF = 1 / 1600;         // 1/m: krzywizna kończąca zakręt (histereza)
const MIN_ANGLE = 0.33;         // rad (~19°): mniejsze zmiany kierunku to tylko „zagięcia” prostej
const MERGE_GAP = 3;            // kubełki: przerwa w zakręcie tego samego kierunku, którą sklejamy

const fin = (x) => Number.isFinite(x);
const r1 = (x) => (fin(x) ? Math.round(x * 10) / 10 : null);
const r3 = (x) => (fin(x) ? Math.round(x * 1000) / 1000 : null);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const sd = (a) => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const wrapPi = (d) => { while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

// uzupełnia luki (NaN) interpolacją liniową
function filled(arr, n) {
  const out = new Float64Array(n);
  let prev = -1;
  for (let i = 0; i < n; i++) {
    const v = arr ? arr[i] : NaN;
    if (!fin(v)) continue;
    if (prev < 0) out.fill(v, 0, i);
    else for (let j = prev + 1; j < i; j++) out[j] = arr[prev] + ((v - arr[prev]) * (j - prev)) / (i - prev);
    out[i] = v; prev = i;
  }
  out.fill(prev >= 0 ? arr[prev] : NaN, prev + 1);
  return out;
}

// średnia ruchoma po okręgu (tor jest zamknięty)
function smooth(a, w) {
  const n = a.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = -w; j <= w; j++) s += a[(i + j + n) % n]; out[i] = s / (2 * w + 1); }
  return out;
}

const lapLength = (lap) => { let last = 0; for (let i = 0; i < lap.cur.length; i++) if (fin(lap.cur[i])) last = i; return last + 1; };

function prepLap(lap, n) {
  return {
    n: lap.n, ms: lap.ms,
    t: filled(lap.cur, n), v: filled(lap.spd, n), thr: filled(lap.thr, n), brk: filled(lap.brk, n),
    x: lap.x ? filled(lap.x, n) : null, z: lap.z ? filled(lap.z, n) : null,
  };
}

// --------------------------------------------------------------- krzywizna toru z pozycji
export function curvature(x, z) {
  const n = x.length;
  const sx = smooth(x, 2), sz = smooth(z, 2), k = new Float64Array(n);
  const head = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 2 + n) % n, b = (i + 2) % n;
    head[i] = Math.atan2(sz[b] - sz[a], sx[b] - sx[a]);
  }
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const ds = Math.max(1, Math.hypot(sx[b] - sx[a], sz[b] - sz[a]));
    k[i] = wrapPi(head[b] - head[a]) / ds;
  }
  return smooth(k, 2);
}

const geometryOk = (L) => {
  if (!L.x || !L.z || !fin(L.x[0])) return false;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < L.x.length; i++) { x0 = Math.min(x0, L.x[i]); x1 = Math.max(x1, L.x[i]); z0 = Math.min(z0, L.z[i]); z1 = Math.max(z1, L.z[i]); }
  return x1 - x0 > 150 || z1 - z0 > 150; // wszystkie pozycje = 0 oznaczają brak pakietu Motion
};

// --------------------------------------------------------------- wykrywanie zakrętów na okrążeniu odniesienia
export function detectCorners(L, n) {
  const v = smooth(L.v, 2);
  const runs = [];
  if (geometryOk(L)) {
    const k = curvature(L.x, L.z);
    // odcinki o tym samym znaku krzywizny powyżej progu (z histerezą)
    let cur = null;
    for (let i = 0; i < n; i++) {
      const s = Math.sign(k[i]), a = Math.abs(k[i]);
      if (cur && s === cur.s && a >= K_OFF) { cur.b = i; cur.ang += k[i] * B; continue; }
      if (cur) { runs.push(cur); cur = null; }
      if (a >= K_ON) cur = { a: i, b: i, s, ang: k[i] * B };
    }
    if (cur) runs.push(cur);
    // sklejamy krótkie przerwy w zakręcie tego samego kierunku
    for (let r = runs.length - 1; r > 0; r--) {
      const p = runs[r - 1], q = runs[r];
      if (p.s === q.s && q.a - p.b <= MERGE_GAP) { p.b = q.b; p.ang += q.ang; runs.splice(r, 1); }
    }
  }
  // zakręt przecinający linię mety: część za linią doklejamy do ostatniego zakrętu (to jeden zakręt)
  if (runs.length > 1) {
    const f = runs[0], l = runs[runs.length - 1];
    if (f.s === l.s && f.a <= MERGE_GAP && l.b >= n - 1 - MERGE_GAP) { l.ang += f.ang; runs.shift(); }
  }
  const corners = runs.filter((r) => Math.abs(r.ang) >= MIN_ANGLE).map((r) => ({ a: r.a, b: r.b, ang: r.ang }));

  // minima prędkości poza wykrytymi łukami (np. brak pozycji albo szykana zbyt krótka na geometrię)
  const covered = (i) => corners.some((c) => i >= c.a - 4 && i <= c.b + 4);
  for (let i = 3; i < n - 3; i++) {
    let isMin = true;
    for (let j = Math.max(0, i - 6); j <= Math.min(n - 1, i + 6); j++) if (v[j] < v[i]) { isMin = false; break; }
    if (!isMin || covered(i)) continue;
    let peak = 0;
    for (let j = Math.max(0, i - 40); j < i; j++) peak = Math.max(peak, v[j]);
    if (peak - v[i] >= 12 && (peak - v[i]) / peak >= 0.06) corners.push({ a: Math.max(0, i - 3), b: Math.min(n - 1, i + 3), ang: 0 });
  }
  corners.sort((p, q) => p.a - q.a);

  // wierzchołek: minimum prędkości w łuku; w zakręcie pokonywanym bez zwalniania - środek łuku
  return corners.map((c, i) => {
    let apex = c.a, vmin = Infinity, vmax = 0;
    // tylko w obrębie łuku (+1 kubełek opóźnienia): szersze okno łapało minimum sąsiedniego zakrętu w szykanie
    for (let j = c.a; j <= Math.min(n - 1, c.b + 1); j++) { if (v[j] < vmin) { vmin = v[j]; apex = j; } vmax = Math.max(vmax, v[j]); }
    // „bez hamowania”: brak hamulca od 150 m przed łukiem i prędkość spada mniej niż o 3% (najwyżej lekkie odpuszczenie)
    let brk = 0, vin = 0;
    for (let j = Math.max(0, c.a - 15); j <= Math.min(n - 1, c.b); j++) { brk = Math.max(brk, L.brk[j]); if (j <= c.a) vin = Math.max(vin, v[j]); }
    const flat = brk < 0.05 && vin > 0 && (vin - vmin) / vin < 0.03;
    if (vmax - vmin < 3) apex = Math.round((c.a + c.b) / 2);
    return { k: i + 1, a: c.a, b: c.b, apex, flat, ang: Math.round(Math.abs(c.ang) * 180 / Math.PI) };
  });
}

// granice odcinków: punkt najwyższej prędkości między kolejnymi wierzchołkami (najpóźniejszy, czyli przed hamowaniem)
export function zonesFor(corners, L, n) {
  const zb = [0];
  for (let k = 0; k + 1 < corners.length; k++) {
    const p = corners[k], q = corners[k + 1];
    let best = Math.max(p.apex + 1, p.b), bv = -1;
    for (let j = Math.max(p.apex + 1, p.b); j < q.a; j++) if (L.v[j] >= bv) { bv = L.v[j]; best = j; }
    zb.push(Math.min(best, q.apex - 1));
  }
  zb.push(n - 1);
  return zb;
}

// --------------------------------------------------------------- metryki jednego zakrętu na jednym okrążeniu
function cornerMetrics(L, c, zs, ze, last) {
  const t = last ? (L.ms - L.t[zs]) / 1000 : (L.t[ze] - L.t[zs]) / 1000;
  const a = Math.max(zs, c.a - 5), e = Math.min(ze, c.b + 5);
  let vmin = Infinity, imin = c.apex;
  for (let j = a; j <= e; j++) if (L.v[j] < vmin) { vmin = L.v[j]; imin = j; }
  let brake = null;
  for (let j = zs; j <= imin; j++) if (L.brk[j] >= 0.1) { brake = (c.apex - j) * B; break; }
  let gas = null;
  for (let j = imin; j <= ze; j++) if (L.thr[j] >= 0.9) { gas = (j - c.apex) * B; break; }
  return { t, vmin, brake, gas, vexit: L.v[Math.min(ze, c.b + 3)] };
}

// --------------------------------------------------------------- geometria do zapisania (zarys toru + zakręty)
export function buildDefs(cornerLaps) {
  if (!cornerLaps || !cornerLaps.length) return null;
  const n = Math.min(...cornerLaps.map(lapLength));
  if (n < 50) return null;
  const refRaw = cornerLaps.reduce((a, b) => (b.ms < a.ms ? b : a));
  const ref = prepLap(refRaw, n);
  const corners = detectCorners(ref, n);
  if (!corners.length) return null;
  const geo = geometryOk(ref);
  const zones = zonesFor(corners, ref, n);
  return {
    v: DEFS_V, n, corners, zones,
    pts: geo ? Array.from({ length: Math.ceil(n / 2) }, (_, i) => [Math.round(ref.x[i * 2]), Math.round(ref.z[i * 2])]) : null,
  };
}

// --------------------------------------------------------------- pełna analiza
export function analyzeCorners(cornerLaps, defs) {
  if (!cornerLaps || !cornerLaps.length) return null;
  let n = Math.min(...cornerLaps.map(lapLength));
  if (n < 50) return null;
  if (defs && defs.v === DEFS_V && Math.abs(defs.n - n) <= 3) n = Math.min(n, defs.n);
  else defs = buildDefs(cornerLaps);
  if (!defs) return null;
  const laps = cornerLaps.map((l) => prepLap(l, n));
  const ref = laps.reduce((a, b) => (b.ms < a.ms ? b : a));
  const last = laps[laps.length - 1];
  const corners = defs.corners.filter((c) => c.b < n);
  const zb = defs.zones.map((z) => Math.min(z, n - 1));
  if (!corners.length || zb.length !== corners.length + 1) return null;

  const rows = [], bestIdx = [];
  let ideal = 0;
  corners.forEach((c, k) => {
    const zs = zb[k], ze = zb[k + 1], isLast = k === corners.length - 1;
    const m = laps.map((L) => cornerMetrics(L, c, zs, ze, isLast));
    const ts = m.map((x) => x.t).filter(fin);
    const best = Math.min(...ts);
    ideal += best;
    const iBest = m.findIndex((x) => x.t === best);
    bestIdx.push(iBest);
    const mb = m[iBest], ml = m[m.length - 1], mr = m[laps.indexOf(ref)];
    // wskazówka: największa różnica ostatniego okrążenia względem najszybszego przejazdu tego zakrętu
    const tips = [];
    if (mb.brake != null && ml.brake != null && Math.abs(ml.brake - mb.brake) >= 10) tips.push([Math.abs(ml.brake - mb.brake) / 10, ml.brake > mb.brake ? `hamujesz ${ml.brake - mb.brake} m za wcześnie` : `hamujesz ${mb.brake - ml.brake} m za późno`]);
    else if (mb.brake == null && ml.brake != null && !c.flat) tips.push([1.2, 'najlepszy przejazd był bez hamowania']);
    if (Math.abs(ml.vmin - mb.vmin) >= 3) tips.push([Math.abs(ml.vmin - mb.vmin) / 3, `prędkość minimalna ${ml.vmin > mb.vmin ? '+' : '−'}${Math.round(Math.abs(ml.vmin - mb.vmin))} km/h${ml.vmin > mb.vmin ? ' (za szybko w wejściu?)' : ''}`]);
    if (mb.gas != null && ml.gas != null && Math.abs(ml.gas - mb.gas) >= 10) tips.push([Math.abs(ml.gas - mb.gas) / 10, ml.gas > mb.gas ? `pełny gaz ${ml.gas - mb.gas} m później` : `pełny gaz ${mb.gas - ml.gas} m wcześniej`]);
    if (ml.vexit < mb.vexit - 4) tips.push([(mb.vexit - ml.vexit) / 4, `wyjście wolniejsze o ${Math.round(mb.vexit - ml.vexit)} km/h`]);
    tips.sort((p, q) => q[0] - p[0]);
    const lx = ref.x && geometryOk(ref) ? Math.round(ref.x[c.apex]) : null, lz = lx != null ? Math.round(ref.z[c.apex]) : null;
    rows.push({
      k: c.k, at: c.apex * B, from: zs * B, len: (ze - zs) * B, flat: !!c.flat, ang: c.ang, x: lx, z: lz,
      best: r3(best), bestLap: laps[iBest].n, last: r3(ml.t), avg: r3(mean(ts)), sd: ts.length >= 3 ? r3(sd(ts)) : null,
      lossLast: r3(ml.t - best), lossAvg: r3(mean(ts) - best),
      vmin: { best: r1(mb.vmin), last: r1(ml.vmin), ref: r1(mr.vmin) },
      brake: { best: mb.brake, last: ml.brake }, gas: { best: mb.gas, last: ml.gas },
      vexit: { best: r1(mb.vexit), last: r1(ml.vexit) },
      tip: tips.length && ml.t - best > 0.03 ? tips[0][1] : null,
    });
  });

  // wykres prędkości w zakręcie: ostatnie okrążenie vs najlepszy przejazd tego zakrętu (co 2. kubełek)
  const traces = corners.map((c, i) => {
    const a = Math.max(zb[i], c.a - 8), b = Math.min(zb[i + 1], c.b + 8), bl = laps[bestIdx[i]] || ref, pick = [];
    for (let j = a; j <= b; j += 2) pick.push(j);
    return { k: c.k, from: a * B, step: 2 * B, bestLap: bl.n, last: pick.map((j) => Math.round(last.v[j])), ref: pick.map((j) => Math.round(bl.v[j])) };
  });

  // porównanie całego okrążenia: prędkość ostatniego i najlepszego oraz narastająca różnica czasu (co 20 m)
  const step = 2, idx = [];
  for (let j = 0; j < n; j += step) idx.push(j);
  const cmp = {
    step: step * B, ref: ref.n, last: last.n,
    vRef: idx.map((j) => Math.round(ref.v[j])), vLast: idx.map((j) => Math.round(last.v[j])),
    d: idx.map((j) => r3((last.t[j] - ref.t[j]) / 1000)),
    zones: zb.map((z) => z * B),
  };

  const order = [...rows].sort((p, q) => (q.lossLast ?? 0) - (p.lossLast ?? 0));
  return {
    laps: laps.length, ref: ref.n, refMs: ref.ms, last: last.n, lastMs: last.ms,
    ideal: r3(ideal), potential: r3(Math.max(0, ref.ms / 1000 - ideal)),
    lostLast: r3(rows.reduce((s, r) => s + Math.max(0, r.lossLast || 0), 0)),
    corners: rows, worst: order.slice(0, 3).filter((r) => r.lossLast >= 0.05).map((r) => r.k), traces, cmp, defs,
  };
}
