// Rejestrator i odtwarzacz surowych pakietów UDP z gry.
//
// Po co: aplikacji nie da się rozwijać „na sucho” bez gry, a symulator powstał z tego samego opisu formatu co parser,
// więc nie wyłapie pomyłek w samym opisie. Nagranie prawdziwej sesji pozwala odtworzyć ją dowolną liczbę razy:
//   node server.js --record                 nagrywa wszystko, co przychodzi z gry, do data/recordings/*.f1rec.gz
//   node server.js --replay plik.f1rec.gz   odtwarza nagranie tak, jakby gra jechała na żywo (REPLAY_SPEED=8 przyspiesza)
//   node tools/record.js plik.f1rec.gz      przepuszcza nagranie przez parser i analizę i wypisuje podsumowanie
//
// Format pliku (gzip): nagłówek "F1REC1\n", potem rekordy [u32 ms od startu][u16 długość][pakiet].
// Godzina jazdy przy 30 Hz to ok. 600 MB surowych danych, po kompresji zwykle kilkakrotnie mniej.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const MAGIC = Buffer.from('F1REC1\n', 'latin1');

export function createRecorder(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const gz = zlib.createGzip({ level: 6 });
  const out = fs.createWriteStream(file);
  gz.pipe(out);
  gz.write(MAGIC);
  const t0 = Date.now();
  let n = 0, bytes = 0;
  return {
    file,
    get packets() { return n; },
    get bytes() { return bytes; },
    write(buf) {
      if (buf.length > 65535) return;
      const h = Buffer.allocUnsafe(6);
      h.writeUInt32LE((Date.now() - t0) >>> 0, 0); h.writeUInt16LE(buf.length, 4);
      gz.write(h); gz.write(buf);
      n++; bytes += buf.length;
    },
    close() { return new Promise((resolve) => { out.on('close', resolve); gz.end(); }); },
  };
}

// Asynchroniczny generator rekordów { t (ms od startu nagrania), buf }. Czyta strumieniowo, więc długie nagrania
// nie lądują w całości w pamięci.
export async function* readRecording(file) {
  const src = fs.createReadStream(file).pipe(zlib.createGunzip());
  let buf = Buffer.alloc(0), head = false;
  for await (const chunk of src) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    if (!head) {
      if (buf.length < MAGIC.length) continue;
      if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('To nie jest nagranie F1 Telemetria (zły nagłówek pliku).');
      buf = buf.subarray(MAGIC.length); head = true;
    }
    let o = 0;
    while (buf.length - o >= 6) {
      const len = buf.readUInt16LE(o + 4);
      if (buf.length - o < 6 + len) break;
      yield { t: buf.readUInt32LE(o), buf: buf.subarray(o + 6, o + 6 + len) };
      o += 6 + len;
    }
    buf = buf.subarray(o);
  }
}

// Odtwarzanie w czasie rzeczywistym (lub przyspieszone): woła onPacket(buf) w odstępach z nagrania.
export async function replay(file, onPacket, { speed = 1 } = {}) {
  const t0 = Date.now();
  let n = 0;
  for await (const r of readRecording(file)) {
    const wait = r.t / speed - (Date.now() - t0);
    if (wait > 2) await new Promise((res) => setTimeout(res, wait));
    onPacket(r.buf); n++;
  }
  return n;
}

// ---- uruchomienie z wiersza poleceń: szybki przebieg nagrania przez parser i analizę
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) { console.error('Użycie: node tools/record.js nagranie.f1rec.gz'); process.exit(1); }
  const { createState, parsePacket, activeCars, sessionComplete } = await import('../lib/parser.js');
  const { analyze, summarize } = await import('../lib/analysis.js');
  const st = createState();
  const sizes = new Map();
  let n = 0, lastT = 0, sessions = 0, uid = '';
  const report = () => {
    if (!st.uid) return;
    const s = summarize(st), a = analyze(st);
    console.log(`\nSesja ${++sessions}: tor ${st.session.track}, typ ${st.session.type}, okrążeń gracza ${s.meta.lapsDone}${st.session.laps ? `/${st.session.laps}` : ''}, pełna: ${sessionComplete(st) ? 'tak' : 'nie'}`);
    console.log(`  aut na liście: ${activeCars(st).length} (gracz w slocie ${st.playerIdx}, na liście: ${activeCars(st).some(([i]) => i === st.playerIdx) ? 'tak' : 'NIE'}), pozycja P${s.result.pos}`);
    console.log(`  stinty gracza: ${s.stints.map((x) => `${x.from}-${x.to}`).join(' ') || '–'}; zmierzone postoje stawki: ${s.pits.nField}${s.pits.field != null ? ` (mediana ${s.pits.field} s)` : ''}`);
    console.log(`  spalanie: ${a.fuel.burn} kg/okr. (${a.fuel.src}); zakręty: ${s.corners ? s.corners.corners.length : '–'}; komplety opon: ${st.tyreSets ? st.tyreSets.sets.length : '–'}; prognoza: ${st.session.fc.length} próbek`);
    for (const x of s.insights) console.log(`  · ${x.t}`);
  };
  st.onEnd = report; // zmiana sesji w nagraniu
  for await (const r of readRecording(file)) {
    parsePacket(r.buf, st); n++; lastT = r.t;
    sizes.set(r.buf[6], r.buf.length);
    if (st.uid !== uid) uid = st.uid;
  }
  report();
  console.log(`\nPakietów: ${n}, czas nagrania: ${(lastT / 60000).toFixed(1)} min, uszkodzonych: ${st.stats.bad}`);
  console.log(`Rozmiary pakietów (id:bajty): ${[...sizes].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}:${v}`).join(' ')}`);
  if (st.warn) console.log(`Ostrzeżenie parsera: ${st.warn}`);
}
