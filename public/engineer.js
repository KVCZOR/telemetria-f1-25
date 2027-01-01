// Widżety „inżyniera”: komunikaty, paliwo i ERS do mety, komplety opon, analiza zakrętów.
// Komunikaty liczy alerts.js w przeglądarce (S.al), resztę serwer w strumieniu analizy (S.a).

import { lapTime, COMP, MINUS, U } from './fmt.js';
import { q, esc, fin, badge, html as setHtml, metaOf } from './ui.js';

const sgn = (x, d = 2) => (fin(x) ? (x < 0 ? MINUS : '+') + Math.abs(x).toFixed(d) : '–');
const LVL_COL = { info: 'var(--str)', warn: 'var(--yel)', crit: 'var(--brk)' };
const COMP_ORDER = [16, 17, 18, 7, 8];

export const ENGINEER_WIDGETS = {
  // ------------------------------------------------------------------ komunikaty
  alerts: {
    title: 'Komunikaty', name: 'Komunikaty', desc: 'Najważniejsze sytuacje w jednym miejscu: neutralizacja, kary i ostrzeżenia, opony, paliwo, rywale w alei, deszcz', w: 4, h: 4, minH: 2,
    opts: [{ k: 'log', label: 'Historia ostatnich komunikatów', type: 'bool', def: true }],
    build(root, o, ctx) {
      root.innerHTML = `<div class="al"><div class="al-cnt"></div><div class="al-act"></div>${o.log ? '<div class="al-log"></div>' : ''}</div>`;
      const cnt = setHtml(q(root, '.al-cnt')), actH = setHtml(q(root, '.al-act')), logH = o.log ? setHtml(q(root, '.al-log')) : null;
      const meta = metaOf(ctx);
      let last;
      return {
        update(S) {
          const al = S.al;
          if (al === last) return; last = al;
          if (!al || !al.counts) { cnt(''); actH('<div class="ev-empty">Czekam na dane z gry…</div>'); if (logH) logH(''); meta(''); return; }
          const c = al.counts, chips = [];
          chips.push(`<span><small>Ostrzeżenia</small><b>${c.warn}</b></span>`);
          chips.push(`<span><small>Limity toru</small><b>${c.ccw}${c.toPen != null ? `<em${c.toPen <= 1 ? ' class="bad"' : ''}> · do kary ${c.toPen}</em>` : ''}</b></span>`);
          chips.push(`<span${c.pen ? ' class="bad"' : ''}><small>Kary</small><b>${c.pen ? `${c.pen} s` : '0'}</b></span>`);
          if (c.udt || c.usg) chips.push(`<span class="bad"><small>Do odbycia</small><b>${[c.udt ? `${c.udt}× przejazd` : '', c.usg ? `${c.usg}× stop & go` : ''].filter(Boolean).join(', ')}</b></span>`);
          cnt(chips.join(''));
          actH(al.active.length
            ? al.active.map((x) => `<div class="al-i ${x.lvl}"><b>${esc(x.title)}</b><span>${esc(x.text)}</span></div>`).join('')
            : '<div class="al-ok">Bez uwag</div>');
          if (logH) logH(al.log.length ? `<div class="fh">Ostatnie</div>${al.log.slice(0, 4).map((x) => `<div class="al-l"><i style="background:${LVL_COL[x.lvl]}"></i><span>${x.lap ? `Okr. ${x.lap}` : ''}</span><b>${esc(x.title)}</b></div>`).join('')}` : '');
          const top = al.active[0];
          meta(top ? `${al.active.length} aktywne` : '', top ? LVL_COL[top.lvl] : '');
        },
      };
    },
  },

  // ------------------------------------------------------------------ paliwo i ERS
  energy: {
    title: 'Paliwo i ERS · do mety', name: 'Paliwo i ERS do mety', desc: 'Zapas paliwa, ile kg na okrążenie oszczędzać (albo można dołożyć), bilans baterii na okrążenie i prognoza do mety', w: 4, h: 3, minH: 2,
    opts: [],
    build(root, o, ctx) {
      root.innerHTML = '<div class="en"><div class="en-f"></div><div class="en-e"></div></div>';
      const fH = setHtml(q(root, '.en-f')), eH = setHtml(q(root, '.en-e'));
      const meta = metaOf(ctx);
      let last;
      return {
        update(S) {
          const a = S.a;
          if (a === last) return; last = a;
          const en = a && a.energy;
          if (!en) { fH('<div class="ev-empty">Czekam na dane o paliwie…</div>'); eH(''); meta(''); return; }
          const src = en.src === 'pomiar' ? 'zmierzone' : 'szacunek';
          if (en.margin != null) {
            const m = en.margin, col = m >= 0.3 ? 'good' : m >= 0 ? 'warn' : 'bad';
            let tgt;
            if (en.save != null && en.need >= 1) {
              const target = en.burn - en.save;
              tgt = en.save > 0.005
                ? `<span class="bad">Oszczędzaj ${en.save.toFixed(2)} kg/okr.</span> (${Math.round(en.savePct)}%) · cel ${target.toFixed(2)} kg/okr.`
                : `Możesz spalać do ${target.toFixed(2)} kg/okr. (+${Math.abs(en.save).toFixed(2)})`;
            } else tgt = 'Ostatnie okrążenie';
            fH(`<div class="en-k">Paliwo</div><div class="en-big ${col}"><b>${m >= 0 ? '+' : MINUS}${Math.abs(m).toFixed(1)}</b><span>okr. zapasu na mecie</span></div>
              <div class="en-t">${tgt}</div><div class="en-s">${en.fuel.toFixed(1)} kg w baku · spalanie ${en.burn.toFixed(2)} kg/okr. (${src}) · do mety ${en.need} okr.</div>`);
          } else {
            fH(`<div class="en-k">Paliwo</div><div class="en-big"><b>${fin(en.lapsLeft) ? en.lapsLeft.toFixed(1) : '–'}</b><span>okr. na tym paliwie</span></div>
              <div class="en-s">${en.fuel.toFixed(1)} kg w baku · spalanie ${en.burn.toFixed(2)} kg/okr. (${src})</div>`);
          }
          const e = en.ers;
          if (!e) { eH(''); return; }
          let fc = '';
          if (fin(e.net)) {
            const net = `${e.net >= 0 ? '+' : MINUS}${Math.abs(e.net).toFixed(2)} MJ/okr.`;
            const fut = fin(e.atFinish) ? ` · na mecie ~${Math.round((e.atFinish / 4) * 100)}%` : fin(e.lapsToEmpty) ? ` · pusta za ~${e.lapsToEmpty} okr.` : '';
            fc = `<div class="en-s">Bilans ${net}${fut} · ostatnie okr.: odzysk ${e.lastH.toFixed(1)}, użyte ${e.lastD.toFixed(1)} MJ</div>`;
          } else fc = '<div class="en-s">Bilans baterii pojawi się po pierwszym pełnym okrążeniu</div>';
          const ecol = e.pct <= 10 ? 'var(--brk)' : e.pct <= 25 ? 'var(--warn)' : 'var(--drs)';
          eH(`<div class="en-k">Bateria</div><div class="en-bar"><u style="transform:scaleX(${Math.max(0, Math.min(1, e.pct / 100)).toFixed(3)});background:${ecol}"></u><b>${e.pct}%</b></div>${fc}`);
          meta(en.margin != null && en.margin < 0 ? 'Za mało paliwa' : '', en.margin != null && en.margin < 0 ? 'var(--brk)' : '');
        },
      };
    },
  },

  // ------------------------------------------------------------------ komplety opon
  tyresets: {
    title: 'Komplety opon', name: 'Komplety opon', desc: 'Dostępne komplety z gry: zużycie, pozostałe okrążenia, różnica tempa i polecany komplet na zjazd', w: 4, h: 4, minH: 2,
    opts: [{ k: 'all', label: 'Pokaż też niedostępne komplety', type: 'bool', def: false }],
    build(root, o, ctx) {
      root.innerHTML = '<div class="tset"></div>';
      const body = setHtml(q(root, '.tset'));
      const meta = metaOf(ctx);
      let last;
      return {
        update(S) {
          const a = S.a;
          if (a === last) return; last = a;
          const v = a && a.tsets;
          if (!v) { body('<div class="ev-empty">Gra jeszcze nie przesłała kompletów opon (pakiet wysyłany po wyjeździe na tor).</div>'); meta(''); return; }
          // identyczne komplety (ta sama mieszanka i zużycie) w jednym wierszu z licznikiem
          const groups = new Map();
          for (const x of v.sets) {
            if (!(o.all || x.avail || x.fitted)) continue;
            const key = x.fitted || x.k === v.rec ? `k${x.k}` : `${x.vis}|${x.wear}|${x.avail}|${x.life}|${x.delta}`;
            const g = groups.get(key); if (g) g.n++; else groups.set(key, { ...x, n: 1 });
          }
          const rows = [...groups.values()]
            .sort((x, y) => (y.fitted - x.fitted) || (COMP_ORDER.indexOf(x.vis) - COMP_ORDER.indexOf(y.vis)) || (x.wear - y.wear));
          body(`<div class="tset-h"><span>Komplet</span><span>Zużycie</span><span>Życie</span><span>Tempo</span><span></span></div>${rows.map((x) => {
            const tag = x.fitted ? '<em class="on">założony</em>' : x.k === v.rec ? `<em class="rec">${v.covers ? 'na zjazd' : 'najdłuższy'}</em>` : !x.avail ? '<em>niedostępny</em>' : '';
            const c = COMP[x.vis];
            return `<div class="tset-r${x.fitted ? ' cur' : ''}${x.k === v.rec ? ' rec' : ''}${!x.avail ? ' na' : ''}"><span>${badge(x.vis)}${c ? c.name : '?'}${x.n > 1 ? ` ×${x.n}` : ''}${x.wear === 0 ? ` <small>${x.n > 1 ? 'nowe' : 'nowy'}</small>` : ''}</span><span>${x.wear}%</span><span>${x.life} okr.</span><span class="${x.delta < -0.05 ? 'good' : x.delta > 0.3 ? 'dim' : ''}">${x.fitted ? '–' : sgn(x.delta)}</span><span>${tag}</span></div>`;
          }).join('')}${v.need != null ? `<div class="tset-n">Do mety ${v.need} okr.${v.rec != null && !v.covers ? ' · żaden wolny komplet nie dojedzie do mety: planuj kolejny zjazd' : ''}</div>` : ''}`);
          const r = v.sets.find((x) => x.k === v.rec);
          meta(r ? `Na zjazd: ${(COMP[r.vis] || {}).name || '?'}${r.wear ? ` (${r.wear}%)` : ''}` : '', r ? 'var(--thr)' : '');
        },
      };
    },
  },

  // ------------------------------------------------------------------ zakręty
  corners: {
    title: 'Zakręty', name: 'Analiza zakrętów', desc: 'Gdzie tracisz czas: ostatnie okrążenie vs najlepszy przejazd każdego zakrętu (odcinek zakręt + prosta za nim), prędkość minimalna, punkt hamowania, pełny gaz, prędkość wyjścia, idealne okrążenie. Zakręty wykrywane z geometrii toru', w: 7, h: 8, minW: 5, minH: 4,
    opts: [
      { k: 'trace', label: 'Wykres prędkości wybranego zakrętu', type: 'bool', def: true },
      { k: 'flat', label: 'Pokaż zakręty pokonywane bez hamowania', type: 'bool', def: true },
    ],
    build(root, o, ctx) {
      root.innerHTML = `<div class="co"><div class="co-top"></div><div class="co-h"><span>Zakręt</span><span>Strata</span><span>V min</span><span>Hamow.</span><span>Pełny gaz</span><span>Wyjście</span><span>Wskazówka</span></div><div class="co-rows"></div>${o.trace ? '<div class="co-tr"></div>' : ''}</div>`;
      const top = setHtml(q(root, '.co-top')), rowsEl = q(root, '.co-rows'), rows = setHtml(rowsEl), tr = o.trace ? setHtml(q(root, '.co-tr')) : null;
      const head = q(root, '.co-h');
      const meta = metaOf(ctx);
      let last, sel = null, data = null;
      const spd = (v) => (fin(v) ? U.speed(v) : '–');
      const metres = (d, word) => (d == null ? '–' : Math.abs(d) < 5 ? '=' : `${Math.abs(d)} m <small>${d > 0 ? word[0] : word[1]}</small>`);
      const dv = (a, b) => (fin(a) && fin(b) ? U.speed(a) - U.speed(b) : null);
      const dvTag = (d) => (d != null && Math.abs(d) >= 2 ? ` <small class="${d < 0 ? 'bad' : 'good'}">${d > 0 ? '+' : MINUS}${Math.abs(d)}</small>` : '');

      function drawTrace() {
        if (!tr || !data) return;
        const k = sel ?? (data.worst && data.worst[0]) ?? (data.corners[0] && data.corners[0].k);
        const t = data.traces.find((x) => x.k === k), c = data.corners.find((x) => x.k === k);
        if (!t || !c) { tr(''); return; }
        const all = [...t.last, ...t.ref], lo = Math.min(...all) - 5, hi = Math.max(...all) + 5, n = t.last.length;
        const W = 600, H = 100, X = (i) => (i / Math.max(1, n - 1)) * W, Y = (v) => H - ((v - lo) / (hi - lo)) * H;
        const pts = (arr) => arr.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
        const ax = X((c.at - t.from) / t.step);
        tr(`<div class="co-tl"><b>Z${k}</b> prędkość: <i class="l"></i>okr. ${data.last} <i class="r"></i>najlepszy przejazd (okr. ${t.bestLap ?? c.bestLap})<span>V min ${spd(c.vmin.last)} / ${spd(c.vmin.best)} ${U.speedUnit()}</span></div>
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="${ax.toFixed(1)}" x2="${ax.toFixed(1)}" y1="0" y2="${H}" class="ap"/><polyline class="r" points="${pts(t.ref)}"/><polyline class="l" points="${pts(t.last)}"/></svg>`);
      }
      rowsEl.addEventListener('click', (e) => {
        const r = e.target.closest('[data-k]');
        if (!r) return;
        sel = Number(r.dataset.k);
        rowsEl.querySelectorAll('.co-r').forEach((x) => x.classList.toggle('sel', Number(x.dataset.k) === sel));
        drawTrace();
      });

      return {
        update(S) {
          const a = S.a;
          if (a === last) return; last = a;
          const c = a && a.corners;
          if (!c || !c.corners || !c.corners.length) {
            head.hidden = true; top(''); rows('<div class="ev-empty co-msg">Przejedź pełne, ważne okrążenie (bez ścinania zakrętów), żeby wykryć zakręty. Porównanie pojawi się od drugiego okrążenia. Zakręty wykryte raz są zapamiętane dla toru.</div>'); if (tr) tr(''); meta(''); data = null; return;
          }
          head.hidden = false; data = c;
          if (sel != null && !c.corners.some((x) => x.k === sel)) sel = null;
          const lastDelta = (c.lastMs - c.refMs) / 1000;
          top(`<div><small>Idealne okrążenie</small><b>${lapTime(Math.round(c.ideal * 1000))}</b></div>
            <div><small>Najlepsze (okr. ${c.ref})</small><b>${lapTime(c.refMs)}</b></div>
            <div><small>Potencjał</small><b class="pur">${c.potential.toFixed(2)} s</b></div>
            <div><small>Ostatnie (okr. ${c.last})</small><b>${c.last === c.ref ? 'najlepsze' : sgn(lastDelta, 3)}</b></div>`);
          const worst = new Set(c.worst || []);
          const list = o.flat ? c.corners : c.corners.filter((r) => !r.flat || worst.has(r.k));
          rows(list.map((r) => {
            const loss = r.lossLast ?? 0, cl = loss >= 0.1 ? 'bad' : loss >= 0.04 ? 'warn' : loss <= 0.005 ? 'good' : '';
            const db = r.brake.last != null && r.brake.best != null ? r.brake.last - r.brake.best : null;
            const dg = r.gas.last != null && r.gas.best != null ? r.gas.last - r.gas.best : null;
            return `<div class="co-r${worst.has(r.k) ? ' worst' : ''}${sel === r.k ? ' sel' : ''}${r.flat ? ' flat' : ''}" data-k="${r.k}">
              <span><b>Z${r.k}</b>${r.flat ? ' <small>bez ham.</small>' : ''}</span>
              <span class="${cl}">${c.laps < 2 ? '–' : loss <= 0.005 ? 'najlepszy' : `+${loss.toFixed(2)}`}</span>
              <span>${spd(r.vmin.last)}${dvTag(dv(r.vmin.last, r.vmin.best))}</span>
              <span>${r.flat ? '–' : metres(db, ['wcz.', 'póź.'])}</span>
              <span>${metres(dg, ['póź.', 'wcz.'])}</span>
              <span>${spd(r.vexit.last)}${dvTag(dv(r.vexit.last, r.vexit.best))}</span>
              <span class="tip">${r.tip ? esc(r.tip) : ''}</span></div>`;
          }).join(''));
          drawTrace();
          meta(`${c.corners.length} zakrętów · ${c.laps} okr.${c.lostLast > 0.02 && c.last !== c.ref ? ` · strata ${sgn(c.lostLast)} s` : ''}`, '');
        },
      };
    },
  },
};

export const ENGINEER_ORDER = ['alerts', 'energy', 'tyresets', 'corners'];
