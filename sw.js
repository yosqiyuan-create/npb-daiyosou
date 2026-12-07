// NPB大予想 Service Worker
// バージョンを上げる時は app.js の APP_VERSION / version.json と同じ値にそろえる
const VERSION = '1.0.0';
const CACHE = 'npbdaiyosou-' + VERSION;
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './model.js',
  './app.js',
  './manifest.webmanifest',
  './data/stadiums.json',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  // 新しい版は「更新」ボタンが押されるまで待機（skipWaiting しない）
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('npbdaiyosou-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 外部のURLは触らない
  if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('/feed.json') || url.pathname.endsWith('/sample-players.json')) {
    // 取り込みデータとバージョン確認は常にネットワーク（オフライン時だけ前回の写し）
    e.respondWith(fetch(req, { cache: 'no-store' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(url.pathname, copy)); }
      return res;
    }).catch(() => caches.match(url.pathname)));
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }))
  );
});
