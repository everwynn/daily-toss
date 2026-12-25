// PWA 注册：仅在安全上下文（https 任意域名 / http localhost）启用；
// file:// 直接打开、http 非本地、不支持 SW 的浏览器一律静默跳过，不影响单文件运行
export function registerPwa() {
  if (!('serviceWorker' in navigator)) return;
  if (!window.isSecureContext || !/^https?:$/.test(location.protocol)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
  });
}
