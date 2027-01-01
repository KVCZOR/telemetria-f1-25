// Rejestr widżetów. Każdy widżet: { name, desc, w, h, opts, build(root, opts, ctx) -> { update(S), destroy? } }
// S = współdzielony magazyn danych z app.js: S.t (szybki strumień), S.s (wolny), S.a (analiza), S.g (geometria toru),
// S.h (zdrowie), S.trace (ostatnie sekundy), S.curPts (ślad bieżącego okrążenia, zanim serwer zna tor).

import {
  cfg, U, lapTime, signed, gapMs, mmss, COMP, TEAM_COLOR, SESSION_TYPE, isRace, WEATHER, TRACK,
  ERS_MODE, FUEL_MIX, eventText, tyreTempColor, brakeTempColor, wearColor, dmgColor, MINUS,
} from './fmt.js';
import { q, qa, clamp, fin, sgn, esc, text, html, style, cssVar, cls, metaOf, nameOf, badge, flash, spark, CSSV, cssVer, makeCanvas } from './ui.js';
import { STRATEGY_WIDGETS, STRATEGY_ORDER } from './strategy.js';
import { ENGINEER_WIDGETS, ENGINEER_ORDER } from './engineer.js';

export { resetCssCache } from './ui.js';

const MS_COL = ['var(--track)', 'var(--yel)', 'var(--thr)', 'var(--purple)']; // mini-sektory: brak / wolniej / szybciej / najlepszy
const bestLapMs = (S) => (S.s.hist && S.s.hist.best) || S.t.bestTrk || 0;

export const WIDGETS = {
  // ------------------------------------------------------------------ obroty / światła
  rpm: {
    name: 'Światła obrotów', desc: 'Listwa świateł zmiany biegu i obroty silnika', w: 12, h: 1, minH: 1,
    opts: [{ k: 'showRpm', label: 'Pokaż obroty liczbowo', type: 'bool', def: true }],
    build(root, o) {
      root.innerHTML = `<div class="rev"><div class="leds">${'<i></i>'.repeat(15)}</div>${o.showRpm ? '<div class="rvt"><b>0</b><span>obr./min</span></div>' : ''}</div>`;
      const leds = qa(root, '.leds i'), flashOn = cls(q(root, '.rev'), 'flash');
      const rpm = o.showRpm ? text(q(root, '.rvt b')) : () => {};
      let lit = -1;
      return {
        update(S) {
          const n = Math.round((clamp(S.t.revP, 0, 100) / 100) * 15);
          if (n !== lit) { leds.forEach((l, i) => l.classList.toggle('on', i < n)); lit = n; }
          flashOn(n >= 15);
          rpm(S.t.rpm ? String(S.t.rpm).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : '0');
        },
      };
    },
  },

  // ------------------------------------------------------------------ bieg i prędkość
  speed: {
    name: 'Bieg i prędkość', desc: 'Duży bieg, prędkość, DRS i ogranicznik alei', w: 3, h: 3,
    opts: [{ k: 'badges', label: 'Znaczniki DRS / PIT', type: 'bool', def: true }],
    build(root, o) {
      root.innerHTML = `<div class="sg"><div class="gear"><b>N</b></div><div class="spd"><b>0</b><span></span></div>${o.badges ? '<div class="badges"><i class="drs">DRS</i><i class="pitl">Ogranicznik</i></div>' : ''}</div>`;
      const gearEl = q(root, '.gear b'), gear = text(gearEl), spd = text(q(root, '.spd b')), unit = text(q(root, '.spd span'));
      const drsOn = o.badges ? cls(q(root, '.drs'), 'on') : null, drsAv = o.badges ? cls(q(root, '.drs'), 'avail') : null;
      const pl = o.badges ? cls(q(root, '.pitl'), 'on') : null;
      let lastGear = null;
      return {
        update(S) {
          const t = S.t, g = t.gear < 0 ? 'R' : t.gear === 0 ? 'N' : String(t.gear);
          if (g !== lastGear) { if (lastGear !== null) flash(gearEl, 'pop'); lastGear = g; }
          gear(g); spd(String(U.speed(t.spd))); unit(U.speedUnit());
          if (drsOn) { drsOn(!!t.drs); drsAv(!t.drs && !!t.drsA); pl(!!t.pl); }
        },
      };
    },
  },

  // ------------------------------------------------------------------ delta (najważniejsza liczba w kwalifikacjach)
  delta: {
    title: 'Delta', name: 'Delta i przewidywany czas', desc: 'Duża delta do najlepszego okrążenia z paskiem, przewidywany czas okrążenia i najlepszy czas', w: 6, h: 2, minH: 2, minW: 3,
    opts: [{ k: 'range', label: 'Zakres paska', type: 'select', choices: [[0.5, '±0,5 s'], [1, '±1 s'], [2, '±2 s']], def: 1 }],
    build(root, o, ctx) {
      root.innerHTML = `<div class="dl"><b class="dl-n">—</b>
        <div class="dl-side"><div><small>Przewidywany</small><b class="dl-p">-:--.---</b></div><div><small>Najlepszy</small><b class="dl-b">-:--.---</b></div></div>
        <div class="dl-bar"><i class="neg"></i><i class="pos"></i><em></em></div></div>`;
      const box = q(root, '.dl'), num = text(q(root, '.dl-n')), pred = text(q(root, '.dl-p')), best = text(q(root, '.dl-b'));
      const state = (v) => { if (box.dataset.s !== v) box.dataset.s = v; };
      const neg = style(q(root, '.dl-bar .neg'), 'transform'), pos = style(q(root, '.dl-bar .pos'), 'transform');
      const meta = metaOf(ctx), range = Number(o.range) || 1;
      return {
        update(S) {
          const t = S.t, d = t.delta, bms = bestLapMs(S);
          best(lapTime(bms));
          meta(t.inv ? 'Nieważne okrążenie' : t.lap ? `Okr. ${t.lap}` : '', t.inv ? 'var(--brk)' : '');
          if (d == null || !bms) { num('—'); pred('-:--.---'); state('none'); neg('scaleX(0)'); pos('scaleX(0)'); return; }
          num(signed(d, d <= -10 || d >= 10 ? 1 : 3));
          pred(lapTime(Math.round(bms + d * 1000)));
          state(t.inv ? 'inv' : d <= 0 ? 'good' : 'bad');
          const f = clamp(Math.abs(d) / range, 0, 1).toFixed(3);
          neg(`scaleX(${d < 0 ? f : 0})`); pos(`scaleX(${d > 0 ? f : 0})`);
        },
      };
    },
  },

  // ------------------------------------------------------------------ mini-sektory
  minisec: {
    title: 'Mini-sektory', name: 'Mini-sektory', desc: 'Pasek odcinków okrążenia jak w transmisji: fiolet = najlepszy w sesji, zielony = szybciej niż twoje najlepsze, żółty = wolniej. Odcinki to zakręty z prostą za nimi', w: 6, h: 1, minH: 1, minW: 3,
    opts: [{ k: 'prev', label: 'Pokaż też poprzednie okrążenie', type: 'bool', def: true }],
    build(root, o, ctx) {
      root.innerHTML = `<div class="mss"><div class="ms-row cur"></div>${o.prev ? '<div class="ms-row prev"></div>' : ''}</div>`;
      const curEl = q(root, '.ms-row.cur'), prevEl = o.prev ? q(root, '.ms-row.prev') : null;
      const prevH = prevEl ? html(prevEl) : () => {};
      const meta = metaOf(ctx);
      let cells = [], key = '', at = -1, lastS = [];
      const build = (n, labels) => {
        curEl.innerHTML = Array.from({ length: n }, (_, j) => `<i data-j="${j}"><span>${labels[j]}</span><b></b></i>`).join('');
        cells = qa(curEl, 'i'); lastS = [];
      };
      return {
        update(S) {
          const ms = S.s.ms;
          if (!ms || !ms.b) { if (key !== 'none') { key = 'none'; curEl.innerHTML = '<div class="ev-empty">Mini-sektory pojawią się po pierwszym okrążeniu</div>'; prevH(''); cells = []; } meta(''); return; }
          const n = ms.b.length - 1, fromCorners = S.g && S.g.zones && S.g.zones.length === ms.b.length;
          const k = `${ms.b.join(',')}|${fromCorners}`;
          if (k !== key) { key = k; build(n, Array.from({ length: n }, (_, j) => (fromCorners ? `Z${j + 1}` : String(j + 1)))); at = -1; }
          const showD = n <= 16;
          for (let j = 0; j < n; j++) {
            const s = ms.s[j] || 0;
            if (lastS[j] !== s) {
              lastS[j] = s; const c = cells[j];
              c.style.setProperty('--c', MS_COL[s]); c.dataset.s = s;
              q(c, 'b').textContent = s && showD && fin(ms.d[j]) ? signed(ms.d[j], 2) : '';
              if (s) flash(c, 'pop');
            }
          }
          // gdzie jestem teraz
          const b = (S.t.dist || 0) / 10;
          let j = ms.b.findIndex((x, i) => i < n && b >= x && b < ms.b[i + 1]);
          if (j !== at) { if (cells[at]) cells[at].classList.remove('now'); if (cells[j]) cells[j].classList.add('now'); at = j; }
          if (prevEl) prevH(ms.prev && ms.prev.s.length === n ? ms.prev.s.map((s) => `<i style="--c:${MS_COL[s || 0]}"></i>`).join('') : '');
          const p = ms.prev && ms.prev.s.length === n ? ms.prev.s : null;
          meta(p ? `okr. ${ms.prev.lap}: ${p.filter((x) => x === 3).length} fiolet · ${p.filter((x) => x === 2).length} ziel.` : '');
        },
      };
    },
  },

  // ------------------------------------------------------------------ pedały
  pedals: {
    title: 'Pedały', name: 'Gaz, hamulec, kierownica', desc: 'Pionowe paski gazu i hamulca oraz wychylenie kierownicy', w: 2, h: 3,
    opts: [{ k: 'clutch', label: 'Pokaż sprzęgło', type: 'bool', def: false }],
    build(root, o) {
      root.innerHTML = `<div class="ped"><div class="bars">
        <div class="bar thr"><div class="trk"><u></u></div><b>0</b><small>Gaz</small></div>
        <div class="bar brk"><div class="trk"><u></u></div><b>0</b><small>Hamulec</small></div>
        ${o.clutch ? '<div class="bar clu"><div class="trk"><u></u></div><b>0</b><small>Sprzęgło</small></div>' : ''}
      </div><div class="steer"><div class="strk"><u class="l"></u><u class="r"></u><em></em></div><b>0</b></div></div>`;
      const bar = (sel) => ({ u: style(q(root, `${sel} u`), 'transform'), b: text(q(root, `${sel} b`)) });
      const thr = bar('.thr'), brk = bar('.brk'), clu = o.clutch ? bar('.clu') : null;
      const sl = style(q(root, '.steer .l'), 'transform'), sr = style(q(root, '.steer .r'), 'transform'), sb = text(q(root, '.steer b'));
      return {
        update(S) {
          const t = S.t;
          thr.u(`scaleY(${clamp(t.thr, 0, 1)})`); thr.b(String(Math.round(t.thr * 100)));
          brk.u(`scaleY(${clamp(t.brk, 0, 1)})`); brk.b(String(Math.round(t.brk * 100)));
          if (clu) { clu.u(`scaleY(${clamp(t.clu / 100, 0, 1)})`); clu.b(String(t.clu)); }
          const s = clamp(t.str, -1, 1);
          sl(`scaleX(${s < 0 ? -s : 0})`); sr(`scaleX(${s > 0 ? s : 0})`);
          sb(`${s < 0 ? 'L' : s > 0 ? 'P' : ''} ${Math.round(Math.abs(s) * 100)}%`.trim());
        },
      };
    },
  },

  // ------------------------------------------------------------------ czasy
  laps: {
    title: 'Czasy', name: 'Czasy okrążeń', desc: 'Bieżący czas, delta do najlepszego okrążenia, ostatnie, najlepsze i sektory', w: 4, h: 3,
    opts: [
      { k: 'delta', label: 'Delta do najlepszego okrążenia', type: 'bool', def: true },
      { k: 'sectors', label: 'Sektory', type: 'bool', def: true },
    ],
    build(root, o, ctx) {
      root.innerHTML = `<div class="lt">
        <div class="lt-main"><div><small>Bieżące</small><b class="cur">-:--.---</b></div>${o.delta ? '<div class="lt-d"><small>Delta</small><b class="delta">-.---</b></div>' : ''}</div>
        <div class="lt-row"><div><small>Ostatnie</small><b class="last">-:--.---</b><span class="ld"></span></div><div><small>Najlepsze</small><b class="best">-:--.---</b></div></div>
        ${o.sectors ? '<div class="lt-sec"><div class="s"><small>S1</small><b>-.---</b></div><div class="s"><small>S2</small><b>-.---</b></div><div class="s"><small>S3</small><b>-.---</b></div></div>' : ''}</div>`;
      const cur = text(q(root, '.cur')), lastEl = q(root, '.last'), last = text(lastEl), ld = text(q(root, '.ld')), best = text(q(root, '.best'));
      const dEl = o.delta ? q(root, '.delta') : null, dT = dEl ? text(dEl) : null, dC = dEl ? style(dEl, 'color') : null;
      const meta = metaOf(ctx);
      const secs = o.sectors ? qa(root, '.lt-sec .s') : [];
      const sT = secs.map((s) => text(q(s, 'b'))), sC = secs.map((s) => style(q(s, 'b'), 'color')), sA = secs.map((s) => cls(s, 'now')), sB = secs.map((s) => style(s, 'borderTopColor'));
      let prevLast = null, prevSec = null;
      return {
        update(S) {
          const t = S.t, h = S.s.hist, bms = bestLapMs(S);
          cur(lapTime(t.cur)); last(lapTime(t.last)); best(lapTime(bms));
          meta(t.inv ? 'Nieważne' : '', 'var(--brk)');
          // nowe okrążenie: krótki efekt (fiolet = nowy rekord), obok różnica do najlepszego
          if (t.last !== prevLast) {
            if (prevLast !== null && t.last > 0) flash(lastEl, bms && t.last <= bms ? 'pb' : 'info');
            prevLast = t.last;
          }
          ld(t.last > 0 && bms && t.last !== bms ? signed((t.last - bms) / 1000, 3) : '');
          if (dEl) {
            dT(t.delta == null ? '—' : signed(t.delta));
            dC(t.delta == null ? 'var(--dim)' : t.delta <= 0 ? 'var(--thr)' : 'var(--brk)');
          }
          if (secs.length) {
            const v = [t.sec >= 1 ? t.s1 : t.cur, t.sec >= 2 ? t.s2 : (t.sec === 1 ? t.cur - t.s1 : 0), t.sec === 2 ? t.cur - t.s1 - t.s2 : 0];
            const bests = h ? [h.bestS1, h.bestS2, h.bestS3] : [0, 0, 0];
            for (let i = 0; i < 3; i++) {
              const done = t.sec > i, good = done && bests[i] > 0 && v[i] <= bests[i];
              sT[i](v[i] > 0 ? lapTime(v[i]) : '-.---');
              sA[i](t.sec === i);
              sC[i](good ? 'var(--thr)' : (t.sec === i ? 'var(--text)' : 'var(--dim)'));
              sB[i](t.sec === i ? 'var(--accent)' : good ? 'var(--thr)' : '');
            }
            if (prevSec !== null && t.sec !== prevSec && t.sec > 0) flash(secs[t.sec - 1], 'info');
            prevSec = t.sec;
          }
        },
      };
    },
  },

  // ------------------------------------------------------------------ pozycja
  position: {
    title: 'Pozycja', name: 'Pozycja i okrążenie', desc: 'Pozycja, numer okrążenia, kary i status alei', w: 2, h: 2,
    opts: [],
    build(root, o, ctx) {
      root.innerHTML = '<div class="pos"><div class="pp"><b>–</b></div><div class="side"><span class="lp">–</span></div></div>';
      const pEl = q(root, '.pp b'), p = text(pEl), lp = text(q(root, '.lp'));
      const meta = metaOf(ctx);
      let prev = 0;
      return {
        update(S) {
          const t = S.t, ses = S.s.ses;
          if (t.pos && prev && t.pos !== prev) flash(pEl, t.pos < prev ? 'good' : 'bad');
          if (t.pos) prev = t.pos;
          p(t.pos ? `P${t.pos}` : '–');
          lp(t.lap ? `Okr. ${t.lap}${ses.laps && isRace(ses.type) ? `/${ses.laps}` : ''}` : '–');
          if (t.pen) meta(`Kara +${t.pen} s`, 'var(--warn)');
          else meta(t.pit === 1 ? 'Wjazd do alei' : t.pit === 2 ? 'W alei' : '', 'var(--drs)');
        },
      };
    },
  },

  // ------------------------------------------------------------------ odstępy
  gaps: {
    title: 'Odstępy', name: 'Odstępy', desc: 'Różnica do auta przed i za tobą', w: 2, h: 2,
    opts: [],
    build(root) {
      root.innerHTML = `<div class="gps">
        <div class="g ahead"><small>Przed</small><b>–</b><span></span></div>
        <div class="g behind"><small>Za</small><b>–</b><span></span></div>
      </div>`;
      const mk = (sel) => { const e = q(root, sel); return { b: text(q(e, 'b')), c: style(q(e, 'b'), 'color'), n: text(q(e, 'span')) }; };
      const a = mk('.ahead'), b = mk('.behind');
      return {
        update(S) {
          const t = S.t, cars = S.s.cars;
          const front = t.pos > 1 ? cars.find((c) => c.pos === t.pos - 1) : null;
          const back = cars.find((c) => c.pos === t.pos + 1);
          if (front) { a.b(gapMs(t.d1)); a.c(t.d1 > 0 && t.d1 < 1000 ? 'var(--thr)' : 'var(--text)'); a.n(front.n); } else { a.b(t.pos === 1 ? 'Lider' : '–'); a.c('var(--dim)'); a.n(''); }
          if (back) { b.b(gapMs(back.d1)); b.c(back.d1 > 0 && back.d1 < 1000 ? 'var(--warn)' : 'var(--text)'); b.n(back.n); } else { b.b('–'); b.c('var(--dim)'); b.n(''); }
        },
      };
    },
  },

  // ------------------------------------------------------------------ pojedynek: odstęp, trend i opony rywali
  battle: {
    title: 'Pojedynek', name: 'Pojedynek (przed i za)', desc: 'Wyścig: odstęp do auta przed i za tobą, trend z ostatnich okrążeń (zbliżasz się / ucieka), kiedy DRS, opony i ostatnie okrążenie rywala', w: 4, h: 3, minH: 2, minW: 3,
    opts: [],
    build(root) {
      root.innerHTML = '<div class="bt"><div class="bt-c ahead"></div><div class="bt-c behind"></div></div>';
      const A = html(q(root, '.ahead')), Bh = html(q(root, '.behind'));
      // bateria rywala: mała u auta przed tobą to okazja do ataku, duża u auta za tobą to zagrożenie (0 = gra nie podaje)
      const rivalBat = (c, ahead) => (c.bat > 0 ? `<span class="${ahead ? (c.bat <= 20 ? 'good' : '') : (c.bat >= 70 ? 'bad' : '')}">bateria ${c.bat}%</span>` : '');
      const side = (S, ahead) => {
        const t = S.t, cars = S.s.cars;
        const live = ahead ? (t.pos > 1 ? cars.find((c) => c.pos === t.pos - 1) : null) : cars.find((c) => c.pos === t.pos + 1);
        const label = ahead ? 'Przed tobą' : 'Za tobą';
        if (!live) return `<div class="bt-h"><small>${label}</small></div><div class="bt-none">${ahead && t.pos === 1 ? 'Prowadzisz' : '–'}</div>`;
        const gapMsV = ahead ? t.d1 : live.d1, gap = gapMsV / 1000;
        const p = S.a && S.a.pace, r = p && (ahead ? p.ahead : p.behind);
        const same = r && r.i === live.i;
        let trend = '', eta = '';
        if (same && fin(r.trend) && Math.abs(r.trend) < 0.05) trend = '<span class="bt-tr">odstęp stabilny</span>';
        else if (same && fin(r.trend)) {
          const closing = r.trend < 0, good = ahead ? closing : !closing;
          const word = ahead ? (closing ? 'zbliżasz się' : 'ucieka') : (closing ? 'zbliża się' : 'odjeżdżasz');
          trend = `<span class="bt-tr ${good ? 'good' : 'bad'}">${closing ? '▼' : '▲'} ${word} ${Math.abs(r.trend).toFixed(2)} s/okr.</span>`;
        }
        if (same && fin(r.eta) && r.eta < 30) eta = ahead ? (r.drs > 0 ? `DRS za ~${r.drs} okr.` : `kontakt za ~${r.eta} okr.`) : `dogoni cię za ~${r.eta} okr.`;
        const drs = gap > 0 && gap < 1 ? `<em class="${ahead ? 'good' : 'bad'}">${ahead ? 'DRS' : 'w DRS-ie'}</em>` : '';
        const cp = COMP[live.vis];
        const lastD = same && fin(r.lastD) ? `<span class="${r.lastD > 0 ? 'good' : 'bad'}">ost. okr. ${signed(r.lastD, 2)}</span>` : '';
        return `<div class="bt-h"><small>${label}</small><i class="tm" style="background:${TEAM_COLOR[live.tm] || '#8c9ab4'}"></i><span class="bt-n">${esc(live.n)}</span>${drs}</div>
          <div class="bt-m"><b class="bt-g">${gap > 0 ? gap.toFixed(gap < 10 ? 2 : 1) : '–'}<small>s</small></b>${same && r.hist && r.hist.length > 1 ? spark(r.hist, { w: 120, h: 30 }) : ''}</div>
          <div class="bt-x">${trend}${eta ? `<span>${eta}</span>` : ''}<span>${cp ? `<i class="cp" style="color:${cp.c}">${cp.n}</i>${live.age} okr.` : ''}${live.wr > 0 ? ` · zużycie ${live.wr}%` : ''}</span>${rivalBat(live, ahead)}${live.fw >= 20 ? `<span class="${ahead ? 'good' : ''}">skrzydło ${live.fw}%</span>` : ''}${lastD}</div>`;
      };
      return {
        update(S) {
          if (!isRace(S.s.ses.type)) { A('<div class="bt-none">Pojedynek działa w wyścigu</div>'); Bh(''); return; }
          A(side(S, true)); Bh(side(S, false));
        },
      };
    },
  },

  // ------------------------------------------------------------------ paliwo
  fuel: {
    title: 'Paliwo', name: 'Paliwo i ustawienia', desc: 'Paliwo, zapas okrążeń, mieszanka, balans hamulców, TC i ABS', w: 2, h: 2,
    opts: [{ k: 'extras', label: 'Balans hamulców, TC, ABS', type: 'bool', def: true }],
    build(root, o) {
      root.innerHTML = `<div class="fu"><div class="fu-top"><div><b class="kg">0</b><span>kg</span></div><div class="lp"><small class="ml">Zapas</small><b class="margin">–</b></div></div>
        <div class="fbar"><u></u></div><div class="fu-x"><span class="mix"></span>${o.extras ? '<span class="bb"></span><span class="tcabs"></span>' : ''}</div></div>`;
      const kg = text(q(root, '.kg')), mg = text(q(root, '.margin')), mgC = style(q(root, '.margin'), 'color'), ml = text(q(root, '.ml'));
      const bar = style(q(root, '.fbar u'), 'transform'), mix = text(q(root, '.mix'));
      const bb = o.extras ? text(q(root, '.bb')) : null, tc = o.extras ? text(q(root, '.tcabs')) : null;
      return {
        update(S) {
          const t = S.t, en = S.a && S.a.energy;
          kg(t.fuel.toFixed(1));
          bar(`scaleX(${t.cap > 0 ? clamp(t.fuel / t.cap, 0, 1) : 0})`);
          // zapas do mety liczy serwer (z MFD gry i zmierzonego spalania), tu tylko go pokazujemy
          if (en && en.margin != null) {
            const m = en.margin;
            ml('Zapas'); mg(`${m >= 0 ? '+' : MINUS}${Math.abs(m).toFixed(1)} okr.`);
            mgC(m >= 0.3 ? 'var(--thr)' : m >= 0 ? 'var(--yel)' : 'var(--brk)');
          } else { ml('Starczy na'); mg(en && fin(en.lapsLeft) ? `~${en.lapsLeft.toFixed(1)} okr.` : '–'); mgC('var(--text)'); }
          mix(FUEL_MIX[t.mix] ? `Mieszanka: ${FUEL_MIX[t.mix].toLowerCase()}` : '');
          if (bb) { bb(`Balans ${t.bias}%`); tc(`TC ${t.tc} · ABS ${t.abs}`); }
        },
      };
    },
  },

  // ------------------------------------------------------------------ ERS
  ers: {
    title: 'ERS', name: 'ERS', desc: 'Poziom baterii, tryb, odzysk i wykorzystanie energii w okrążeniu', w: 2, h: 2,
    opts: [],
    build(root, o, ctx) {
      root.innerHTML = `<div class="ers"><div class="er-top"><div><b class="pc">0</b><span>%</span></div></div>
        <div class="ebar"><u></u></div><div class="er-x"><span>Odzysk <b class="h">0.0</b> MJ</span><span>Użyte <b class="d">0.0</b> MJ</span></div></div>`;
      const pc = text(q(root, '.pc')), bar = style(q(root, '.ebar u'), 'transform'), barC = style(q(root, '.ebar u'), 'background');
      const h = text(q(root, '.h')), d = text(q(root, '.d'));
      const meta = metaOf(ctx);
      return {
        update(S) {
          const t = S.t, f = clamp(t.ers / 4e6, 0, 1);
          pc(String(Math.round(f * 100))); bar(`scaleX(${f})`);
          barC(f <= 0.1 ? 'var(--brk)' : f <= 0.25 ? 'var(--warn)' : 'var(--drs)');
          meta(ERS_MODE[t.ersMode] || '', t.ersMode === 3 ? 'var(--purple)' : '');
          h(((t.ersK + t.ersH) / 1e6).toFixed(1)); d((t.ersD / 1e6).toFixed(1));
        },
      };
    },
  },

  // ------------------------------------------------------------------ opony
  tyres: {
    title: 'Opony', name: 'Opony', desc: 'Temperatury powierzchni i wnętrza, ciśnienia, zużycie, mieszanka i wiek', w: 5, h: 4,
    opts: [
      { k: 'inner', label: 'Temperatura wewnętrzna', type: 'bool', def: true },
      { k: 'press', label: 'Ciśnienie', type: 'bool', def: true },
      { k: 'wear', label: 'Zużycie', type: 'bool', def: true },
    ],
    build(root, o, ctx) {
      const cell = (w, label) => `<div class="tyre" data-w="${w}"><div class="tl">${label}</div>
        <div class="tt"><b class="ts">0</b><sup></sup></div>
        ${o.inner ? '<div class="ti">wewnątrz <b>0</b></div>' : ''}${o.press ? '<div class="tp"><b>0</b> <span></span></div>' : ''}
        ${o.wear ? '<div class="tw"><div class="tk"><u></u></div><b>0%</b></div>' : ''}</div>`;
      root.innerHTML = `<div class="tys"><div class="ty-grid">${cell(2, 'Przód L')}${cell(3, 'Przód P')}${cell(0, 'Tył L')}${cell(1, 'Tył P')}</div></div>`;
      const meta = metaOf(ctx);
      const cells = qa(root, '.tyre').map((el) => ({
        w: Number(el.dataset.w), heat: cssVar(el, '--heat'),
        ts: text(q(el, '.ts')), tsC: style(q(el, '.ts'), 'color'), unit: text(q(el, 'sup')),
        ti: o.inner ? text(q(el, '.ti b')) : null, tp: o.press ? text(q(el, '.tp b')) : null, tpu: o.press ? text(q(el, '.tp span')) : null,
        wu: o.wear ? style(q(el, '.tw u'), 'transform') : null, wc: o.wear ? style(q(el, '.tw u'), 'background') : null, wt: o.wear ? text(q(el, '.tw b')) : null,
      }));
      return {
        update(S) {
          const t = S.t, dmg = S.s.dmg, cp = COMP[t.comp];
          meta(cp ? `${cp.name} · ${t.age} okr.` : '', cp ? cp.c : '');
          for (const c of cells) {
            const ts = t.tsT[c.w], col = tyreTempColor(ts);
            c.ts(String(U.temp(ts))); c.tsC(col); c.heat(col); c.unit(U.tempUnit());
            if (c.ti) c.ti(`${U.temp(t.tiT[c.w])}${U.tempUnit()}`);
            if (c.tp) { c.tp(U.press(t.tp[c.w])); c.tpu(U.pressUnit()); }
            if (c.wu) {
              const wr = dmg ? dmg.wear[c.w] : 0;
              c.wu(`scaleX(${clamp(wr / 100, 0, 1)})`); c.wc(wearColor(wr)); c.wt(`${Math.round(wr)}%`);
            }
          }
        },
      };
    },
  },

  // ------------------------------------------------------------------ hamulce i silnik
  brakes: {
    title: 'Hamulce', name: 'Hamulce i silnik', desc: 'Temperatury tarcz hamulcowych i silnika', w: 3, h: 2,
    opts: [],
    build(root) {
      const cell = (w, l) => `<div class="bk" data-w="${w}"><small>${l}</small><b>0</b><div class="bt-k"><u></u></div></div>`;
      root.innerHTML = `<div class="brk-w"><div class="bk-grid">${cell(2, 'Przód L')}${cell(3, 'Przód P')}${cell(0, 'Tył L')}${cell(1, 'Tył P')}</div><div class="eng"><small>Silnik</small><b>0</b></div></div>`;
      const cells = qa(root, '.bk').map((el) => ({ w: Number(el.dataset.w), b: text(q(el, 'b')), c: style(q(el, 'b'), 'color'), u: style(q(el, 'u'), 'transform'), uc: style(q(el, 'u'), 'background') }));
      const eng = text(q(root, '.eng b'));
      return {
        update(S) {
          for (const c of cells) {
            const v = S.t.brT[c.w], col = brakeTempColor(v);
            c.b(`${U.temp(v)}${U.tempUnit()}`); c.c(col); c.u(`scaleX(${clamp(v / 1200, 0, 1)})`); c.uc(col);
          }
          eng(`${U.temp(S.t.eng)}${U.tempUnit()}`);
        },
      };
    },
  },

  // ------------------------------------------------------------------ przeciążenia
  gforce: {
    title: 'Siły G', name: 'Siły G', desc: 'Wykres przeciążeń bocznych i wzdłużnych', w: 3, h: 3,
    opts: [{ k: 'invert', label: 'Odwróć oś boczną', type: 'bool', def: false }],
    build(root, o) {
      const trail = [], MAX = 5;
      const label = document.createElement('div'); label.className = 'gl'; root.append(label);
      const lt = text(label);
      const draw = (ctx, st) => {
        const { w, h } = st; ctx.clearRect(0, 0, w, h);
        const cx = w / 2, cy = h / 2 - 8, R = Math.max(10, Math.min(w, h - 28) / 2 - 8);
        ctx.lineWidth = 1; ctx.strokeStyle = CSSV('--line'); ctx.fillStyle = CSSV('--faint');
        ctx.font = '500 11px Barlow, sans-serif'; ctx.textAlign = 'left';
        for (let g = 1; g <= MAX; g++) { ctx.beginPath(); ctx.arc(cx, cy, (R * g) / MAX, 0, Math.PI * 2); ctx.stroke(); if (g % 2 === 1) ctx.fillText(`${g}g`, cx + 3, cy - (R * g) / MAX + 11); }
        ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
        trail.forEach((p, i) => {
          const a = (i + 1) / trail.length;
          ctx.fillStyle = `rgba(${CSSV('--accent-rgb')},${a * 0.45})`;
          ctx.beginPath(); ctx.arc(cx + (p[0] * R) / MAX, cy - (p[1] * R) / MAX, 2 + a * 2, 0, Math.PI * 2); ctx.fill();
        });
        const p = trail[trail.length - 1];
        if (p) { ctx.fillStyle = CSSV('--accent'); ctx.beginPath(); ctx.arc(cx + (p[0] * R) / MAX, cy - (p[1] * R) / MAX, Math.max(5, R * 0.07), 0, Math.PI * 2); ctx.fill(); }
      };
      const cv = makeCanvas(root, draw);
      return {
        update(S) {
          const x = (o.invert ? -1 : 1) * clamp(S.t.gx, -MAX, MAX), y = clamp(S.t.gy, -MAX, MAX);
          trail.push([x, y]); if (trail.length > 22) trail.shift();
          lt(`bocz. ${Math.abs(S.t.gx).toFixed(1)} · wzdł. ${S.t.gy < 0 ? MINUS : ''}${Math.abs(S.t.gy).toFixed(1)} g`);
          cv.redraw();
        },
        destroy() { cv.destroy(); },
      };
    },
  },

  // ------------------------------------------------------------------ mapa toru
  map: {
    title: 'Tor', name: 'Mapa toru', desc: 'Zarys toru (zapamiętany na serwerze), numery zakrętów, mini-sektory bieżącego okrążenia i pozycje samochodów', w: 5, h: 5,
    opts: [
      { k: 'labels', label: 'Numery pozycji na kropkach', type: 'bool', def: true },
      { k: 'corners', label: 'Numery zakrętów', type: 'bool', def: true },
      { k: 'mini', label: 'Koloruj mini-sektory', type: 'bool', def: true },
      { k: 'flip', label: 'Odbij w pionie', type: 'bool', def: false },
    ],
    build(root, o) {
      const msg = document.createElement('div'); msg.className = 'mp-msg'; msg.textContent = 'Przejedź okrążenie, aby narysować tor'; root.append(msg);
      let S_ = null;
      // zarys toru zmienia się rzadko: rysujemy go do osobnego canvasu i tylko kopiujemy na każdą klatkę
      const layer = document.createElement('canvas'), lctx = layer.getContext('2d');
      let layerKey = '', X = null, Z = null;
      const draw = (ctx, st) => {
        const { w, h } = st; ctx.clearRect(0, 0, w, h);
        if (!S_) return;
        const g = S_.g, learned = !!(g && g.pts && g.pts.length > 20), pts = learned ? g.pts : S_.curPts;
        msg.style.display = pts.length > 20 ? 'none' : 'block';
        if (pts.length < 2) return;
        const flip = o.flip !== cfg.flipMap, ms = o.mini && learned ? S_.s.ms : null;
        const msKey = ms ? `${ms.lap}:${ms.s.join('')}` : '';
        const key = `${w}x${h}@${st.dpr}|${learned ? 'g' : 'c'}${pts.length}:${pts[0][0]}|${flip}|${cssVer}|${msKey}`;
        if (key !== layerKey) {
          layerKey = key;
          let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
          for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < z0) z0 = p[1]; if (p[1] > z1) z1 = p[1]; }
          const pad = 26, sc = Math.min((w - pad * 2) / Math.max(1, x1 - x0), (h - pad * 2) / Math.max(1, z1 - z0));
          const ox = (w - (x1 - x0) * sc) / 2, oz = (h - (z1 - z0) * sc) / 2;
          X = (x) => ox + (x - x0) * sc;
          Z = (z) => (flip ? h - (oz + (z - z0) * sc) : oz + (z - z0) * sc);
          layer.width = Math.round(w * st.dpr); layer.height = Math.round(h * st.dpr);
          lctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0); lctx.clearRect(0, 0, w, h);
          lctx.lineJoin = 'round'; lctx.lineCap = 'round';
          const path = (a, b) => { lctx.beginPath(); for (let i = a; i <= b; i++) { const p = pts[i % pts.length]; if (i === a) lctx.moveTo(X(p[0]), Z(p[1])); else lctx.lineTo(X(p[0]), Z(p[1])); } };
          path(0, learned ? pts.length : pts.length - 1);
          lctx.strokeStyle = CSSV('--line2'); lctx.lineWidth = 10; lctx.stroke();
          if (ms) { // mini-sektory bieżącego okrążenia na zarysie (indeks punktu = kubełek / 2)
            const col = ['', CSSV('--yel'), CSSV('--thr'), CSSV('--purple')];
            for (let j = 0; j < ms.s.length; j++) {
              if (!ms.s[j]) continue;
              path(Math.floor(ms.b[j] / 2), Math.min(pts.length, Math.ceil(ms.b[j + 1] / 2)));
              lctx.strokeStyle = col[ms.s[j]]; lctx.lineWidth = 5; lctx.stroke();
            }
          }
          lctx.beginPath(); const s0 = pts[0]; lctx.arc(X(s0[0]), Z(s0[1]), 4, 0, Math.PI * 2); lctx.fillStyle = CSSV('--text'); lctx.fill(); // linia mety
          if (o.corners && learned && g.corners) {
            lctx.font = '700 11px "Barlow Condensed", sans-serif'; lctx.textAlign = 'center'; lctx.textBaseline = 'middle';
            const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
            for (const c of g.corners) {
              // etykieta odsunięta od środka toru, żeby nie zasłaniała linii
              const dx = c.x - cx, dz = c.z - cz, L = Math.hypot(dx, dz) || 1;
              const lx = X(c.x) + (dx / L) * 15, lz = Z(c.z) + ((flip ? -dz : dz) / L) * 15;
              lctx.fillStyle = CSSV('--panel-solid'); lctx.beginPath(); lctx.arc(lx, lz, 8, 0, Math.PI * 2); lctx.fill();
              lctx.fillStyle = c.flat ? CSSV('--faint') : CSSV('--dim'); lctx.fillText(String(c.k), lx, lz + 0.5);
            }
          }
        }
        ctx.drawImage(layer, 0, 0, w, h);
        const cars = S_.t.cp || [], pi = S_.s.pi;
        const dot = (c, me) => {
          const x = X(c[1]), z = Z(c[2]), r = me ? 9 : 6.5;
          const car = S_.s.cars.find((k) => k.i === c[0]);
          ctx.fillStyle = me ? CSSV('--accent') : (car ? (TEAM_COLOR[car.tm] || '#7d8594') : '#7d8594');
          ctx.beginPath(); ctx.arc(x, z, r, 0, Math.PI * 2); ctx.fill();
          if (me) { ctx.strokeStyle = CSSV('--bg'); ctx.lineWidth = 2.5; ctx.stroke(); }
          if (o.labels) { ctx.fillStyle = me ? CSSV('--accent-ink') : '#0b0d11'; ctx.font = '700 10.5px "Barlow Condensed", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(c[3]), x, z + 0.5); }
        };
        for (const c of cars) if (c[0] !== pi) dot(c, false);
        for (const c of cars) if (c[0] === pi) dot(c, true);
      };
      const cv = makeCanvas(root, draw);
      let lastKey = '';
      return {
        update(S) {
          S_ = S;
          const key = `${S.t.ts}|${S.g ? S.g.pts && S.g.pts.length : 0}|${S.curPts.length}`;
          if (key !== lastKey) { lastKey = key; cv.redraw(); }
        },
        destroy() { cv.destroy(); },
      };
    },
  },

  // ------------------------------------------------------------------ porównanie okrążeń (po dystansie)
  lapcmp: {
    title: 'Porównanie okrążeń', name: 'Porównanie okrążeń', desc: 'Prędkość ostatniego okrążenia na tle najlepszego oraz narastająca różnica czasu na całym okrążeniu, z numerami zakrętów. Widać, gdzie dokładnie zyskujesz i tracisz', w: 7, h: 3, minH: 2, minW: 4,
    opts: [],
    build(root, o, ctx) {
      const meta = metaOf(ctx);
      const msg = document.createElement('div'); msg.className = 'mp-msg'; msg.textContent = 'Porównanie pojawi się po dwóch pełnych, ważnych okrążeniach'; root.append(msg);
      const layer = document.createElement('canvas'), lctx = layer.getContext('2d');
      let S_ = null, layerKey = '', geo = null;
      const draw = (c2, st) => {
        const { w, h } = st; c2.clearRect(0, 0, w, h);
        const co = S_ && S_.a && S_.a.corners, cmp = co && co.cmp;
        msg.style.display = cmp ? 'none' : 'grid';
        if (!cmp) return;
        const key = `${w}x${h}@${st.dpr}|${cmp.ref}:${cmp.last}:${co.lastMs}|${cssVer}|${cfg.speed}`;
        if (key !== layerKey) {
          layerKey = key;
          const n = cmp.vRef.length, padL = 40, padR = 10, padT = 22, gap = 10, top = padT + 22;
          const W = w - padL - padR, hS = (h - padT - gap - 8) * 0.62, hD = h - padT - gap - 8 - hS, yD = padT + hS + gap;
          const all = cmp.vRef.concat(cmp.vLast), lo = Math.min(...all) - 8, hi = Math.max(...all) + 4;
          const X = (i) => padL + (W * i) / Math.max(1, n - 1), YS = (v) => top + (hS - 22) * (1 - (v - lo) / (hi - lo));
          const dmax = Math.max(0.2, ...cmp.d.map((x) => Math.abs(x || 0))), YD = (d) => yD + hD / 2 - (hD / 2) * (d / dmax);
          layer.width = Math.round(w * st.dpr); layer.height = Math.round(h * st.dpr);
          const L = lctx; L.setTransform(st.dpr, 0, 0, st.dpr, 0, 0); L.clearRect(0, 0, w, h);
          L.font = '600 11px Barlow, sans-serif'; L.textBaseline = 'middle';
          // legenda
          L.fillStyle = CSSV('--accent'); L.fillRect(padL, 9, 14, 3); L.fillStyle = CSSV('--dim'); L.textAlign = 'left'; L.fillText(`okr. ${cmp.last}`, padL + 19, 10);
          L.strokeStyle = CSSV('--dim'); L.setLineDash([4, 3]); L.beginPath(); L.moveTo(padL + 78, 10.5); L.lineTo(padL + 92, 10.5); L.stroke(); L.setLineDash([]);
          L.fillText(`najlepsze (okr. ${cmp.ref})`, padL + 97, 10);
          // odcinki zakrętów i ich numery
          const rows = co.corners || [];
          L.strokeStyle = CSSV('--line'); L.lineWidth = 1;
          for (const z of cmp.zones.slice(1, -1)) { const x = X(z / cmp.step); L.beginPath(); L.moveTo(x, padT); L.lineTo(x, h - 6); L.stroke(); }
          L.textAlign = 'center'; L.font = '700 10.5px "Barlow Condensed", sans-serif';
          // etykiety blisko siebie (szykany) w dwóch rzędach, żeby się nie nakładały
          let lastX = [-99, -99];
          for (const r of rows) {
            const x = X(r.at / cmp.step), row = x - lastX[0] >= 20 ? 0 : x - lastX[1] >= 20 ? 1 : -1;
            if (row < 0) continue;
            lastX[row] = x;
            L.fillStyle = co.worst && co.worst.includes(r.k) ? CSSV('--brk') : CSSV('--faint');
            L.fillText(`Z${r.k}`, x, padT + 6 + row * 11);
          }
          // osie
          L.fillStyle = CSSV('--faint'); L.textAlign = 'right'; L.font = '600 10.5px "Barlow Condensed", sans-serif';
          L.fillText(String(U.speed(hi)), padL - 6, top + 4); L.fillText(String(U.speed(lo)), padL - 6, padT + hS - 2);
          L.fillText(`+${dmax.toFixed(2)}`, padL - 6, yD + 4); L.fillText(`${MINUS}${dmax.toFixed(2)}`, padL - 6, yD + hD - 2);
          L.strokeStyle = CSSV('--line2'); L.beginPath(); L.moveTo(padL, YD(0)); L.lineTo(w - padR, YD(0)); L.stroke();
          // prędkość
          const line = (arr, col, dash, lw) => { L.strokeStyle = col; L.lineWidth = lw; L.setLineDash(dash); L.lineJoin = 'round'; L.beginPath(); arr.forEach((v, i) => (i ? L.lineTo(X(i), YS(v)) : L.moveTo(X(i), YS(v)))); L.stroke(); L.setLineDash([]); };
          line(cmp.vRef, CSSV('--dim'), [4, 3], 1.4);
          line(cmp.vLast, CSSV('--accent'), [], 2);
          // narastająca różnica: pole zielone (zysk) / czerwone (strata)
          for (const [sign, col] of [[1, CSSV('--brk')], [-1, CSSV('--thr')]]) {
            L.beginPath(); L.moveTo(X(0), YD(0));
            cmp.d.forEach((d, i) => L.lineTo(X(i), YD(sign > 0 ? Math.max(0, d || 0) : Math.min(0, d || 0))));
            L.lineTo(X(n - 1), YD(0)); L.closePath(); L.globalAlpha = 0.28; L.fillStyle = col; L.fill(); L.globalAlpha = 1;
          }
          L.strokeStyle = CSSV('--text'); L.lineWidth = 1.4; L.beginPath(); cmp.d.forEach((d, i) => (i ? L.lineTo(X(i), YD(d || 0)) : L.moveTo(X(i), YD(d || 0)))); L.stroke();
          geo = { X, padT, h, step: cmp.step, n };
          const end = cmp.d[n - 1];
          meta(fin(end) ? `ostatnie ${signed(end, 3)} s` : '', fin(end) ? (end > 0 ? 'var(--brk)' : 'var(--thr)') : '');
        }
        c2.drawImage(layer, 0, 0, w, h);
        // gdzie jesteś teraz
        if (geo && S_.t.dist > 0) {
          const x = geo.X(clamp(S_.t.dist / geo.step, 0, geo.n - 1));
          c2.strokeStyle = CSSV('--accent'); c2.globalAlpha = 0.65; c2.lineWidth = 1.5; c2.beginPath(); c2.moveTo(x, geo.padT); c2.lineTo(x, geo.h - 6); c2.stroke(); c2.globalAlpha = 1;
        }
      };
      const cv = makeCanvas(root, draw);
      return { update(S) { S_ = S; cv.redraw(); }, destroy() { cv.destroy(); } };
    },
  },

  // ------------------------------------------------------------------ klasyfikacja
  standings: {
    title: 'Klasyfikacja', name: 'Klasyfikacja', desc: 'Pozycje, odstępy, opony i ostatnie okrążenia (przewija się do twojej pozycji)', w: 3, h: 7,
    opts: [
      { k: 'tyres', label: 'Mieszanka i wiek opon', type: 'bool', def: true },
      { k: 'mode', label: 'Kolumna czasu', type: 'select', choices: [['auto', 'Auto (wyścig: odstęp, reszta: ostatnie okr.)'], ['gap', 'Zawsze odstęp do lidera'], ['last', 'Zawsze ostatnie okrążenie']], def: 'auto' },
    ],
    build(root, o) {
      root.innerHTML = '<div class="st"><div class="ev-empty st-empty">Czekam na dane z gry…</div></div>';
      const box = q(root, '.st');
      const emptyMsg = cls(q(root, '.st-empty'), 'hid');
      const rows = [];
      for (let i = 0; i < 22; i++) {
        const r = document.createElement('div'); r.className = 'row';
        r.innerHTML = `<b class="ps"></b><i class="tm"></i><span class="nm"></span>${o.tyres ? '<span class="ty"></span>' : ''}<span class="gp"></span>`;
        box.append(r);
        rows.push({ el: r, ps: text(q(r, '.ps')), tm: style(q(r, '.tm'), 'background'), nm: text(q(r, '.nm')), ty: o.tyres ? html(q(r, '.ty')) : null, gp: text(q(r, '.gp')), me: cls(r, 'me'), out: cls(r, 'out'), pit: cls(r, 'pitting'), show: cls(r, 'hid') });
      }
      let maxRows = 22;
      const prevPos = new Map();
      const ro = new ResizeObserver(() => { maxRows = clamp(Math.floor(root.clientHeight / (rows[0].el.offsetHeight || 32)), 3, 22); });
      ro.observe(root);
      return {
        update(S) {
          const cars = [...S.s.cars].sort((a, b) => a.pos - b.pos);
          const n = cars.length, ses = S.s.ses, pi = S.s.pi;
          emptyMsg(n > 0);
          const mode = o.mode === 'auto' ? (isRace(ses.type) ? 'gap' : 'last') : o.mode;
          const me = Math.max(0, cars.findIndex((c) => c.i === pi));
          const rowsN = Math.min(maxRows, n);
          const start = clamp(me - Math.floor(rowsN / 2), 0, Math.max(0, n - rowsN));
          const lead = cars[0], len = ses.len || 0;
          for (let r = 0; r < rows.length; r++) {
            const R = rows[r], c = r < rowsN ? cars[start + r] : null;
            R.show(!c);
            if (!c) continue;
            R.ps(String(c.pos)); R.tm(TEAM_COLOR[c.tm] || '#8c9ab4'); R.nm(c.n || `Auto ${c.i + 1}`);
            R.me(c.i === pi); R.out(c.res >= 4); R.pit(c.pit > 0);
            // zmiana pozycji: krótki błysk wiersza (zielony = awans, czerwony = spadek)
            const was = prevPos.get(c.i);
            if (was && was !== c.pos && isRace(ses.type)) flash(R.el, c.pos < was ? 'good' : 'bad');
            if (R.ty) { const cp = COMP[c.vis]; R.ty(cp ? `<i style="color:${cp.c}">${cp.n}</i>${c.age}` : ''); }
            let g;
            if (c.res >= 4) g = c.res === 4 ? 'DNF' : c.res === 5 ? 'DSQ' : 'WYC.';
            else if (c.pit > 0) g = 'PIT';
            else if (mode === 'gap') {
              const down = lead && len > 0 && c.td != null ? Math.floor((lead.td - c.td) / len) : 0;
              g = c.pos === 1 ? 'Lider' : down >= 1 ? `+${down} okr.` : gapMs(c.dl);
            } else g = lapTime(c.last);
            R.gp(g);
          }
          for (const c of cars) prevPos.set(c.i, c.pos);
        },
        destroy() { ro.disconnect(); },
      };
    },
  },

  // ------------------------------------------------------------------ uszkodzenia
  damage: {
    title: 'Uszkodzenia', name: 'Uszkodzenia', desc: 'Skrzydła, podłoga, dyfuzor, skrzynia i zużycie jednostki napędowej', w: 3, h: 5,
    opts: [{ k: 'pu', label: 'Zużycie jednostki napędowej', type: 'bool', def: true }],
    build(root, o) {
      const items = [['Skrzydło przód L', 'fl'], ['Skrzydło przód P', 'fr'], ['Skrzydło tył', 'rw'], ['Podłoga', 'floor'], ['Dyfuzor', 'diff'], ['Pontony', 'side'], ['Skrzynia biegów', 'gbx'], ['Silnik', 'eng']];
      const pu = [['ICE', 'ice'], ['MGU-K', 'mguk'], ['MGU-H', 'mguh'], ['ES', 'es'], ['CE', 'ce'], ['TC', 'tc']];
      const list = o.pu ? items.concat(pu) : items;
      root.innerHTML = `<div class="dmg">${list.map(([n]) => `<div class="dm"><span>${n}</span><div class="dk"><u></u></div><b>0%</b></div>`).join('')}</div>`;
      const els = qa(root, '.dm').map((el, i) => ({ key: list[i][1], u: style(q(el, 'u'), 'transform'), c: style(q(el, 'u'), 'background'), b: text(q(el, 'b')) }));
      return {
        update(S) {
          const d = S.s.dmg;
          for (const e of els) { const v = d ? d[e.key] : 0; e.u(`scaleX(${clamp(v / 100, 0, 1)})`); e.c(dmgColor(v)); e.b(`${v}%`); }
        },
      };
    },
  },

  // ------------------------------------------------------------------ sesja
  session: {
    title: 'Sesja', name: 'Sesja i pogoda', desc: 'Tor, rodzaj sesji, okrążenia lub czas, temperatury, pogoda i flagi', w: 4, h: 2,
    opts: [],
    build(root) {
      root.innerHTML = `<div class="se"><div class="se-a"><b class="tr">–</b><span class="ty">–</span></div>
        <div class="se-b"><div><small class="lbl">Okrążenie</small><b class="lp">–</b></div><div><small>Tor</small><b class="tt">–</b></div><div><small>Powietrze</small><b class="at">–</b></div></div>
        <div class="se-c"><span class="wx"></span><span class="sc"></span></div></div>`;
      const tr = text(q(root, '.tr')), ty = text(q(root, '.ty')), lbl = text(q(root, '.lbl')), lp = text(q(root, '.lp'));
      const tt = text(q(root, '.tt')), at = text(q(root, '.at')), wx = text(q(root, '.wx'));
      const sc = text(q(root, '.sc'));
      return {
        update(S) {
          const s = S.s.ses, t = S.t;
          tr(TRACK[s.track] || (s.track >= 0 ? `Tor ${s.track}` : '–')); ty(SESSION_TYPE[s.type] || '–');
          if (isRace(s.type)) { lbl('Okrążenie'); lp(s.laps ? `${t.lap || 0}/${s.laps}` : String(t.lap || 0)); } else { lbl('Pozostało'); lp(mmss(s.left)); }
          tt(`${U.temp(s.trackT)}${U.tempUnit()}`); at(`${U.temp(s.airT)}${U.tempUnit()}`);
          // prognoza: pierwsza zmiana między suchym a mokrym w najbliższych 30 min
          const wet = s.weather >= 3, ch = (s.fc || []).find((x) => x.t > 0 && x.t <= 30 && (x.w >= 3) !== wet);
          wx(`${WEATHER[s.weather] || ''}${ch ? ` → ${(WEATHER[ch.w] || '').toLowerCase()} za ${ch.t} min (${ch.rain}%)` : ''}`);
          sc(s.sc ? (s.sc === 3 ? 'Formacja' : s.sc === 1 ? 'Samochód bezpieczeństwa' : 'Wirtualny SC') : '');
        },
      };
    },
  },

  // ------------------------------------------------------------------ zdarzenia
  events: {
    title: 'Zdarzenia', name: 'Zdarzenia', desc: 'Dziennik zdarzeń: najszybsze okrążenia, wyprzedzania, kary, kolizje', w: 4, h: 3,
    opts: [],
    build(root) {
      root.innerHTML = '<div class="ev"></div>';
      const box = html(q(root, '.ev'));
      return {
        update(S) {
          const ev = S.s.ev;
          box(ev.length ? [...ev].reverse().map((e) => `<div class="er"><small>${mmss(e.t)}</small><span>${esc(eventText(e, (i) => nameOf(S, i)))}</span></div>`).join('') : '<div class="ev-empty">Brak zdarzeń</div>');
        },
      };
    },
  },

  // ------------------------------------------------------------------ historia okrążeń
  history: {
    title: 'Okrążenia', name: 'Historia okrążeń', desc: 'Ostatnie okrążenia z sektorami; najlepsze wyróżnione', w: 4, h: 3,
    opts: [],
    build(root) {
      root.innerHTML = '<div class="hi"><div class="hh"><span>Okr.</span><span>Czas</span><span>S1</span><span>S2</span><span>S3</span></div><div class="hb"></div></div>';
      const body = html(q(root, '.hb'));
      return {
        update(S) {
          const h = S.s.hist;
          if (!h || !h.laps.length) { body('<div class="ev-empty">Brak ukończonych okrążeń</div>'); return; }
          const cell = (v, good) => `<span${good ? ' class="pb"' : ''}>${v}</span>`;
          body([...h.laps].filter((x) => x.t > 0).reverse().map((l) => `<div class="hr${l.ok ? '' : ' bad'}">${cell(l.n)}${cell(lapTime(l.t), l.t === h.best)}${cell(lapTime(l.s1), l.s1 === h.bestS1)}${cell(lapTime(l.s2), l.s2 === h.bestS2)}${cell(lapTime(l.s3), l.s3 === h.bestS3)}</div>`).join(''));
        },
      };
    },
  },

  // ------------------------------------------------------------------ wykres przebiegu
  trace: {
    title: 'Telemetria', name: 'Wykres przebiegu', desc: 'Przebieg prędkości, gazu, hamulca i kierownicy w ostatnich sekundach', w: 8, h: 3,
    opts: [
      { k: 'win', label: 'Okno czasu', type: 'select', choices: [[10, '10 s'], [20, '20 s'], [30, '30 s'], [60, '60 s']], def: 20 },
      { k: 'speed', label: 'Prędkość', type: 'bool', def: true },
      { k: 'thr', label: 'Gaz', type: 'bool', def: true },
      { k: 'brk', label: 'Hamulec', type: 'bool', def: true },
      { k: 'str', label: 'Kierownica', type: 'bool', def: false },
    ],
    build(root, o) {
      let S_ = null;
      const win = Number(o.win) || 20;
      const draw = (ctx, st) => {
        const { w, h } = st; ctx.clearRect(0, 0, w, h);
        const padL = 12, padR = 12, padT = 24, padB = 10, W = w - padL - padR, Hh = h - padT - padB;
        ctx.strokeStyle = CSSV('--line'); ctx.lineWidth = 1;
        for (let i = 0; i <= 4; i += 2) { const y = padT + (Hh * i) / 4; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); }
        const chans = [
          o.speed && ['spd', CSSV('--text'), (v) => v / 360, 'Prędkość'],
          o.thr && ['thr', CSSV('--thr'), (v) => v, 'Gaz'],
          o.brk && ['brk', CSSV('--brk'), (v) => v, 'Hamulec'],
          o.str && ['str', CSSV('--str'), (v) => (v + 1) / 2, 'Kierownica'],
        ].filter(Boolean);
        ctx.font = '500 11px Barlow, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        let lx = padL;
        for (const c of chans) { ctx.fillStyle = c[1]; ctx.fillRect(lx, 9, 10, 2); ctx.fillStyle = CSSV('--dim'); ctx.fillText(c[3], lx + 15, 10); lx += 30 + ctx.measureText(c[3]).width; }
        if (!S_) return;
        const tr = S_.trace, now = performance.now();
        for (const c of chans) {
          ctx.strokeStyle = c[1]; ctx.lineWidth = c[0] === 'spd' ? 2 : 1.6; ctx.lineJoin = 'round'; ctx.beginPath();
          let started = false, lastX = Infinity;
          for (let k = 0; k < tr.len; k++) {
            const idx = (tr.head - 1 - k + tr.cap) % tr.cap, age = (now - tr.ts[idx]) / 1000;
            if (age > win) break;
            const x = padL + W * (1 - age / win), y = padT + Hh * (1 - clamp(c[2](tr[c[0]][idx]), 0, 1));
            if (!started) { ctx.moveTo(x, y); started = true; lastX = x; } else if (lastX - x >= 0.5) { ctx.lineTo(x, y); lastX = x; }
          }
          ctx.stroke();
        }
      };
      const cv = makeCanvas(root, draw);
      return { update(S) { S_ = S; cv.redraw(); }, destroy() { cv.destroy(); } };
    },
  },
};

Object.assign(WIDGETS, STRATEGY_WIDGETS, ENGINEER_WIDGETS);

// Maksymalna częstotliwość odświeżania widżetu (Hz). Dane spływają 30 razy na sekundę, ale temperatury,
// klasyfikacja czy paliwo zmieniają się wolno; rzadsze rysowanie oszczędza baterię iPada bez straty informacji.
export const HZ = {
  rpm: 30, speed: 30, pedals: 30, delta: 30, laps: 20, trace: 20, gforce: 20, map: 15, minisec: 10, lapcmp: 8, gaps: 10,
  tyres: 5, brakes: 5, ers: 5, fuel: 4, standings: 4, position: 4, battle: 4,
  damage: 2, session: 2, events: 2, history: 2, pace: 2, stints: 2, strategy: 2, pitwall: 2, plan: 1,
  alerts: 4, energy: 2, tyresets: 1, corners: 1,
};

export const ORDER = ['delta', 'minisec', 'battle', 'lapcmp', 'rpm', 'speed', 'pedals', 'laps', 'position', 'gaps', 'standings', 'tyres', 'brakes', 'fuel', 'ers', 'trace', 'gforce', 'map', 'damage', 'history', 'events', 'session', ...ENGINEER_ORDER, ...STRATEGY_ORDER];

export function defaultOpts(type) {
  const o = {};
  for (const d of WIDGETS[type].opts) o[d.k] = d.def;
  return o;
}
