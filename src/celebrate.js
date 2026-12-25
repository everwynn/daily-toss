// 满分纸屑礼花（v0.4.7，v0.4.8 加大尺寸/数量/覆盖范围与时长）：仅每日五轮全中靶心时在结算页喷撒一次纸屑
// 独立 #fx canvas（不占舞台、不写存储、无音效、不循环）；prefers-reduced-motion / 无 rAF / 无 canvas 直接跳过
import { CONFIG } from './config.js';

const PARTICLE_COUNT = 84;
const FADE_START = 1.08; // 每片自起撒起 1.08s 后线性淡出
const FADE_END = 1.75; // 单片淡出到 0；总时长 = FADE_END + MAX_DELAY（最晚起撒的一片）
const MAX_DELAY = 0.12; // 起撒错峰（s）
const MAX_DUR = FADE_END + MAX_DELAY; // 单次总时长上限（s），一次结束不循环
const WALL_LIMIT = 4200; // 墙钟兜底（ms）：后台标签页/严重掉帧时确保结束
const DPR_CAP = 2;

let timer = 0;
let raf = 0;
let parts = [];
let elapsed = 0;
let lastT = 0;
let startWall = 0;

function prefersReducedMotion() {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

// 纸屑颜色取舞台同源色板权重：外环 30% / 中环 25% / 靶心环 21% / 朱红球 19% / 墨 5%
function pickColor() {
  const C = CONFIG.COLORS;
  const r = Math.random();
  if (r < 0.3) return C.ringOuter;
  if (r < 0.55) return C.ringMid;
  if (r < 0.76) return C.ringBull;
  if (r < 0.95) return C.ball;
  return C.ink;
}

function ensureCanvas() {
  const c = document.getElementById('fx');
  if (!c || typeof c.getContext !== 'function') return null;
  return c;
}

// 背景尺寸按 CSS 尺寸 × min(dpr, 2) 重建并设变换；返回已绑定变换的 2D 上下文
function resizeBacking(canvas) {
  const dpr = Math.min(DPR_CAP, Math.max(1, Number(window.devicePixelRatio) || 1));
  const cssW = Math.max(1, canvas.clientWidth);
  const cssH = Math.max(1, canvas.clientHeight);
  const bw = Math.round(cssW * dpr);
  const bh = Math.round(cssH * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

// 从结算卡 #summaryMain 上缘两侧外 36% 区间起撒：约 1/4 朝卡外扇形喷出、其余朝内越过卡顶，
// 随后受重力 + 空气阻尼 + 轻横向摆动下落，覆盖整屏直至底部
function spawn(canvas) {
  const frame = document.getElementById('frame');
  const card = document.getElementById('summaryMain');
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const fr = frame && typeof frame.getBoundingClientRect === 'function' ? frame.getBoundingClientRect() : null;
  const cr = card && typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect() : null;
  const fw = fr && fr.width > 0 ? fr.width : w;
  const fh = fr && fr.height > 0 ? fr.height : h;
  const cardW = cr && cr.width > 0 ? cr.width : fw * 0.86;
  const cardL = cr && fr ? cr.left - fr.left : (fw - cardW) / 2;
  const topY = cr && fr ? cr.top - fr.top + 6 : fh * 0.18;
  const unit = Math.min(1.15, Math.max(0.78, w / 390));

  const list = [];
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const fromLeft = i % 2 === 0;
    const dir = fromLeft ? 1 : -1;
    const fan = i % 4 === 0 ? -1 : 1; // 每 4 片 1 片朝卡外喷出，其余朝内
    const off = cardW * (0.02 + Math.random() * 0.34);
    const baseX = fromLeft ? cardL + off : cardL + cardW - off;
    const pw = (6.5 + Math.random() * 5) * unit;
    const ph = (3.2 + Math.random() * 3.2) * unit;
    const x = Math.max(pw / 2 + 2, Math.min(w - pw / 2 - 2, baseX + (Math.random() - 0.5) * 20));
    const y = Math.max(ph / 2 + 2, Math.min(h - ph / 2 - 4, topY - Math.random() * 26));
    list.push({
      x,
      y,
      vx: dir * fan * (130 + Math.random() * 240) * unit,
      vy: -(230 + Math.random() * 220) * unit,
      g: (720 + Math.random() * 200) * unit,
      drag: 0.66 + Math.random() * 0.14, // 每秒保留速度比（空气阻尼）
      w: pw,
      h: ph,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 14,
      sway: (10 + Math.random() * 14) * unit,
      phase: Math.random() * Math.PI * 2,
      color: pickColor(),
      delay: Math.random() * MAX_DELAY,
    });
  }
  return list;
}

function frame(now) {
  raf = 0;
  if (!startWall) startWall = now;
  const dtRaw = lastT ? (now - lastT) / 1000 : 0;
  const dt = Math.min(0.05, Math.max(0, dtRaw)); // 后台回来/掉帧不算大步长
  lastT = now;
  elapsed += dt;

  const canvas = ensureCanvas();
  const ctx = canvas ? canvas.getContext('2d') : null;
  if (!canvas || !ctx) {
    stopCelebrate();
    return;
  }
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h);

  let alive = false;
  for (const p of parts) {
    const local = elapsed - p.delay;
    if (local <= 0) {
      alive = true;
      continue;
    }
    // 纸片运动：重力 + 每秒阻尼 + 横向摆动 + 自转；纵向缩放模拟绕水平轴翻转
    const damp = Math.pow(p.drag, dt);
    p.vx *= damp;
    p.vy = p.vy * damp + p.g * dt;
    p.x += (p.vx + Math.sin(local * 6.5 + p.phase) * p.sway) * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
    if (p.y > h + 16 || p.x < -24 || p.x > w + 24) continue;
    let alpha = 1;
    if (local >= FADE_START) alpha = Math.max(0, 1 - (local - FADE_START) / (FADE_END - FADE_START));
    if (alpha <= 0) continue;
    alive = true;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(p.rot * 1.6 + p.phase)));
    ctx.fillStyle = p.color;
    ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    ctx.restore();
  }

  if (!alive || elapsed >= MAX_DUR || now - startWall >= WALL_LIMIT) {
    stopCelebrate();
    return;
  }
  raf = requestAnimationFrame(frame);
}

function run() {
  timer = 0;
  if (prefersReducedMotion()) return;
  const canvas = ensureCanvas();
  if (!canvas) return;
  const ctx = resizeBacking(canvas);
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  parts = spawn(canvas);
  elapsed = 0;
  lastT = 0;
  startWall = 0;
  raf = requestAnimationFrame(frame);
}

// 取消待放与正在播放的纸屑并清空画布（切屏/跨日/重置时调用）
export function stopCelebrate() {
  if (timer) {
    clearTimeout(timer);
    timer = 0;
  }
  if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
  raf = 0;
  parts = [];
  elapsed = 0;
  lastT = 0;
  startWall = 0;
  const canvas = ensureCanvas();
  if (canvas) {
    try {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    } catch {
      /* 忽略清屏异常 */
    }
  }
}

// 预约一次纸屑礼花：延迟默认 620ms，与结算盖章/滚数结束同步；重复调用会取消前一次
export function celebratePerfect(delayMs = 620) {
  stopCelebrate();
  if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') return;
  if (!ensureCanvas()) return;
  const wait = Math.max(0, Math.round(Number(delayMs) || 0));
  if (wait <= 0) {
    run();
    return;
  }
  timer = setTimeout(run, wait);
}
