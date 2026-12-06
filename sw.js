/* 圣诞树 v17.6 的 Service Worker：
 * - 页面导航：网络优先（保证更新能进来），断网回落缓存
 * - 静态资源：缓存优先，命中后秒开；three / mediapipe / 模型首次用到时才进缓存
 */
const CACHE = 'xmas-v176-11';
const SHELL = [
  './',
  './index.html',
  './gestures.js',
  './manifest.json',
  './fonts/fonts.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

// 代码类资源走「网络优先」，这样重新部署后刷新就能拿到新版本；
// 字体 / 图标 / wasm / 模型走「缓存优先」，二次打开几乎不耗流量。
const NETWORK_FIRST = /\.(?:js|mjs|css|json|html)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 跨域请求不接管

  if (req.mode === 'navigate' || NETWORK_FIRST.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? './index.html' : req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : caches.match('./'))))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res.ok && (res.type === 'basic' || res.type === 'default')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
