// Serwer telemetrii F1 25: UDP z gry -> Server-Sent Events -> PWA w przeglądarce.
// Zero zależności npm (tylko moduły wbudowane w Node 18+).
//
// Zmienne środowiskowe:
//   HTTP_PORT   port WWW (domyślnie 8080)
//   UDP_PORT    port UDP, na który gra wysyła telemetrię (domyślnie 20777)
//   HOST        adres nasłuchu (domyślnie 0.0.0.0 = tylko IPv4)
//   ALLOW_IPS   lista IP/CIDR uprawnionych do WWW (np. "203.0.113.3,192.168.0.0/16")
//   GAME_IPS    lista IP/CIDR, z których przyjmujemy UDP z gry (domyślnie = ALLOW_IPS)
//   TRUST_PROXY 1 = czytaj IP klienta z X-Forwarded-For (tylko za reverse proxy!)
//   TLS_CERT, TLS_KEY  ścieżki do certyfikatu i klucza (opcjonalny HTTPS)
//   DATA_DIR    katalog danych (domyślnie ./data): układ, logo, raporty, geometria torów
//   SAVE_PARTIAL 1 = zapisuj raporty także z sesji przerwanych (domyślnie tylko z dojechanych do końca)
//   --demo      uruchamia wbudowany symulator jazdy (bez gry)
//   --record    (lub RECORD=1) nagrywa surowe pakiety z gry do DATA_DIR/recordings/*.f1rec.gz
//   --replay P  odtwarza nagranie P zamiast słuchać gry (REPLAY_SPEED=8 przyspiesza); dane trafiają do DATA_DIR/replay/

import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createState, parsePacket, buildFast, buildSlow, sessionComplete, PID } from './lib/parser.js';
import { makeMatcher, parseList, normalizeIp, PRIVATE_DEFAULT } from './lib/ipmatch.js';
import { analyze, summarize } from './lib/analysis.js';
import { DEFS_V } from './lib/corners.js';
import { createRecorder, replay } from './tools/record.js';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dir, 'public');
const DEMO = process.argv.includes('--demo');
const argVal = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
const REPLAY = argVal('--replay');
const RECORD = !DEMO && !REPLAY && (process.argv.includes('--record') || process.env.RECORD === '1');
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dir, 'data');
// tryb demo nie zapisuje raportów ani geometrii torów obok prawdziwych (symulator udaje tor o realnym numerze)
const RUN = DEMO ? path.join(DATA, 'demo') : REPLAY ? path.join(DATA, 'replay') : DATA;
const LAYOUT_FILE = path.join(DATA, 'layout.json');
const SESSIONS = path.join(RUN, 'sessions');
const LOGOS = path.join(DATA, 'logos');
const TRACKS = path.join(RUN, 'tracks');
const LOGO_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
const LOGO_MAX = 1536 * 1024;
const KEEP_SESSIONS = 40;
// raport zapisujemy tylko po sesji dojechanej do końca; SAVE_PARTIAL=1 zapisuje także przerwane (restart, wyjście do menu)
const SAVE_PARTIAL = process.env.SAVE_PARTIAL === '1';

const env = process.env;
const HTTP_PORT = Number(env.HTTP_PORT || 8080);
const UDP_PORT = Number(env.UDP_PORT || 20777);
const HOST = env.HOST || '0.0.0.0';
const TRUST_PROXY = env.TRUST_PROXY === '1';

// wynik filtra IP zapamiętujemy per adres: UDP z gry to setki pakietów na sekundę z jednego źródła
const memo = (fn) => { const m = new Map(); return (ip) => { let v = m.get(ip); if (v === undefined) { v = fn(ip); if (m.size > 256) m.clear(); m.set(ip, v); } return v; }; };
const allowList = parseList(env.ALLOW_IPS);
const explicitAllow = allowList.length > 0;
const webAllowed = memo(makeMatcher(explicitAllow ? allowList : PRIVATE_DEFAULT));
let gameList = parseList(env.GAME_IPS);
if (!gameList.length) gameList = explicitAllow ? allowList : PRIVATE_DEFAULT;
if (DEMO) gameList = [...new Set([...gameList, '127.0.0.0/8'])];
const gameAllowed = memo(makeMatcher(gameList));

const st = createState();
const clients = new Set();
let fastDirty = false, slowDirty = true;
let ppsCount = 0, pps = 0;

// ---------------------------------------------------------------- UDP
// bez reuseAddr: na Windows dwa programy na tym samym porcie (np. SimHub) dzieliłyby pakiety po cichu
const rec = RECORD ? createRecorder(path.join(DATA, 'recordings', `${new Date().toISOString().replace(/[:.]/g, '-')}.f1rec.gz`)) : null;
function onPacket(msg, from) {
  st.stats.lastAt = Date.now();
  st.stats.packets++;
  st.stats.src = from;
  st.stats.bytes += msg.length;
  ppsCount++;
  if (rec) rec.write(msg);
  try {
    const id = parsePacket(msg, st);
    if (id == null) return;
    if (id === PID.MOTION || id === PID.LAP || id === PID.TELEMETRY || id === PID.STATUS) fastDirty = true;
    else slowDirty = true;
  } catch (e) {
    st.stats.bad++;
  }
}
const udp = dgram.createSocket({ type: 'udp4', reuseAddr: false });
udp.on('message', (msg, rinfo) => {
  if (!gameAllowed(rinfo.address)) { st.stats.dropped++; return; }
  onPacket(msg, rinfo.address);
});
udp.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`Port UDP ${UDP_PORT} jest zajęty. Czy telemetria już działa w innym oknie albo inny program (np. SimHub) nasłuchuje na tym porcie? Zamknij go lub ustaw UDP_PORT i ten sam port w grze.`);
  else console.error('Błąd UDP:', e.message);
  process.exit(1);
});
// przy odtwarzaniu nagrania nie zajmujemy portu gry (może na nim działać druga, prawdziwa kopia)
if (!REPLAY) udp.bind(UDP_PORT, HOST, () => console.log(`UDP   nasłuch na ${HOST}:${UDP_PORT}`));

// ---------------------------------------------------------------- SSE
const frame = (event, data) => `event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`;
const sse = (res, event, data) => res.write(frame(event, data));
function broadcast(event, data) {
  if (!clients.size) return;
  const msg = frame(event, data);
  for (const res of clients) {
    if (res.writableLength > 1_000_000) { res.destroy(); clients.delete(res); continue; } // klient nie nadąża (uśpiony iPad)
    res.write(msg);
  }
}
const health = () => ({
  ageMs: st.stats.lastAt ? Date.now() - st.stats.lastAt : null,
  pps, packets: st.stats.packets, dropped: st.stats.dropped, bad: st.stats.bad,
  fmt: st.fmt, src: st.stats.src, warn: st.warn, clients: clients.size, demo: DEMO, replay: !!REPLAY, rec: rec ? rec.packets : null, ended: st.ended, done: sessionComplete(st),
});

// ładunki budujemy tylko, gdy ktoś ogląda (bez klientów serwer tylko odbiera i parsuje UDP)
setInterval(() => { if (fastDirty && clients.size) { fastDirty = false; broadcast('t', buildFast(st)); } }, 33);
setInterval(() => { if (slowDirty && clients.size) { slowDirty = false; broadcast('s', buildSlow(st)); } }, 250);
setInterval(() => { pps = ppsCount; ppsCount = 0; if (clients.size) broadcast('h', health()); }, 1000);
setInterval(() => { for (const r of clients) r.write(': ping\n\n'); }, 15000);

// Analiza strategii: liczona co ~1 s i tylko gdy ktoś ogląda; wysyłana tylko po zmianie.
// Analiza zakrętów (ok. 13 KB) zmienia się raz na okrążenie, więc idzie osobnym zdarzeniem 'c' tylko po zmianie,
// a nie co sekundę razem z resztą analizy.
let lastA = null, lastC = null, lastCObj;
function runAnalysis() {
  if (!clients.size || !st.tel && !st.cars[st.playerIdx].laps.length) return;
  try {
    const a = analyze(st), corners = a.corners ?? null;
    delete a.corners;
    if (corners !== lastCObj) { lastCObj = corners; lastC = JSON.stringify(corners); broadcast('c', lastC); }
    const json = JSON.stringify(a);
    if (json !== lastA) { lastA = json; broadcast('a', json); }
  } catch (e) { console.error('Analiza:', e.message); }
}
setInterval(runAnalysis, 1000);

// ---------------------------------------------------------------- geometria torów (zarys + zakręty)
// Definicje zakrętów powstają z najlepszego okrążenia i są zapisywane per tor, więc numeracja zakrętów
// i mapa toru są takie same w każdej sesji i na każdym urządzeniu (mapa przychodzi z serwera, zdarzenie 'g').
let geoKey = '', geo = null;
const trackFile = (id) => path.join(TRACKS, `${id}.json`);
function geoPayload() {
  const d = st.trackDefs;
  if (!d || !d.pts) return { track: st.session.track, pts: null, corners: [], zones: [] };
  const at = (i) => d.pts[Math.min(d.pts.length - 1, Math.round(i / 2))];
  return {
    track: st.session.track, step: 20, pts: d.pts, zones: d.zones,
    corners: d.corners.map((c) => ({ k: c.k, at: c.apex * 10, x: at(c.apex)[0], z: at(c.apex)[1], flat: c.flat })),
  };
}
function syncTrack() {
  const id = st.session.track;
  const key = `${id}:${st.session.len}`;
  if (id >= 0 && key !== geoKey) {
    geoKey = key; st.trackDefs = null; st.zones = null;
    try {
      const d = JSON.parse(fs.readFileSync(trackFile(id), 'utf8'));
      if (d.v === DEFS_V && Math.abs(d.n * 10 - st.session.len) < 60) { st.trackDefs = d; st.zones = d.zones; }
    } catch { /* tor jeszcze nieznany: definicje powstaną po pierwszym ważnym okrążeniu */ }
    geo = geoPayload(); broadcast('g', geo);
  }
  if (st.defsNew && id >= 0) {
    st.defsNew = false;
    try {
      fs.mkdirSync(TRACKS, { recursive: true });
      fs.writeFileSync(trackFile(id), JSON.stringify(st.trackDefs));
      console.log(`Zapisano geometrię toru ${id}: ${st.trackDefs.corners.length} zakrętów`);
    } catch (e) { console.error('Zapis toru:', e.message); }
    geo = geoPayload(); broadcast('g', geo);
  }
}
setInterval(syncTrack, 1000);

// Migawka podsumowania po zakończeniu sesji (do późniejszego przeglądania).
function saveSnapshot() {
  if (!SAVE_PARTIAL && !sessionComplete(st)) { console.log('Sesja przerwana przed końcem: raport nie został zapisany.'); return; }
  try {
    const sum = summarize(st);
    if (sum.meta.lapsDone < 2) return;
    fs.mkdirSync(SESSIONS, { recursive: true });
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}_${String(st.uid).slice(-6)}`;
    fs.writeFileSync(path.join(SESSIONS, `${id}.json`), JSON.stringify({ id, ...sum }));
    const files = fs.readdirSync(SESSIONS).filter((f) => f.endsWith('.json')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP_SESSIONS))) fs.unlinkSync(path.join(SESSIONS, f));
    console.log(`Zapisano podsumowanie sesji: ${id}`);
  } catch (e) { console.error('Zapis podsumowania:', e.message); }
}
setInterval(() => {
  if (st.ended && !st.saved && Date.now() - st.endedAt > 4000) { st.saved = true; saveSnapshot(); }
}, 1000);
// sesja zmieniona bez zdarzenia SEND (np. wyjście z treningu do menu): parser woła to przed wyzerowaniem stanu
st.onEnd = () => { st.saved = true; saveSnapshot(); };

// ---------------------------------------------------------------- HTTP
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

const GZIP_EXT = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg']);
const gzCache = new Map();

function clientIp(req) {
  if (TRUST_PROXY) {
    const xff = req.headers['x-forwarded-for'];
    if (xff) return normalizeIp(String(xff).split(',')[0]);
  }
  return normalizeIp(req.socket.remoteAddress);
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBuf(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const readBody = async (req, limit = 262144) => (await readBuf(req, limit)).toString('utf8');

// Rozpoznanie typu obrazu po zawartości (nie ufamy nagłówkowi Content-Type).
function sniffImage(b) {
  if (b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  const head = b.subarray(0, 2048).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'svg';
  return null;
}
const logoFile = (key) => {
  for (const ext of Object.keys(LOGO_TYPES)) { const f = path.join(LOGOS, `${key}.${ext}`); if (fs.existsSync(f)) return { f, ext }; }
  return null;
};

async function handle(req, res) {
  const ip = clientIp(req);
  if (!webAllowed(ip)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403');
    return;
  }
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (p === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write('retry: 1000\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    sse(res, 'h', health());
    sse(res, 's', buildSlow(st));
    if (st.tel) sse(res, 't', buildFast(st));
    if (lastC) sse(res, 'c', lastC);
    if (lastA) sse(res, 'a', lastA);
    if (geo) sse(res, 'g', geo);
    return;
  }

  if (p === '/api/status') return sendJson(res, 200, { ...health(), seen: st.seen, session: st.session });

  if (p === '/api/summary') {
    const id = url.searchParams.get('id');
    if (id) {
      if (!/^[\w-]+$/.test(id)) return sendJson(res, 400, { error: 'bad id' });
      try { return sendJson(res, 200, JSON.parse(fs.readFileSync(path.join(SESSIONS, `${id}.json`), 'utf8'))); }
      catch { return sendJson(res, 404, { error: 'not found' }); }
    }
    return sendJson(res, 200, { id: null, ...summarize(st) });
  }

  if (p === '/api/sessions') {
    let list = [];
    try {
      list = fs.readdirSync(SESSIONS).filter((f) => f.endsWith('.json')).sort().reverse().map((f) => {
        const j = JSON.parse(fs.readFileSync(path.join(SESSIONS, f), 'utf8'));
        return { id: j.id, at: j.meta.at, track: j.meta.track, type: j.meta.type, laps: j.meta.lapsDone, pos: j.result.pos, grid: j.result.grid };
      });
    } catch { /* brak katalogu = brak zapisanych sesji */ }
    return sendJson(res, 200, list);
  }

  if (p === '/api/logos') {
    let keys = [];
    try { keys = fs.readdirSync(LOGOS).map((f) => f.split('.')[0]); } catch { /* brak katalogu */ }
    return sendJson(res, 200, keys);
  }

  // Logo zespołu wgrane przez użytkownika (aplikacja nie dołącza żadnych logo)
  if (p === '/api/logo') {
    const key = url.searchParams.get('team') || '';
    if (!/^[a-z0-9]{1,12}$/.test(key)) return sendJson(res, 400, { error: 'bad team' });
    if (req.method === 'GET') {
      const hit = logoFile(key);
      if (!hit) { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end(); return; }
      res.writeHead(200, {
        'Content-Type': LOGO_TYPES[hit.ext], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
      res.end(fs.readFileSync(hit.f));
      return;
    }
    if (req.method === 'PUT') {
      try {
        const buf = await readBuf(req, LOGO_MAX);
        const ext = sniffImage(buf);
        if (!ext) return sendJson(res, 415, { error: 'Obsługiwane formaty: PNG, JPG, WebP, SVG' });
        fs.mkdirSync(LOGOS, { recursive: true });
        const old = logoFile(key); if (old) fs.unlinkSync(old.f);
        fs.writeFileSync(path.join(LOGOS, `${key}.${ext}`), buf);
        return sendJson(res, 200, { ok: true, type: ext });
      } catch (e) { return sendJson(res, 413, { error: 'Plik jest za duży (maks. 1,5 MB)' }); }
    }
    if (req.method === 'DELETE') {
      const old = logoFile(key); if (old) fs.unlinkSync(old.f);
      return sendJson(res, 200, { ok: true });
    }
    res.writeHead(405); res.end(); return;
  }

  if (p === '/api/layout') {
    if (req.method === 'GET') {
      try { return sendJson(res, 200, JSON.parse(fs.readFileSync(LAYOUT_FILE, 'utf8'))); }
      catch { res.writeHead(204, { 'Cache-Control': 'no-store' }); res.end(); return; }
    }
    if (req.method === 'PUT') {
      try {
        const obj = JSON.parse(await readBody(req));
        if (!obj || typeof obj !== 'object' || !Array.isArray(obj.pages)) throw new Error('bad layout');
        fs.mkdirSync(DATA, { recursive: true });
        const tmp = `${LAYOUT_FILE}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(obj));
        fs.renameSync(tmp, LAYOUT_FILE);
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message || e) });
      }
    }
    res.writeHead(405); res.end(); return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }

  let rel = decodeURIComponent(p);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); res.end(); return; }
  // ETag z rozmiaru i daty pliku: przeglądarka pyta przy każdym otwarciu, ale niezmieniony plik wraca jako 304 bez treści.
  // Pliki tekstowe wysyłamy skompresowane (gzip), wynik kompresji trzymamy w pamięci do zmiany pliku.
  let stat;
  try { stat = fs.statSync(file); if (!stat.isFile()) throw new Error('not a file'); }
  catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404'); return; }
  const ext = path.extname(file).toLowerCase();
  const etag = `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
  const longCache = ext === '.woff2' || ext === '.png';
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': longCache ? 'public, max-age=604800' : 'no-cache', ETag: etag };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
  const gz = GZIP_EXT.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  if (GZIP_EXT.has(ext)) headers.Vary = 'Accept-Encoding';
  let body;
  if (gz) {
    const hit = gzCache.get(file);
    if (hit && hit.etag === etag) body = hit.buf;
    else { body = zlib.gzipSync(fs.readFileSync(file)); gzCache.set(file, { etag, buf: body }); }
    headers['Content-Encoding'] = 'gzip';
  } else body = fs.readFileSync(file);
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

const useTls = env.TLS_CERT && env.TLS_KEY;
const onRequest = (req, res) => {
  handle(req, res).catch(() => { try { res.writeHead(400); res.end(); } catch { /* połączenie już zamknięte */ } });
};
const server = useTls
  ? https.createServer({ cert: fs.readFileSync(env.TLS_CERT), key: fs.readFileSync(env.TLS_KEY) }, onRequest)
  : http.createServer(onRequest);
server.on('clientError', (e, sock) => sock.destroy());
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`Port WWW ${HTTP_PORT} jest zajęty przez inny program. Zamknij go albo uruchom z innym portem (HTTP_PORT=8081).`);
  else console.error('Błąd serwera WWW:', e.message);
  process.exit(1);
});
server.listen(HTTP_PORT, HOST, async () => {
  const scheme = useTls ? 'https' : 'http';
  console.log(`WWW   ${scheme}://${HOST}:${HTTP_PORT}`);
  const nets = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal);
  for (const n of nets) console.log(`      ${scheme}://${n.address}:${HTTP_PORT}`);
  console.log(`Dostęp WWW:  ${explicitAllow ? allowList.join(', ') : 'tylko sieci lokalne/prywatne (ustaw ALLOW_IPS na VPS!)'}`);
  console.log(`UDP z gry:   ${gameList.join(', ')}`);
  if (!explicitAllow) console.log('UWAGA: ALLOW_IPS nie jest ustawione, więc z internetu nikt się nie połączy. Na VPS ustaw ALLOW_IPS i GAME_IPS.');
  if (DEMO) {
    const { startSim } = await import('./tools/sim.js');
    // DEMO_TYPE (rodzaj sesji: 15 = wyścig, 1 = trening 1, 5 = kwalifikacje 1), DEMO_RAIN (deszcz za N minut), DEMO_LAPS (okrążenia wyścigu), DEMO_SPEED (przyspieszenie czasu), DEMO_SC=od-do (okrążenia SC) lub off
    const type = Number(env.DEMO_TYPE || 15), rain = env.DEMO_RAIN ? Number(env.DEMO_RAIN) : null;
    const scEnv = (env.DEMO_SC || (type >= 15 && type <= 17 ? '8-9' : 'off')); // samochód bezpieczeństwa tylko w wyścigu
    const sc = /^\d+-\d+$/.test(scEnv) ? scEnv.split('-').map(Number) : null;
    // na treningu/kwalifikacjach symulator popełnia różne błędy w zakrętach, żeby było co analizować
    startSim({ host: '127.0.0.1', port: UDP_PORT, rate: 30, laps: Number(env.DEMO_LAPS || 15), type, speed: Number(env.DEMO_SPEED || 4), sc, rainIn: rain, cornerNoise: type < 15 || type > 17 });
    console.log('Tryb DEMO: symulator wysyła pakiety UDP do samego siebie.');
  }
  if (rec) console.log(`Nagrywanie pakietów do ${rec.file}`);
  if (REPLAY) {
    const speed = Number(env.REPLAY_SPEED) > 0 ? Number(env.REPLAY_SPEED) : 1;
    console.log(`Odtwarzanie nagrania ${REPLAY} (prędkość x${speed}); raporty i tory trafiają do ${RUN}`);
    replay(REPLAY, (buf) => onPacket(buf, 'nagranie'), { speed })
      .then((n) => console.log(`Koniec nagrania: ${n} pakietów. Serwer działa dalej, raport jest dostępny w aplikacji.`))
      .catch((e) => console.error('Odtwarzanie:', e.message));
  }
});

process.on('uncaughtException', (e) => console.error('Nieobsłużony błąd:', e));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
  console.log('\nZamykanie…');
  // nagranie musi zostać domknięte (gzip), inaczej końcówka pliku byłaby nieczytelna
  if (rec) { rec.close().then(() => { console.log(`Nagranie zapisane: ${rec.file} (${rec.packets} pakietów)`); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); } else process.exit(0);
});
