// Komunikaty dla kierowcy: wykrywa sytuacje, na które trzeba zareagować w trakcie jazdy.
// Czysta logika bez DOM (testowana w node). step(S, now, opt) zwraca:
//   active – sytuacje trwające teraz (lista w widżecie „Komunikaty” i miganie powiązanych widżetów),
//   fresh  – nowe sytuacje do pokazania jako duży baner (każda tylko raz, na początku),
//   log    – ostatnie banery (historia w widżecie), counts – liczniki ostrzeżeń i kar.
// Poziomy: info (niebieski), warn (żółty), crit (czerwony).

import { isRace, WEATHER, INFRINGE, U } from './fmt.js';

export const RANK = { info: 0, warn: 1, crit: 2 };
const WHEEL = ['tył L', 'tył P', 'przód L', 'przód P'];
const REBANNER = 90e3; // ta sama sytuacja (zgaszona i zapalona ponownie) wraca na baner najwcześniej po 90 s

export function createAlerts() {
  let m = null; // pamięć między krokami; zerowana przy nowej sesji
  const reset = (uid) => {
    m = {
      uid, first: true, sc: 0, cnt: null, why: null, pits: new Map(), evSeen: new Set(),
      on: new Map(), banned: new Map(), hold: new Map(), hot: null, log: [],
    };
  };

  // histereza: warunek musi trwać `ms`, a gaśnie dopiero gdy spełniony jest warunek wyłączenia
  function latch(id, onCond, offCond, now, ms = 0) {
    const h = m.hold.get(id) || { on: false, since: 0 };
    if (!h.on) {
      if (onCond) { if (!h.since) h.since = now; if (now - h.since >= ms) h.on = true; } else h.since = 0;
    } else if (offCond) { h.on = false; h.since = 0; }
    m.hold.set(id, h);
    return h.on;
  }

  function step(S, now = Date.now(), opt = {}) {
    const ses = S.s && S.s.ses;
    if (!ses) return { active: [], fresh: [], log: [], counts: null };
    const uid = `${S.s.uid ?? ''}:${ses.type}:${ses.track}`;
    if (!m || m.uid !== uid) reset(uid);
    const t = S.t || {}, a = S.a || null, pi = S.s.pi;
    const race = isRace(ses.type);
    const live = !!t.live;
    const me = (S.s.cars || []).find((c) => c.i === pi);
    const nameOf = (i) => { const c = S.s.cars.find((k) => k.i === i); return c && c.n ? c.n : `Auto ${i + 1}`; };
    const act = [], fresh = [];
    const cur = (id, lvl, title, text, w = [], o = {}) => act.push({ id, lvl, title, text, w, banner: o.banner !== false, big: !!o.big });
    const once = (id, lvl, title, text, w = [], o = {}) => fresh.push({ id, lvl, title, text, w, big: !!o.big, at: now, lap: t.lap || 0 });

    // ------------------------------------------------ neutralizacja i czerwona flaga
    const sc = ses.sc | 0;
    const pitTxt = () => {
      const p = a && a.pit;
      if (!race || !p || p.loss == null) return '';
      // analiza liczy się co sekundę: zanim uwzględni neutralizację, szacujemy stratę z bazowej
      if (p.sc !== sc) return `Zjazd teraz: strata ~${Math.round((p.base || 22) * (sc === 1 ? 0.5 : 0.6))} s zamiast ~${Math.round(p.base || 22)} s`;
      return `Zjazd teraz: strata ~${Math.round(p.loss)} s, wyjazd na P${p.after}`;
    };
    if (sc === 1) cur('sc', 'warn', 'SAFETY CAR', pitTxt() || 'Samochód bezpieczeństwa na torze', ['pitwall'], { big: true });
    else if (sc === 2) cur('vsc', 'warn', 'VIRTUAL SAFETY CAR', pitTxt() || 'Zwolnij do tempa VSC', ['pitwall'], { big: true });
    if (!m.first && (m.sc === 1 || m.sc === 2) && sc === 0) once('green', 'info', 'ZIELONA FLAGA', 'Koniec neutralizacji', [], { big: true });
    m.sc = sc;

    // zdarzenia z gry: czerwona flaga i opis kar gracza
    for (const ev of S.s.ev || []) {
      const key = `${ev.c}:${ev.t}:${ev.a ?? ''}:${ev.p ?? ''}`;
      if (m.evSeen.has(key)) continue;
      m.evSeen.add(key);
      if (m.first) continue; // zdarzenia sprzed otwarcia strony nie trafiają na baner
      if (ev.c === 'RDFL') once('red', 'crit', 'CZERWONA FLAGA', 'Sesja wstrzymana, zjedź do alei', [], { big: true });
      if (ev.c === 'PENA' && ev.a === pi && INFRINGE[ev.q]) m.why = { txt: INFRINGE[ev.q], at: now };
    }
    if (m.evSeen.size > 400) m.evSeen = new Set([...m.evSeen].slice(-200));

    // ------------------------------------------------ kary i ostrzeżenia
    const pen = t.pen | 0, warn = t.warn | 0, ccw = t.ccw | 0, lim = Number(opt.warnLimit) || 0;
    const toPen = lim > 0 ? lim - (ccw % lim) : null; // kara co `lim` ostrzeżeń za limity toru
    const penWhy = m.why && now - m.why.at < 6000 ? m.why.txt : '';
    // liczniki porównujemy dopiero od pierwszych danych na żywo (strona otwarta w trakcie sesji nie pokazuje starych kar)
    const pc = m.cnt;
    if (pc && live) {
      if (pen > pc.pen) once('pen', 'crit', `KARA +${pen - pc.pen} s`, `Łącznie ${pen} s${penWhy ? ` · ${penWhy}` : ''}`, ['position']);
      if (warn > pc.warn || ccw > pc.ccw) {
        const isTl = ccw > pc.ccw;
        const tail = toPen != null && isTl ? ` · do kary: ${toPen}` : '';
        once('warn', toPen === 1 ? 'crit' : 'warn', isTl ? `LIMITY TORU (${ccw})` : `OSTRZEŻENIE (${warn})`,
          `${penWhy || (isTl ? 'Ścięty zakręt lub wyjazd poza tor' : 'Ostrzeżenie od sędziów')} · ostrzeżeń łącznie ${warn}${tail}`);
      }
    }
    if (live) m.cnt = { pen, warn, ccw };
    if (t.udt > 0) cur('udt', 'crit', 'NIEODBYTY PRZEJAZD PRZEZ ALEJĘ', `Kar do odbycia: ${t.udt}. Zjedź do alei`, [], { big: true });
    if (t.usg > 0) cur('usg', 'crit', 'NIEODBYTY STOP & GO', `Kar do odbycia: ${t.usg}. Zjedź do alei`, [], { big: true });
    if (toPen === 1 && ccw > 0) cur('tl1', 'crit', 'JESZCZE 1 OSTRZEŻENIE DO KARY', 'Uważaj na limity toru', [], { banner: false });

    // ------------------------------------------------ opony
    const dmg = S.s.dmg;
    const lim70 = (a && a.wear && a.wear.limit) || 70;
    if (dmg && dmg.wear) {
      const w = Math.max(...dmg.wear), k = dmg.wear.indexOf(w);
      const lvl = w >= lim70 ? 'crit' : w >= lim70 - 10 ? 'warn' : null;
      if (latch('wear', lvl != null, w < lim70 - 12, now)) {
        const left = a && a.wear && a.wear.left != null && w < lim70 ? ` · próg ${lim70}% za ~${a.wear.left} okr.` : '';
        cur('wear', w >= lim70 ? 'crit' : 'warn', `ZUŻYCIE OPON ${Math.round(w)}%`, `Najbardziej zużyta: ${WHEEL[k]}${left}`, ['tyres', 'stints', 'tyresets']);
      }
    }
    const pace = a && a.pace;
    if (pace && latch('cliff', pace.verdict === 'cliff', pace.verdict !== 'cliff', now)) {
      cur('cliff', 'crit', 'OPONY SIADAJĄ', `Tempo spada o ${pace.slope != null ? pace.slope.toFixed(2) : '?'} s na okrążenie`, ['pace', 'stints', 'tyres']);
    }
    if (live && t.tsT) {
      // temperatura powierzchni skacze w zakrętach, więc patrzymy na średnią z kilku sekund
      const hi = Math.max(...t.tsT);
      m.hot = m.hot == null ? hi : m.hot + (hi - m.hot) * 0.12;
      const k = t.tsT.indexOf(hi);
      if (latch('hot', m.hot > 112, m.hot < 106, now, 4000)) cur('hot', 'warn', 'PRZEGRZANE OPONY', `${WHEEL[k]}: ${U.temp(hi)}${U.tempUnit()} na powierzchni`, ['tyres'], { banner: false });
    }

    // ------------------------------------------------ paliwo i bateria
    const en = a && a.energy;
    if (race && en && en.margin != null && (t.lap || 0) >= 3) {
      if (latch('fuel', en.margin < -0.2, en.margin > -0.05, now)) {
        const save = en.save != null && en.save > 0 ? `Oszczędzaj ${en.save.toFixed(2)} kg/okr. (${Math.round(en.savePct)}%)` : 'Oszczędzaj paliwo';
        cur('fuel', en.margin < -0.5 ? 'crit' : 'warn', `PALIWO ${en.margin.toFixed(1)} OKR.`, save, ['fuel', 'energy']);
      }
    }
    if (race && live && en && en.ers && latch('ers', en.ers.pct <= 8, en.ers.pct >= 15, now, 3000)) {
      cur('ers', 'warn', 'BATERIA PUSTA', `Zostało ${en.ers.pct}%. Odzyskuj energię przed atakiem`, ['ers', 'energy'], { banner: false });
    }

    // ------------------------------------------------ rywale w alei (tylko wyścig)
    if (race && me) {
      const len = ses.len || 0;
      for (const c of S.s.cars) {
        if (c.i === pi) continue;
        const prev = m.pits.get(c.i);
        m.pits.set(c.i, c.pit);
        if (m.first || prev == null || prev !== 0 || !(c.pit > 0) || me.pit > 0) continue;
        if (Math.abs(c.pos - me.pos) > 3 || c.res >= 3) continue;
        if (len > 0 && Math.abs((me.td || 0) - (c.td || 0)) > len * 0.9) continue; // zdublowany / dublujący
        const ahead = c.pos < me.pos;
        const base = a && a.pit && a.pit.base ? a.pit.base : 22;
        const gap = ((c.dl || 0) - (t.dl || me.dl || 0)) / 1000; // przed zjazdem: dodatni = rywal za tobą
        const g = gap + base;                                      // po wyjeździe z alei
        const where = Math.abs(g) < 0.5 ? 'wyjedzie obok ciebie' : `wyjedzie ~${Math.abs(g).toFixed(0)} s ${g > 0 ? 'za tobą' : 'przed tobą'}`;
        const close = Math.abs(gap) <= 4;
        const hint = ahead ? (close ? 'przed tobą: szansa na overcut, ciśnij teraz' : 'przed tobą') : (close ? 'za tobą: ryzyko undercutu, rozważ zjazd' : 'za tobą');
        once(`pit${c.i}`, !ahead && close ? 'warn' : 'info', `${(c.n || `Auto ${c.i + 1}`).toUpperCase()} ZJEŻDŻA`,
          `P${c.pos}, ${hint} · ${where}`, ['pitwall', 'standings']);
      }
    }

    // ------------------------------------------------ pogoda
    const fc = Array.isArray(ses.fc) ? ses.fc : [];
    const wet = (ses.weather | 0) >= 3;
    const rainS = !wet ? fc.find((x) => x.t >= 0 && x.t <= 20 && (x.w >= 3 || x.rain >= 60)) : null;
    const dryS = wet ? fc.find((x) => x.t > 0 && x.t <= 20 && x.w <= 2 && x.rain < 30) : null;
    if (rainS) cur('rain', 'warn', rainS.t <= 0 ? 'DESZCZ ZA CHWILĘ' : `DESZCZ ZA ~${rainS.t} MIN`, `Prognoza: ${(WEATHER[rainS.w] || '').toLowerCase()}, szansa opadów ${rainS.rain}%`, ['session']);
    if (dryS) cur('dry', 'info', `PRZEJAŚNIENIE ZA ~${dryS.t} MIN`, 'Tor zacznie przesychać, przygotuj się na slicki', ['session']);

    // ------------------------------------------------ uszkodzenia
    if (dmg) {
      const fw = Math.max(dmg.fl | 0, dmg.fr | 0);
      if (latch('wing', fw >= 25, fw < 20, now)) cur('wing', fw >= 50 ? 'crit' : 'warn', 'USZKODZONE SKRZYDŁO', `Przednie skrzydło: L ${dmg.fl}% · P ${dmg.fr}%`, ['damage']);
      const fl = Math.max(dmg.floor | 0, dmg.diff | 0);
      if (latch('floor', fl >= 30, fl < 25, now)) cur('floor', 'warn', 'USZKODZONA PODŁOGA', `Podłoga ${dmg.floor}% · dyfuzor ${dmg.diff}%`, ['damage'], { banner: false });
    }

    // ------------------------------------------------ banery dla nowych lub poważniejszych sytuacji trwających
    for (const x of act) {
      const was = m.on.get(x.id);
      const rising = was == null || RANK[x.lvl] > RANK[was];
      if (rising && x.banner && !m.first) {
        const last = m.banned.get(x.id + x.lvl) || 0;
        if (now - last >= REBANNER) { fresh.push({ ...x, at: now, lap: t.lap || 0 }); m.banned.set(x.id + x.lvl, now); }
      }
    }
    m.on = new Map(act.map((x) => [x.id, x.lvl]));
    for (const f of fresh) m.log.unshift({ lvl: f.lvl, title: f.title, text: f.text, lap: f.lap, at: f.at });
    if (m.log.length > 8) m.log.length = 8;
    m.first = false;

    act.sort((x, y) => RANK[y.lvl] - RANK[x.lvl]);
    fresh.sort((x, y) => RANK[y.lvl] - RANK[x.lvl]);
    return {
      active: act, fresh, log: m.log,
      counts: { warn, ccw, pen, udt: t.udt | 0, usg: t.usg | 0, toPen },
    };
  }

  return { step };
}

// najpoważniejszy poziom dla każdego typu widżetu (do podświetlania)
export function widgetLevels(active) {
  const out = {};
  for (const x of active) {
    if (RANK[x.lvl] < 1) continue;
    for (const w of x.w) if (!out[w] || RANK[x.lvl] > RANK[out[w]]) out[w] = x.lvl;
  }
  return out;
}
