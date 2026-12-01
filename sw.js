const IMG_CACHE_NAME = 'linkadda-img-cache-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url || '';
  if (event.request.method !== 'GET') return;

  // Cache-First for R2 product/category images so they never reload on scroll or Mini App reopen
  if (url.includes('.r2.dev/') && /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(url)) {
    event.respondWith(
      caches.open(IMG_CACHE_NAME).then((cache) =>
        cache.match(event.request).then((cached) => {
          if (cached) return cached;
          return fetch(event.request).then((networkRes) => {
            if (networkRes && networkRes.ok) {
              cache.put(event.request, networkRes.clone());
            }
            return networkRes;
          }).catch(() => cached);
        })
      )
    );
  }
});
