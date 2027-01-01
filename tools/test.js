// Test spójności: symulator buduje binarne pakiety, parser je odczytuje.
// UWAGA: to sprawdza zgodność parsera z układem pól, który zakłada symulator (oba pisane
// wg specyfikacji F1 25), a nie z prawdziwą grą. Ostateczny test to jazda z włączoną telemetrią.

import assert from 'node:assert/strict';
import { createSim } from './sim.js';
import { createState, parsePacket, buildFast, buildSlow } from '../lib/parser.js';
import { makeMatcher } from '../lib/ipmatch.js';
import { fuelMargin } from '../public/fmt.js';

const sim = createSim({ rate: 30 });
const st = createState();
let lastTruth = null, packets = 0;
const sizes = new Map();

for (let f = 0; f < 30 * 330; f++) { // ~5,5 minuty symulowanej jazdy
  const { packets: pk } = sim.tick();
  for (const p of pk) { parsePacket(p, st); packets++; sizes.set(p[6], p.length); }
  lastTruth = sim.S.truth;
}

const fast = buildFast(st), slow = buildSlow(st);

// 1) wartości chwilowe zgodne z prawdą z symulatora
assert.equal(fast.spd, lastTruth.spd, 'prędkość');
assert.equal(fast.gear, lastTruth.gear, 'bieg');
assert.equal(fast.rpm, lastTruth.rpm, 'obroty');
assert.ok(Math.abs(fast.thr - lastTruth.thr) < 0.01, 'gaz');
assert.ok(Math.abs(fast.brk - lastTruth.brk) < 0.01, 'hamulec');
assert.equal(fast.revP, lastTruth.revP, 'rev lights');
assert.equal(fast.lap, lastTruth.lap, 'numer okrążenia');

// 2) uczestnicy, pozycje, sesja
assert.equal(slow.cars.length, 20, 'liczba aut');
assert.equal(slow.pi, 3, 'indeks gracza');
assert.equal(slow.cars.find((c) => c.i === 3).n, 'Dominik', 'imię gracza');
const positions = slow.cars.map((c) => c.pos).sort((a, b) => a - b);
assert.deepEqual(positions, Array.from({ length: 20 }, (_, i) => i + 1), 'pozycje 1..20 bez duplikatów');
assert.equal(slow.ses.laps, 5); assert.equal(slow.ses.type, 15); assert.equal(slow.ses.track, 7);
assert.ok(Math.abs(slow.ses.len - 5300) <= 1, 'długość toru');

// 2a) auta nie zajmują pierwszych N slotów (kariera: gracz w slocie 19 przy 19 aktywnych, lobby online: dowolny slot),
// więc liczba aktywnych aut mniejsza niż indeks gracza nie może wycinać go z klasyfikacji ani z mapy
{
  const keep = st.numActive; st.numActive = 2;
  const s2 = buildSlow(st), f2 = buildFast(st);
  assert.equal(s2.cars.length, 20, 'lista aut nie zależy od numActive');
  assert.ok(s2.cars.some((c) => c.i === 3), 'gracz na liście aut mimo numActive < indeks gracza');
  assert.equal(f2.cp.length, 20, 'pozycje na mapie nie zależą od numActive');
  st.numActive = keep;
}

// 3) historia okrążeń i najlepszy czas
assert.ok(slow.hist && slow.hist.laps.length >= 3, 'historia okrążeń');
assert.ok(slow.hist.best > 60000 && slow.hist.best < 140000, `najlepsze okrążenie ${slow.hist.best}`);
const manual = Math.min(...sim.S.hist.filter((l) => l.ok).map((l) => l.t));
assert.equal(slow.hist.best, manual, 'najlepszy czas = z symulatora');

// 4) delta do najlepszego okrążenia pojawia się po pierwszym kompletnym okrążeniu
assert.ok(fast.bestTrk > 0, 'zapisano trace najlepszego okrążenia');
assert.ok(fast.delta == null || Math.abs(fast.delta) < 5, `delta ${fast.delta}`);

// 5) zdarzenia, uszkodzenia, paliwo, ERS, opony
assert.ok(st.events.some((e) => e.c === 'FTLP'), 'zdarzenie FTLP'); assert.ok(slow.ev.some((e) => e.c === 'OVTK'), 'zdarzenie OVTK');
assert.ok(slow.dmg && slow.dmg.rw === 4 && slow.dmg.eng === 12, 'uszkodzenia');
assert.ok(fast.fuel > 0 && fast.fuel < (sim.S.laps + 1.2) * 1.65, `paliwo ${fast.fuel}`);
assert.ok(Math.abs(fuelMargin(fast.fuelLaps, fast.fuel, 1.65, 5 - (sim.S.cars[3].tau / sim.S.trk.total)) - (fast.fuel / 1.65 - (5 - sim.S.cars[3].tau / sim.S.trk.total))) < 0.2, 'zapas paliwa z symulatora (wartość MFD)');
assert.ok(fast.ers >= 0 && fast.ers <= 4e6, 'ERS');
assert.ok(fast.tsT.every((t) => t > 70 && t < 130), 'temperatury opon');
assert.equal(fast.comp, 16, 'mieszanka (soft)');
assert.ok(fast.cp.length === 20, 'pozycje aut na mapie');

// 6) zły format pakietu jest odrzucany z komunikatem, bez wyjątku
const bad = Buffer.from(sim.packets.telemetry()); bad.writeUInt16LE(2024, 0);
parsePacket(bad, st);
assert.ok(st.warn && st.warn.includes('2024'), 'ostrzeżenie o formacie');
parsePacket(sim.packets.telemetry(), st);
assert.equal(st.warn, null, 'ostrzeżenie znika po poprawnym pakiecie');

// 7) pakiety uszkodzone/obcięte nie wywalają parsera
for (const id of [0, 1, 2, 3, 4, 6, 7, 10, 11, 12]) {
  const full = Buffer.alloc(40); full.writeUInt16LE(2025, 0); full[6] = id;
  assert.doesNotThrow(() => parsePacket(full, st), `obcięty pakiet ${id}`);
}

// 7a) komplety opon: śmieciowe dane (nieznana mieszanka, zużycie > 100%) są odrzucane, poprawne przyjmowane
{
  const stT = createState(); for (let f = 0; f < 60; f++) for (const p of sim.tick().packets) parsePacket(p, stT);
  const good = Buffer.from(sim.packets.tyreSets()); parsePacket(good, stT);
  assert.equal(stT.tyreSets.sets.length, 10, 'komplety opon');
  const junk = Buffer.from(good); junk[31] = 99; stT.tyreSets = null; parsePacket(junk, stT);
  assert.equal(stT.tyreSets, null, 'odrzucony pakiet z nieznaną mieszanką');
  for (let n = 30; n < 231; n += 23) assert.doesNotThrow(() => parsePacket(good.subarray(0, n), createState()), `obcięty pakiet opon ${n}`);
}

// 7b) zapas paliwa: obie możliwe interpretacje pola „paliwo w okrążeniach” dają ten sam wynik
for (const [need, burn, laps] of [[20, 1.6, 21], [1, 1.6, 2], [45, 1.75, 44.2], [0.5, 1.7, 0.9]]) {
  const kg = laps * burn, expect = laps - need;
  assert.ok(Math.abs(fuelMargin(laps, kg, burn, need) - expect) < 1e-9, `paliwo (pełne okrążenia) need=${need}`);
  assert.ok(Math.abs(fuelMargin(laps - need, kg, burn, need) - expect) < 1e-9, `paliwo (zapas z MFD) need=${need}`);
}

// 7c) uczestnicy w układzie F1 25 (57 B na auto, nazwa do 32 znaków)
const pp = sim.packets.participants();
assert.equal(pp.length, 1284, 'rozmiar pakietu uczestników F1 25');
const stP = createState(); parsePacket(pp, stP);
assert.equal(stP.cars[3].name, 'Dominik'); assert.equal(stP.cars[0].name, 'VERSTAPPEN');

// 7d) tryb widza (indeks 255) nie podmienia auta gracza; UID 0 nie kasuje sesji
const stS = createState(); for (let f = 0; f < 60; f++) for (const p of sim.tick().packets) parsePacket(p, stS);
const spec = Buffer.from(sim.packets.lap()); spec[27] = 255; parsePacket(spec, stS);
assert.equal(stS.playerIdx, 3, 'indeks gracza po pakiecie z 255'); assert.ok(stS.spectating);
const zero = Buffer.from(sim.packets.lap()); zero.writeBigUInt64LE(0n, 7); const lapsBefore = stS.cars[3].lap; parsePacket(zero, stS);
assert.equal(stS.cars[3].lap, lapsBefore, 'UID 0 nie kasuje danych'); assert.ok(stS.uid !== '0');

// 8) filtr IP
const m = makeMatcher(['203.0.113.3', '192.168.0.0/16', '::1']);
assert.ok(m('203.0.113.3') && m('::ffff:203.0.113.3') && m('192.168.44.5') && m('::1'));
assert.ok(!m('203.0.113.4') && !m('8.8.8.8') && !m('192.169.0.1') && !m('::2'));

console.log('OK  pakiety:', packets, ' rozmiary:', [...sizes].map(([k, v]) => `${k}:${v}`).join(' '));
console.log('OK  najlepsze okrążenie (sim):', (slow.hist.best / 1000).toFixed(3), 's  delta:', fast.delta, ' okr.:', fast.lap, ' poz.:', fast.pos);
