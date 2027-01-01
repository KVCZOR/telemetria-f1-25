// Raport po wyścigu: pełnoekranowa odprawa zbudowana z podsumowania liczonego na serwerze (/api/summary).
// Sekcje: Przegląd, Tempo, Wyścig, Rywale, Pit stopy, Sektory, Stawka. Wykresy jako SVG (działają też w wydruku/PDF).

import { lapTime, COMP, TRACK, SESSION_TYPE, MINUS } from './fmt.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fin = (x) => x != null && Number.isFinite(x);
const sec = (s) => (fin(s) ? lapTime(Math.round(s * 1000)) : '–');
const sg = (x, d = 2) => (fin(x) ? `${x < 0 ? MINUS : x > 0 ? '+' : ''}${Math.abs(x).toFixed(d)}` : '–');
const comp = (vis) => { const c = COMP[vis]; return c ? `<i class="cp" style="color:${c.c}">${c.n}</i>` : '<i class="cp">?</i>'; };
const median = (a) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const pct = (a, p) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * (b.length - 1)))]; };
const niceStep = (span, n) => { const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) || raw; };

export const SECTIONS = [['rp-overview', 'Przegląd'], ['rp-pace', 'Tempo'], ['rp-corners', 'Zakręty'], ['rp-race', 'Wyścig'], ['rp-rivals', 'Rywale'], ['rp-pits', 'Pit stopy'], ['rp-sectors', 'Sektory'], ['rp-field', 'Stawka']];

// ------------------------------------------------------------------ zakręty (trening / kwalifikacje)
function cornerTrace(t, c, refLap) {
  const all = [...t.last, ...t.ref], lo = Math.min(...all) - 5, hi = Math.max(...all) + 5, n = t.last.length;
  const W = 320, H = 120, X = (i) => (i / Math.max(1, n - 1)) * W, Y = (v) => 8 + (H - 16) * (1 - (v - lo) / (hi - lo));
  const pts = (a) => a.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  const ax = X((c.at - t.from) / t.step);
  return `<figure class="ct"><figcaption><b>Z${c.k}</b> średnio +${fin(c.lossAvg) ? c.lossAvg.toFixed(2) : '–'} s · V min ${Math.round(c.vmin.best)} km/h na najlepszym przejeździe (okr. ${t.bestLap ?? refLap})</figcaption>
    <svg viewBox="0 0 ${W} ${H}" class="rch"><line x1="${ax}" x2="${ax}" y1="0" y2="${H}" class="gl"/><polyline points="${pts(t.ref)}" class="ref"/><polyline points="${pts(t.last)}" class="lst"/></svg></figure>`;
}
function cornersSection(c) {
  if (!c || !c.corners || !c.corners.length) return '';
  const byAvg = [...c.corners].filter((x) => fin(x.lossAvg)).sort((a, b) => b.lossAvg - a.lossAvg);
  const top = new Set(byAvg.slice(0, 3).filter((x) => x.lossAvg > 0.02).map((x) => x.k));
  const sumAvg = byAvg.reduce((a, x) => a + Math.max(0, x.lossAvg), 0);
  const rows = c.corners.map((x) => `<div class="cr-r${top.has(x.k) ? ' worst' : ''}"><span><b>Z${x.k}</b> <small>${(x.at / 1000).toFixed(2)} km${x.flat ? ' · bez ham.' : ''}</small></span><span>${fin(x.best) ? x.best.toFixed(3) : '–'} <small>okr. ${x.bestLap}</small></span><span>${fin(x.avg) ? x.avg.toFixed(3) : '–'}</span><span class="${x.lossAvg >= 0.08 ? 'bad' : ''}">${fin(x.lossAvg) ? `+${x.lossAvg.toFixed(3)}` : '–'}</span><span>${fin(x.sd) ? `±${x.sd.toFixed(3)}` : '–'}</span><span>${fin(x.vmin.best) ? Math.round(x.vmin.best) : '–'} km/h</span><span>${x.brake.best != null ? `${x.brake.best} m` : '–'}</span></div>`).join('');
  const traces = byAvg.slice(0, 3).map((x) => { const t = c.traces.find((y) => y.k === x.k); return t ? cornerTrace(t, x, c.ref) : ''; }).join('');
  const names = byAvg.slice(0, 3).filter((x) => x.lossAvg > 0.02).map((x) => `Z${x.k} (${x.lossAvg.toFixed(2)} s)`);
  return `<section id="rp-corners" class="rp-s">
      <h2>Zakręty</h2>
      <div class="ult"><div><small>Najlepsze okrążenie (okr. ${c.ref})</small><b>${lapTime(c.refMs)}</b></div><div><small>Idealne okrążenie (najlepsze odcinki)</small><b>${sec(c.ideal)}</b></div><div><small>Potencjał</small><b class="good">${MINUS}${c.potential.toFixed(3)} s</b></div><div><small>Okrążeń w analizie</small><b>${c.laps}</b></div></div>
      ${names.length ? `<p class="cap">Najwięcej średnio tracisz w: ${names.join(', ')}. Suma średnich strat we wszystkich zakrętach: ${sumAvg.toFixed(2)} s na okrążenie.</p>` : ''}
      <div class="cr-t"><div class="cr-r cr-h"><span>Zakręt</span><span>Najlepszy przejazd</span><span>Średnio</span><span>Strata średnio</span><span>Powtarzalność</span><span>V min (najlepszy)</span><span>Hamowanie przed wierzch.</span></div>${rows}</div>
      ${traces ? `<h3>Prędkość w zakrętach z największą stratą</h3><div class="ct-g">${traces}</div><div class="lg"><span><i class="k me"></i>Ostatnie okrążenie (${c.last})</span><span><i class="k fm"></i>Najlepszy przejazd tego zakrętu</span><span>Pionowa linia: wierzchołek</span></div>` : ''}
      <p class="cap">Zakręty wykryte z geometrii toru (krzywizna toru jazdy) i zapamiętane dla toru, więc numeracja jest stała między sesjami. Czas zakrętu to odcinek od punktu najwyższej prędkości przed nim do takiego punktu przed następnym zakrętem (zakręt + prosta za nim, bo wyjście decyduje o prostej); suma odcinków to czas okrążenia. Pomiar co 10 m, tylko ważne okrążenia rozpoczęte na linii mety.</p>
    </section>`;
}

// ------------------------------------------------------------------ wykres czasów okrążeń
function lapChart(sum) {
  const laps = sum.lapsMe || [];
  if (laps.length < 3) return '<div class="ev-empty">Za mało okrążeń na wykres.</div>';
  const W = 1000, H = 300, pl = 58, pr = 14, pt = 14, pb = 40;
  const nMax = Math.max(...laps.map((l) => l.n), ...(sum.fieldMed || []).map((x) => x[0]));
  const vals = laps.filter((l) => l.k === 'race' || l.k === 'inv').map((l) => l.c).concat((sum.fieldMed || []).map((x) => x[1]));
  if (!vals.length) return '<div class="ev-empty">Brak czystych okrążeń.</div>';
  const lo = Math.min(...vals) - 0.25, hi = Math.max(pct(vals, 0.95) + 0.5, lo + 1.5);
  const X = (n) => pl + ((W - pl - pr) * (n - 1)) / Math.max(1, nMax - 1);
  const Y = (v) => pt + (H - pt - pb) * (1 - (Math.min(v, hi) - lo) / (hi - lo));
  let g = '';
  const step = niceStep(hi - lo, 5);
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${pl - 8}" y="${Y(v) + 4}" class="gt" text-anchor="end">${lapTime(Math.round(v * 1000)).replace(/(\.\d)\d\d$/, '$1')}</text>`;
  const xs = nMax > 40 ? 10 : 5;
  for (let n = 1; n <= nMax; n += n === 1 ? xs - 1 : xs) g += `<text x="${X(n)}" y="${H - 22}" class="gt" text-anchor="middle">${n}</text>`;
  // neutralizacje: pasy w tle
  for (const n of sum.neutral || []) g += `<rect x="${X(n) - (W - pl - pr) / Math.max(1, nMax - 1) / 2}" y="${pt}" width="${(W - pl - pr) / Math.max(1, nMax - 1)}" height="${H - pt - pb}" class="scb"/>`;
  // pasek mieszanek pod osią
  for (const s of sum.stints || []) {
    const c = COMP[s.vis], x0 = X(Math.max(1, s.from)) - 4, x1 = X(Math.min(nMax, s.to)) + 4;
    g += `<rect x="${x0}" y="${H - 8}" width="${Math.max(2, x1 - x0 - 3)}" height="2.5" fill="${c ? c.c : '#555'}"/>`;
  }
  // mediana stawki
  const fm = (sum.fieldMed || []).map(([n, v], k) => `${k ? 'L' : 'M'}${X(n).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
  if (fm) g += `<path d="${fm}" class="fm"/>`;
  // twoje okrążenia: linia przerywana na wjazdach, wyjazdach i SC
  let d = '', pen = false;
  for (const l of laps) {
    if (l.k === 'race' || l.k === 'inv') { d += `${pen ? 'L' : 'M'}${X(l.n).toFixed(1)} ${Y(l.c).toFixed(1)}`; pen = true; } else pen = false;
  }
  g += `<path d="${d}" class="me"/>`;
  for (const l of laps) {
    if (l.k === 'race') g += `<circle cx="${X(l.n)}" cy="${Y(l.c)}" r="${l.cl ? 3.2 : 2.6}" class="${l.cl ? 'dot' : 'dot slow'}"><title>Okr. ${l.n}: ${sec(l.t)} (po korekcie ${sec(l.c)})</title></circle>`;
    else if (l.k === 'inv') g += `<circle cx="${X(l.n)}" cy="${Y(l.c)}" r="3.4" class="dot inv"><title>Okr. ${l.n}: nieważne</title></circle>`;
    else if (l.k === 'pit') g += `<text x="${X(l.n)}" y="${pt + 12}" class="pl" text-anchor="middle">P</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="rch" role="img" aria-label="Czasy okrążeń na tle stawki">${g}</svg>
    <div class="lg"><span><i class="k me"></i>Ty, po korekcie na paliwo</span><span><i class="k fm"></i>Mediana stawki</span><span><i class="k sc"></i>Neutralizacja</span><span><b>P</b> wjazd / wyjazd z alei</span><span><i class="k inv"></i>Nieważne</span><span><i class="k ty"></i>Pasek pod osią: mieszanka opon</span></div>`;
}

// ------------------------------------------------------------------ historia wyścigu
function historyChart(h) {
  if (!h || !h.series.length) return '<div class="ev-empty">Historia wyścigu jest dostępna po wyścigu z pełną historią okrążeń.</div>';
  const W = 1000, H = 320, pl = 46, pr = 120, pt = 12, pb = 28, L = h.laps;
  const all = h.series.flatMap((s) => s.g);
  const max = Math.max(5, pct(all, 0.97) * 1.05), min = Math.min(0, pct(all, 0.01));
  const X = (k) => pl + ((W - pl - pr) * k) / Math.max(1, L - 1);
  const Y = (v) => pt + (H - pt - pb) * ((Math.min(v, max) - min) / (max - min));
  let g = '';
  const step = niceStep(max - min, 5);
  for (let v = 0; v <= max; v += step) g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${pl - 8}" y="${Y(v) + 4}" class="gt" text-anchor="end">${v ? `+${Math.round(v)}` : '0'}</text>`;
  const xs = L > 40 ? 10 : 5;
  for (let k = 0; k < L; k += k === 0 ? xs - 1 : xs) g += `<text x="${X(k)}" y="${H - 8}" class="gt" text-anchor="middle">${k + 1}</text>`;
  const path = (s) => s.g.map((v, k) => `${k ? 'L' : 'M'}${X(k).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
  const ord = [...h.series].sort((a, b) => (a.me ? 1 : 0) - (b.me ? 1 : 0));
  // etykiety na końcu linii (rozsunięte, żeby się nie nakładały)
  const ends = h.series.map((s) => ({ s, y: Y(s.g[s.g.length - 1]) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 13) ends[k].y = ends[k - 1].y + 13;
  for (const s of ord) g += `<path d="${path(s)}" class="${s.me ? 'me' : s.i === h.lead ? 'lead' : 'oth'}"><title>${esc(s.n)}</title></path>`;
  for (const e of ends) g += `<text x="${W - pr + 8}" y="${e.y + 4}" class="${e.s.me ? 'nl me' : 'nl'}">${e.s.pos ? `P${e.s.pos} ` : ''}${esc(e.s.n)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="rch" role="img" aria-label="Strata do zwycięzcy na kolejnych okrążeniach">${g}</svg>
    <p class="cap">Strata w sekundach do ${esc(h.refName || 'zwycięzcy')} na koniec każdego okrążenia. Linia opadająca: tracisz, wznosząca: odrabiasz. Skoki w dół to pit stopy, a zbliżenie wszystkich linii to neutralizacja, która zbija stawkę.</p>`;
}

// ------------------------------------------------------------------ wykres pozycji
function positionChart(chart) {
  if (!chart || chart.laps < 3) return '<div class="ev-empty">Za mało okrążeń.</div>';
  const W = 1000, Hh = 260, padL = 40, padR = 14, padT = 10, padB = 24;
  const n = chart.series.length, laps = Math.max(2, chart.laps);
  const X = (k) => padL + ((W - padL - padR) * k) / (laps - 1);
  const Y = (p) => padT + ((Hh - padT - padB) * (p - 1)) / Math.max(1, n - 1);
  let g = '';
  for (const p of [1, 5, 10, 15, 20].filter((v) => v <= n)) g += `<line x1="${padL}" x2="${W - padR}" y1="${Y(p)}" y2="${Y(p)}" class="gl"/><text x="${padL - 8}" y="${Y(p) + 4}" class="gt" text-anchor="end">P${p}</text>`;
  const step = laps > 40 ? 10 : 5;
  for (let k = 0; k < laps - 2; k += k === 0 ? step - 1 : step) g += `<text x="${X(k)}" y="${Hh - 6}" class="gt" text-anchor="middle">${k + 1}</text>`;
  g += `<text x="${X(laps - 1)}" y="${Hh - 6}" class="gt" text-anchor="end">meta</text>`;
  const path = (s) => { let d = '', pen = false; s.pos.forEach((p, k) => { if (p == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(k).toFixed(1)} ${Y(p).toFixed(1)}`; pen = true; }); return d; };
  g += chart.series.filter((s) => !s.me).map((s) => `<path d="${path(s)}" class="oth"><title>${esc(s.n)}</title></path>`).join('');
  g += chart.series.filter((s) => s.me).map((s) => `<path d="${path(s)}" class="me"><title>${esc(s.n)}</title></path>`).join('');
  return `<svg viewBox="0 0 ${W} ${Hh}" class="rch" role="img" aria-label="Pozycje na kolejnych okrążeniach">${g}</svg>`;
}

// ------------------------------------------------------------------ rozbicie straty do rywala
const ROLE = { winner: 'Zwycięzca', ahead: 'Auto przed tobą', behind: 'Auto za tobą' };
function rivalBlock(r, scale) {
  const rows = [['Start (okr. 1)', r.start], ['Pit stopy', r.pit], ['Neutralizacje', r.sc], ['Tempo na torze', r.race]];
  const bar = (v) => {
    const w = Math.min(50, (Math.abs(v) / scale) * 50);
    return `<div class="db"><u class="${v > 0 ? 'lost' : 'won'}" style="${v > 0 ? 'left:50%' : `left:${50 - w}%`};width:${w.toFixed(1)}%"></u><em></em></div>`;
  };
  const head = r.total > 0 ? `tracisz ${r.total.toFixed(1)} s` : `zyskujesz ${Math.abs(r.total).toFixed(1)} s`;
  return `<div class="rv-b"><div class="rv-h"><small>${ROLE[r.role] || ''}</small><b>${esc(r.n)}</b><span>P${r.pos} · ${r.laps} okr.</span><strong class="${r.total > 0 ? 'bad' : 'good'}">${head}</strong></div>
    ${rows.map(([k, v]) => `<div class="dr"><span>${k}</span>${bar(v)}<b class="${v > 0.05 ? 'bad' : v < -0.05 ? 'good' : ''}">${sg(v, 1)} s</b></div>`).join('')}
    ${r.perLap != null ? `<p class="cap">Na czystych okrążeniach: ${sg(r.perLap, 3)} s na okrążenie.</p>` : ''}</div>`;
}

// ------------------------------------------------------------------ cały raport
export function renderReport(sum) {
  const m = sum.meta, r = sum.result, v2 = sum.v >= 2;
  // starsze raporty nie mają flagi `complete`: wyścig z wyraźnie mniejszą liczbą okrążeń uznajemy za niepełny
  const partial = m.complete != null ? !m.complete : !!(m.race && m.laps && m.lapsDone < m.laps - 2);
  const tr = TRACK[m.track] || (m.track >= 0 ? `Tor ${m.track}` : 'Sesja');
  const ses = SESSION_TYPE[m.type] || '';
  const when = m.at ? new Date(m.at).toLocaleString('pl-PL', { dateStyle: 'long', timeStyle: 'short' }) : '';
  const gain = r.grid && r.pos ? r.grid - r.pos : null;
  const ins = (sum.insights || []).map((x) => (typeof x === 'string' ? { t: x, tone: 'n' } : x));
  const myPace = sum.pace.find((x) => x.me);
  const meanLoss = sum.pits.mine.length ? sum.pits.mine.reduce((a, s) => a + s.loss, 0) / sum.pits.mine.length : null;

  const kpi = [
    [partial ? 'Pozycja' : 'Wynik', r.pos ? `P${r.pos}` : '–', r.grid ? `start P${r.grid}${gain ? ` · ${gain > 0 ? '+' : MINUS}${Math.abs(gain)}` : ''}` : '', gain > 0 ? 'good' : gain < 0 ? 'bad' : ''],
    ['Tempo w stawce', sum.paceRank ? `${sum.paceRank}.` : '–', myPace && sum.paceRank > 1 ? `${sg(myPace.d)} s/okr. do najszybszego` : sum.paceRank === 1 ? 'najszybszy' : '', ''],
    ['Najlepsze okrążenie', sec(v2 ? sum.bestLap : r.best), v2 && sum.bestLapRank ? `${sum.bestLapRank}. w wyścigu${sum.fastestLap && !sum.fastestLap.me ? ` · najszybsze ${sec(sum.fastestLap.t)}` : ''}` : '', v2 && sum.bestLapRank === 1 ? 'purple' : ''],
    ['Powtarzalność', myPace && myPace.sigma != null ? `σ ${myPace.sigma.toFixed(2)}` : '–', sum.sigmaRank ? `${sum.sigmaRank}. w stawce` : '', ''],
    ['Pit stopy', String(sum.stints.filter((s) => !s.open).length), meanLoss != null ? `śr. strata ${meanLoss.toFixed(1)} s` : '', ''],
    ['Wyprzedzenia', `${r.ovt.made}`, `stracone: ${r.ovt.lost}`, ''],
  ];

  const pace = sum.pace.map((x, k) => {
    const maxD = Math.max(0.01, ...sum.pace.map((y) => y.d));
    return `<div class="pr-row${x.me ? ' me' : ''}"><span class="k">${k + 1}</span><span class="n">${esc(x.n)}</span><div class="bw"><u style="width:${Math.max(2, 100 - (x.d / maxD) * 90).toFixed(1)}%"></u></div><span class="v">${sec(x.med)}</span><span class="d">${k ? `+${x.d.toFixed(2)}` : '–'}</span><span class="s">${x.sigma != null ? `σ ${x.sigma.toFixed(2)}` : '–'}</span><span class="p">P${x.pos}</span></div>`;
  }).join('');

  const stints = sum.stints.map((s) => `<div class="sr${s.k === sum.bestStint ? ' best' : ''}"><span>${comp(s.vis)}${s.k + 1}</span><span>${s.from}–${s.to} <small>(${s.laps} okr.)</small></span><span>${sec(s.avg)}</span><span class="dg">${sg(s.slope, 3)}</span><span class="bst">${s.k === sum.bestStint ? 'najlepszy' : ''}</span></div>`).join('');

  const pits = (sum.pitReview || []).map((p) => `<div class="pt-row"><span>Okr. ${p.lap}</span><span>${comp(p.from)}→ ${comp(p.to)}</span><span>${p.loss != null ? `${p.loss.toFixed(1)} s` : p.sc ? 'pod SC/VSC' : '–'}</span>
      <span>${p.before ? `P${p.before}` : '–'} → ${p.after ? `P${p.after}` : '–'} → ${p.later ? `P${p.later}` : '–'}</span>
      <span class="${p.before && p.later && p.later < p.before ? 'good' : ''}">${p.before && p.later ? (p.later < p.before ? `+${p.before - p.later}` : p.later > p.before ? `${MINUS}${p.later - p.before}` : '0') : ''}</span></div>`).join('');

  const deg = (sum.deg || []).map((d) => `<span>${comp(d.vis)}<b>${sg(d.slope, 3)}</b><small>s/okr · ${d.n} stint.</small></span>`).join('');

  const sectors = v2 && sum.sectors ? `<div class="sc-t"><div class="sc-h"><span>Sektor</span><span>Twój najlepszy</span><span>Najlepszy w wyścigu</span><span>Strata</span><span>Miejsce</span></div>
      ${sum.sectors.map((x, k) => `<div class="sc-r"><span>S${k + 1}</span><span class="${x.gap === 0 ? 'purple' : ''}">${fin(x.me) ? x.me.toFixed(3) : '–'}</span><span>${fin(x.best) ? x.best.toFixed(3) : '–'} <small>${esc(x.who || '')}</small></span><span class="${x.gap > 0.15 ? 'bad' : x.gap === 0 ? 'good' : ''}">${x.gap === 0 ? 'najlepszy' : sg(x.gap, 3)}</span><span>${x.rank ? `${x.rank}/${x.of}` : '–'}</span></div>`).join('')}
    </div>
    <div class="ult"><div><small>Twoje najlepsze okrążenie</small><b>${sec(sum.bestLap)}</b></div><div><small>Idealne okrążenie (suma najlepszych sektorów)</small><b>${sec(sum.ultimate)}</b></div><div><small>Potencjał</small><b class="good">${fin(sum.bestLap) && fin(sum.ultimate) ? `${MINUS}${(sum.bestLap - sum.ultimate).toFixed(3)} s` : '–'}</b></div></div>` : '<div class="ev-empty">Brak danych sektorów w tej zapisanej sesji.</div>';

  const rivals = v2 && sum.rivals && sum.rivals.length ? (() => {
    const scale = Math.max(1, ...sum.rivals.flatMap((x) => [x.start, x.pit, x.sc, x.race].map(Math.abs)));
    return `<div class="rv-g">${sum.rivals.map((x) => rivalBlock(x, scale)).join('')}</div>
      <p class="cap">Różnica liczona okrążenie po okrążeniu z czasów obu aut. Okrążenia, na których którekolwiek auto zjeżdżało do alei, trafiają do „Pit stopy”, a okrążenia pod SC/VSC do „Neutralizacje”. Dodatnia wartość oznacza czas stracony przez ciebie.</p>`;
  })() : '<div class="ev-empty">Brak danych o rywalach (dostępne po wyścigu).</div>';

  return `<div class="rp">
    <section id="rp-overview" class="rp-s">
      <div class="rp-hero"><div><small>${esc(ses)}${m.laps ? ` · ${m.laps} okr.` : ''}</small><h1>${esc(tr)}</h1><span class="when">${esc(when)}${partial ? ` <em class="rp-partial">Sesja niepełna${m.race && m.laps ? ` · ${m.lapsDone}/${m.laps} okr.` : ''}</em>` : ''}</span></div>
        <div class="rp-res"><b>${r.pos ? `P${r.pos}` : '–'}</b><span>${esc(m.player.n || '')}</span></div></div>
      <div class="rp-kpi">${kpi.map(([k, v, s, c]) => `<div><small>${k}</small><b class="${c}">${v}</b><span>${esc(s)}</span></div>`).join('')}</div>
      <h2>Wnioski</h2>
      <ul class="rp-ins">${ins.map((x) => `<li class="t-${x.tone}">${esc(x.t)}</li>`).join('') || '<li>Za mało okrążeń na wnioski.</li>'}</ul>
    </section>

    <section id="rp-pace" class="rp-s">
      <h2>Tempo okrążenie po okrążeniu</h2>
      ${v2 ? lapChart(sum) : '<div class="ev-empty">Ta zapisana sesja nie zawiera czasów okrążeń (starsza wersja).</div>'}
      <h3>Stinty</h3>
      <div class="sn rp-st"><div class="sh"><span>Stint</span><span>Okrążenia</span><span>Średnio</span><span>Degr. s/okr</span><span></span></div>${stints}</div>
    </section>

    ${cornersSection(sum.corners)}

    <section id="rp-race" class="rp-s">
      <h2>Przebieg wyścigu</h2>
      ${v2 ? historyChart(sum.history) : ''}
      <h3>Pozycje</h3>
      ${positionChart(sum.chart)}
    </section>

    <section id="rp-rivals" class="rp-s">
      <h2>Skąd różnica do rywali</h2>
      ${rivals}
    </section>

    <section id="rp-pits" class="rp-s">
      <h2>Pit stopy i opony</h2>
      ${pits ? `<div class="pt-t"><div class="pt-row pt-h"><span>Zjazd</span><span>Opony</span><span>Strata</span><span>Pozycja: przed → po wyjeździe → 5 okr. później</span><span>Po 5 okr.</span></div>${pits}</div>` : '<div class="ev-empty">Bez postojów.</div>'}
      <p class="cap">„Po 5 okr.” to zmiana pozycji względem miejsca przed zjazdem; zwykle jest ujemna, dopóki rywale nie odbędą swoich postojów. Mediana straty w alei w stawce: ${sum.pits.field != null ? `${sum.pits.field.toFixed(1)} s` : '–'} (${sum.pits.nField} postojów pod zielonym światłem).</p>
      ${deg ? `<h3>Degradacja mieszanek w stawce</h3><div class="sn rp-deg"><div class="fl">${deg}</div></div>` : ''}
      ${sum.dirty ? `<p class="cap">Jazda w cudzym powietrzu (do 1,5 s za autem): ${sg(sum.dirty.cost, 2)} s/okr. względem czystego powietrza (${sum.dirty.nDirty} vs ${sum.dirty.nFree} okr.).</p>` : ''}
    </section>

    <section id="rp-sectors" class="rp-s">
      <h2>Sektory</h2>
      ${sectors}
    </section>

    <section id="rp-field" class="rp-s">
      <h2>Ranking tempa w stawce</h2>
      <div class="pr-h"><span></span><span>Kierowca</span><span></span><span>Mediana</span><span>Strata</span><span>Powtarz.</span><span>Meta</span></div>
      <div class="rp-pace">${pace || '<div class="ev-empty">Za mało danych.</div>'}</div>
      <p class="cap">Czasy po korekcie na paliwo (${m.fuel.k} s/kg, spalanie ${m.fuel.burn} kg/okr., ${m.fuel.src}). Liczą się tylko czyste okrążenia: bez startu, wjazdu i wyjazdu z alei, neutralizacji, nieważnych i wolniejszych niż 107% mediany. Wartości są przybliżeniami, nie danymi z gry.</p>
    </section>
  </div>`;
}
