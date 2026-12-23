const IMG_CACHE_NAME = 'linkadda-img-cache-v2';
const DATA_CACHE_NAME = 'linkadda-data-cache-v4';
const VALID_CACHES = new Set([IMG_CACHE_NAME, DATA_CACHE_NAME]);

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !VALID_CACHES.has(k)).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url || '';
  if (event.request.method !== 'GET') return;

  // 1. Cache-First for R2 product/category images so they never reload on scroll or Mini App reopen
  if (url.includes('.r2.dev/') && /\.(jpg|jpeg|png|webp|gif|svg|avif)(\?|$)/i.test(url)) {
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
    return;
  }

  // 2. Stale-While-Revalidate for R2 catalog/settings/metrics JSON + local static assets + storefront HTML pages
  const isR2JsonCache = url.includes('.r2.dev/cache/') && url.endsWith('.json');
  const isSameOrigin = url.startsWith(self.location.origin);
  const urlPath = isSameOrigin ? new URL(url).pathname : '';
  const isStorefrontHtml = isSameOrigin && !urlPath.startsWith('/admin') && !urlPath.startsWith('/api/') && (
    urlPath === '/' || urlPath === '/index.html' || urlPath === '/payment' || urlPath === '/payment.html' || urlPath === '/about' || urlPath === '/legal'
  );
  const isLocalStaticAsset = isSameOrigin && /\.(css|js|svg|png|jpg|jpeg|webp|woff2?)(\?|$)/i.test(url) && !url.includes('/admin/');

  if (isR2JsonCache || isLocalStaticAsset || isStorefrontHtml) {
    event.respondWith(
      caches.open(DATA_CACHE_NAME).then((cache) =>
        cache.match(event.request).then((cached) => {
          const networkPromise = fetch(event.request).then((networkRes) => {
            if (networkRes && networkRes.ok) {
              cache.put(event.request, networkRes.clone());
            }
            return networkRes;
          }).catch(() => cached);

          return cached || networkPromise;
        })
      )
    );
  }
});
