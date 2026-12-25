// PWA 静态契约 + Service Worker 行为（Node vm 沙箱）。契约见 GAME_ARCH §5.9 与 docs/PWA-PLAN.md §10.1。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../src/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- A. 静态契约 ----------

test('PWA-A1 manifest.webmanifest：合法 JSON、字段齐备、name 与 CONFIG.APP.name 一致', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.id, './');
  assert.equal(manifest.name, CONFIG.APP.name);
  assert.equal(manifest.short_name, CONFIG.APP.name);
  assert.ok(manifest.description);
  assert.equal(manifest.lang, 'zh-CN');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#F7F3EA');
  assert.equal(manifest.background_color, '#F7F3EA');
  assert.ok(manifest.categories.includes('games'));
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  assert.equal('orientation' in manifest, false); // 不强制方向
});

test('PWA-A2 manifest icons：192/512 any + 512 maskable，全部相对路径', () => {
  const { icons } = JSON.parse(read('manifest.webmanifest'));
  const find = (sizes, purpose) => icons.find((i) => i.sizes === sizes && i.purpose === purpose);
  assert.ok(find('192x192', 'any'));
  assert.ok(find('512x512', 'any'));
  assert.ok(find('512x512', 'maskable'));
  for (const icon of icons) {
    assert.match(icon.src, /^\.\/icons\/.+\.png$/);
    assert.equal(icon.type, 'image/png');
  }
});

test('PWA-A3 图标文件存在、PNG 签名、IHDR 尺寸与声明一致；apple-touch 180x180', () => {
  const { icons } = JSON.parse(read('manifest.webmanifest'));
  const checkPng = (rel, size) => {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(buf.subarray(0, 4).toString('hex'), '89504e47', rel + ' 应为 PNG 签名');
    // IHDR 宽高位于 16..24（大端）
    assert.equal(buf.readUInt32BE(16), size, rel + ' 宽');
    assert.equal(buf.readUInt32BE(20), size, rel + ' 高');
  };
  for (const icon of icons) {
    checkPng(icon.src.slice(2), Number(icon.sizes.split('x')[0]));
  }
  checkPng('icons/apple-touch-icon.png', 180);
});

test('PWA-A4 模板含 manifest 与 apple-touch-icon link，且指向存在的文件', () => {
  const html = read('src/index.template.html');
  assert.ok(html.includes('<link rel="manifest" href="./manifest.webmanifest">'));
  assert.match(html, /<link rel="apple-touch-icon" href="\.\/icons\/apple-touch-icon\.png" sizes="180x180">/);
  assert.ok(fs.existsSync(path.join(ROOT, 'manifest.webmanifest')));
  assert.ok(fs.existsSync(path.join(ROOT, 'icons/apple-touch-icon.png')));
});

test('PWA-A5 sw.js：生命周期监听、skipWaiting、clients.claim、no-cache、超时常量', () => {
  const sw = read('sw.js');
  for (const kw of [
    "addEventListener('install'",
    "addEventListener('activate'",
    "addEventListener('fetch'",
    'skipWaiting',
    'clients.claim',
    "cache: 'no-cache'",
    'NETWORK_TIMEOUT_MS',
    'daily-toss-shell-',
  ]) {
    assert.ok(sw.includes(kw), 'sw.js 应包含 ' + kw);
  }
  const m = /const NETWORK_TIMEOUT_MS = (\d+);/.exec(sw);
  assert.ok(m);
  assert.equal(Number(m[1]), 2500);
});

test('PWA-A6 src/pwa.js 含安全上下文 + 协议守卫静态断言', () => {
  const src = read('src/pwa.js');
  assert.ok(src.includes('serviceWorker'));
  assert.ok(src.includes('isSecureContext'));
  assert.ok(src.includes('https?:'));
  assert.ok(src.includes("updateViaCache: 'none'"));
  assert.ok(src.includes("'./sw.js'"));
});

test('PWA-A7 registerPwa 守卫：file:// / 不安全上下文不注册；https 安全上下文注册 ./sw.js', () => {
  const src = read('src/pwa.js').replace(/^export /m, '');
  const run = ({ withSw, secure, protocol }) => {
    const calls = { register: [], load: 0 };
    const sandbox = {
      navigator: withSw
        ? { serviceWorker: { register: (url, opts) => { calls.register.push({ url, opts }); return Promise.resolve(); } } }
        : {},
      window: {
        isSecureContext: secure,
        addEventListener: (type, fn) => { if (type === 'load') { calls.load += 1; fn(); } },
      },
      location: { protocol },
    };
    vm.createContext(sandbox);
    vm.runInContext(src + '\nregisterPwa();', sandbox);
    return calls;
  };

  // file:// 双击打开（Chrome 里 isSecureContext 为 true）→ 协议守卫拦截
  const file = run({ withSw: true, secure: true, protocol: 'file:' });
  assert.equal(file.load, 0);
  assert.equal(file.register.length, 0);

  // http 非 localhost（isSecureContext false）→ 不注册
  const insecure = run({ withSw: true, secure: false, protocol: 'http:' });
  assert.equal(insecure.register.length, 0);

  // 无 serviceWorker → 静默跳过
  const noSw = run({ withSw: false, secure: true, protocol: 'https:' });
  assert.equal(noSw.register.length, 0);

  // https 安全上下文 → load 后注册 ./sw.js，updateViaCache none
  const https = run({ withSw: true, secure: true, protocol: 'https:' });
  assert.equal(https.load, 1);
  assert.equal(https.register.length, 1);
  assert.equal(https.register[0].url, './sw.js');
  assert.equal(https.register[0].opts.updateViaCache, 'none');
});

// ---------- B. SW 行为（Node vm 沙箱，mock self / caches / fetch / clients / 定时器） ----------

const SCOPE = 'http://localhost:5180/';
const ORIGIN = 'http://localhost:5180';
const SW_SRC = read('sw.js');

class MockRequest {
  constructor(input, init = {}) {
    const base = typeof input === 'string' ? input : input.url;
    this.url = new URL(base, SCOPE).href;
    this.method = (typeof input === 'object' && input.method) || init.method || 'GET';
    this.mode = (typeof input === 'object' && input.mode) || init.mode || 'cors';
    this.cache = init.cache || 'default';
    this.credentials = init.credentials || 'same-origin';
  }
}

class MockResponse {
  constructor(body, opts = {}) {
    this.body = body;
    this.status = opts.status ?? 200;
    this.ok = opts.ok ?? (this.status >= 200 && this.status < 300);
  }
  clone() { return new MockResponse(this.body, { status: this.status }); }
  static error() { return new MockResponse('', { status: 0 }); }
}

async function flush(times = 12) {
  for (let i = 0; i < times; i++) await new Promise((resolve) => setImmediate(resolve));
}

function createSwHarness(fetchImpl) {
  const listeners = new Map();
  const stores = new Map();
  const state = { skipped: 0, claimed: 0, fetchCalls: [], timers: [], now: 0, timerSeq: 0 };

  class MockCache {
    constructor() { this.map = new Map(); }
    async match(key) { return this.map.get(String(key)); }
    async put(key, res) { this.map.set(String(key), res); }
    async add(req) {
      const res = await fetchImpl(req);
      if (!res.ok) throw new Error('cache.add failed: ' + res.status);
      this.map.set(req.url, res);
    }
  }
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new MockCache());
      return stores.get(name);
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };
  const self = {
    location: { origin: ORIGIN },
    registration: { scope: SCOPE },
    clients: { claim: async () => { state.claimed += 1; } },
    skipWaiting: () => { state.skipped += 1; return Promise.resolve(); },
    addEventListener: (type, fn) => { listeners.set(type, fn); },
  };
  const sandbox = {
    self,
    caches,
    URL,
    Request: MockRequest,
    Response: MockResponse,
    fetch: (input) => {
      state.fetchCalls.push(input);
      return fetchImpl(input);
    },
    setTimeout: (fn, ms) => {
      const id = ++state.timerSeq;
      state.timers.push({ id, fn, at: state.now + (ms || 0), cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = state.timers.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(SW_SRC, sandbox, { filename: 'sw.js' });

  async function advance(ms) {
    state.now += ms;
    for (const t of state.timers) {
      if (!t.cleared && t.at <= state.now) { t.cleared = true; t.fn(); }
    }
    await flush();
  }

  function dispatchFetch(request) {
    let responsePromise = null;
    listeners.get('fetch')({
      request,
      respondWith(p) { responsePromise = p; },
    });
    return responsePromise;
  }

  return { listeners, stores, state, caches, advance, dispatchFetch };
}

function cacheOf(h, name = 'daily-toss-shell-v1') {
  return h.stores.get(name);
}

async function seedCache(h, key, body) {
  const cache = await h.caches.open('daily-toss-shell-v1');
  cache.map.set(key, new MockResponse(body));
}

test('PWA-B0 install：skipWaiting + 预缓存 5 项壳（单个 404 不阻塞，请求带 no-cache）', async () => {
  const seen = [];
  const h = createSwHarness(async (req) => {
    seen.push(req);
    if (req.url.endsWith('/icons/icon-512.png')) return new MockResponse('', { status: 404 });
    return new MockResponse('ok:' + req.url);
  });
  let waitPromise = null;
  h.listeners.get('install')({ waitUntil(p) { waitPromise = p; } });
  await waitPromise;
  assert.equal(h.state.skipped, 1);
  assert.equal(seen.length, 5);
  for (const req of seen) assert.equal(req.cache, 'no-cache');
  const cache = cacheOf(h);
  assert.ok(cache);
  assert.equal(cache.map.size, 4); // 5 项预缓存 - 1 个 404 = 4 项入缓存
  assert.ok(cache.map.has(SCOPE)); // './' → scope 根
  assert.ok(cache.map.has(SCOPE + 'manifest.webmanifest'));
  assert.ok(cache.map.has(SCOPE + 'icons/icon-192.png'));
  assert.ok(cache.map.has(SCOPE + 'icons/apple-touch-icon.png'));
});

test('PWA-B9 activate：删除旧版 daily-toss-shell-*，保留当前与无关缓存，并 clients.claim', async () => {
  const h = createSwHarness(async () => new MockResponse('x'));
  await h.caches.open('daily-toss-shell-v0');
  await h.caches.open('daily-toss-shell-v1');
  await h.caches.open('unrelated-cache');
  let waitPromise = null;
  h.listeners.get('activate')({ waitUntil(p) { waitPromise = p; } });
  await waitPromise;
  const keys = await h.caches.keys();
  assert.deepEqual([...keys].sort(), ['daily-toss-shell-v1', 'unrelated-cache']);
  assert.equal(h.state.claimed, 1);
});

test('PWA-B1 场景1：有网 + 无缓存 → 返回网络响应并写入缓存（导航 key=scope 根，no-cache）', async () => {
  const h = createSwHarness(async () => new MockResponse('fresh'));
  const res = await h.dispatchFetch({ url: SCOPE, method: 'GET', mode: 'navigate' });
  assert.equal(res.body, 'fresh');
  assert.equal(cacheOf(h).map.get(SCOPE).body, 'fresh');
  assert.equal(h.state.fetchCalls.length, 1);
  const called = h.state.fetchCalls[0];
  assert.equal(called.url, SCOPE);
  assert.equal(called.cache, 'no-cache');
  assert.equal(called.credentials, 'same-origin');
});

test('PWA-B2 场景2：有网 + 有缓存 → 返回网络新响应并覆盖缓存（不是旧缓存）', async () => {
  const h = createSwHarness(async () => new MockResponse('net-new'));
  await seedCache(h, SCOPE, 'old-cached');
  const res = await h.dispatchFetch({ url: SCOPE, method: 'GET', mode: 'navigate' });
  assert.equal(res.body, 'net-new');
  assert.equal(cacheOf(h).map.get(SCOPE).body, 'net-new');
});

test('PWA-B3 场景3：断网 + 有缓存 → 返回缓存', async () => {
  const h = createSwHarness(async () => { throw new Error('offline'); });
  await seedCache(h, SCOPE, 'cached-page');
  const res = await h.dispatchFetch({ url: SCOPE, method: 'GET', mode: 'navigate' });
  assert.equal(res.body, 'cached-page');
  assert.equal(h.state.fetchCalls.length, 1); // 尝试过网络
});

test('PWA-B4 场景4：断网 + 无缓存 → Response.error()（status 0）', async () => {
  const h = createSwHarness(async () => { throw new Error('offline'); });
  const res = await h.dispatchFetch({ url: SCOPE, method: 'GET', mode: 'navigate' });
  assert.equal(res.status, 0);
  assert.equal(res.ok, false);
});

test('PWA-B5 场景5：网络挂起 > 2500ms + 有缓存 → 2500ms 先回缓存；网络完成后更新缓存', async () => {
  let resolveNet = null;
  const netPromise = new Promise((resolve) => { resolveNet = resolve; });
  const h = createSwHarness(() => netPromise);
  await seedCache(h, SCOPE, 'cached-page');
  const p = h.dispatchFetch({ url: SCOPE, method: 'GET', mode: 'navigate' });
  let settled = false;
  p.then(() => { settled = true; });
  await flush();
  assert.equal(settled, false); // 未到 2500ms，等网络
  await h.advance(2499);
  assert.equal(settled, false);
  await h.advance(1); // 到 2500ms：超时先回缓存
  const res = await p;
  assert.equal(settled, true);
  assert.equal(res.body, 'cached-page');
  resolveNet(new MockResponse('late-fresh'));
  await flush();
  assert.equal(cacheOf(h).map.get(SCOPE).body, 'late-fresh'); // 网络回来后照常写缓存
});

test('PWA-B6 场景6/7：非 GET 与跨域请求放行（不调用 respondWith、不触碰缓存）', async () => {
  const h = createSwHarness(async () => new MockResponse('x'));
  assert.equal(h.dispatchFetch({ url: SCOPE, method: 'POST', mode: 'cors' }), null);
  assert.equal(h.dispatchFetch({ url: 'https://example.com/lib.js', method: 'GET', mode: 'cors' }), null);
  assert.equal(h.state.fetchCalls.length, 0);
  assert.equal(h.stores.size, 0);
});

test('PWA-B8 场景8：导航 /?debug=1 与 ./index.html 均归一化为 scope 根缓存槽', async () => {
  const h = createSwHarness(async () => new MockResponse('net-index'));
  const res = await h.dispatchFetch({ url: SCOPE + '?debug=1', method: 'GET', mode: 'navigate' });
  assert.equal(res.body, 'net-index');
  const called = h.state.fetchCalls[0];
  assert.equal(called.url, SCOPE); // 网络请求也指向 scope 根（不带 query）
  assert.equal(called.cache, 'no-cache');
  assert.equal(called.credentials, 'same-origin');
  assert.ok(cacheOf(h).map.has(SCOPE));
  assert.equal(cacheOf(h).map.has(SCOPE + '?debug=1'), false);

  // 同一缓存槽复用：./index.html 断网时也命中 scope 根缓存
  const h2 = createSwHarness(async () => { throw new Error('offline'); });
  await seedCache(h2, SCOPE, 'cached-index');
  const res2 = await h2.dispatchFetch({ url: SCOPE + 'index.html', method: 'GET', mode: 'navigate' });
  assert.equal(res2.body, 'cached-index');
});

test('PWA-B10 非导航资源：按自身 URL 缓存；非 2xx 且有缓存时回退旧缓存', async () => {
  const manifestUrl = SCOPE + 'manifest.webmanifest';
  const h = createSwHarness(async () => new MockResponse('m1'));
  const res1 = await h.dispatchFetch({ url: manifestUrl, method: 'GET', mode: 'cors' });
  assert.equal(res1.body, 'm1');
  assert.equal(cacheOf(h).map.get(manifestUrl).body, 'm1');
  const called = h.state.fetchCalls[0];
  assert.equal(called.url, manifestUrl);
  assert.equal(called.cache, 'no-cache');

  // 非 2xx（500）且有缓存 → 回退旧缓存、不覆盖
  const h2 = createSwHarness(async () => new MockResponse('', { status: 500 }));
  await seedCache(h2, manifestUrl, 'old-manifest');
  const res2 = await h2.dispatchFetch({ url: manifestUrl, method: 'GET', mode: 'cors' });
  assert.equal(res2.body, 'old-manifest');
  assert.equal(cacheOf(h2).map.get(manifestUrl).body, 'old-manifest');
});
