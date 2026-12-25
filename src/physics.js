// 抛射运动学与纵深伪透视投影（纯函数）
// 坐标：z = 纵深（向远方，W 单位）、y = 向上（地面 y=0，W 单位）、横向 x 由移动靶提供；固定 45° 仰角
import { CONFIG } from './config.js';
import { clamp } from './prng.js';

const THETA = CONFIG.LAYOUT.fixedElevationRad;

export function vmax() {
  return Math.sqrt(CONFIG.PHYSICS.G * CONFIG.PHYSICS.MAX_TRAVEL);
}

// 水平位移绝对值 → 力度 0..1（左右皆可；垂直分量不参与）
export function resolvePower(dxPx, dragMaxPx) {
  if (!(dragMaxPx > 0) || !Number.isFinite(dxPx)) return 0;
  return clamp(Math.abs(dxPx) / dragMaxPx, 0, 1);
}

// 固定仰角初速度：无横向初速度
export function launchVelocity(power01) {
  const p = clamp(Number(power01) || 0, 0, 1);
  const v0 = p * vmax();
  return { vy: v0 * Math.sin(THETA), vz: v0 * Math.cos(THETA) };
}

// 沿纵深运动：z(t) = vz*t + 0.5*windAccel*t²（windAccel：+ 顺风 / - 逆风）
export function zAt(t, { vz, windAccel = 0 }) {
  return vz * t + 0.5 * windAccel * t * t;
}

export function yAt(t, { vy, g = CONFIG.PHYSICS.G }) {
  return vy * t - 0.5 * g * t * t;
}

// 到达靶面（z = dist）的解析交点；提前落地 → reaches:false
export function flightToTarget({ power01, windAccel = 0, G = CONFIG.PHYSICS.G, dist }) {
  const { vy, vz } = launchVelocity(power01);
  const tGround = vy > 0 ? (2 * vy) / G : 0;

  let tHit = Infinity;
  const disc = vz * vz + 2 * windAccel * dist;
  if (disc >= 0) {
    if (Math.abs(windAccel) < 1e-12) {
      tHit = vz > 0 ? dist / vz : Infinity;
    } else {
      const sq = Math.sqrt(disc);
      const t1 = (-vz + sq) / windAccel;
      const t2 = (-vz - sq) / windAccel;
      const cands = [t1, t2].filter((t) => Number.isFinite(t) && t > 0);
      tHit = cands.length ? Math.min(...cands) : Infinity;
    }
  }

  if (!(tHit > 0) || !Number.isFinite(tHit)) {
    return { tHit: Infinity, yHit: -Infinity, tGround, reaches: false };
  }
  const yHit = yAt(tHit, { vy, G });
  const reaches = tHit <= tGround + 1e-12 && yHit >= -1e-12;
  return { tHit, yHit, tGround, reaches };
}

// 风造成的最大落点偏移（保守上界：垂直最大滞空时间）
export function windMaxOffset(accel, G = CONFIG.PHYSICS.G, vmaxValue = vmax()) {
  const tMax = (2 * vmaxValue) / G;
  return 0.5 * Math.abs(accel) * tMax * tMax;
}

// 有符号风加速度（wind = { dir, accel } | null）
export function windAccelOf(wind) {
  return wind ? wind.dir * wind.accel : 0;
}

// 移动靶位置（t 为当前轮相对时间，秒；固定靶 motion=null → 0）
export function targetOffsetAt(motion, t) {
  if (!motion) return 0;
  return motion.amp * Math.sin((2 * Math.PI * t) / motion.period + motion.phase);
}

export function targetOffsetAtImpact(motion, phaseReleaseSec, tHit) {
  return targetOffsetAt(motion, phaseReleaseSec + tHit);
}

// 移动靶最大横向速度（W/s）
export function maxLateralSpeed(motion) {
  if (!motion) return 0;
  return (motion.amp * 2 * Math.PI) / motion.period;
}

// 每个过中窗口的持续时间（秒）：|offset| <= bull 的连续时长；固定靶视为无限
export function centerWindowSec(motion, bull) {
  if (!motion) return Infinity;
  if (!(motion.amp > 0)) return Infinity;
  if (bull >= motion.amp) return motion.period;
  return (Math.asin(bull / motion.amp) * motion.period) / Math.PI;
}

// 从时刻 t 起，到移动靶下一次经过中心（offset=0）所需时间（秒）
export function timeToNextCenter(motion, t) {
  if (!motion) return 0;
  const omega = (2 * Math.PI) / motion.period;
  const angle = omega * t + motion.phase;
  const mod = ((angle % Math.PI) + Math.PI) % Math.PI;
  const delta = mod < 1e-12 ? 0 : Math.PI - mod;
  return delta / omega;
}

// 二维径向判定：靶心离地高度 = outer（靶盘底缘立于地面）
export function judgeShot({
  power01,
  windAccel = 0,
  G = CONFIG.PHYSICS.G,
  dist,
  bull,
  inner,
  outer,
  motion = null,
  phaseReleaseSec = 0,
}) {
  const f = flightToTarget({ power01, windAccel, G, dist });
  if (!f.reaches) {
    return {
      reaches: false,
      tHit: f.tHit,
      tGround: f.tGround,
      yHit: f.yHit,
      xErr: NaN,
      yErr: NaN,
      d: Infinity,
      tier: 'miss',
      tEnd: f.tGround,
    };
  }
  const xErr = targetOffsetAtImpact(motion, phaseReleaseSec, f.tHit);
  const yErr = f.yHit - outer;
  const d = Math.hypot(xErr, yErr);
  const tier = d <= bull ? 'perfect' : d <= inner ? 'good' : d <= outer ? 'near' : 'miss';
  return {
    reaches: true,
    tHit: f.tHit,
    tGround: f.tGround,
    yHit: f.yHit,
    xErr,
    yErr,
    d,
    tier,
    tEnd: f.tHit,
  };
}

// 命中靶心所需力度（固定 45°，含顺/逆风解析解）；无解返回 null
// 设 vy=vz=s：z(t)=s*t+0.5*a*t²=dist，y(t)=s*t-0.5*G*t²=outer
// ⇒ t*=sqrt(2*(dist-outer)/(G+a))，s*=dist/t* - 0.5*a*t*
export function solveBullPower(round) {
  const dist = round && round.dist;
  const outer = round && round.outer;
  if (!(dist > outer)) return null;
  const a = windAccelOf(round.wind);
  const denom = CONFIG.PHYSICS.G + a;
  if (!(denom > 0)) return null;
  const t = Math.sqrt((2 * (dist - outer)) / denom);
  if (!(t > 0)) return null;
  const s = dist / t - 0.5 * a * t;
  const power = (s * Math.SQRT2) / vmax();
  if (!Number.isFinite(power) || power < 0 || power > 1) return null;
  return power;
}

// ---------- 透视投影（渲染用纯函数，与判定同一 W 尺度，保证 AC-04） ----------
export function groundYAt(z, H) {
  const V = CONFIG.VIEW;
  const zz = Math.max(0, z);
  return H * (V.horizonY + (V.groundBaseY - V.horizonY) * Math.max(0, 1 - zz / V.depthSpan));
}

export function targetCenterScreen({ W, H, dist, outer, motionOffset = 0 }) {
  return {
    x: W / 2 + motionOffset * W,
    y: groundYAt(dist, H) - outer * W,
  };
}

// 落点标记屏幕位置：上靶（follow=true）贴在靶面随靶盘移动；
// 未上靶（follow=false）固定在到达靶面瞬间的屏幕落点（球沿中轴 x=0.5W，不随靶盘滑动）
export function markScreenAt({
  W,
  H,
  dist,
  outer,
  xErr,
  yErr,
  motionOffset = 0,
  follow = true,
}) {
  const anchorOffset = follow ? motionOffset : xErr;
  const anchor = targetCenterScreen({ W, H, dist, outer, motionOffset: anchorOffset });
  return {
    x: anchor.x - xErr * W,
    y: anchor.y - yErr * W,
    anchorX: anchor.x,
    anchorY: anchor.y,
  };
}

export function ballScreenAt({ W, H, t, vy, vz, windAccel = 0, G = CONFIG.PHYSICS.G, ballR }) {
  const z = zAt(t, { vz, windAccel });
  const y = yAt(t, { vy, G });
  const baseR = ballR == null ? Math.max(8, W * 0.03) : ballR;
  const k = clamp(z / CONFIG.VIEW.depthSpan, 0, 1);
  return {
    x: W / 2,
    y: groundYAt(z, H) - y * W,
    r: baseR * (1 - CONFIG.VIEW.ballShrink * k),
    z,
  };
}
