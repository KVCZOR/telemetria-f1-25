// Wspólne pomocniki widżetów: DOM bez zbędnych zapisów, canvas, animacje, drobne formatery.

import { COMP, signed } from './fmt.js';

export const q = (root, sel) => root.querySelector(sel);
export const qa = (root, sel) => [...root.querySelectorAll(sel)];
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const fin = (x) => x != null && Number.isFinite(x);
export const sgn = (x, d = 3) => (fin(x) ? signed(x, d) : '–');
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// zapis do DOM tylko wtedy, gdy wartość się zmieniła (widżety odświeżają się do 30 razy na sekundę)
const memo = (apply) => { let last; return (v) => { if (v !== last) { last = v; apply(v); } }; };
export const text = (node) => memo((v) => { node.textContent = v; });
export const html = (node) => memo((v) => { node.innerHTML = v; });
export const style = (node, prop) => memo((v) => { node.style[prop] = v; });
export const cssVar = (node, name) => memo((v) => { node.style.setProperty(name, v); });
export const cls = (node, name) => memo((on) => { node.classList.toggle(name, on); });
export const attr = (node, a) => memo((v) => { node.setAttribute(a, v); });

// tekst w prawej części nagłówka widżetu (np. mieszanka opon, kara); kolor opcjonalny
export const metaOf = (ctx) => {
  if (!ctx || !ctx.meta) return () => {};
  const t = text(ctx.meta), c = style(ctx.meta, 'color');
  return (txt, color = '') => { t(txt); c(color); };
};

export const nameOf = (S, i) => { const c = S.s.cars.find((k) => k.i === i); return c && c.n ? c.n : `Auto ${i + 1}`; };
export const badge = (vis) => { const c = COMP[vis]; return `<i class="cp" style="color:${c ? c.c : 'var(--faint)'}">${c ? c.n : '?'}</i>`; };

// krótki efekt (klasa CSS z animacją) uruchamiany ponownie przy każdym wywołaniu
export function flash(el, kind) {
  if (!el) return;
  el.classList.remove('fx-good', 'fx-bad', 'fx-pb', 'fx-pop', 'fx-info');
  void el.offsetWidth; // restart animacji
  el.classList.add(`fx-${kind}`);
}

// mini wykres liniowy (SVG) do odstępów, tempa itp.
export function spark(vals, { w = 100, h = 24, invert = false } = {}) {
  const v = vals.filter(fin);
  if (v.length < 2) return '';
  const lo = Math.min(...v), hi = Math.max(...v, lo + 0.2);
  const X = (i) => (i / (v.length - 1)) * w, Y = (x) => { const f = (x - lo) / (hi - lo); return 2 + (h - 4) * (invert ? f : 1 - f); };
  const pts = v.map((x, i) => `${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/><circle cx="${X(v.length - 1).toFixed(1)}" cy="${Y(v[v.length - 1]).toFixed(1)}" r="2.2"/></svg>`;
}

// kolory z CSS (tokeny), z pamięcią podręczną odświeżaną po zmianie motywu
let cssCache = new Map();
export let cssVer = 0;
export const resetCssCache = () => { cssCache = new Map(); cssVer++; };
export const CSSV = (n) => {
  let v = cssCache.get(n);
  if (v === undefined) { v = getComputedStyle(document.documentElement).getPropertyValue(n).trim(); cssCache.set(n, v); }
  return v;
};

// canvas dopasowany do rozmiaru kontenera (z uwzględnieniem DPR)
export function makeCanvas(root, draw) {
  const cv = document.createElement('canvas');
  cv.className = 'cv';
  root.append(cv);
  const ctx = cv.getContext('2d');
  const st = { w: 0, h: 0, dpr: 1 };
  const fit = () => {
    const r = root.getBoundingClientRect();
    st.dpr = Math.min(window.devicePixelRatio || 1, 2);
    st.w = Math.max(1, r.width); st.h = Math.max(1, r.height);
    cv.width = Math.round(st.w * st.dpr); cv.height = Math.round(st.h * st.dpr);
    cv.style.width = `${st.w}px`; cv.style.height = `${st.h}px`;
    ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
  };
  const ro = new ResizeObserver(() => { fit(); draw(ctx, st); });
  ro.observe(root);
  fit();
  return { ctx, st, redraw: () => draw(ctx, st), destroy: () => ro.disconnect() };
}

// zwraca funkcję, która odpowiada true tylko przy zmianie klucza (np. nowe dane analizy)
export const changed = () => { let last; return (k) => { if (k === last) return false; last = k; return true; }; };
