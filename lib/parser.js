// Parser pakietów UDP z F1 25 (packet format 2025, little-endian).
// Bez zależności. Układ pól oparty o oficjalną specyfikację EA (F1 25 UDP Specification).
// Rozmiary struktur "per samochód" są wyliczane z długości pakietu (22 sloty), dzięki czemu
// drobne różnice między wersjami gry nie rozjeżdżają całego pakietu.

export const MAX_CARS = 22;
export const EXPECTED_FORMAT = 2025;
const H = 29; // rozmiar nagłówka

export const PID = {
  MOTION: 0, SESSION: 1, LAP: 2, EVENT: 3, PARTICIPANTS: 4, TELEMETRY: 6,
  STATUS: 7, DAMAGE: 10, HISTORY: 11, TYRESETS: 12,
};
export const isRaceType = (t) => t >= 15 && t <= 17;
const B = 10, NB = 1000; // kubełki co 10 m, do 10 km toru

const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;

function blankCar() {
  return {
    name: '', team: 255, num: 0, ai: 1,
    pos: 0, lap: 0, last: 0, cur: 0, s1: 0, s2: 0, d1: 0, dl: 0, dist: 0,
    sector: 0, inv: 0, pen: 0, warn: 0, pit: 0, pits: 0, result: 0,
    vis: 0, age: 0, x: 0, z: 0, grid: 0, tdist: 0, ccw: 0, udt: 0, usg: 0,
    ers: 0, wearMax: 0, fw: 0, // rywale: bateria (J), najbardziej zużyta opona (%), uszkodzenie przedniego skrzydła (%)
    // historia do analizy (Session History + migawki na starcie okrążeń)
    // pitl = okrążenia, na których auto było widziane w alei (status z Lap Data, tylko gdy serwer wtedy działał)
    laps: [], stints: [], hkey: '', ph: [], neutral: null, pitl: null, pf: null, pe: null, _pl: 0,
  };
}

export function createState() {
  const st = {
    fmt: 0, uid: '', time: 0, playerIdx: 0, numActive: 0, spectating: false,
    cars: Array.from({ length: MAX_CARS }, blankCar),
    tel: null, sta: null, g: { lat: 0, lon: 0, vert: 0 }, damage: null, hist: null, tyreSets: null,
    ersLap: { d: 0, h: 0, hold: 0 }, cornerLaps: [], zones: null, trackDefs: null, onEnd: null,
    session: { weather: 0, trackT: 0, airT: 0, laps: 0, len: 0, type: 0, track: -1, left: 0, dur: 0, pitLimit: 0, paused: 0, sc: 0, fc: [] },
    events: [], warn: null,
    ovt: { made: 0, lost: 0 }, ended: false, endedAt: 0, endLeft: null, saved: false,
    trk: null,
    stats: { packets: 0, bytes: 0, dropped: 0, bad: 0, lastAt: 0, src: '' },
    seen: {},
  };
  st.trk = newTrk();
  return st;
}

function newTrk() {
  return {
    lap: 0, valid: true, startOk: null, filled: 0, trace: new Float32Array(NB).fill(NaN), ch: newChannels(), bestMs: 0, bestTrace: null,
    pending: null, lastLast: 0, delta: null, ms: null,
  };
}
// kanały telemetrii po dystansie (analiza zakrętów, porównanie okrążeń, geometria toru): ok. 24 KB na okrążenie
const nanArr = () => new Float32Array(NB).fill(NaN);
const newChannels = () => ({ spd: nanArr(), thr: nanArr(), brk: nanArr(), x: nanArr(), z: nanArr() });

function resetSession(st, uid) {
  // poprzednia sesja (np. trening zakończony wyjściem do menu, bez zdarzenia SEND) też dostaje raport
  if (st.uid && st.onEnd && !st.saved) { try { st.onEnd(st); } catch { /* zapis raportu nie może zatrzymać parsera */ } }
  st.uid = uid;
  st.cars = Array.from({ length: MAX_CARS }, blankCar);
  st.tel = null; st.sta = null; st.damage = null; st.hist = null; st.tyreSets = null;
  st.ersLap = { d: 0, h: 0, hold: 0 }; st.cornerLaps = [];
  st.session.fc = []; st.session.sc = 0;
  st.events = []; st.numActive = 0;
  st.ovt = { made: 0, lost: 0 }; st.ended = false; st.endedAt = 0; st.endLeft = null; st.saved = false;
  st.trk = newTrk();
}

export function parsePacket(buf, st) {
  if (buf.length < H) { st.stats.bad++; return null; }
  const fmt = buf.readUInt16LE(0);
  const id = buf[6];
  st.fmt = fmt;
  if (fmt !== EXPECTED_FORMAT) {
    st.warn = `Gra wysyła pakiety w formacie ${fmt}. Ustaw w grze: Telemetria → UDP Format: 2025.`;
    return null;
  }
  st.warn = null;
  const uid = buf.readBigUInt64LE(7).toString();
  // UID 0 = brak sesji (np. ekran ładowania): nie kasujemy zebranych danych
  if (uid !== st.uid && uid !== '0') resetSession(st, uid);
  st.time = buf.readFloatLE(15);
  // 255 = tryb widza (brak własnego auta): zostawiamy ostatnio znany indeks zamiast podstawiać auto nr 22
  st.spectating = buf[27] === 255;
  if (buf[27] < MAX_CARS) st.playerIdx = buf[27];
  st.seen[id] = (st.seen[id] || 0) + 1;

  switch (id) {
    case PID.MOTION: parseMotion(buf, st); break;
    case PID.SESSION: parseSession(buf, st); break;
    case PID.LAP: parseLap(buf, st); break;
    case PID.EVENT: parseEvent(buf, st); break;
    case PID.PARTICIPANTS: parseParticipants(buf, st); break;
    case PID.TELEMETRY: parseTelemetry(buf, st); break;
    case PID.STATUS: parseStatus(buf, st); break;
    case PID.DAMAGE: parseDamage(buf, st); break;
    case PID.HISTORY: parseHistory(buf, st); break;
    case PID.TYRESETS: parseTyreSets(buf, st); break;
    default: break;
  }
  return id;
}

// ---- Motion (id 0): 60 B / auto
function parseMotion(buf, st) {
  if (buf.length < H + MAX_CARS * 60) return;
  for (let i = 0; i < MAX_CARS; i++) {
    const o = H + i * 60, c = st.cars[i];
    c.x = buf.readFloatLE(o);
    c.z = buf.readFloatLE(o + 8);
    if (i === st.playerIdx) {
      st.g.lat = buf.readFloatLE(o + 36);
      st.g.lon = buf.readFloatLE(o + 40);
      st.g.vert = buf.readFloatLE(o + 44);
    }
  }
}

// ---- Session (id 1)
function parseSession(buf, st) {
  if (buf.length < 154) return;
  const s = st.session;
  s.weather = buf[29];
  s.trackT = buf.readInt8(30);
  s.airT = buf.readInt8(31);
  s.laps = buf[32];
  s.len = buf.readUInt16LE(33);
  s.type = buf[35];
  s.track = buf.readInt8(36);
  s.left = buf.readUInt16LE(38);
  s.dur = buf.readUInt16LE(40);
  s.pitLimit = buf[42];
  s.paused = buf[43];
  s.sc = buf[153];
  // prognoza pogody: F1 24/25 mają 64 próbki po 8 B od bajtu 156 (F1 23: 56). Odrzucamy dane, które nie wyglądają sensownie.
  const capN = buf.length >= 753 ? 64 : 56, n = Math.min(buf[155], capN);
  const fc = [];
  let ok = buf.length >= 156 + n * 8;
  for (let k = 0; ok && k < n; k++) {
    const o = 156 + k * 8;
    const x = { st: buf[o], t: buf[o + 1], w: buf[o + 2], tt: buf.readInt8(o + 3), at: buf.readInt8(o + 5), rain: buf[o + 7] };
    if (x.st > 18 || x.w > 5 || x.rain > 100 || x.t > 240) ok = false;
    else if (x.st === s.type) fc.push(x);
  }
  s.fc = ok ? fc.sort((a, b) => a.t - b.t) : [];
}

// ---- Lap data (id 2): 57 B / auto w F1 25, 2 bajty na końcu
function parseLap(buf, st) {
  const stride = Math.floor((buf.length - H - 2) / MAX_CARS);
  if (stride < 53) {
    st.warn = 'Nietypowy rozmiar pakietu Lap Data. Sprawdź, czy w grze ustawiono UDP Format: 2025.';
    return;
  }
  for (let i = 0; i < MAX_CARS; i++) {
    const o = H + i * stride, c = st.cars[i];
    c.last = buf.readUInt32LE(o);
    c.cur = buf.readUInt32LE(o + 4);
    c.s1 = buf.readUInt16LE(o + 8) + buf[o + 10] * 60000;
    c.s2 = buf.readUInt16LE(o + 11) + buf[o + 13] * 60000;
    c.d1 = buf.readUInt16LE(o + 14) + buf[o + 16] * 60000;
    c.dl = buf.readUInt16LE(o + 17) + buf[o + 19] * 60000;
    c.dist = buf.readFloatLE(o + 20);
    c.tdist = buf.readFloatLE(o + 24); // dystans w sesji: pozwala odróżnić auta zdublowane
    c.pos = buf[o + 32];
    c.lap = buf[o + 33];
    c.pit = buf[o + 34];
    c.pits = buf[o + 35];
    c.sector = buf[o + 36];
    c.inv = buf[o + 37];
    c.pen = buf[o + 38];
    c.warn = buf[o + 39];
    c.ccw = buf[o + 40];  // ostrzeżenia za ścinanie zakrętów
    c.udt = buf[o + 41];  // nieodbyte przejazdy przez aleję
    c.usg = buf[o + 42];  // nieodbyte stop-and-go
    c.result = buf[o + 45];
    c.grid = buf[o + 43];
    if (c.lap > 0 && c.lap !== c._pl) {
      c._pl = c.lap;
      c.ph[c.lap] = { pos: c.pos, d1: c.d1, dl: c.dl };
      if (i === st.playerIdx) {
        (c.pf || (c.pf = {}))[c.lap] = { fuel: st.sta ? st.sta.fuel : null, wear: st.damage ? st.damage.wear.slice() : null, ers: st.sta ? st.sta.ers : null };
        // ERS zużyty/odzyskany na zakończonym okrążeniu = maksimum liczników z tego okrążenia (gra zeruje je na linii)
        const el = st.ersLap;
        if (c.lap > 1 && (el.d > 0 || el.h > 0)) (c.pe || (c.pe = {}))[c.lap - 1] = { d: el.d, h: el.h };
        st.ersLap = { d: 0, h: 0, hold: el.d }; // do czasu wyzerowania liczników ignorujemy wartości z poprzedniego okrążenia
      }
    }
    if (st.session.sc === 1 || st.session.sc === 2) (c.neutral || (c.neutral = new Set())).add(c.lap);
    if (c.pit > 0 && c.lap > 0) (c.pitl || (c.pitl = new Set())).add(c.lap);
  }
  trackDelta(st, st.cars[st.playerIdx]);
}

// Delta do własnego najlepszego okrążenia (liczona po dystansie, co 10 m) oraz mini-sektory na żywo.
function trackDelta(st, c) {
  const t = st.trk, N = t.trace.length;
  const need = Math.floor((st.session.len || 5000) / B) * 0.9;
  const zb = zoneBounds(st, t);
  if (c.lap !== t.lap) {
    if (t.lap > 0) t.pending = { lap: t.lap, trace: t.trace, ch: t.ch, valid: t.valid && t.startOk === true, filled: t.filled, age: 0, ms: t.ms };
    t.lap = c.lap; t.valid = true; t.startOk = null; t.filled = 0; t.px = null;
    t.trace = new Float32Array(N).fill(NaN);
    t.ch = newChannels();
    t.ms = zb ? newMini(zb, c.lap) : null;
  }
  if (t.pending) {
    t.pending.age++;
    if (c.last > 0 && c.last !== t.lastLast) {
      // w wyścigu pomijamy start z miejsca i okrążenia pod SC/VSC (nie mówią nic o jeździe w zakrętach)
      const p = t.pending, race = isRaceType(st.session.type);
      const full = p.valid && p.filled >= need && !(race && (p.lap === 1 || (c.neutral && c.neutral.has(p.lap))));
      finishMini(t, p, c.last, zb, full);
      if (full && (!t.bestMs || c.last < t.bestMs)) { t.bestMs = c.last; t.bestTrace = p.trace; }
      if (full) {
        st.cornerLaps.push({ n: p.lap, ms: c.last, cur: p.trace, ...p.ch });
        if (st.cornerLaps.length > 40) { // limit pamięci: usuwamy najstarsze, ale nie najlepsze okrążenie
          const best = st.cornerLaps.reduce((x, y) => (y.ms < x.ms ? y : x));
          st.cornerLaps.splice(st.cornerLaps.findIndex((l) => l !== best), 1);
        }
      }
      t.pending = null;
    } else if (t.pending.age > 180) t.pending = null;
  }
  t.lastLast = c.last;
  if (c.inv) t.valid = false;
  if (c.dist >= 0 && c.cur > 0) {
    // wzorzec tylko z okrążeń zaczętych na linii mety (nie z wyjazdu z pit lane / flashbacku)
    if (t.startOk === null) t.startOk = c.dist < 120;
    const x = c.dist / B, b = Math.floor(x);
    // trace[k] = czas okrążenia dokładnie na k*10 m: interpolujemy między kolejnymi pakietami, dzięki czemu
    // dokładność nie zależy od częstotliwości wysyłania danych ustawionej w grze (10-60 Hz)
    const px = t.px, cont = px != null && x > px && x - px < 20;
    const ch = t.ch, tel = st.tel;
    for (let k = cont ? Math.floor(px) + 1 : b, end = Math.min(b, N - 2); k <= end; k++) {
      if (Number.isNaN(t.trace[k])) t.filled++;
      t.trace[k] = cont ? t.pt + ((c.cur - t.pt) * (k - px)) / (x - px) : c.cur;
      ch.x[k] = c.x; ch.z[k] = c.z;
      if (tel) { ch.spd[k] = tel.spd; ch.thr[k] = tel.thr; ch.brk[k] = tel.brk; }
    }
    t.px = x; t.pt = c.cur;
    if (b < N - 1) {
      if (t.bestTrace) {
        const a = t.bestTrace[b], n = t.bestTrace[b + 1];
        t.delta = (!Number.isNaN(a) && !Number.isNaN(n)) ? (c.cur - (a + (n - a) * (x - b))) / 1000 : null;
      } else t.delta = null;
    }
    if (t.ms && zb) updateMini(t, zb);
  }
}

// ---- mini-sektory: odcinki „zakręt + prosta” z geometrii toru (st.zones) albo równe odcinki ok. 250 m.
// Status jak w transmisji: 3 = najlepszy w sesji (fiolet), 2 = szybciej niż najlepsze okrążenie (zielony), 1 = wolniej.
function zoneBounds(st, t) {
  const n = Math.floor((st.session.len || 0) / B);
  const key = st.zones && st.zones.length > 2 ? st.zones.join(',') : `eq${n}`;
  if (t.zKey === key) return t.zb;
  t.zKey = key; t.zBest = null; t.prevMs = null;
  if (st.zones && st.zones.length > 2) t.zb = st.zones.slice();
  else if (n > 50) { const k = Math.max(8, Math.round(n / 25)); t.zb = Array.from({ length: k + 1 }, (_, i) => Math.round((i * (n - 1)) / k)); }
  else t.zb = null;
  t.ms = t.zb ? newMini(t.zb, t.lap) : null;
  return t.zb;
}
const newMini = (zb, lap) => ({ lap, done: 0, s: new Array(zb.length - 1).fill(0), d: new Array(zb.length - 1).fill(null), t: new Array(zb.length - 1).fill(NaN) });
const fin = Number.isFinite;

function evalZone(t, m, zb, j, zt) {
  const last = j === zb.length - 2, bt = t.bestTrace;
  const rt = bt ? (last ? t.bestMs : bt[zb[j + 1]]) - bt[zb[j]] : NaN;
  const best = t.zBest ? t.zBest[j] : NaN;
  m.t[j] = zt;
  m.d[j] = fin(rt) ? r3((zt - rt) / 1000) : null;
  const beatsRef = !fin(rt) || zt <= rt;
  m.s[j] = beatsRef && (!fin(best) || zt < best) ? 3 : beatsRef ? 2 : 1;
}
function updateMini(t, zb) {
  const m = t.ms;
  while (m.done < zb.length - 2) { // ostatni odcinek kończy się na linii mety (liczony po czasie okrążenia)
    const j = m.done, a = t.trace[zb[j]], e = t.trace[zb[j + 1]];
    if (!fin(e)) break;
    if (fin(a)) evalZone(t, m, zb, j, e - a);
    m.done++;
  }
}
function finishMini(t, p, lastMs, zb, full) {
  const m = p.ms;
  if (!m || !zb || m.s.length !== zb.length - 1) return;
  for (let j = m.done; j < zb.length - 1; j++) {
    const a = p.trace[zb[j]], e = j === zb.length - 2 ? lastMs : p.trace[zb[j + 1]];
    if (fin(a) && fin(e)) evalZone(t, m, zb, j, e - a);
  }
  m.done = zb.length - 1;
  if (full) {
    if (!t.zBest) t.zBest = new Array(zb.length - 1).fill(NaN);
    m.t.forEach((x, j) => { if (fin(x) && !(x >= t.zBest[j])) t.zBest[j] = x; });
  }
  t.prevMs = { lap: m.lap, s: m.s, d: m.d };
}

// ---- Event (id 3)
function parseEvent(buf, st) {
  if (buf.length < 33) return;
  const code = buf.toString('latin1', 29, 33);
  const ev = { c: code, t: r1(st.time) };
  switch (code) {
    case 'FTLP': ev.a = buf[33]; ev.v = r3(buf.readFloatLE(34)); break;
    case 'OVTK': ev.a = buf[33]; ev.b = buf[34]; break;
    case 'COLL': ev.a = buf[33]; ev.b = buf[34]; break;
    case 'RTMT': case 'RCWN': case 'DTSV': case 'SGSV': ev.a = buf[33]; break;
    case 'SCAR': ev.p = buf[33]; ev.q = buf[34]; break;
    case 'SPTP': ev.a = buf[33]; ev.v = r1(buf.readFloatLE(34)); break;
    case 'PENA': ev.p = buf[33]; ev.q = buf[34]; ev.a = buf[35]; ev.b = buf[36]; ev.v = buf[37]; break;
    case 'STLG': ev.a = buf[33]; break;
    case 'SSTA': case 'SEND': case 'CHQF': case 'LGOT': case 'FLBK': case 'RDFL': break;
    default: return; // DRSE/DRSD/BUTN itp. pomijamy
  }
  if (code === 'OVTK') {
    if (ev.a === st.playerIdx) st.ovt.made++;
    else if (ev.b === st.playerIdx) st.ovt.lost++;
  }
  if (code === 'SEND' && !st.ended) { st.ended = true; st.endedAt = Date.now(); st.endLeft = st.session.left; }
  st.events.push(ev);
  if (st.events.length > 40) st.events.shift();
}

// ---- Participants (id 4)
function parseParticipants(buf, st) {
  if (buf.length < H + 1 + MAX_CARS * 50) return;
  st.numActive = buf[29];
  const stride = Math.floor((buf.length - 30) / MAX_CARS);
  // F1 25: 57 B na auto i nazwa do 32 znaków (F1 24: 60 B i 48 znaków)
  const nameLen = stride >= 60 ? 48 : Math.min(32, stride - 7);
  for (let i = 0; i < MAX_CARS; i++) {
    const o = 30 + i * stride, c = st.cars[i];
    c.ai = buf[o];
    c.team = buf[o + 3];
    c.num = buf[o + 5];
    let e = o + 7;
    const end = o + 7 + nameLen;
    while (e < end && buf[e] !== 0) e++;
    c.name = buf.toString('utf8', o + 7, e).replace(/[\u0000-\u001f]/g, '').trim();
  }
}

// ---- Car telemetry (id 6): 60 B / auto, tylko nasz samochód
function parseTelemetry(buf, st) {
  if (buf.length < H + MAX_CARS * 60) return;
  const o = H + st.playerIdx * 60;
  const t = {
    spd: buf.readUInt16LE(o),
    thr: buf.readFloatLE(o + 2),
    str: buf.readFloatLE(o + 6),
    brk: buf.readFloatLE(o + 10),
    clu: buf[o + 14],
    gear: buf.readInt8(o + 15),
    rpm: buf.readUInt16LE(o + 16),
    drs: buf[o + 18],
    revP: buf[o + 19],
    brT: [0, 1, 2, 3].map((k) => buf.readUInt16LE(o + 22 + k * 2)),
    tsT: [0, 1, 2, 3].map((k) => buf[o + 30 + k]),
    tiT: [0, 1, 2, 3].map((k) => buf[o + 34 + k]),
    eng: buf.readUInt16LE(o + 38),
    tp: [0, 1, 2, 3].map((k) => buf.readFloatLE(o + 40 + k * 4)),
  };
  st.tel = t;
}

// ---- Car status (id 7): 55 B / auto
function parseStatus(buf, st) {
  const stride = Math.floor((buf.length - H) / MAX_CARS);
  if (stride < 55) return;
  for (let i = 0; i < MAX_CARS; i++) {
    const o = H + i * stride, c = st.cars[i];
    c.vis = buf[o + 26];
    c.age = buf[o + 27];
    c.ers = buf.readFloatLE(o + 37); // przy ograniczonej telemetrii (online) gra wysyła tu 0
    if (i === st.playerIdx) {
      st.sta = {
        tc: buf[o], abs: buf[o + 1], mix: buf[o + 2], bias: buf[o + 3], pl: buf[o + 4],
        fuel: buf.readFloatLE(o + 5), cap: buf.readFloatLE(o + 9), fuelLaps: buf.readFloatLE(o + 13),
        maxRpm: buf.readUInt16LE(o + 17), idle: buf.readUInt16LE(o + 19),
        drsAllowed: buf[o + 22], comp: buf[o + 25], vis: buf[o + 26], age: buf[o + 27],
        ers: buf.readFloatLE(o + 37), ersMode: buf[o + 41],
        ersK: buf.readFloatLE(o + 42), ersH: buf.readFloatLE(o + 46), ersD: buf.readFloatLE(o + 50),
      };
      const el = st.ersLap, d = st.sta.ersD, h = st.sta.ersK + st.sta.ersH;
      if (el.hold) { if (d < el.hold * 0.5) el.hold = 0; } // czekamy, aż gra wyzeruje liczniki po przecięciu linii
      if (!el.hold) { if (d > el.d) el.d = d; if (h > el.h) el.h = h; }
    }
  }
}

// ---- Car damage (id 10): 46 B / auto (w F1 25 dochodzą tyreBlisters)
function parseDamage(buf, st) {
  const stride = Math.floor((buf.length - H) / MAX_CARS);
  if (stride < 42) return;
  // zużycie opon i przednie skrzydło każdego auta (rywale: do widżetu „Pojedynek”); pełne dane tylko dla gracza
  for (let i = 0; i < MAX_CARS; i++) {
    const oc = H + i * stride, bc = stride >= 46 ? oc + 28 : oc + 24, c = st.cars[i];
    let w = 0;
    for (let k = 0; k < 4; k++) { const x = buf.readFloatLE(oc + k * 4); if (x > w && x <= 100) w = x; }
    c.wearMax = w; c.fw = Math.max(buf[bc], buf[bc + 1]);
  }
  const o = H + st.playerIdx * stride;
  const b = stride >= 46 ? o + 28 : o + 24;
  st.damage = {
    wear: [0, 1, 2, 3].map((k) => r1(buf.readFloatLE(o + k * 4))),
    tdmg: [0, 1, 2, 3].map((k) => buf[o + 16 + k]),
    bdmg: [0, 1, 2, 3].map((k) => buf[o + 20 + k]),
    fl: buf[b], fr: buf[b + 1], rw: buf[b + 2], floor: buf[b + 3], diff: buf[b + 4], side: buf[b + 5],
    drsF: buf[b + 6], ersF: buf[b + 7], gbx: buf[b + 8], eng: buf[b + 9],
    mguh: buf[b + 10], es: buf[b + 11], ce: buf[b + 12], ice: buf[b + 13], mguk: buf[b + 14], tc: buf[b + 15],
    blown: buf[b + 16], seized: buf[b + 17],
  };
}

// ---- Session history (id 11): pełna historia okrążeń i stintów JEDNEGO samochodu na pakiet
// (gra przesyła kolejno wszystkie auta). Układ: 100 x 14 B okrążeń od bajtu 36, potem 8 x 3 B stintów.
function parseHistory(buf, st) {
  if (buf.length < 36 + 14) return;
  const idx = buf[29];
  if (idx >= MAX_CARS) return;
  const c = st.cars[idx], isPlayer = idx === st.playerIdx;
  const n = Math.min(buf[30], 100), ns = Math.min(buf[31], 8);
  const so = 36 + 100 * 14;
  // klucz zmiany: liczba okrążeń + czasy dwóch ostatnich wpisów (po mecie ostatni wpis zmienia się z 0 na czas,
  // a liczba wpisów zostaje ta sama) + stinty
  const tAt = (k) => (k >= 0 && 36 + (k + 1) * 14 <= buf.length ? buf.readUInt32LE(36 + k * 14) : 0);
  const hasSt = buf.length >= so + ns * 3;
  const key = `${n}:${tAt(n - 2)}:${tAt(n - 1)}:${hasSt ? buf.toString('hex', so, so + ns * 3) : ''}`;
  if (!isPlayer && c.hkey === key) return; // nic nowego; rywali parsujemy tylko po zmianie
  c.hkey = key;
  const laps = [];
  for (let i = 0; i < n; i++) {
    const o = 36 + i * 14;
    if (o + 14 > buf.length) break;
    laps.push({
      n: i + 1,
      t: buf.readUInt32LE(o),
      s1: buf.readUInt16LE(o + 4) + buf[o + 6] * 60000,
      s2: buf.readUInt16LE(o + 7) + buf[o + 9] * 60000,
      s3: buf.readUInt16LE(o + 10) + buf[o + 12] * 60000,
      ok: (buf[o + 13] & 1) === 1,
    });
  }
  c.laps = laps.filter((l) => l.t > 0);
  c.stints = [];
  if (hasSt) for (let k = 0; k < ns; k++) c.stints.push({ end: buf[so + k * 3], act: buf[so + k * 3 + 1], vis: buf[so + k * 3 + 2] });
  if (!isPlayer) return;
  const best = buf[32], bs1 = buf[33], bs2 = buf[34], bs3 = buf[35];
  const pick = (k, f) => (k > 0 && laps[k - 1] ? laps[k - 1][f] : 0);
  st.hist = {
    bestLap: best, best: pick(best, 't'),
    bestS1: pick(bs1, 's1'), bestS2: pick(bs2, 's2'), bestS3: pick(bs3, 's3'),
    laps: laps.slice(-12),
  };
}

// ---- Tyre sets (id 12): 20 kompletów po 10 B dla jednego auta na pakiet; zapisujemy tylko gracza
const COMPOUNDS = new Set([0, 7, 8, 16, 17, 18, 19, 20, 21, 22]);
function parseTyreSets(buf, st) {
  if (buf.length < 30 + 20 * 10 + 1 || buf[29] !== st.playerIdx) return;
  const sets = [];
  for (let k = 0; k < 20; k++) {
    const o = 30 + k * 10;
    const x = {
      k, act: buf[o], vis: buf[o + 1], wear: buf[o + 2], avail: buf[o + 3], rec: buf[o + 4],
      life: buf[o + 5], usable: buf[o + 6], delta: buf.readInt16LE(o + 7), fitted: buf[o + 9],
    };
    if (!COMPOUNDS.has(x.vis) || x.wear > 100) return; // niespójne dane: ignorujemy cały pakiet
    if (x.vis) sets.push(x);
  }
  st.tyreSets = { sets, fitted: buf[230] };
}

// Czy sesja została dojechana do końca? Gra wysyła zdarzenie SEND także przy „Powtórz sesję” i wyjściu do menu
// w trakcie, a raport ma powstawać tylko po pełnej sesji:
//   wyścig – gracz sklasyfikowany jako „ukończył” (albo ma komplet okrążeń),
//   trening / kwalifikacje – skończył się czas sesji (kwalifikacje na jedno okrążenie: przejechane okrążenie),
//   Time Trial – nigdy (nie ma końca).
export function sessionComplete(st) {
  if (!st.ended) return false;
  const me = st.cars[st.playerIdx], s = st.session;
  if (me.result === 3) return true;
  if (isRaceType(s.type)) return s.laps > 0 && me.laps.length >= s.laps;
  if (!s.type || s.type === 18) return false;
  if (s.type === 9 || s.type === 14) return me.laps.length >= 1;
  return st.endLeft != null && st.endLeft <= 5;
}

// ---------------------------------------------------------------------------
// Ładunki wysyłane do przeglądarki

// Auto jest w sesji, gdy ma pozycję i ważny status wyniku. Liczby aut z pakietu Participants (numActive) nie wolno
// używać jako zakresu slotów: gra nie układa aut w pierwszych N slotach (gracz w karierze bywa w slocie 19 przy
// 19 aktywnych autach, w lobby online w dowolnym), więc filtr „i < numActive” wycinał z list także auto gracza.
export function activeCars(st) {
  const out = [];
  for (let i = 0; i < MAX_CARS; i++) {
    const c = st.cars[i];
    if (c.pos > 0 && c.result !== 0) out.push([i, c]);
  }
  return out;
}

export function buildFast(st) {
  const pc = st.cars[st.playerIdx], t = st.tel || {}, s = st.sta || {};
  const delta = st.trk.delta;
  return {
    live: !!st.tel,
    spd: t.spd | 0, thr: r2(t.thr || 0), brk: r2(t.brk || 0), str: r2(t.str || 0), clu: t.clu | 0,
    gear: t.gear | 0, rpm: t.rpm | 0, drs: t.drs | 0, revP: t.revP | 0,
    brT: t.brT || [0, 0, 0, 0], tsT: t.tsT || [0, 0, 0, 0], tiT: t.tiT || [0, 0, 0, 0],
    eng: t.eng | 0, tp: (t.tp || [0, 0, 0, 0]).map(r1),
    cur: pc.cur, last: pc.last, s1: pc.s1, s2: pc.s2, sec: pc.sector, inv: pc.inv,
    d1: pc.d1, dl: pc.dl, dist: Math.round(pc.dist), pos: pc.pos, lap: pc.lap,
    pit: pc.pit, pits: pc.pits, pen: pc.pen, warn: pc.warn, ccw: pc.ccw, udt: pc.udt, usg: pc.usg,
    delta: delta == null ? null : r3(delta), bestTrk: st.trk.bestMs,
    fuel: r2(s.fuel || 0), cap: r1(s.cap || 0), fuelLaps: r2(s.fuelLaps || 0), mix: s.mix | 0, bias: s.bias | 0,
    tc: s.tc | 0, abs: s.abs | 0, pl: s.pl | 0, drsA: s.drsAllowed | 0,
    comp: s.vis | 0, age: s.age | 0,
    ers: Math.round(s.ers || 0), ersMode: s.ersMode | 0, ersK: Math.round(s.ersK || 0), ersH: Math.round(s.ersH || 0), ersD: Math.round(s.ersD || 0),
    gx: r2(st.g.lat), gy: r2(st.g.lon), gz: r2(st.g.vert),
    cp: activeCars(st).map(([i, c]) => [i, Math.round(c.x), Math.round(c.z), c.pos]),
    ts: r2(st.time),
  };
}

export function buildSlow(st) {
  return {
    pi: st.playerIdx, fmt: st.fmt, warn: st.warn, uid: st.uid, spec: st.spectating,
    ses: st.session,
    cars: activeCars(st).map(([i, c]) => ({
      i, n: c.name, tm: c.team, rn: c.num, ai: c.ai, pos: c.pos, lap: c.lap, last: c.last,
      d1: c.d1, dl: c.dl, pit: c.pit, res: c.result, vis: c.vis, age: c.age, pen: c.pen, td: Math.round(c.tdist),
      wr: Math.round(c.wearMax), bat: Math.round(c.ers / 4e4), fw: c.fw,
    })),
    dmg: st.damage, hist: st.hist, ev: st.events.slice(-14),
    ms: st.trk.ms ? { b: st.trk.zb, lap: st.trk.ms.lap, s: st.trk.ms.s, d: st.trk.ms.d, prev: st.trk.prevMs } : null,
  };
}
