const CACHE = 'hudoor-v8';
const ASSETS = [
  './', './index.html', './app.css', './app.js', './template.js',
  './vendor/jsQR.js', './vendor/qrcode.js',
  './manifest.webmanifest', './print.html', './setup.html',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png',
  './assets/logo-256.png', './assets/logo-512.png', './assets/card-bg.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== location.origin) return; // the database API is never cached
  e.respondWith(
    caches.match(req).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
