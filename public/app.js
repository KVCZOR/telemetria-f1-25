// Logika aplikacji: strumień danych (SSE), układ widżetów, tryb edycji, ustawienia, synchronizacja układu.

import { cfg, mmss, SESSION_TYPE, TRACK, SC_STATUS, isRace, TEAMS, NEUTRAL } from './fmt.js';
import { WIDGETS, ORDER, defaultOpts, resetCssCache, HZ } from './widgets.js';
import { renderReport, SECTIONS } from './report.js';
import { createAlerts, widgetLevels, RANK } from './alerts.js';

const COLS = 12, ROWS = 8;
const LS = { layout: 'f1t.layout', device: 'f1t.device' };
const $ = (s) => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 8);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const jget = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* pełny storage / tryb prywatny */ } };

// ------------------------------------------------------------------ dane
const EMPTY_T = {
  live: false, spd: 0, thr: 0, brk: 0, str: 0, clu: 0, gear: 0, rpm: 0, drs: 0, revP: 0,
  brT: [0, 0, 0, 0], tsT: [0, 0, 0, 0], tiT: [0, 0, 0, 0], tp: [0, 0, 0, 0], eng: 0,
  cur: 0, last: 0, s1: 0, s2: 0, sec: 0, inv: 0, d1: 0, dl: 0, dist: 0, pos: 0, lap: 0, pit: 0, pits: 0, pen: 0, warn: 0,
  delta: null, bestTrk: 0, fuel: 0, cap: 0, fuelLaps: 0, mix: 1, bias: 0, tc: 0, abs: 0, pl: 0, drsA: 0, comp: 0, age: 0,
  ers: 0, ersMode: 0, ersK: 0, ersH: 0, ersD: 0, gx: 0, gy: 0, gz: 0, cp: [], ts: 0,
};

function makeTrace() {
  const cap = 1800;
  return { cap, head: 0, len: 0, ts: new Float64Array(cap), spd: new Float32Array(cap), thr: new Float32Array(cap), brk: new Float32Array(cap), str: new Float32Array(cap) };
}

const S = {
  t: { ...EMPTY_T },
  s: { pi: 0, ses: { weather: 0, trackT: 0, airT: 0, laps: 0, len: 0, type: 0, track: -1, left: 0, sc: 0 }, cars: [], ev: [], hist: null, dmg: null },
  a: null, g: null, h: {}, al: null, trace: makeTrace(), curPts: [], curLap: 0, lastEvent: 0,
};

function pushTrace(t) {
  const r = S.trace, i = r.head;
  r.ts[i] = performance.now(); r.spd[i] = t.spd; r.thr[i] = t.thr; r.brk[i] = t.brk; r.str[i] = t.str;
  r.head = (i + 1) % r.cap; if (r.len < r.cap) r.len++;
}

// ślad bieżącego okrążenia: mapa do czasu, aż serwer pozna zarys toru (zdarzenie 'g')
function trail(t) {
  if (S.g && S.g.pts) { if (S.curPts.length) S.curPts = []; return; }
  const me = t.cp.find((c) => c[0] === S.s.pi);
  if (!me) return;
  if (t.lap !== S.curLap) { S.curPts = []; S.curLap = t.lap; }
  const last = S.curPts[S.curPts.length - 1];
  if (!last || Math.hypot(me[1] - last[0], me[2] - last[1]) > 8) S.curPts.push([me[1], me[2]]);
}

// ------------------------------------------------------------------ układ
// Siatka 12×8 na iPadzie (ok. 95×90 px na komórkę). Najważniejsze liczby są największe i w górnej połowie.
// `auto` = rodzaj sesji, przy którym strona włącza się sama (wyścig / kwalifikacje / trening).
const W = (type, x, y, w, h, o = {}) => ({ id: uid(), type, x, y, w, h, o: { ...defaultOpts(type), ...o } });
const PAGES = {
  race: () => ({ name: 'Wyścig', auto: 'race', widgets: [
    W('rpm', 0, 0, 12, 1), W('speed', 0, 1, 3, 3), W('battle', 3, 1, 4, 3), W('laps', 7, 1, 5, 3),
    W('tyres', 0, 4, 4, 4), W('fuel', 4, 4, 2, 2), W('ers', 6, 4, 2, 2), W('position', 4, 6, 2, 2), W('alerts', 6, 6, 2, 2, { log: false }),
    W('standings', 8, 4, 4, 4),
  ] }),
  quali: () => ({ name: 'Kwalifikacje', auto: 'quali', widgets: [
    W('rpm', 0, 0, 12, 1), W('speed', 0, 1, 3, 3), W('delta', 3, 1, 6, 2), W('minisec', 3, 3, 6, 1), W('standings', 9, 1, 3, 7, { mode: 'last' }),
    W('laps', 0, 4, 4, 4), W('tyres', 4, 4, 5, 4),
  ] }),
  practice: () => ({ name: 'Trening', auto: 'practice', widgets: [
    W('corners', 0, 0, 7, 5), W('lapcmp', 0, 5, 7, 3), W('delta', 7, 0, 5, 2), W('minisec', 7, 2, 5, 1), W('laps', 7, 3, 5, 3), W('energy', 7, 6, 5, 2),
  ] }),
  strategy: () => ({ name: 'Strategia', auto: '', widgets: [
    W('pace', 0, 0, 4, 4), W('pitwall', 0, 4, 4, 4), W('plan', 4, 0, 4, 3), W('energy', 4, 3, 4, 2), W('stints', 4, 5, 4, 3),
    W('strategy', 8, 0, 4, 5), W('tyresets', 8, 5, 4, 3),
  ] }),
  analysis: () => ({ name: 'Analiza', auto: '', widgets: [
    W('trace', 0, 0, 9, 3), W('gforce', 9, 0, 3, 3), W('map', 0, 3, 5, 5), W('damage', 5, 3, 3, 5), W('history', 8, 3, 4, 3), W('events', 8, 6, 4, 2),
  ] }),
};
const makePage = (k) => ({ id: uid(), ...PAGES[k]() });
const AUTO_NAMES = { race: 'wyścig', quali: 'kwalifikacje', practice: 'trening' };
const sessionKind = (t) => (!t ? '' : t >= 15 && t <= 17 ? 'race' : (t >= 5 && t <= 14) || t === 18 ? 'quali' : 'practice');

function defaultLayout() {
  return {
    v: 1, updatedAt: 0, active: 0,
    settings: { speed: 'kmh', temp: 'c', press: 'psi', flipMap: false, team: 'auto', customColor: '#e10600', bg: 'number', bgOpacity: 8, logoV: 0, alertBanner: true, alertFlash: true, warnLimit: 0 },
    pages: ['race', 'quali', 'practice', 'strategy', 'analysis'].map(makePage),
  };
}

function sanitize(l) {
  const base = defaultLayout();
  if (!l || !Array.isArray(l.pages) || !l.pages.length) return base;
  const out = { v: 1, updatedAt: Number(l.updatedAt) || 0, active: 0, settings: { ...base.settings, ...(l.settings || {}) }, pages: [] };
  for (const p of l.pages) {
    const ws = [];
    for (const w of (p.widgets || [])) {
      if (!WIDGETS[w.type]) continue;
      const def = WIDGETS[w.type];
      const ww = clamp(Math.round(w.w) || def.w, 1, COLS), hh = clamp(Math.round(w.h) || def.h, 1, ROWS);
      ws.push({ id: w.id || uid(), type: w.type, w: ww, h: hh, x: clamp(Math.round(w.x) || 0, 0, COLS - ww), y: clamp(Math.round(w.y) || 0, 0, ROWS - hh), o: { ...defaultOpts(w.type), ...(w.o || {}) } });
    }
    // starsze układy nie mają `auto`: zgadujemy po nazwie strony
    const name = String(p.name || 'Strona').slice(0, 24);
    const auto = ['race', 'quali', 'practice', ''].includes(p.auto) ? p.auto : ({ Wyścig: 'race', Kwalifikacje: 'quali', Trening: 'practice' }[name] || '');
    out.pages.push({ id: p.id || uid(), name, auto, widgets: ws });
  }
  out.active = clamp(Number(l.active) || 0, 0, out.pages.length - 1);
  return out;
}

let L = sanitize(jget(LS.layout, null));
const device = { dim: 100, wake: true, sync: true, autoReport: true, autoPage: true, ...jget(LS.device, {}) };
const saveDevice = () => jset(LS.device, device);

let saveTimer;
function saveLayout() {
  L.updatedAt = Date.now();
  jset(LS.layout, L);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(pushLayout, 700);
}
async function pushLayout() {
  if (!device.sync) return;
  try { await fetch('api/layout', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(L) }); } catch { /* offline */ }
}
async function pullLayout() {
  if (!device.sync || editing) return;
  try {
    const r = await fetch('api/layout', { cache: 'no-store' });
    if (r.status === 404 || r.status === 204) { if ((L.updatedAt || 0) > 0) pushLayout(); return; }
    if (!r.ok) return;
    const sv = await r.json();
    if ((sv.updatedAt || 0) > (L.updatedAt || 0)) {
      const v = L.settings.logoV;
      L = sanitize(sv); jset(LS.layout, L); if (L.settings.logoV !== v) await loadLogoKeys(); applySettings(); renderPage();
    } else if ((L.updatedAt || 0) > (sv.updatedAt || 0)) pushLayout();
  } catch { /* offline */ }
}

// ------------------------------------------------------------------ siatka i widżety
const gridEl = $('#grid');
let live = [];
let editing = false;
let dirty = true;

const page = () => L.pages[L.active];
const place = (el, w) => { el.style.gridColumn = `${w.x + 1} / span ${w.w}`; el.style.gridRow = `${w.y + 1} / span ${w.h}`; };
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const isFree = (r, ignoreId) => r.x >= 0 && r.y >= 0 && r.x + r.w <= COLS && r.y + r.h <= ROWS && !page().widgets.some((o) => o.id !== ignoreId && hit(r, o));

function gridMetrics() {
  const r = gridEl.getBoundingClientRect(), cs = getComputedStyle(gridEl);
  const pad = parseFloat(cs.paddingLeft), gap = parseFloat(cs.columnGap);
  const cw = (r.width - pad * 2 - gap * (COLS - 1)) / COLS, ch = (r.height - pad * 2 - gap * (ROWS - 1)) / ROWS;
  return { stepX: cw + gap, stepY: ch + gap };
}

function renderPage() {
  for (const l of live) if (l.inst.destroy) l.inst.destroy();
  live = [];
  gridEl.textContent = '';
  if (editing) for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const c = document.createElement('div'); c.className = 'cell'; c.style.gridColumn = String(x + 1); c.style.gridRow = String(y + 1); gridEl.append(c);
  }
  page().widgets.forEach((w, i) => { const el = mountWidget(w); if (!editing) { el.style.setProperty('--i', i); el.classList.add('enter'); } });
  renderTabs();
  flashKey = '';
  dirty = true;
}

function mountWidget(w) {
  const def = WIDGETS[w.type];
  const el = document.createElement('section');
  el.className = 'w'; el.dataset.type = w.type; el.dataset.id = w.id;
  place(el, w);
  const ctx = {};
  if (def.title) {
    const hd = document.createElement('header'); hd.className = 'wt';
    hd.innerHTML = '<span class="wt-l"></span><span class="wt-r"></span>';
    hd.firstChild.textContent = def.title; ctx.meta = hd.lastChild;
    el.append(hd); el.classList.add('titled');
  }
  const body = document.createElement('div'); body.className = 'wb'; el.append(body);
  const inst = def.build(body, { ...defaultOpts(w.type), ...w.o }, ctx);
  const chrome = document.createElement('div'); chrome.className = 'wc';
  chrome.innerHTML = '<div class="ctl"><span class="wn"></span><div class="cb"><button class="wset" type="button" aria-label="Opcje widżetu">Opcje</button><button class="wdel" type="button" aria-label="Usuń widżet">Usuń</button></div></div><i class="rz" aria-label="Zmień rozmiar"></i>';
  chrome.querySelector('.wn').textContent = `${def.name} · ${w.w}×${w.h}`;
  el.append(chrome);
  if (!def.opts.length) chrome.querySelector('.wset').remove();
  chrome.querySelector('.wdel')?.addEventListener('click', () => { page().widgets = page().widgets.filter((x) => x.id !== w.id); saveLayout(); unmount(w.id); });
  chrome.querySelector('.wset')?.addEventListener('click', () => openWidgetOptions(w));
  attachDrag(el, w, def);
  gridEl.append(el);
  live.push({ id: w.id, el, inst, last: performance.now(), minDt: 1000 / (HZ[w.type] || 30) - 4 });
  flashKey = '';
  if (inst.update) inst.update(S);
  return el;
}

function unmount(id) {
  const i = live.findIndex((l) => l.id === id);
  if (i < 0) return;
  if (live[i].inst.destroy) live[i].inst.destroy();
  live[i].el.remove(); live.splice(i, 1);
}
function remount(w) { unmount(w.id); mountWidget(w); }

function attachDrag(el, w, def) {
  el.addEventListener('pointerdown', (e) => {
    if (!editing || e.target.closest('button') || e.button > 0) return;
    const resizing = e.target.classList.contains('rz');
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const m = gridMetrics(), sx = e.clientX, sy = e.clientY, orig = { x: w.x, y: w.y, w: w.w, h: w.h };
    const ghost = document.createElement('div'); ghost.className = 'ghost'; gridEl.append(ghost);
    let next = { ...orig };
    const paint = () => {
      ghost.style.gridColumn = `${clamp(next.x, 0, COLS - 1) + 1} / span ${clamp(next.w, 1, COLS)}`;
      ghost.style.gridRow = `${clamp(next.y, 0, ROWS - 1) + 1} / span ${clamp(next.h, 1, ROWS)}`;
      ghost.classList.toggle('bad', !isFree(next, w.id));
    };
    paint();
    el.classList.add('dragging');
    const move = (ev) => {
      const dx = Math.round((ev.clientX - sx) / m.stepX), dy = Math.round((ev.clientY - sy) / m.stepY);
      if (resizing) {
        next = { x: orig.x, y: orig.y, w: clamp(orig.w + dx, def.minW || 1, COLS - orig.x), h: clamp(orig.h + dy, def.minH || 1, ROWS - orig.y) };
      } else {
        next = { x: clamp(orig.x + dx, 0, COLS - orig.w), y: clamp(orig.y + dy, 0, ROWS - orig.h), w: orig.w, h: orig.h };
        el.style.transform = `translate(${ev.clientX - sx}px, ${ev.clientY - sy}px)`;
      }
      paint();
    };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      ghost.remove(); el.style.transform = ''; el.classList.remove('dragging');
      if (isFree(next, w.id) && (next.x !== orig.x || next.y !== orig.y || next.w !== orig.w || next.h !== orig.h)) {
        Object.assign(w, next); place(el, w);
        el.querySelector('.wn').textContent = `${def.name} · ${w.w}×${w.h}`;
        saveLayout();
      }
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
}

function findSpot(w, h, ignore) {
  for (let y = 0; y + h <= ROWS; y++) for (let x = 0; x + w <= COLS; x++) if (isFree({ x, y, w, h }, ignore)) return { x, y };
  return null;
}

function addWidget(type) {
  const def = WIDGETS[type];
  let w = def.w, h = def.h, spot = null;
  while (!spot && (w > 1 || h > 1)) {
    spot = findSpot(w, h);
    if (!spot) { if (w >= h && w > 1) w--; else if (h > 1) h--; else w--; }
  }
  if (!spot) spot = findSpot(1, 1);
  if (!spot) { toast('Brak miejsca na tej stronie. Usuń lub zmniejsz któryś widżet.'); return; }
  const rec = { id: uid(), type, x: spot.x, y: spot.y, w, h, o: defaultOpts(type) };
  page().widgets.push(rec); saveLayout(); mountWidget(rec);
}

// ------------------------------------------------------------------ okna modalne
const modal = $('#modal'), modalBody = $('#modal-body'), modalTitle = $('#modal-title');
// Okno: fokus wchodzi do środka i nie wychodzi poza nie (Tab), Esc zamyka, po zamknięciu fokus wraca na przycisk, który je otworzył.
let modalReturn = null;
function openModal(title, node, wide = false) {
  if (modal.hidden) modalReturn = document.activeElement;
  modalTitle.textContent = title; modalBody.textContent = ''; modalBody.append(node);
  modal.classList.toggle('wide', wide); modal.hidden = false;
  $('#modal-close').focus({ preventScroll: true });
}
function closeModal() {
  const was = !modal.hidden;
  modal.hidden = true; modalBody.textContent = '';
  if (was && modalReturn && modalReturn.isConnected) modalReturn.focus({ preventScroll: true });
  modalReturn = null;
}
const focusables = (root) => [...root.querySelectorAll('button, select, textarea, input, [tabindex]')].filter((el) => !el.disabled && !el.hidden && el.offsetParent !== null);
document.addEventListener('keydown', (e) => {
  const box = !modal.hidden ? modal : !rpEl.hidden ? rpEl : null;
  if (!box) return;
  if (e.key === 'Escape') { e.preventDefault(); if (box === modal) closeModal(); else closeReport(); return; }
  if (e.key !== 'Tab') return;
  const f = focusables(box);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
$('#modal-close').addEventListener('click', closeModal);
modal.addEventListener('pointerdown', (e) => { if (e.target === modal) closeModal(); });

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.tm); toast.tm = setTimeout(() => t.classList.remove('on'), 3200);
}

const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

function toggleRow(label, value, onChange, hint) {
  const r = h('label', 'row');
  const t = h('span', 'rl', label); if (hint) t.append(h('small', '', hint));
  const i = h('input'); i.type = 'checkbox'; i.checked = !!value;
  i.addEventListener('change', () => onChange(i.checked));
  const sw = h('span', 'sw'); r.append(t, i, sw);
  return r;
}
function segRow(label, value, choices, onChange) {
  const r = h('div', 'row'); r.append(h('span', 'rl', label));
  const g = h('div', 'seg');
  for (const [v, n] of choices) {
    const b = h('button', String(v) === String(value) ? 'on' : '', n); b.type = 'button';
    b.addEventListener('click', () => { [...g.children].forEach((c) => c.classList.remove('on')); b.classList.add('on'); onChange(v); });
    g.append(b);
  }
  r.append(g); return r;
}
function selectRow(label, value, choices, onChange) {
  const r = h('label', 'row'); r.append(h('span', 'rl', label));
  const s = h('select');
  for (const [v, n] of choices) { const o = h('option', '', n); o.value = String(v); if (String(v) === String(value)) o.selected = true; s.append(o); }
  s.addEventListener('change', () => onChange(s.value)); r.append(s); return r;
}

function openWidgetOptions(w) {
  const def = WIDGETS[w.type], box = h('div', 'form');
  for (const d of def.opts) {
    const cur = w.o[d.k] ?? d.def;
    const apply = (v) => { w.o[d.k] = d.type === 'select' && typeof d.def === 'number' ? Number(v) : v; saveLayout(); remount(w); };
    box.append(d.type === 'bool' ? toggleRow(d.label, cur, apply) : selectRow(d.label, cur, d.choices, apply));
  }
  openModal(`Opcje: ${def.name}`, box);
}

function openPalette() {
  const grid = h('div', 'palette');
  for (const type of ORDER) {
    const def = WIDGETS[type];
    const c = h('button', 'pcard'); c.type = 'button';
    c.append(h('b', '', def.name), h('span', '', def.desc), h('small', '', `Domyślnie ${def.w}×${def.h}`));
    c.addEventListener('click', () => { closeModal(); addWidget(type); });
    grid.append(c);
  }
  openModal('Dodaj widżet', grid, true);
}

function openSettings() {
  const f = h('div', 'form');
  const set = (k, v) => { L.settings[k] = v; Object.assign(cfg, L.settings); saveLayout(); applyTheme(); dirty = true; };
  f.append(h('h3', '', 'Zespół'));
  const teams = h('div', 'teams');
  const logoRow = h('div', 'row logo-row');
  const choices = [['auto', 'Z gry', null], ...Object.entries(TEAMS).map(([k, v]) => [k, v.n, v.c]), ['custom', 'Własny', L.settings.customColor]];
  for (const [k, n, c] of choices) {
    const b = h('button', `tpick${String(L.settings.team) === k ? ' on' : ''}`); b.type = 'button';
    const sw = h('i', k === 'auto' ? 'auto' : ''); if (c) sw.style.background = c;
    b.append(sw, h('span', '', n));
    b.addEventListener('click', () => { [...teams.children].forEach((x) => x.classList.remove('on')); b.classList.add('on'); set('team', k); paintLogoRow(); });
    teams.append(b);
  }
  f.append(teams);
  const colRow = h('label', 'row'); colRow.append(h('span', 'rl', 'Własny kolor'));
  const col = h('input'); col.type = 'color'; col.value = L.settings.customColor || '#e10600';
  col.addEventListener('input', () => { L.settings.customColor = col.value; teams.lastChild.firstChild.style.background = col.value; if (L.settings.team === 'custom') applyTheme(); });
  col.addEventListener('change', () => { [...teams.children].forEach((x) => x.classList.remove('on')); teams.lastChild.classList.add('on'); set('team', 'custom'); paintLogoRow(); });
  colRow.append(col); f.append(colRow);
  f.append(segRow('Tło', L.settings.bg, [['number', 'Numer startowy'], ['logo', 'Logo'], ['none', 'Brak']], (v) => set('bg', v)));
  const op = h('label', 'row'); op.append(h('span', 'rl', 'Widoczność tła'));
  const opR = h('input'); opR.type = 'range'; opR.min = '2'; opR.max = '25'; opR.value = String(L.settings.bgOpacity ?? 8);
  opR.addEventListener('input', () => { L.settings.bgOpacity = Number(opR.value); applyTheme(); });
  opR.addEventListener('change', () => set('bgOpacity', Number(opR.value)));
  op.append(opR); f.append(op);
  const file = h('input'); file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp,image/svg+xml'; file.hidden = true;
  function paintLogoRow() {
    const t = teamState(); logoRow.textContent = '';
    const has = logoKeys.includes(t.key);
    const lab = h('span', 'rl', t.key === 'none' ? 'Logo' : `Logo: ${t.name}`);
    lab.append(h('small', '', t.key === 'none' ? 'Najpierw wybierz zespół.' : 'Twój plik PNG, SVG, WebP lub JPG (do 1,5 MB). Zapisany na serwerze, więc wystarczy wgrać raz. Aplikacja nie zawiera logo zespołów.'));
    const bx = h('div', 'btns');
    const up = h('button', '', has ? 'Zmień plik' : 'Wgraj plik'); up.type = 'button'; up.disabled = t.key === 'none';
    up.addEventListener('click', () => file.click());
    bx.append(up);
    if (has) {
      const del = h('button', 'danger', 'Usuń'); del.type = 'button';
      del.addEventListener('click', async () => { await fetch(`api/logo?team=${t.key}`, { method: 'DELETE' }); await loadLogoKeys(); set('logoV', Date.now()); paintLogoRow(); });
      bx.append(del);
    }
    logoRow.append(lab, bx, file);
  }
  file.addEventListener('change', async () => {
    const fl = file.files[0]; file.value = '';
    if (!fl) return;
    const t = teamState();
    try {
      const r = await fetch(`api/logo?team=${t.key}`, { method: 'PUT', body: fl });
      const j = await r.json();
      if (!r.ok) { toast(j.error || 'Nie udało się wgrać pliku'); return; }
      await loadLogoKeys(); if (L.settings.bg !== 'logo') L.settings.bg = 'logo';
      set('logoV', Date.now()); paintLogoRow(); toast('Logo zapisane');
    } catch { toast('Nie udało się wgrać pliku'); }
  });
  paintLogoRow(); f.append(logoRow);

  f.append(h('h3', '', 'Jednostki'));
  f.append(segRow('Prędkość', L.settings.speed, [['kmh', 'km/h'], ['mph', 'mph']], (v) => set('speed', v)));
  f.append(segRow('Temperatura', L.settings.temp, [['c', '°C'], ['f', '°F']], (v) => set('temp', v)));
  f.append(segRow('Ciśnienie opon', L.settings.press, [['psi', 'psi'], ['bar', 'bar'], ['kpa', 'kPa']], (v) => set('press', v)));
  f.append(toggleRow('Odbij mapę toru w pionie', L.settings.flipMap, (v) => set('flipMap', v), 'Jeśli mapa wygląda jak lustrzane odbicie toru'));

  f.append(h('h3', '', 'Komunikaty'));
  f.append(toggleRow('Duży baner na ekranie', L.settings.alertBanner, (v) => set('alertBanner', v), 'Safety car, kary, ostrzeżenia, rywal zjeżdża do alei, deszcz'));
  f.append(toggleRow('Migaj widżetem, którego dotyczy problem', L.settings.alertFlash, (v) => set('alertFlash', v), 'Np. opony przy dużym zużyciu, paliwo przy niedoborze'));
  f.append(selectRow('Kara za limity toru co', L.settings.warnLimit, [[0, 'nie licz'], ...[2, 3, 4, 5, 6, 8, 10].map((n) => [n, `${n} ostrzeżenia`])], (v) => set('warnLimit', Number(v))));
  const demo = h('button', '', 'Pokaż przykładowy baner'); demo.type = 'button';
  demo.addEventListener('click', () => { closeModal(); showBanner({ lvl: 'warn', big: true, title: 'SAFETY CAR', text: 'Zjazd teraz: strata ~11 s, wyjazd na P6' }); });
  const db = h('div', 'btns'); db.append(demo); f.append(db);

  f.append(h('h3', '', 'To urządzenie'));
  const dim = h('label', 'row'); dim.append(h('span', 'rl', 'Jasność interfejsu'));
  const rng = h('input'); rng.type = 'range'; rng.min = '30'; rng.max = '100'; rng.value = String(device.dim);
  rng.addEventListener('input', () => { device.dim = Number(rng.value); saveDevice(); applySettings(); });
  dim.append(rng); f.append(dim);
  const wakeOk = 'wakeLock' in navigator;
  f.append(toggleRow('Nie wygaszaj ekranu', device.wake && wakeOk, (v) => { device.wake = v; saveDevice(); setWake(v); }, wakeOk ? '' : 'Niedostępne bez HTTPS. Ustaw na iPadzie: Ekran i jasność → Automatyczna blokada → Nigdy'));
  f.append(toggleRow('Przełączaj stronę według sesji', device.autoPage, (v) => { device.autoPage = v; saveDevice(); }, 'Wyścig, kwalifikacje i trening otwierają swoją stronę (ustawisz to w edycji układu)'));
  f.append(toggleRow('Otwieraj raport po sesji', device.autoReport, (v) => { device.autoReport = v; saveDevice(); }, 'Tylko po sesji dojechanej do końca. Restart albo wyjście w trakcie nie otwiera raportu'));
  f.append(toggleRow('Synchronizuj układ z serwerem', device.sync, (v) => { device.sync = v; saveDevice(); if (v) pullLayout(); }, 'Ten sam układ na iPadzie i komputerze'));

  f.append(h('h3', '', 'Układ'));
  const ta = h('textarea'); ta.rows = 4; ta.spellcheck = false; ta.value = JSON.stringify(L);
  const btns = h('div', 'btns');
  const copy = h('button', '', 'Kopiuj układ'); copy.type = 'button';
  copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(ta.value); toast('Skopiowano układ do schowka'); } catch { ta.select(); toast('Zaznacz tekst i skopiuj ręcznie'); } });
  const imp = h('button', '', 'Wczytaj z pola'); imp.type = 'button';
  imp.addEventListener('click', () => {
    try { const n = sanitize(JSON.parse(ta.value)); L = n; saveLayout(); applySettings(); renderPage(); closeModal(); toast('Układ wczytany'); } catch { toast('To nie wygląda na poprawny układ (JSON)'); }
  });
  const rst = h('button', 'danger', 'Przywróć układ domyślny'); rst.type = 'button';
  rst.addEventListener('click', () => { if (!confirm('Przywrócić domyślne strony i widżety? Twoje zmiany układu zostaną utracone.')) return; const s = L.settings; L = defaultLayout(); L.settings = s; saveLayout(); renderPage(); closeModal(); });
  btns.append(copy, imp);
  // gotowe strony do dodania do własnego układu
  for (const k of Object.keys(PAGES)) {
    const name = PAGES[k]().name, b = h('button', '', `Dodaj stronę „${name}”`); b.type = 'button';
    b.addEventListener('click', () => { L.pages.push(makePage(k)); L.active = L.pages.length - 1; saveLayout(); renderPage(); closeModal(); toast(`Dodano stronę „${name}”`); });
    btns.append(b);
  }
  btns.append(rst);
  f.append(ta, btns);

  f.append(h('h3', '', 'Połączenie'));
  const diag = h('pre', 'diag'); f.append(diag);
  const tick = () => { diag.textContent = `Pakiety/s: ${S.h.pps ?? '–'}\nPakiety łącznie: ${S.h.packets ?? '–'}\nOdrzucone (zły IP): ${S.h.dropped ?? '–'}\nUszkodzone: ${S.h.bad ?? '–'}\nŹródło UDP: ${S.h.src || '–'}\nFormat pakietów: ${S.s.fmt || '–'}\nKlienci WWW: ${S.h.clients ?? '–'}${S.h.demo ? '\nTryb DEMO' : ''}${S.h.replay ? '\nOdtwarzanie nagrania' : ''}${S.h.rec != null ? `\nNagrywanie: ${S.h.rec} pakietów` : ''}`; };
  tick(); modal._tick = setInterval(() => { if (modal.hidden) clearInterval(modal._tick); else tick(); }, 1000);
  openModal('Ustawienia', f);
}

// ------------------------------------------------------------------ motyw zespołu i tło
const markEl = $('#mark'), markNum = $('#mark span');
let themeKey = '', logoKeys = [];
const hexRgb = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); const n = m ? parseInt(m[1], 16) : 0xd5dae2; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
function teamState() {
  const st = L.settings, me = S.s.cars.find((c) => c.i === S.s.pi);
  let id = String(st.team);
  if (id === 'auto') id = me && TEAMS[me.tm] ? String(me.tm) : 'none';
  if (id === 'custom') return { color: st.customColor || NEUTRAL, key: 'custom', name: 'Własny', num: me && me.rn ? String(me.rn) : '' };
  return { color: TEAMS[id] ? TEAMS[id].c : NEUTRAL, key: TEAMS[id] ? id : 'none', name: TEAMS[id] ? TEAMS[id].n : '', num: me && me.rn ? String(me.rn) : '' };
}
function applyTheme(force = false) {
  const t = teamState(), st = L.settings;
  const k = [t.color, t.key, t.num, st.bg, st.bgOpacity, st.logoV, logoKeys.join()].join('|');
  if (k === themeKey && !force) return;
  themeKey = k;
  const [r, g, b] = hexRgb(t.color);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const root = document.documentElement.style;
  root.setProperty('--accent', t.color); root.setProperty('--accent-rgb', `${r},${g},${b}`);
  root.setProperty('--accent-ink', lum > 0.5 ? '#0b0d11' : '#ffffff');
  resetCssCache();
  markEl.style.opacity = String(clamp(Number(st.bgOpacity ?? 8), 0, 25) / 100);
  const useLogo = st.bg === 'logo' && logoKeys.includes(t.key);
  markEl.classList.toggle('logo', useLogo);
  markEl.style.backgroundImage = useLogo ? `url("api/logo?team=${t.key}&v=${st.logoV || 0}")` : '';
  markNum.textContent = !useLogo && st.bg !== 'none' ? t.num : '';
  dirty = true;
}
async function loadLogoKeys() {
  try { logoKeys = await (await fetch('api/logos', { cache: 'no-store' })).json(); } catch { logoKeys = []; }
  applyTheme(true);
}

// ------------------------------------------------------------------ raport po wyścigu (pełny ekran)
const sumBtn = $('#btn-summary');
const rpEl = $('#report'), rpBody = $('#rp-body'), rpPick = $('#rp-pick'), rpNav = $('#rp-nav');
SECTIONS.forEach(([id, name]) => {
  const b = h('button', '', name); b.type = 'button';
  b.addEventListener('click', () => { const t = document.getElementById(id); if (t) rpBody.scrollTo({ top: t.offsetTop - 12, behavior: 'smooth' }); });
  rpNav.append(b);
});
const markNav = () => {
  const y = rpBody.scrollTop + 80; let cur = SECTIONS[0][0];
  for (const [id] of SECTIONS) { const t = document.getElementById(id); if (t && t.offsetTop <= y) cur = id; }
  if (rpBody.scrollTop + rpBody.clientHeight >= rpBody.scrollHeight - 4) cur = SECTIONS[SECTIONS.length - 1][0];
  [...rpNav.children].forEach((b, k) => { const on = SECTIONS[k][0] === cur; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
};
rpBody.addEventListener('scroll', markNav, { passive: true });

async function loadReport(id) {
  rpBody.innerHTML = '<div class="ev-empty rp-load">Liczę raport…</div>';
  try {
    const r = await fetch(`api/summary${id ? `?id=${encodeURIComponent(id)}` : ''}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    rpBody.innerHTML = renderReport(await r.json());
    [...rpNav.children].forEach((b, k) => { b.hidden = !document.getElementById(SECTIONS[k][0]); });
    rpBody.scrollTop = 0; markNav();
  } catch { rpBody.innerHTML = '<div class="ev-empty rp-load">Nie udało się wczytać raportu.</div>'; }
}
async function openReport(id = '') {
  sumBtn.classList.remove('attn');
  closeModal();
  rpEl.hidden = false; document.body.classList.add('reporting');
  $('#rp-close').focus({ preventScroll: true });
  rpPick.textContent = '';
  const cur = h('option', '', 'Bieżąca sesja (na żywo)'); cur.value = ''; rpPick.append(cur);
  loadReport(id);
  try {
    const list = await (await fetch('api/sessions', { cache: 'no-store' })).json();
    for (const x of list) {
      const o = h('option', '', `${new Date(x.at).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' })} · ${TRACK[x.track] || 'Tor'} · ${SESSION_TYPE[x.type] || ''}${x.pos ? ` · P${x.pos}` : ''}`);
      o.value = x.id; rpPick.append(o);
    }
  } catch { /* brak zapisanych sesji */ }
  rpPick.value = id;
}
function closeReport() { const was = !rpEl.hidden; rpEl.hidden = true; document.body.classList.remove('reporting'); rpBody.textContent = ''; dirty = true; if (was) sumBtn.focus({ preventScroll: true }); }
rpPick.addEventListener('change', () => loadReport(rpPick.value));
$('#rp-close').addEventListener('click', closeReport);
$('#rp-print').addEventListener('click', () => window.print());
sumBtn.addEventListener('click', () => openReport());

// ------------------------------------------------------------------ pasek górny
const tabsEl = $('#tabs');
function renderTabs() {
  tabsEl.textContent = '';
  L.pages.forEach((p, i) => {
    const b = h('button', `tab${i === L.active ? ' on' : ''}`, p.name); b.type = 'button';
    if (i === L.active) b.setAttribute('aria-current', 'page');
    if (p.auto) b.title = `Włącza się sama: ${AUTO_NAMES[p.auto]}`;
    b.addEventListener('click', () => { if (i === L.active) return; L.active = i; jset(LS.layout, L); renderPage(); if (editing) paintAutoBtn(); });
    tabsEl.append(b);
  });
}

function setEditing(on) {
  editing = on;
  document.body.classList.toggle('editing', on);
  renderPage(); paintAutoBtn();
  if (!on) { closeModal(); pullLayout(); }
}
$('#btn-edit').addEventListener('click', () => setEditing(true));
$('#btn-done').addEventListener('click', () => setEditing(false));
$('#btn-add').addEventListener('click', openPalette);
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-newpage').addEventListener('click', () => {
  const name = prompt('Nazwa nowej strony:', `Strona ${L.pages.length + 1}`);
  if (!name) return;
  L.pages.push({ id: uid(), name: name.slice(0, 24), widgets: [] }); L.active = L.pages.length - 1; saveLayout(); renderPage();
});
$('#btn-auto').addEventListener('click', () => {
  const order = ['', 'race', 'quali', 'practice'], p = page();
  p.auto = order[(order.indexOf(p.auto || '') + 1) % order.length];
  // jedna strona na rodzaj sesji
  if (p.auto) for (const o of L.pages) if (o !== p && o.auto === p.auto) o.auto = '';
  saveLayout(); paintAutoBtn(); renderTabs();
});
const paintAutoBtn = () => { $('#btn-auto').textContent = `Sesja: ${AUTO_NAMES[page().auto] || 'żadna'}`; };
$('#btn-rename').addEventListener('click', () => {
  const name = prompt('Nowa nazwa strony:', page().name);
  if (!name) return; page().name = name.slice(0, 24); saveLayout(); renderTabs();
});
$('#btn-delpage').addEventListener('click', () => {
  if (L.pages.length < 2) { toast('Musi zostać co najmniej jedna strona.'); return; }
  if (!confirm(`Usunąć stronę „${page().name}”?`)) return;
  L.pages.splice(L.active, 1); L.active = clamp(L.active, 0, L.pages.length - 1); saveLayout(); renderPage();
});

const pill = $('#pill'), pillT = $('#pill-t'), sesEl = $('#ses'), flagEl = $('#flag'), wxEl = $('#wx');
function updateBar() {
  const now = performance.now();
  const sseOk = es && es.readyState === 1 && now - S.lastEvent < 4500;
  const age = S.h.ageMs;
  let state, label;
  if (!sseOk) { state = 'bad'; label = 'Brak połączenia z serwerem'; }
  else if (age == null || age > 3000) { state = 'wait'; label = S.h.warn || 'Czekam na dane z gry'; }
  else { state = 'ok'; label = 'Na żywo'; }
  if (pill.dataset.state !== state) pill.dataset.state = state;
  if (pillT.textContent !== label) pillT.textContent = label;
  const ses = S.s.ses;
  const s = [TRACK[ses.track] || (ses.track >= 0 ? `Tor ${ses.track}` : ''), SESSION_TYPE[ses.type] && ses.track >= 0 ? SESSION_TYPE[ses.type] : ''].filter(Boolean).join(' · ');
  const lapTxt = isRace(ses.type) ? (S.t.lap && ses.laps ? ` · Okr. ${S.t.lap}/${ses.laps}` : '') : ses.track >= 0 && ses.left > 0 ? ` · ${mmss(ses.left)}` : '';
  const txt = s ? s + lapTxt : '';
  if (sesEl.textContent !== txt) sesEl.textContent = txt;
  const fl = ses.sc ? SC_STATUS[ses.sc] : '';
  if (flagEl.textContent !== fl) { flagEl.textContent = fl; flagEl.hidden = !fl; }
  const wx = ses.track >= 0 ? `Tor ${ses.trackT}° · Powietrze ${ses.airT}°` : '';
  if (wxEl.textContent !== wx) wxEl.textContent = wx;
}
// automatyczna strona: tylko przy ZMIANIE rodzaju sesji, więc ręczny wybór strony w trakcie sesji zostaje
let lastKind = null;
function autoPage() {
  const kind = S.s.ses.track >= 0 ? sessionKind(S.s.ses.type) : '';
  if (!kind || kind === lastKind) return;
  const first = lastKind === null;
  lastKind = kind;
  if (!device.autoPage || editing) return;
  const i = L.pages.findIndex((p) => p.auto === kind);
  if (i >= 0 && i !== L.active) { L.active = i; jset(LS.layout, L); renderPage(); if (!first) toast(`${L.pages[i].name}: strona dla tej sesji`); }
}
setInterval(() => { updateBar(); applyTheme(); autoPage(); }, 500);

// ------------------------------------------------------------------ komunikaty (baner + podświetlanie widżetów)
const alertsEng = createAlerts();
const alertEl = $('#alert'), alertB = $('#alert b'), alertS = $('#alert span'), alertM = $('#alert small');
let banner = null, bannerTm = 0, bannerQ = [];
const BANNER_MS = { crit: 8000, warn: 6500, info: 5000 };
let hideTm = 0;
function hideBanner() {
  clearTimeout(bannerTm); banner = null; delete document.body.dataset.al;
  alertEl.classList.add('out'); // wyjście krótsze niż wejście
  clearTimeout(hideTm); hideTm = setTimeout(() => { alertEl.hidden = true; alertEl.classList.remove('out'); nextBanner(); }, 170);
}
function showBanner(x, force = false) {
  clearTimeout(hideTm);
  banner = { lvl: x.lvl, t0: performance.now() };
  document.body.dataset.al = x.lvl; // ramka wokół ekranu w kolorze komunikatu
  const ms = (BANNER_MS[x.lvl] || 6000) - (!force && bannerQ.length > 0 ? 1500 : 0);
  alertEl.className = `${x.lvl}${x.big ? ' big' : ''}`;
  alertEl.style.setProperty('--life', `${ms}ms`);
  alertB.textContent = x.title; alertS.textContent = x.text || '';
  const more = force ? 0 : bannerQ.length;
  alertM.textContent = more > 0 ? `Dalej: ${more} ${more === 1 ? 'komunikat' : 'komunikaty'} · dotknij, aby przejść` : '';
  alertEl.hidden = false;
  void alertEl.offsetWidth; alertEl.classList.add('in'); // restart animacji wejścia i paska czasu
  clearTimeout(bannerTm); bannerTm = setTimeout(hideBanner, ms);
}
// kolejka: ważniejszy komunikat zastępuje bieżący od razu, mniej ważny czeka, aż bieżący zniknie
function queueBanner(x) {
  if (!banner || RANK[x.lvl] >= RANK[banner.lvl]) { showBanner(x); return; }
  bannerQ.push({ ...x, q: performance.now() });
  bannerQ.sort((a, b) => RANK[b.lvl] - RANK[a.lvl]);
  if (bannerQ.length > 4) bannerQ.length = 4;
  alertM.textContent = `Dalej: ${bannerQ.length} ${bannerQ.length === 1 ? 'komunikat' : 'komunikaty'} · dotknij, aby przejść`;
}
function nextBanner() {
  const now = performance.now();
  bannerQ = bannerQ.filter((x) => now - x.q < 20000); // nieaktualne po 20 s zostają tylko w widżecie
  const x = bannerQ.shift();
  if (x) showBanner(x);
}
alertEl.addEventListener('pointerdown', hideBanner);
let flashKey = '';
function runAlerts() {
  const r = alertsEng.step(S, Date.now(), { warnLimit: L.settings.warnLimit });
  S.al = r; dirty = true;
  if (r.fresh.length && L.settings.alertBanner !== false && !editing && rpEl.hidden && S.h.ageMs != null && S.h.ageMs < 3000) r.fresh.forEach(queueBanner);
  const lv = L.settings.alertFlash !== false ? widgetLevels(r.active) : {};
  const key = JSON.stringify(lv) + live.length;
  if (key !== flashKey) {
    flashKey = key;
    for (const l of live) { const v = lv[l.el.dataset.type]; if (v) l.el.dataset.alert = v; else delete l.el.dataset.alert; }
  }
}
setInterval(runAlerts, 500);

// ------------------------------------------------------------------ strumień SSE
let es = null;
function connect() {
  if (es) es.close();
  es = new EventSource('events');
  const parse = (fn) => (e) => { S.lastEvent = performance.now(); try { fn(JSON.parse(e.data)); } catch { /* pomiń uszkodzony pakiet */ } };
  es.addEventListener('t', parse((d) => { S.t = d; pushTrace(d); trail(d); dirty = true; }));
  es.addEventListener('g', parse((d) => { S.g = d; dirty = true; }));
  es.addEventListener('s', parse((d) => { S.s = d; dirty = true; }));
  // analiza zakrętów przychodzi osobno (zdarzenie 'c', raz na okrążenie); widżety czytają ją nadal z S.a.corners
  es.addEventListener('c', parse((d) => { S.c = d; if (S.a) S.a = { ...S.a, corners: d }; dirty = true; }));
  es.addEventListener('a', parse((d) => { d.corners = S.c ?? null; S.a = d; dirty = true; }));
  es.addEventListener('h', parse((d) => {
    // raport sam otwiera się tylko po sesji dojechanej do końca (d.done); restart lub wyjście w trakcie go nie wywołuje
    const was = S.h.done;
    S.h = d;
    if (d.done && was === false) {
      sumBtn.classList.add('attn');
      // po mecie dajemy grze kilka sekund na dosłanie ostatnich okrążeń, potem otwieramy raport
      if (device.autoReport && !editing) setTimeout(() => { if (rpEl.hidden && !editing) openReport(); }, 6000);
      else toast('Sesja zakończona. Raport jest gotowy.');
    }
  }));
  es.onerror = () => { updateBar(); };
}
function ensureConnected() {
  if (document.visibilityState === 'hidden') return;
  if (!es || es.readyState === 2 || performance.now() - S.lastEvent > 6000) connect();
}
setInterval(ensureConnected, 3000);

function loop(now) {
  // gdy raport zasłania ekran, widżety pod spodem nie są odświeżane (dane dalej spływają);
  // każdy widżet odświeżamy najwyżej z własną częstotliwością (HZ), pominięte czekają na następną klatkę
  if (dirty && rpEl.hidden) {
    dirty = false;
    for (const l of live) {
      if (!l.inst.update) continue;
      if (now - l.last < l.minDt) { dirty = true; continue; }
      l.last = now; l.inst.update(S);
    }
  }
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ ustawienia urządzenia, uśpienie, PWA
function applySettings() {
  Object.assign(cfg, L.settings);
  document.documentElement.style.setProperty('--bright', String(device.dim / 100));
  applyTheme(true);
  dirty = true;
}

let wl = null;
async function setWake(on) {
  try {
    if (on && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      if (!wl) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); }
    } else if (wl) { await wl.release(); wl = null; }
  } catch { /* odmowa systemu */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { if (device.wake) setWake(true); ensureConnected(); pullLayout(); }
  // ekran zgaszony lub aplikacja w tle: zamykamy strumień, żeby serwer nie liczył i nie wysyłał danych w próżnię
  else if (es) { es.close(); es = null; }
});
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => { if (editing) e.preventDefault(); });
window.addEventListener('pointerdown', () => { if (device.wake) setWake(true); }, { once: true });

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ------------------------------------------------------------------ start
applySettings();
renderPage();
connect();
loadLogoKeys();
pullLayout();
setInterval(pullLayout, 30000);
requestAnimationFrame(loop);
window.__f1 = { S, get L() { return L; }, setEditing, applyTheme }; // pomocne przy diagnozie w konsoli
