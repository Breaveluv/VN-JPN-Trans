// JP-VN Translate · PWA Service Worker (Cache tĩnh thông minh + Không bao giờ cache API/WebSocket)
const CACHE_NAME = 'jpvn-static-v1';
const PRECACHE_URLS = [
  '/',
  '/interpreter.html',
  '/css/app.css',
  '/js/theme.js?v=2',
  '/js/tts.js?v=1',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Không bao giờ cache API, WebSocket hoặc xác thực
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return;

  // Trang HTML: Network-first để luôn nhận bản cập nhật mới nhất, dự phòng cache khi mất mạng
  if (req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname === '/') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('/') || new Response(
          '<!DOCTYPE html><html lang="vi"><meta charset="utf-8"><title>Đang ngoại tuyến · JP-VN</title><body style="font-family:sans-serif;padding:40px;text-align:center;background:#FDF8FA;color:#1F1622"><h2>Bạn đang ngoại tuyến</h2><p>Vui lòng kiểm tra kết nối mạng và tải lại trang JP-VN Translate.</p></body></html>',
          { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } },
        ))),
    );
    return;
  }

  // Tài nguyên tĩnh (CSS, JS, icon, manifest): Stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    }),
  );
});
