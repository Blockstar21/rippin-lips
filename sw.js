// Rippin' Lips service worker: lets the game install as an app and load fast on repeat visits.
// Game code and pages: network first (so updates show right away), cached copy when offline.
// Pictures, models and the 3D engine: cached after the first load.
const CACHE = 'rippin-lips-v191';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (same && url.pathname.includes('/api/')) return;
  const heavy = (same && /\/assets\//.test(url.pathname)) || url.hostname === 'cdn.jsdelivr.net';
  if (!same && !heavy) return;
  if (heavy) {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) c.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await c.match(req, { ignoreSearch: false });
      if (hit) return hit;
      throw err;
    }
  })());
});
