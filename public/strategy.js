// Widżety analizy strategii (Tempo, Stinty i opony, Strategia stawki, Pit wall). Raport po wyścigu: report.js.
// Dane pochodzą ze strumienia 'a' (S.a), liczonego na serwerze co ~1 s i tylko gdy ktoś ogląda.

import { lapTime, COMP, MINUS } from './fmt.js';
import { q, esc, sgn, badge, html as setHtml, text as setText, style, metaOf } from './ui.js';

const sec = (s) => (s == null || !Number.isFinite(s) ? '-:--.---' : lapTime(Math.round(s * 1000)));
const WN = ['Tył L', 'Tył P', 'Przód L', 'Przód P'];

const VERDICT = {
  wait: ['Zbieram dane', 'var(--dim)'],
  ok: ['Tempo stabilne', 'var(--thr)'],
  gain: ['Tempo rośnie', 'var(--purple)'],
  warn: ['Wyraźna degradacja', 'var(--warn)'],
  cliff: ['Opony siadają', 'var(--brk)'],
};

export const STRATEGY_WIDGETS = {
  // ------------------------------------------------------------------ tempo
  pace: {
    title: 'Tempo · 5 okr.', name: 'Tempo (5 okrążeń)', desc: 'Ocena tempa: średnia z 5 okrążeń po korekcie na paliwo, trend i porównanie z rywalami przed i za tobą', w: 4, h: 4, minH: 3,
    opts: [
      { k: 'bars', label: 'Wykres ostatnich okrążeń', type: 'bool', def: true },
      { k: 'rivals', label: 'Rywale przed i za', type: 'bool', def: true },
    ],
    build(root, o, ctx) {
      root.innerHTML = `<div class="pace">
        <div class="pc-main"><b class="avg">-:--.---</b><small>średnia 5 czystych okrążeń, po korekcie na paliwo</small></div>
        <div class="pc-stats"><div><small>vs poprzednie 5</small><b class="d5">–</b></div><div><small>trend, s/okr.</small><b class="sl">–</b></div><div><small>od startu stintu</small><b class="ds">–</b></div></div>
        ${o.bars ? '<div class="pc-bars"></div>' : ''}${o.rivals ? '<div class="pc-riv"></div>' : ''}</div>`;
      const meta = metaOf(ctx);
      const avg = setText(q(root, '.avg'));
      const stat = (sel) => { const n = q(root, sel); return { t: setText(n), c: style(n, 'color') }; };
      const d5 = stat('.d5'), sl = stat('.sl'), ds = stat('.ds');
      const bars = o.bars ? setHtml(q(root, '.pc-bars')) : null, riv = o.rivals ? setHtml(q(root, '.pc-riv')) : null;
      let last;
      const warnCol = (x, bad) => (x == null ? 'var(--dim)' : x >= bad ? 'var(--warn)' : x <= -0.05 ? 'var(--thr)' : 'var(--text)');

      const rivalRow = (r, ahead) => {
        if (!r) return `<div class="rv none"><span class="ar">${ahead ? 'Przed' : 'Za'}</span><span class="rn">–</span></div>`;
        let rel = '', cls = '', eta = '';
        if (r.rel != null) {
          const faster = r.rel < 0;
          rel = `${faster ? 'szybszy' : 'wolniejszy'} o ${Math.abs(r.rel).toFixed(2)} s/okr`;
          cls = faster ? 'bad' : 'good'; // szybszy rywal (przed: ucieka, za: dogania) = źle
        }
        if (r.eta != null) eta = ahead ? `dogonisz za ~${r.eta} okr.${r.drs > 0 ? `, DRS za ~${r.drs}` : ''}` : `dogoni cię za ~${r.eta} okr.`;
        const desc = [rel, eta].filter(Boolean).join(' · ');
        return `<div class="rv"><span class="ar">${ahead ? 'Przed' : 'Za'}</span><span class="rn">${esc(r.n)}</span><span class="rg">${r.gap != null ? `${r.gap.toFixed(1)} s` : '–'}</span>${desc ? `<span class="rr ${cls}">${desc}</span>` : ''}</div>`;
      };

      return {
        update(S) {
          const a = S.a;
          if (a === last) return; last = a;
          const p = a && a.pace;
          if (!p) { meta('Czekam na okrążenia', 'var(--dim)'); avg('-:--.---'); d5.t('–'); sl.t('–'); ds.t('–'); if (bars) bars(''); if (riv) riv(''); return; }
          const [vt, vc] = VERDICT[p.verdict] || VERDICT.wait;
          meta(p.verdict === 'wait' ? `${vt} ${p.n}/5` : vt, vc);
          avg(sec(p.avg5));
          d5.t(sgn(p.d5)); d5.c(warnCol(p.d5, 0.1));
          sl.t(sgn(p.slope)); sl.c(p.verdict === 'warn' || p.verdict === 'cliff' || p.verdict === 'gain' ? vc : 'var(--text)');
          ds.t(sgn(p.dStart, 2)); ds.c(warnCol(p.dStart, 0.4));
          if (bars) {
            const ok = p.laps.filter((l) => l.k === 'ok' || l.k === 'slow').map((l) => l.c);
            const lo = ok.length ? Math.min(...ok) : 0, hi = ok.length ? Math.max(Math.max(...ok), lo + 0.6) : 1;
            bars(p.laps.map((l) => {
              const rep = l.k === 'ok' || l.k === 'slow';
              const hgt = rep ? 22 + 78 * (l.c - lo) / (hi - lo) : 6; // okrążenia niereprezentatywne: tylko znacznik
              return `<div class="bz ${l.k}" title="${sec(l.t)}"><i style="--h:${(Math.max(8, Math.min(100, hgt)) / 100).toFixed(2)}"></i><span>${l.n}</span></div>`;
            }).join(''));
          }
          if (riv) riv(rivalRow(p.ahead, true) + rivalRow(p.behind, false));
        },
      };
    },
  },

  // ------------------------------------------------------------------ stinty i opony
  stints: {
    title: 'Stinty i opony', name: 'Stinty i opony', desc: 'Stinty na każdej mieszance (tempo po korekcie na paliwo, degradacja), tempo zużycia opon i degradacja mieszanek w całej stawce', w: 4, h: 4, minH: 3,
    opts: [{ k: 'field', label: 'Degradacja mieszanek w stawce', type: 'bool', def: true }],
    build(root, o) {
      root.innerHTML = '<div class="sn"><div class="sn-t"></div><div class="sn-w"></div>' + (o.field ? '<div class="sn-f"></div>' : '') + '</div>';
      const t = setHtml(q(root, '.sn-t')), w = setHtml(q(root, '.sn-w')), f = o.field ? setHtml(q(root, '.sn-f')) : null;
      let last;
      return {
        update(S) {
          const a = S.a;
          if (a === last) return; last = a;
          if (!a || !a.stints) { t('<div class="ev-empty">Czekam na pierwsze okrążenia…</div>'); w(''); if (f) f(''); return; }
          t(`<div class="sh"><span>Stint</span><span>Okr.</span><span>Tempo</span><span>Degr. s/okr</span></div>${a.stints.map((s) => `
            <div class="sr${s.open ? ' cur' : ''}"><span>${badge(s.vis)}${s.k + 1}</span><span>${s.from}–${s.to}${s.open ? '…' : ''} <small>(${s.laps})</small></span><span>${sec(s.avg)}</span><span class="dg ${s.slope != null && s.slope >= 0.15 ? 'bad' : s.slope != null && s.slope >= 0.08 ? 'warn' : ''}">${sgn(s.slope)}</span></div>`).join('')}`);
          const wr = a.wear;
          if (!wr) w('<div class="wr dim">Zużycie opon: zbieram dane (potrzebne ok. 2 okrążeń)</div>');
          else {
            const limit = wr.left != null ? `Próg ${wr.limit}% za ~${wr.left} okr.${wr.raceLeft != null ? ` · do mety ${wr.raceLeft}` : ''}` : 'Zużycie rośnie bardzo wolno';
            w(`<div class="wr${wr.short ? ' short' : ''}"><b>${wr.rate != null ? wr.rate.toFixed(1) : '–'}</b><span> %/okr. · najgorsze ${WN[wr.worst] || '–'} · teraz ${wr.now}%</span><div>${limit}</div>${wr.short ? '<em>Nie dojedziesz do mety na tych oponach</em>' : ''}</div>`);
          }
          if (f) f(a.deg && a.deg.length ? `<div class="fh">Degradacja w stawce (s/okr)</div><div class="fl">${a.deg.map((d) => `<span>${badge(d.vis)}<b>${sgn(d.slope)}</b><small>${d.n} stint.</small></span>`).join('')}</div>` : '');
        },
      };
    },
  },

  // ------------------------------------------------------------------ strategia stawki
  strategy: {
    title: 'Strategia', name: 'Strategia stawki', desc: 'Mieszanki i postoje wszystkich aut na osi okrążeń (jak grafika opon w transmisji)', w: 5, h: 6, minH: 3,
    opts: [{ k: 'rows', label: 'Które auta', type: 'select', choices: [['all', 'Wszystkie'], ['top', 'Czołowa dziesiątka'], ['near', 'Wokół mnie (±4)']], def: 'all' }],
    build(root, o, ctx) {
      root.innerHTML = '<div class="sx"><div class="sx-b"></div></div>';
      const meta = metaOf(ctx), body = setHtml(q(root, '.sx-b'));
      const head = (t) => meta(t);
      let last, lastKey = '';
      return {
        update(S) {
          const a = S.a;
          if (a === last) return; last = a;
          if (!a || !a.strat) { body('<div class="ev-empty">Czekam na dane…</div>'); head(''); return; }
          const tot = Math.max(a.tot || 0, a.lap || 0, 10);
          let rows = a.strat;
          const my = rows.findIndex((r) => r.i === S.s.pi);
          if (o.rows === 'top') rows = rows.slice(0, 10);
          else if (o.rows === 'near' && my >= 0) rows = rows.slice(Math.max(0, my - 4), my + 5);
          const key = JSON.stringify([rows.map((r) => [r.i, r.pos, r.s, r.pit]), a.lap, tot, S.s.pi]);
          if (key === lastKey) return; lastKey = key;
          const nowPct = ((Math.min(a.lap, tot) - 0.5) / tot) * 100;
          head(a.tot ? `okr. 1–${tot}` : `okr. ${a.lap || 0}`);
          body(rows.map((r) => `<div class="xr${r.i === S.s.pi ? ' me' : ''}${r.pit ? ' pit' : ''}"><span class="xp">${r.pos}</span><span class="xn">${esc(r.n)}</span><div class="xb">${r.s.map(([vis, from, to]) => {
            const c = COMP[vis], l = ((from - 1) / tot) * 100, wd = ((Math.min(to, tot) - from + 1) / tot) * 100;
            return `<i class="xs" style="left:${l.toFixed(2)}%;width:${Math.max(0.5, wd).toFixed(2)}%;background:${c ? c.c : '#3a4660'}">${c && wd > 4 ? c.n : ''}</i>`;
          }).join('')}<u style="left:${nowPct.toFixed(2)}%"></u></div></div>`).join(''));
        },
      };
    },
  },

  // ------------------------------------------------------------------ pit wall
  pitwall: {
    title: 'Pit wall', name: 'Pit wall', desc: 'Wyścig: koszt zjazdu teraz, na którym miejscu wyjedziesz, alert przy SC/VSC oraz okna undercutu', w: 4, h: 4, minH: 3,
    opts: [],
    build(root, o, ctx) {
      root.innerHTML = '<div class="pw"></div>';
      const box = setHtml(q(root, '.pw')), meta = metaOf(ctx);
      let last;
      const car = (e, label) => (e ? `<div class="pr"><small>${label}</small><span class="pn">${esc(e.n)}</span><span class="pt">${badge(e.comp)}${e.age} okr.</span><span class="pg">${e.gap.toFixed(1)} s</span></div>` : `<div class="pr"><small>${label}</small><span class="pn dim">–</span></div>`);
      return {
        update(S) {
          const a = S.a;
          if (a === last) return; last = a;
          meta('');
          if (!a || a.empty) { box('<div class="ev-empty">Czekam na pierwsze okrążenia…</div>'); return; }
          if (!a.race) { box('<div class="ev-empty">Tablica pit stopów jest dostępna tylko w wyścigu.</div>'); return; }
          if ((a.tot && a.lap >= a.tot) || S.h.ended) { box('<div class="ev-empty">Ostatnie okrążenie lub koniec wyścigu: zjazd do alei nie ma już sensu.</div>'); return; }
          const p = a.pit;
          meta(p.src === 'obs' ? `${p.n} postojów w sesji` : 'wartość domyślna');
          const neutral = p.sc === 1 ? 'Samochód bezpieczeństwa' : p.sc === 2 ? 'Wirtualny SC' : '';
          const lostCls = p.lost <= 0 ? 'good' : p.lost >= 3 ? 'bad' : 'warn';
          const lostTxt = p.lost <= 0 ? 'bez straty miejsc' : `${MINUS}${p.lost} ${p.lost === 1 ? 'miejsce' : 'miejsc'}`;
          box(`${neutral ? `<div class="pw-sc ${p.lost <= 0 ? 'good' : ''}"><b>${neutral}</b><span>zjazd tańszy o ${(p.base - p.loss).toFixed(1)} s${p.lost <= 0 ? ' · opłacalny' : ''}</span></div>` : ''}
            <div class="pw-top"><div><small>Zjazd teraz kosztuje</small><b>${p.loss.toFixed(1)}<span> s</span></b></div><div><small>Wyjazd na</small><b>P${p.after}</b></div></div>
            <div class="pw-lost ${lostCls}">teraz P${p.now} · ${lostTxt}</div>
            <div class="pw-rows">${car(p.rejoinAhead, 'Przed tobą')}<div class="pr me"><small>Ty</small><span class="pn">wyjazd z alei</span></div>${car(p.rejoinBehind, 'Za tobą')}</div>
            ${p.threat ? `<div class="pw-al bad"><b>Zagrożenie undercutem</b> ${esc(p.threat.n)} jest ${p.threat.gap.toFixed(1)} s za tobą (opony ${p.threat.age} okr.)</div>` : ''}
            ${p.opp ? `<div class="pw-al good"><b>Możliwy undercut</b> ${esc(p.opp.n)} jest ${p.opp.gap.toFixed(1)} s przed tobą (opony ${p.opp.age} okr.)</div>` : ''}`);
        },
      };
    },
  },
};

// ------------------------------------------------------------------ planer postojów
STRATEGY_WIDGETS.plan = {
  title: 'Plan postojów', name: 'Plan postojów', desc: 'Wyścig: porównanie dojechania do mety bez postoju, z jednym i z dwoma postojami. Podaje najlepsze okrążenie zjazdu i komplet, liczone z degradacji mieszanek w stawce, straty w alei i dostępnych kompletów', w: 4, h: 3, minH: 2, minW: 3,
  opts: [],
  build(root, o, ctx) {
    root.innerHTML = '<div class="pln"></div>';
    const box = setHtml(q(root, '.pln')), meta = metaOf(ctx);
    const setTxt = (x) => `${badge(x.vis)}${COMP[x.vis] ? COMP[x.vis].name : 'Komplet'}${x.wear > 0 ? ` <small>${x.wear}%</small>` : ' <small>nowa</small>'}`;
    return {
      update(S) {
        const a = S.a, p = a && a.plan;
        if (!a || !a.race) { meta(''); box('<div class="ev-empty">Plan postojów działa w wyścigu.</div>'); return; }
        if (!p) { meta(''); box('<div class="ev-empty">Czekam na komplety opon z gry albo zostało za mało okrążeń na postój.</div>'); return; }
        meta(`do mety ${p.left} okr.`);
        const row = (x) => {
          const what = x.stops === 0 ? 'Bez postoju' : x.at.map((lap, i) => `okr. ${lap} → ${setTxt(x.sets[i])}`).join('<i class="pln-sep"></i>');
          const d = x.best ? '<em class="good">najszybszy</em>' : x.risk ? '<em>–</em>' : `<em>+${x.d.toFixed(1)} s</em>`;
          return `<div class="pln-r${x.best ? ' best' : ''}${x.risk ? ' risk' : ''}"><b>${x.stops}</b><span>${what}${x.risk ? ' <small class="bad">opony nie dojadą</small>' : ''}</span>${d}</div>`;
        };
        box(`<div class="pln-h"><span>Postoje</span><span>Zjazd i komplet</span><span>Czas</span></div>${p.opts.map(row).join('')}
          <div class="pln-n">Szacunek: degradacja ${p.degSrc === 'pomiar' ? 'zmierzona w stawce' : 'domyślna (brak pomiaru)'}, twoje opony ${p.degCur.toFixed(2)} s/okr., strata w alei ${p.pit.toFixed(1)} s. Nie uwzględnia ruchu ani przepisu o dwóch mieszankach.</div>`);
      },
    };
  },
};

export const STRATEGY_ORDER = ['pace', 'stints', 'strategy', 'pitwall', 'plan'];
