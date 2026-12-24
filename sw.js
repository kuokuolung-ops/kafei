/* 卡費管家 網頁版：離線也能打開（只快取這個網站自己的檔案；雲端同步的要求不經過這裡） */
'use strict';
var CACHE = 'kafei-1.5.0-631c13a780';
var FILES = ["./", "index.html", "platform-web.js", "platform.css", "manifest.webmanifest", "app.js", "theme.js", "model.js", "report.js", "sync.js", "calc.js", "style.css", "icon.svg", "vendor/htm-preact-standalone.umd.js", "cloud/kafei-cloud.gs", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png"];
/* 少了也能用的檔案（圖示、雲端程式範本）：抓不到就算了，不要讓整個離線功能裝不起來 */
function optional(f) { return /^icons\/|^icon\.svg$|\.gs$|\.webmanifest$/.test(f); }
function grab(c, f) {
  // cache: 'reload'：不要拿到瀏覽器快取裡的舊檔案（新舊版本混在一起）
  return fetch(new Request(f, { cache: 'reload' })).then(function (r) {
    if (!r.ok) throw new Error(f + ' ' + r.status);
    // 轉過網址的回應不能拿來開頁面（Safari 會擋），重新包一次
    return r.redirected ? r.blob().then(function (b) { return c.put(f, new Response(b, { status: 200, headers: { 'Content-Type': r.headers.get('Content-Type') || '' } })); }) : c.put(f, r);
  });
}

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(FILES.map(function (f) {
      var job = grab(c, f);
      return optional(f) ? job.catch(function () {}) : job;
    }));
  }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('kafei-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

/* 手機存的離線檔缺了哪些 */
function missing() {
  return caches.open(CACHE).then(function (c) {
    return Promise.all(FILES.map(function (f) { return c.match(f, { ignoreSearch: true }).then(function (h) { return h ? null : f; }); }));
  }).then(function (l) { return l.filter(Boolean); });
}
/* 每次打開檢查一次：缺的補回來（iPhone 可能把離線檔清掉）。網站已經換新版就不補，免得新舊混在一起 */
function heal() {
  return missing().then(function (lost) {
    if (!lost.length) return lost;
    return fetch('sw.js', { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      if (t.indexOf("'" + CACHE + "'") < 0) return lost;
      return caches.open(CACHE).then(function (c) {
        return Promise.all(lost.map(function (f) { return grab(c, f).catch(function () {}); }));
      }).then(missing);
    });
  });
}
self.addEventListener('message', function (e) {
  if (e.data === 'skipWaiting') { self.skipWaiting(); return; }
  if (e.data === 'offline-check') {
    var port = e.ports && e.ports[0];
    e.waitUntil(heal().catch(missing).then(function (lost) { if (port) port.postMessage({ total: FILES.length, missing: lost.length }); }));
  }
});

var DOWN = '<!doctype html><html lang="zh-Hant-TW"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>卡費管家</title><body style="margin:0;background:#FFFFFF;color:#14201B;font:18px/1.7 -apple-system,sans-serif"><div style="max-width:24em;margin:22vh auto 0;padding:0 24px">' +
  '<h1 style="font-size:24px">網站現在打不開</h1><p>你的資料還在這支手機和雲端，不要刪掉主畫面的圖示。等一下再打開，或先用電腦版。</p></div></body></html>';
function downPage() { return new Response(DOWN, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }); }

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      if (req.mode !== 'navigate') return fetch(req);
      return c.match('./').then(function (h) {
        if (h) return h;
        // 離線檔不見了，網站也打不開（404、斷線）：說明一下，不要丟一頁英文 404
        return fetch(req).then(function (r) { return r.ok || r.type === 'opaqueredirect' ? r : downPage(); }, downPage);
      });
    });
  }));
});
