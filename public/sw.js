// Service worker: powłoka aplikacji działa offline (np. otwarcie przy chwilowym braku sieci).
// Dane na żywo (/events) i API nigdy nie są cache'owane. Wymaga HTTPS (lub localhost).
const CACHE = 'f1t-v8';
const SHELL = ['./', 'index.html', 'app.js', 'widgets.js', 'strategy.js', 'engineer.js', 'alerts.js', 'report.js', 'fmt.js', 'ui.js', 'styles.css', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/events') || url.pathname.includes('/api/')) return;
  const isFont = url.pathname.includes('/fonts/') || url.pathname.includes('/icons/');
  if (isFont) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); return r; })));
    return;
  }
  // sieć najpierw (świeży kod), pamięć podręczna jako zapas
  e.respondWith(fetch(e.request).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('index.html'))));
});
