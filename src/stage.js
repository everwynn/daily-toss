// Canvas 2D 纵深舞台：俯视纵深伪透视背景、远处竖立靶/移动导轨、顺逆风标、
// 前景弹弓横拉形变、解析飞行轨迹、靶面落点标记（符号+偏差文字）、粒子上限 40、按需 rAF
import { CONFIG } from './config.js';
import {
  launchVelocity,
  windAccelOf,
  targetOffsetAt,
  judgeShot,
  groundYAt,
  targetCenterScreen,
  markScreenAt,
  ballScreenAt,
  zAt,
} from './physics.js';
import { biasLabelOf } from './scoring.js';
import { clamp, fnv1a, mulberry32 } from './prng.js';

const C = CONFIG.COLORS;
const SYM = CONFIG.SYMBOLS;
const V = CONFIG.VIEW;
const TAU = Math.PI * 2;
const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
const MAX_FX = 40;
const GRAIN_TILE = 128; // 纸纹 sprite 边长（px，设备像素）
const GRAIN_SEED = 'daily-toss-paper-v1';

function ellipse(ctx, cx, cy, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU);
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

export function createStage(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let W = 0;
  let H = 0;
  let dpr = 1;
  let anchorX = 0; // 弹弓/球前景锚点 x（W 比例 0.50）
  let anchorY = 0; // 地面 z=0 线 y = groundYAt(0,H) = 0.88H（球静止与落地锚点）
  let forkY = 0; // 弹弓叉口 y = launchY*H
  let forkHalf = 0;
  let ballR = 12;

  let roundState = null; // { index, dist, bull, inner, outer, wind, motion, roundStartMs }
  let marks = []; // 本轮落点 [{ xErr, yErr, tier }]
  let aim = null; // { active, dx, power }
  let flight = null; // 解析飞行状态
  let fx = []; // 动效池（上限 MAX_FX）
  let trail = []; // 飞行拖尾
  let rafId = 0;
  let active = false;
  let lastDrawMs = 0;
  let backdrop = null; // 静态背景离屏缓存（resize 时重建）
  let grainCanvas = null; // 程序化纸纹 sprite（生成一次）

  const nowMs = () => performance.now();
  const nowSec = () => nowMs() / 1000;

  // ---------- 对外：尺寸 ----------
  function resize() {
    const cw = Math.max(1, canvas.clientWidth || 320);
    const ch = Math.max(1, canvas.clientHeight || 480);
    dpr = Math.min(window.devicePixelRatio || 1, 2); // DPR 上限 2（P-1）
    W = cw;
    H = ch;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    anchorX = W * CONFIG.LAYOUT.launchX;
    anchorY = groundYAt(0, H);
    forkY = H * CONFIG.LAYOUT.launchY;
    forkHalf = Math.max(8, W * 0.042);
    ballR = Math.max(8, W * 0.03);
    buildBackdrop();
    draw();
  }

  // ---------- 当前轮时间（动画与判定共用时间源） ----------
  function roundTimeSec() {
    if (!roundState) return 0;
    return Math.max(0, (nowMs() - roundState.roundStartMs) / 1000);
  }

  function currentMotionOffset(tSec) {
    return roundState && roundState.motion ? targetOffsetAt(roundState.motion, tSec) : 0;
  }

  function targetTimeSec() {
    if (flight && !flight.settled) {
      const elapsed = clamp((nowMs() - flight.startMs) / 1000, 0, flight.tEnd);
      return flight.phase0 + elapsed;
    }
    return roundTimeSec();
  }

  // ---------- 绘制：背景（天空 / 三层远山 / 透视地面 / 纸纹 / 暗角） ----------
  // 静态背景整层离屏缓存：resize 时重建一次，之后每帧只 drawImage（按需 rAF 停帧也不重绘背景）
  function buildGrain() {
    if (grainCanvas) return grainCanvas;
    const s = GRAIN_TILE;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const gx = c.getContext('2d');
    const rnd = mulberry32(fnv1a(GRAIN_SEED));
    gx.fillStyle = C.grainDot;
    for (let i = 0; i < 900; i++) gx.fillRect(rnd() * s, rnd() * s, 1, 1);
    gx.fillStyle = C.grainLight;
    for (let i = 0; i < 420; i++) gx.fillRect(rnd() * s, rnd() * s, 1, 1);
    gx.strokeStyle = C.grainFiber;
    gx.lineWidth = 0.7;
    gx.lineCap = 'round';
    for (let i = 0; i < 26; i++) {
      const x = 4 + rnd() * (s - 8);
      const y = 4 + rnd() * (s - 8);
      const a = rnd() * TAU;
      const len = 2 + rnd() * 5;
      gx.beginPath();
      gx.moveTo(x, y);
      gx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      gx.stroke();
    }
    grainCanvas = c;
    return c;
  }

  // 横线设备像素对齐（奇数设备像素宽时补半像素，避免抗锯齿发虚）
  function crispY(yCss, lwBase) {
    const dev = Math.max(1, Math.round(lwBase * dpr));
    const y = Math.round(yCss * dpr) + (dev % 2 === 1 ? 0.5 : 0);
    return { y: y / dpr, lw: dev / dpr };
  }

  function paintBackdrop(g) {
    const horizonPx = H * V.horizonY;

    // 天空：暖杏 → 米白 → 淡冷灰蓝（补齐「清晨暖橙 → 淡蓝」）
    const sky = g.createLinearGradient(0, 0, 0, horizonPx);
    sky.addColorStop(0, C.skyTop);
    sky.addColorStop(0.5, C.skyMid);
    sky.addColorStop(1, C.skyCold);
    g.fillStyle = sky;
    g.fillRect(0, 0, W, horizonPx + 1);

    // 三层远山（越远越冷越浅）：每段 [控制点x, 控制点高, 终点x, 终点高]（W / H 比例）
    const ridge = (color, peaks) => {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(0, horizonPx);
      for (const [cx, ch, ex, eh] of peaks) {
        g.quadraticCurveTo(cx * W, horizonPx - ch * H, ex * W, horizonPx - eh * H);
      }
      g.lineTo(W, horizonPx);
      g.closePath();
      g.fill();
    };
    ridge(C.hillFar, [
      [0.16, 0.095, 0.36, 0.012],
      [0.56, 0.12, 0.78, 0.02],
      [0.92, 0.075, 1.0, 0.028],
    ]);
    ridge(C.hillMid, [
      [0.1, 0.058, 0.28, 0.008],
      [0.46, 0.082, 0.68, 0.006],
      [0.86, 0.052, 1.0, 0.01],
    ]);
    ridge(C.hillNear, [
      [0.06, 0.034, 0.22, 0.004],
      [0.4, 0.05, 0.58, 0.004],
      [0.8, 0.038, 1.0, 0.006],
    ]);

    // 透视地面：地平线向底部渐变
    const ground = g.createLinearGradient(0, horizonPx, 0, H);
    ground.addColorStop(0, C.groundFar);
    ground.addColorStop(0.5, C.ground);
    ground.addColorStop(1, C.ground);
    g.fillStyle = ground;
    g.fillRect(0, horizonPx, W, H - horizonPx);

    // 透视地面引导线（汇聚到灭点 0.5W, horizonPx）：纵线远淡近浓，横线近粗远细
    g.save();
    g.beginPath();
    g.rect(0, horizonPx, W, H - horizonPx);
    g.clip();

    const vGrad = g.createLinearGradient(0, horizonPx, 0, H);
    vGrad.addColorStop(0, C.groundLineFar);
    vGrad.addColorStop(0.5, C.groundLineMid);
    vGrad.addColorStop(1, C.groundLine);
    g.strokeStyle = vGrad;
    g.lineWidth = 1.2;
    for (let k = -4; k <= 4; k++) {
      if (k === 0) continue;
      const bx = W / 2 + k * W * 0.2;
      g.beginPath();
      g.moveTo(W / 2, horizonPx);
      g.lineTo(bx, H);
      g.stroke();
    }
    // 纵深横线（z = 0.2/0.4/0.6/0.8，见 CONFIG.VIEW.gridZ）
    g.strokeStyle = C.groundLine;
    for (const z of V.gridZ) {
      const near = 1 - z; // 越近（z 越小）越粗越浓
      const s = crispY(groundYAt(z, H), 0.6 + 0.55 * near);
      g.globalAlpha = Math.min(1, 0.68 + 0.42 * near);
      g.lineWidth = s.lw;
      g.beginPath();
      g.moveTo(0, s.y);
      g.lineTo(W, s.y);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.restore();

    // 地平线
    g.strokeStyle = C.horizon;
    const hl = crispY(horizonPx, 1.25);
    g.lineWidth = hl.lw;
    g.beginPath();
    g.moveTo(0, hl.y);
    g.lineTo(W, hl.y);
    g.stroke();

    // 纸感纹理（确定性 PRNG，低 alpha 平铺）
    const pat = g.createPattern(buildGrain(), 'repeat');
    if (pat) {
      if (typeof pat.setTransform === 'function' && typeof DOMMatrix === 'function') {
        try {
          pat.setTransform(new DOMMatrix([1 / dpr, 0, 0, 1 / dpr, 0, 0]));
        } catch (_) {
          /* 旧浏览器忽略缩放：纹理略粗，不影响可读性 */
        }
      }
      g.fillStyle = pat;
      g.fillRect(0, 0, W, H);
    }

    // 极淡暗角（内半径取长边 0.42，竖屏顶部/底部中心不被压暗，只压四角）
    const vg = g.createRadialGradient(
      W / 2,
      H * 0.5,
      Math.max(W, H) * 0.42,
      W / 2,
      H * 0.5,
      Math.hypot(W, H) * 0.62
    );
    vg.addColorStop(0, C.vignetteIn);
    vg.addColorStop(1, C.vignetteOut);
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);
  }

  function buildBackdrop() {
    if (!W || !H) return;
    const bw = Math.max(1, Math.round(W * dpr));
    const bh = Math.max(1, Math.round(H * dpr));
    if (!backdrop) backdrop = document.createElement('canvas');
    if (backdrop.width !== bw) backdrop.width = bw;
    if (backdrop.height !== bh) backdrop.height = bh;
    const bctx = backdrop.getContext('2d', { alpha: false });
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintBackdrop(bctx);
  }

  function drawBackground() {
    if (!backdrop) buildBackdrop();
    if (backdrop) ctx.drawImage(backdrop, 0, 0, W, H);
  }

  // ---------- 绘制：远处立靶 ----------
  function drawTarget(tSec) {
    if (!roundState) return;
    const motionOffset = currentMotionOffset(tSec);
    const tc = targetCenterScreen({ W, H, dist: roundState.dist, outer: roundState.outer, motionOffset });
    const rOuter = roundState.outer * W;
    const rInner = roundState.inner * W;
    const rBull = roundState.bull * W;
    const groundY = groundYAt(roundState.dist, H);

    // 移动靶水平导轨（在靶盘后方）
    if (roundState.motion) {
      const ampPx = roundState.motion.amp * W;
      const x1 = Math.max(8, W / 2 - ampPx - rOuter * 0.55);
      const x2 = Math.min(W - 8, W / 2 + ampPx + rOuter * 0.55);
      ctx.save();
      ctx.strokeStyle = C.rail;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, tc.y);
      ctx.lineTo(x2, tc.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x1, tc.y - 4);
      ctx.lineTo(x1, tc.y + 4);
      ctx.moveTo(x2, tc.y - 4);
      ctx.lineTo(x2, tc.y + 4);
      ctx.stroke();
      ctx.restore();
    }

    // 地面接触阴影 + 底座横木
    ctx.save();
    ctx.fillStyle = C.shadow;
    ellipse(ctx, tc.x, groundY + 1, rOuter * 0.85, Math.max(1.5, rOuter * 0.16));
    ctx.fill();
    ctx.strokeStyle = C.woodDark;
    ctx.lineWidth = Math.max(2.5, W * 0.008);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tc.x - rOuter * 0.55, groundY + 2);
    ctx.lineTo(tc.x + rOuter * 0.55, groundY + 2);
    ctx.stroke();
    ctx.restore();

    // 同心环：外环虚线 / 内环点线 / 靶心实线 + 中心点（颜色 + 纹理双编码）
    ctx.save();
    ctx.beginPath();
    ctx.arc(tc.x, tc.y, rOuter, 0, TAU);
    ctx.fillStyle = C.ringOuter;
    ctx.fill();
    ctx.setLineDash([Math.max(5, W * 0.016), Math.max(3, W * 0.01)]);
    ctx.strokeStyle = C.ringOutline;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(tc.x, tc.y, rInner, 0, TAU);
    ctx.fillStyle = C.ringMid;
    ctx.fill();
    ctx.setLineDash([Math.max(2, W * 0.006), Math.max(3, W * 0.009)]);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(tc.x, tc.y, rBull, 0, TAU);
    ctx.fillStyle = C.ringBull;
    ctx.fill();
    ctx.setLineDash([]);
    ctx.strokeStyle = C.bullOutline;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(tc.x, tc.y, Math.max(1.4, rBull * 0.16), 0, TAU);
    ctx.fillStyle = C.paper;
    ctx.fill();
    ctx.restore();
  }

  // ---------- 绘制：顺/逆风标（R3 起） ----------
  function drawWind() {
    const wind = roundState && roundState.wind;
    if (!wind) return;
    const x = W / 2;
    const horizonPx = H * V.horizonY;
    const y = Math.max(H * 0.19, horizonPx - H * 0.115);
    const scale = Math.max(0.85, Math.min(1.2, W / 400));
    const baseLen = wind.level === '轻' ? 22 : wind.level === '中' ? 30 : 38;
    const len = baseLen * scale;
    const dir = wind.dir; // +1 顺风（推向远方/画面上方），-1 逆风（推回玩家/画面下方）
    const tailY = y + (dir > 0 ? len / 2 : -len / 2);
    const tipY = y + (dir > 0 ? -len / 2 - 6 : len / 2 + 6);

    ctx.save();
    ctx.strokeStyle = C.windInk;
    ctx.fillStyle = C.windInk;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, tailY);
    ctx.lineTo(x, tipY);
    ctx.stroke();
    // 箭头（指向远方 / 指向玩家）
    const wingY = tipY + (dir > 0 ? 8 : -8);
    ctx.beginPath();
    ctx.moveTo(x - 5, wingY);
    ctx.lineTo(x, tipY);
    ctx.lineTo(x + 5, wingY);
    ctx.stroke();
    // 风纹细线
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x - 9, y - 2);
    ctx.lineTo(x - 13, y - 2);
    ctx.moveTo(x + 9, y - 2);
    ctx.lineTo(x + 13, y - 2);
    ctx.stroke();

    // 档位文字
    ctx.fillStyle = C.ink;
    ctx.globalAlpha = 0.78;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.max(11, W * 0.03)}px ${FONT}`;
    ctx.fillText(`${dir > 0 ? '顺风' : '逆风'} · ${wind.level}`, x, y + len / 2 + 17);
    ctx.restore();
  }

  // ---------- 绘制：靶面落点标记（AC-22） ----------
  function drawMarks(tSec) {
    if (!roundState || !marks.length) return;
    const motionOffset = currentMotionOffset(tSec);
    const rOuter = roundState.outer * W;
    const fs = Math.max(11, Math.min(13, W * 0.03));
    const dotR = Math.max(3, W * 0.0095);
    const placed = [];

    for (const m of marks) {
      if (!Number.isFinite(m.xErr) || !Number.isFinite(m.yErr)) continue;
      // 上靶（near/good/perfect）贴在靶面随靶盘移动；未上靶（miss）固定在到达靶面瞬间的屏幕落点
      const pos = markScreenAt({
        W,
        H,
        dist: roundState.dist,
        outer: roundState.outer,
        xErr: m.xErr,
        yErr: m.yErr,
        motionOffset,
        follow: m.tier !== 'miss',
      });
      const mx = clamp(pos.x, 6, W - 6);
      const my = clamp(pos.y, 8, H - 8);
      const text = `${SYM[m.tier] || SYM.miss} ${biasLabelOf(m.xErr, m.yErr)}`;
      ctx.save();
      ctx.font = `600 ${fs}px ${FONT}`;
      const tw = ctx.measureText(text).width;
      const bw = tw + 14;
      const bh = fs + 10;
      let side = mx < pos.anchorX ? 1 : -1;
      let lx = side > 0 ? pos.anchorX + rOuter + 8 : pos.anchorX - rOuter - 8;
      if (side > 0 && lx + bw > W - 4) {
        side = -1;
        lx = pos.anchorX - rOuter - 8;
      }
      if (side < 0 && lx - bw < 4) {
        side = 1;
        lx = pos.anchorX + rOuter + 8;
      }
      const boxX = side > 0 ? clamp(lx, 4, W - bw - 4) : clamp(lx - bw, 4, W - bw - 4);
      let boxY = clamp(my - bh / 2, Math.max(4, H * V.horizonY * 0.55), H - bh - 4);
      // 避让：与已放置标签重叠时向下错开并重扫，直到不再相交
      const overlaps = (x, y, w, h, p) =>
        x < p.x + p.w && x + w > p.x && y < p.y + p.h + 3 && y + h + 3 > p.y;
      for (let iter = 0; iter <= placed.length + 1; iter++) {
        let hit = null;
        for (const p of placed) {
          if (overlaps(boxX, boxY, bw, bh, p)) {
            hit = p;
            break;
          }
        }
        if (!hit) break;
        const nextY = Math.min(H - bh - 4, hit.y + hit.h + 5);
        if (nextY === boxY) break;
        boxY = nextY;
      }
      placed.push({ x: boxX, y: boxY, w: bw, h: bh });

      // 连线（落点 → 标签）
      const edgeX = side > 0 ? boxX : boxX + bw;
      ctx.strokeStyle = C.leader;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(edgeX, boxY + bh / 2);
      ctx.stroke();

      // 标签底
      roundRect(ctx, boxX, boxY, bw, bh, bh / 2);
      ctx.fillStyle = C.labelBg;
      ctx.fill();
      ctx.strokeStyle = C.labelBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      // 偏差文字
      ctx.fillStyle = C.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, boxX + bw / 2, boxY + bh / 2 + 0.5);

      // 落点墨点
      ctx.beginPath();
      ctx.arc(mx, my, dotR, 0, TAU);
      ctx.fillStyle = C.ink;
      ctx.fill();
      ctx.strokeStyle = C.paper;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---------- 绘制：前景弹弓（横拉弦形变）与球 ----------
  function drawSling(ball) {
    const baseY = Math.min(H - 2, anchorY + ballR * 1.9);
    const yokeY = anchorY - (anchorY - forkY) * 0.35;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const frame = (col, width) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(anchorX, baseY);
      ctx.lineTo(anchorX, yokeY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(anchorX, yokeY);
      ctx.quadraticCurveTo(anchorX - forkHalf * 0.55, forkY + 4, anchorX - forkHalf, forkY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(anchorX, yokeY);
      ctx.quadraticCurveTo(anchorX + forkHalf * 0.55, forkY + 4, anchorX + forkHalf, forkY);
      ctx.stroke();
    };
    frame(C.woodDark, Math.max(4.5, W * 0.014));
    frame(C.wood, Math.max(2.6, W * 0.009));

    // 皮筋：随球横向偏移拉伸
    ctx.strokeStyle = C.slingBand;
    ctx.lineWidth = Math.max(2, W * 0.0065);
    ctx.beginPath();
    ctx.moveTo(anchorX - forkHalf, forkY);
    ctx.lineTo(ball.x - ball.r * 0.55, ball.y);
    ctx.moveTo(anchorX + forkHalf, forkY);
    ctx.lineTo(ball.x + ball.r * 0.55, ball.y);
    ctx.stroke();
    ctx.restore();
  }

  function drawBall(ball) {
    ctx.save();
    ellipse(ctx, ball.x, ball.y, ball.r, ball.r);
    ctx.fillStyle = C.ball;
    ctx.fill();
    ctx.strokeStyle = C.ballOutline;
    ctx.lineWidth = 1;
    ctx.stroke();
    ellipse(ctx, ball.x - ball.r * 0.3, ball.y - ball.r * 0.34, ball.r * 0.28, ball.r * 0.28);
    ctx.fillStyle = C.ballSpec;
    ctx.fill();
    ctx.restore();
  }

  function drawTrail() {
    if (!trail.length) return;
    ctx.save();
    ctx.fillStyle = C.ball;
    for (let i = 0; i < trail.length; i++) {
      const p = trail[i];
      const k = (i + 1) / trail.length;
      ellipse(ctx, p.x, p.y, p.r * 0.62 * k, p.r * 0.62 * k);
      ctx.globalAlpha = 0.24 * k;
      ctx.fill();
    }
    ctx.restore();
  }

  // 横拉力度环 + 百分比（力度可视化）
  function drawAim(ball) {
    if (!aim || !aim.active || !(aim.power > 0.01) || flight) return;
    const p = clamp(aim.power, 0, 1);
    const r = ball.r + Math.max(8, W * 0.022);
    ctx.save();
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = C.aimTrack;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, r, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = p >= 0.85 ? C.ringBull : p >= 0.5 ? C.ringMid : C.ringOuter;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, r, -Math.PI / 2, -Math.PI / 2 + p * TAU);
    ctx.stroke();

    const label = `${Math.round(p * 100)}%`;
    const fs = Math.max(12, W * 0.032);
    ctx.font = `700 ${fs}px ${FONT}`;
    const tw = ctx.measureText(label).width;
    const lw = tw + 12;
    const lh = fs + 8;
    let lx = ball.x + r + 6;
    if (lx + lw > W - 4) lx = ball.x - r - 6 - lw;
    lx = Math.max(4, lx);
    const ly = clamp(ball.y - lh / 2, 4, H - lh - 4);
    roundRect(ctx, lx, ly, lw, lh, lh / 2);
    ctx.fillStyle = C.labelBg;
    ctx.fill();
    ctx.strokeStyle = C.labelBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = C.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + lw / 2, ly + lh / 2 + 0.5);
    ctx.restore();
  }

  // ---------- 绘制：落地/命中动效（≤400ms，上限 40） ----------
  function pushFx(item) {
    if (fx.length < MAX_FX) fx.push(item);
  }

  function spawnImpactFx(f, ballEnd) {
    if (reducedMotion) return;
    const t0 = nowSec();
    const j = f.judge;
    if (j.reaches) {
      const color =
        j.tier === 'perfect'
          ? C.ringBull
          : j.tier === 'good'
            ? C.ringMid
            : j.tier === 'near'
              ? C.ringOuter
              : C.fxGray;
      pushFx({ type: 'ring', x: ballEnd.x, y: ballEnd.y, r0: Math.max(6, W * 0.022), color, t0, dur: 0.36 });
      const count = j.tier === 'perfect' ? 5 : j.tier === 'good' ? 3 : j.tier === 'near' ? 2 : 0;
      const colors = [C.ringBull, C.ringMid, C.ringOuter, C.ink];
      for (let i = 0; i < count; i++) {
        const ang = (TAU * i) / count + 0.6;
        const sp = W * (0.025 + 0.012 * (i % 2));
        pushFx({
          type: 'ink',
          x: ballEnd.x,
          y: ballEnd.y,
          vx: Math.cos(ang) * sp,
          vy: Math.sin(ang) * sp - W * 0.012,
          size: Math.max(1.6, W * 0.005),
          color: colors[i % colors.length],
          t0,
          dur: 0.32,
        });
      }
    } else {
      // 提前落地：落点尘波
      const zEnd = zAt(f.tEnd, { vz: f.vz, windAccel: f.windAccel });
      const gy = groundYAt(zEnd, H);
      pushFx({ type: 'dust', x: W / 2, y: gy, r: Math.max(8, W * 0.03), t0, dur: 0.28 });
    }
  }

  function drawFx(tSec) {
    if (!fx.length) return;
    fx = fx.filter((f) => tSec - f.t0 < f.dur);
    for (const f of fx) {
      const p = clamp((tSec - f.t0) / f.dur, 0, 1);
      if (f.type === 'ring') {
        const r = f.r0 + p * f.r0 * 1.15;
        ctx.save();
        ctx.globalAlpha = 0.55 * (1 - p);
        ctx.strokeStyle = f.color;
        ctx.lineWidth = 2.6 * (1 - p * 0.5);
        ctx.beginPath();
        ctx.arc(f.x, f.y, r, 0, TAU);
        ctx.stroke();
        ctx.restore();
      } else if (f.type === 'ink') {
        const x = f.x + f.vx * p;
        const y = f.y + f.vy * p;
        ctx.save();
        ctx.globalAlpha = 1 - p;
        ctx.fillStyle = f.color;
        ctx.beginPath();
        ctx.arc(x, y, f.size * (1 - p * 0.5), 0, TAU);
        ctx.fill();
        ctx.restore();
      } else if (f.type === 'dust') {
        const rx = f.r * (0.5 + p * 1.25);
        ctx.save();
        ctx.globalAlpha = 0.34 * (1 - p);
        ctx.strokeStyle = C.ink;
        ctx.lineWidth = 2;
        ellipse(ctx, f.x, f.y, rx, rx * 0.32);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // ---------- 绘制：总入口 ----------
  function draw() {
    if (!W || !H) return;
    const tSec = targetTimeSec();
    ctx.clearRect(0, 0, W, H);
    drawBackground();
    if (roundState) {
      drawTarget(tSec);
      drawWind();
      drawMarks(tSec);
    }
    drawFx(nowSec());

    if (flight && !flight.settled) {
      const elapsed = clamp((nowMs() - flight.startMs) / 1000, 0, flight.tEnd);
      const bs = ballScreenAt({
        W,
        H,
        t: elapsed,
        vy: flight.vy,
        vz: flight.vz,
        windAccel: flight.windAccel,
        G: CONFIG.PHYSICS.G,
        ballR,
      });
      if (!reducedMotion && elapsed > 0) {
        const last = trail[trail.length - 1];
        if (!last || Math.hypot(bs.x - last.x, bs.y - last.y) > 1.2) {
          trail.push({ x: bs.x, y: bs.y, r: bs.r });
          if (trail.length > 10) trail.shift();
        }
      }
      drawTrail();
      drawSling({ x: anchorX, y: anchorY, r: ballR });
      drawBall(bs);
    } else if (aim && aim.active) {
      const bx = clamp(anchorX + (aim.dx || 0) * 0.45, ballR + 6, W - ballR - 6);
      const b = { x: bx, y: anchorY, r: ballR };
      drawSling(b);
      drawBall(b);
      drawAim(b);
    } else {
      const b = { x: anchorX, y: anchorY, r: ballR };
      drawSling(b);
      drawBall(b);
    }
  }

  // ---------- 飞行结算与按需 rAF ----------
  function resolveFlight(f) {
    if (!f || f.settled) return;
    f.settled = true;
    if (flight === f) flight = null;
    trail = [];
    const ballEnd = ballScreenAt({
      W,
      H,
      t: f.tEnd,
      vy: f.vy,
      vz: f.vz,
      windAccel: f.windAccel,
      G: CONFIG.PHYSICS.G,
      ballR,
    });
    spawnImpactFx(f, ballEnd);
    const cb = f.onSettle;
    f.onSettle = null;
    if (cb) cb(f.judge, { power: f.power });
  }

  function syncFlight() {
    if (!flight) return;
    const elapsed = (nowMs() - flight.startMs) / 1000;
    if (elapsed >= flight.tEnd) resolveFlight(flight);
  }

  function wantsLoop() {
    if (flight) return true;
    if (fx.length > 0) return true;
    if (active && roundState && roundState.motion) return true;
    return false;
  }

  function schedule() {
    if (rafId) return;
    rafId = requestAnimationFrame(frame);
  }

  function stopRaf() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function frame() {
    rafId = 0;
    syncFlight();
    const now = nowMs();
    const busy = !!flight || fx.length > 0;
    // 仅移动靶空闲时约 30fps 低频绘制；飞行/动效期间逐帧
    if (busy || now - lastDrawMs >= 30) {
      draw();
      lastDrawMs = now;
    }
    if (wantsLoop()) schedule();
  }

  // ---------- 对外：轮次 / 瞄准 / 发射 ----------
  function setRound({ index, round }) {
    stopRaf();
    flight = null;
    fx = [];
    trail = [];
    aim = null;
    marks = [];
    roundState = {
      index,
      dist: round.dist,
      bull: round.bull,
      inner: round.inner,
      outer: round.outer,
      wind: round.wind || null,
      motion: round.motion || null,
      roundStartMs: nowMs(),
    };
    draw();
    if (wantsLoop()) schedule();
  }

  function setAim(a) {
    if (!roundState || flight) return;
    aim = { active: true, dx: a.dx || 0, power: a.power || 0 };
    draw();
  }

  function cancelAim() {
    aim = null;
    draw();
  }

  // 发射：解析判定在释放时刻即刻确定（phaseReleaseSec + tHit），动画只是展示
  function launch({ power, phaseReleaseSec, instant = false }, onSettle) {
    if (!roundState || flight) return false;
    const windAccel = windAccelOf(roundState.wind);
    const v = launchVelocity(power);
    const phase0 = phaseReleaseSec == null ? roundTimeSec() : phaseReleaseSec;
    const j = judgeShot({
      power01: power,
      windAccel,
      dist: roundState.dist,
      bull: roundState.bull,
      inner: roundState.inner,
      outer: roundState.outer,
      motion: roundState.motion,
      phaseReleaseSec: phase0,
    });
    const f = {
      power,
      vy: v.vy,
      vz: v.vz,
      windAccel,
      phase0,
      startMs: nowMs(),
      tEnd: Math.max(0, j.tEnd),
      judge: j,
      roundState,
      onSettle,
      settled: false,
    };
    aim = null;
    trail = [];
    flight = f;
    if (instant || !(f.tEnd > 0)) {
      resolveFlight(f);
      draw();
      if (wantsLoop()) schedule();
      return true;
    }
    schedule();
    return true;
  }

  function addMark({ xErr, yErr, tier }) {
    if (!roundState || !Number.isFinite(xErr) || !Number.isFinite(yErr)) return;
    marks.push({ xErr, yErr, tier });
    if (marks.length > 3) marks.shift();
    draw();
  }

  // 可见性恢复/定时补偿：若飞行已超时立即按解析结果结算
  function sync() {
    syncFlight();
    draw();
    if (wantsLoop()) schedule();
    else stopRaf();
  }

  function setActive(v) {
    active = !!v;
    if (active) {
      draw();
      if (wantsLoop()) schedule();
    } else if (!flight && fx.length === 0) {
      stopRaf();
      draw();
    }
  }

  function stop() {
    stopRaf();
    flight = null;
    fx = [];
    trail = [];
    aim = null;
    draw();
  }

  function clearAll() {
    stop();
    roundState = null;
    marks = [];
    draw();
  }

  return {
    resize,
    draw,
    setRound,
    setActive,
    setAim,
    cancelAim,
    launch,
    addMark,
    sync,
    stop,
    clearAll,
    roundTimeSec,
    get width() {
      return W;
    },
    get height() {
      return H;
    },
  };
}
