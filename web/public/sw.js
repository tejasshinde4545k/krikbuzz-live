// Offline support: app shell and the last scorecard are served from cache when there is no network.
const CACHE = 'kb-v1';
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  const html = await (await fetch('/', { cache: 'reload' })).text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await c.addAll(['/', '/manifest.webmanifest', '/icon-192.png', ...assets]);
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const isState = url.pathname === '/api/matches/demo/state';
  if (e.request.method !== 'GET' || url.origin !== location.origin || (url.pathname.startsWith('/api') && !isState)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const key = e.request.mode === 'navigate' ? '/' : e.request;
    if (url.pathname.startsWith('/assets/')) { const hit = await c.match(key); if (hit) return hit; }
    try {
      const res = await fetch(e.request);
      if (res.ok) c.put(key, res.clone());
      return res;
    } catch { return (await c.match(key)) ?? Response.error(); }
  })());
});
self.addEventListener('push', (e) => {
  const d = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(d.title ?? 'Krikbuzz Live', { body: d.body, icon: '/icon-192.png', tag: 'wicket' }));
});
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.openWindow('/')); });
