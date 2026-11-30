const CACHE = 'meals-v2-2';
const SHELL = ['./', './index.html', './styles.css', './app.js', './dates.js', './db.js', './images.js', './backup.js', './share.js', './manifest.webmanifest', './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('meals-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  const fresh = fetch(event.request).then(async response => {
    if (response.ok) {
      try { const cache = await caches.open(CACHE); await cache.put(event.request, response.clone()); }
      catch { /* Storage failures must not discard a successful network response. */ }
    }
    return response;
  });
  event.waitUntil(fresh.catch(() => {}));
  event.respondWith((async () => {
    let timer;
    try {
      const response = await Promise.race([fresh, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Network timeout')), 3000); })]);
      if (response.ok) return response;
      return (await caches.match(event.request)) || response;
    } catch {
      return (await caches.match(event.request)) || (event.request.mode === 'navigate' ? await caches.match(new URL('./index.html', self.registration.scope).href) : null) || Response.error();
    } finally { clearTimeout(timer); }
  })());
});
