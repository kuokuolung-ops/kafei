/* 卡費管家 網頁版：離線也能打開（只快取這個網站自己的檔案；雲端同步的要求不經過這裡） */
'use strict';
var CACHE = 'kafei-1.3.0-66f19e948f';
var FILES = ["./", "index.html", "platform-web.js", "platform.css", "manifest.webmanifest", "app.js", "model.js", "report.js", "sync.js", "calc.js", "style.css", "icon.svg", "vendor/htm-preact-standalone.umd.js", "cloud/kafei-cloud.gs", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png"];

self.addEventListener('install', function (e) {
  // cache: 'reload'：不要拿到瀏覽器快取裡的舊檔案（新舊版本混在一起）
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('kafei-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('message', function (e) { if (e.data === 'skipWaiting') self.skipWaiting(); });
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      if (req.mode === 'navigate') return c.match('./').then(function (h) { return h || fetch(req); });
      return fetch(req);
    });
  }));
});
