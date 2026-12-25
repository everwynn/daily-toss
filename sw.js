// Daily Toss Service Worker：壳预缓存 + Network-First（2500ms 超时回退缓存）
// 纯同源静态资源；非 GET、跨域请求直接放行。契约见 GAME_ARCH §5.9 与 docs/PWA-PLAN.md §6。
const SHELL_CACHE = 'daily-toss-shell-v1'; // SW 逻辑或旁路资源变化时升 v2…
const NETWORK_TIMEOUT_MS = 2500; // 弱网竞速超时
const SHELL_ASSETS = [
  './',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

// install：立即等待激活 + 预缓存壳（单个失败不阻塞）
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.allSettled(SHELL_ASSETS.map((u) => cache.add(new Request(u, { cache: 'no-cache' }))))
    )
  );
});

// activate：清旧版 daily-toss-shell-* 缓存 + 立即接管页面
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k.startsWith('daily-toss-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

// 通用 Network-First：有网走网络并更新缓存；失败/非 2xx/超时回退缓存
function networkFirst(event, key, isNavigate) {
  return (async () => {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(key);
    const netFetch = isNavigate
      ? fetch(new Request(key, { cache: 'no-cache', credentials: 'same-origin' }))
      : fetch(new Request(event.request, { cache: 'no-cache' }));

    if (!cached) {
      // 无缓存（首次）：直接等网络；失败 → 浏览器默认离线页
      try {
        const res = await netFetch;
        if (res.ok) await cache.put(key, res.clone());
        return res;
      } catch {
        return Response.error();
      }
    }

    const netPromise = netFetch.then(async (res) => {
      if (!res.ok) return cached;
      await cache.put(key, res.clone());
      return res;
    });
    netPromise.catch(() => {}); // 超时后网络仍在跑，防 unhandled rejection

    let timer = 0;
    try {
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(cached), NETWORK_TIMEOUT_MS);
      });
      return await Promise.race([netPromise, timeout]);
    } catch {
      return cached;
    } finally {
      clearTimeout(timer);
    }
  })();
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // 非 GET 放行
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 跨域放行（本项目为零）
  if (req.mode === 'navigate') {
    // 导航 key 归一化为 scope 根：./、./index.html、./?debug=1 共用一槽
    event.respondWith(networkFirst(event, new URL('./', self.registration.scope).href, true));
  } else {
    event.respondWith(networkFirst(event, req.url, false));
  }
});
