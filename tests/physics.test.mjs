import test from 'node:test';
import assert from 'node:assert/strict';
import {
  vmax,
  resolvePower,
  launchVelocity,
  zAt,
  yAt,
  flightToTarget,
  windMaxOffset,
  windAccelOf,
  targetOffsetAt,
  targetOffsetAtImpact,
  maxLateralSpeed,
  centerWindowSec,
  timeToNextCenter,
  judgeShot,
  solveBullPower,
  groundYAt,
  targetCenterScreen,
  markScreenAt,
  ballScreenAt,
} from '../src/physics.js';
import { CONFIG } from '../src/config.js';

const EPS = 1e-9;
const G = CONFIG.PHYSICS.G;

test('vmax：sqrt(G * MAX_TRAVEL) ≈ 1.876', () => {
  assert.ok(Math.abs(vmax() - Math.sqrt(G * CONFIG.PHYSICS.MAX_TRAVEL)) < EPS);
  assert.ok(Math.abs(vmax() - 1.876166) < 1e-4);
});

test('resolvePower：只取水平位移绝对值，线性映射并 clamp 到 1', () => {
  assert.equal(resolvePower(0, 200), 0);
  assert.equal(resolvePower(100, 200), 0.5);
  assert.equal(resolvePower(-100, 200), 0.5);
  assert.equal(resolvePower(500, 200), 1);
  assert.equal(resolvePower(-500, 200), 1);
  assert.equal(resolvePower(10, 0), 0);
  assert.equal(resolvePower(NaN, 200), 0);
  assert.equal(resolvePower(Infinity, 200), 0);
  assert.equal(resolvePower('abc', 200), 0);
});

test('launchVelocity：固定 45° 仰角，无横向速度，满力度射程 = MAX_TRAVEL', () => {
  const v = launchVelocity(1);
  assert.ok(v.vy > 0 && v.vz > 0);
  assert.ok(Math.abs(v.vy - v.vz) < 1e-9);
  assert.ok(Math.abs(v.vy - vmax() * Math.SQRT1_2) < 1e-9);
  const flat = flightToTarget({ power01: 1, dist: CONFIG.PHYSICS.MAX_TRAVEL });
  assert.ok(flat.reaches);
  assert.ok(Math.abs(flat.yHit) < 1e-9);
  assert.ok(Math.abs(flat.tHit - flat.tGround) < 1e-9);
  const f = flightToTarget({ power01: 1, dist: 100 });
  assert.ok(!f.reaches);
});

test('zAt / yAt：抛物线与风加速度沿纵深', () => {
  const v = launchVelocity(0.8);
  assert.ok(Math.abs(zAt(0.3, { vz: v.vz, windAccel: 0.05 }) - (v.vz * 0.3 + 0.5 * 0.05 * 0.09)) < EPS);
  assert.ok(Math.abs(yAt(0.3, { vy: v.vy, g: G }) - (v.vy * 0.3 - 0.5 * G * 0.09)) < EPS);
});

test('flightToTarget：析取较小正根；顺风更早到、逆风更晚到，yHit 更高/更低', () => {
  const dist = 0.6;
  const base = flightToTarget({ power01: 0.8, dist });
  const tail = flightToTarget({ power01: 0.8, dist, windAccel: 0.04 });
  const head = flightToTarget({ power01: 0.8, dist, windAccel: -0.04 });
  assert.ok(base.reaches && tail.reaches && head.reaches);
  assert.ok(tail.tHit < base.tHit && base.tHit < head.tHit);
  // 同 t 时 z 被风吹得更远 → 到靶面时 y 更高；逆风更低
  assert.ok(tail.yHit > base.yHit && base.yHit > head.yHit);
  // 风致偏移 ≤ 0.5*|a|*tHit²（以基准 tHit 为参照）
  assert.ok(Math.abs((tail.tHit - base.tHit)) > 0);
});

test('flightToTarget：力度不足提前落地 reaches=false', () => {
  const dist = 0.85;
  const f = flightToTarget({ power01: 0.05, dist });
  assert.equal(f.reaches, false);
  assert.ok(f.tHit > f.tGround || !Number.isFinite(f.tHit));
});

test('windMaxOffset：0.5*|a|*tMax²，对称且随 |a| 单调', () => {
  const a = 0.03;
  const expected = 0.5 * a * ((2 * vmax()) / G) ** 2;
  assert.ok(Math.abs(windMaxOffset(a) - expected) < 1e-12);
  assert.equal(windMaxOffset(-a), windMaxOffset(a));
  assert.ok(windMaxOffset(0.04) > windMaxOffset(0.02));
});

test('windAccelOf：+1 顺风 / -1 逆风 / null=0', () => {
  assert.equal(windAccelOf(null), 0);
  assert.equal(windAccelOf({ dir: 1, accel: 0.03 }), 0.03);
  assert.equal(windAccelOf({ dir: -1, accel: 0.03 }), -0.03);
});

const MOTION = { amp: 0.06, period: 3.0, phase: 0.4 };

test('移动靶：targetOffsetAt 正弦；impact = phaseRelease + tHit；速度/窗口/过中', () => {
  assert.ok(Math.abs(targetOffsetAt(null, 1.2)) < EPS);
  assert.ok(Math.abs(targetOffsetAt(MOTION, 0) - 0.06 * Math.sin(0.4)) < 1e-12);
  assert.ok(Math.abs(targetOffsetAtImpact(MOTION, 1.0, 0.5) - targetOffsetAt(MOTION, 1.5)) < 1e-12);
  assert.ok(Math.abs(maxLateralSpeed(MOTION) - (0.06 * 2 * Math.PI) / 3) < 1e-12);
  assert.ok(centerWindowSec(MOTION, 0.012) > 0);
  assert.equal(centerWindowSec(null, 0.012), Infinity);
  for (let i = 0; i < 10; i++) {
    const t = i * 0.37;
    const delay = timeToNextCenter(MOTION, t);
    assert.ok(delay >= -1e-12 && delay <= MOTION.period / 2 + 1e-9);
    assert.ok(Math.abs(targetOffsetAt(MOTION, t + delay)) < 1e-9);
  }
});

test('solveBullPower：45° 解析解使 yHit = outer（无风含风均可），R1–R5 均在 0–1', () => {
  const ranges = CONFIG.ROUND_RANGES;
  for (let i = 0; i < 5; i++) {
    const R = ranges[i];
    for (const dist of [R.dist[0], (R.dist[0] + R.dist[1]) / 2, R.dist[1]]) {
      for (const wind of [null, { dir: 1, accel: 0.02 }, { dir: -1, accel: 0.02 }]) {
        const round = { dist, bull: R.bull, inner: R.inner, outer: R.outer, wind };
        const p = solveBullPower(round);
        assert.ok(p != null && p >= 0 && p <= 1, `R${i + 1} p=${p}`);
        const f = flightToTarget({ power01: p, windAccel: windAccelOf(wind), dist });
        assert.ok(f.reaches);
        assert.ok(Math.abs(f.yHit - R.outer) < 1e-9, `R${i + 1} residual`);
      }
    }
  }
  // 无风范围约 0.62–0.91（GAME_SPEC §4）
  const pMin = solveBullPower({ dist: 0.3, outer: 0.09, wind: null });
  const pMax = solveBullPower({ dist: 0.85, outer: 0.052, wind: null });
  assert.ok(Math.abs(pMin - 0.6237) < 0.01);
  assert.ok(Math.abs(pMax - 0.9068) < 0.01);
});

test('judgeShot：无风靶心 = perfect；力度偏小 → 偏低 good/near/miss', () => {
  const round = { dist: 0.5, bull: 0.016, inner: 0.04, outer: 0.072, wind: null, motion: null };
  const p = solveBullPower(round);
  const hit = judgeShot({ power01: p, dist: round.dist, ...round, phaseReleaseSec: 0 });
  assert.equal(hit.reaches, true);
  assert.ok(Math.abs(hit.xErr) < 1e-12);
  assert.ok(Math.abs(hit.yErr) < 1e-9);
  assert.equal(hit.tier, 'perfect');

  const low = judgeShot({ power01: p * 0.97, dist: round.dist, ...round });
  assert.equal(low.reaches, true);
  assert.ok(low.yErr < 0);
  assert.notEqual(low.tier, 'perfect');
});

test('judgeShot：移动靶按到达时刻靶位算横向偏差，过中相位可 PERFECT', () => {
  const round = {
    dist: 0.7,
    bull: 0.012,
    inner: 0.028,
    outer: 0.052,
    wind: { dir: -1, accel: 0.04 },
    motion: MOTION,
  };
  const p = solveBullPower(round);
  const v = launchVelocity(p);
  const f = flightToTarget({ power01: p, windAccel: windAccelOf(round.wind), dist: round.dist });
  // 让 impact 时刻落在过中点：release = timeToNextCenter(tHit)
  const release = timeToNextCenter(MOTION, f.tHit);
  const j = judgeShot({
    power01: p,
    windAccel: windAccelOf(round.wind),
    dist: round.dist,
    bull: round.bull,
    inner: round.inner,
    outer: round.outer,
    motion: MOTION,
    phaseReleaseSec: release,
  });
  assert.equal(j.tier, 'perfect');
  assert.ok(Math.abs(j.xErr) < 1e-9);
  assert.ok(Math.abs(j.yErr) < 1e-9);
  assert.ok(v.vy > 0);

  // 非过中相位：xErr 与解析式一致
  const j2 = judgeShot({
    power01: p,
    windAccel: windAccelOf(round.wind),
    dist: round.dist,
    bull: round.bull,
    inner: round.inner,
    outer: round.outer,
    motion: MOTION,
    phaseReleaseSec: release + 0.3,
  });
  assert.ok(Math.abs(j2.xErr - targetOffsetAt(MOTION, release + 0.3 + f.tHit)) < 1e-12);
  assert.ok(Math.abs(j2.d - Math.hypot(j2.xErr, j2.yErr)) < 1e-12);
});

test('judgeShot：未到达靶面 → 二维 d=Infinity、tier=miss', () => {
  const j = judgeShot({
    power01: 0.05,
    dist: 0.85,
    bull: 0.012,
    inner: 0.028,
    outer: 0.052,
    motion: null,
    phaseReleaseSec: 0,
  });
  assert.equal(j.reaches, false);
  assert.equal(j.d, Infinity);
  assert.equal(j.tier, 'miss');
});

test('投影与判定同尺度：靶底在 groundYAt(dist)，球相对靶心 = (−xErr·W, −yErr·W)', () => {
  const W = 360;
  const H = 640;
  const round = {
    dist: 0.72,
    bull: 0.012,
    inner: 0.028,
    outer: 0.052,
    wind: { dir: 1, accel: 0.04 },
    motion: { amp: 0.07, period: 2.4, phase: 1.1 },
  };
  const p = solveBullPower(round) * 0.985;
  const windAccel = windAccelOf(round.wind);
  const release = 0.83;
  const j = judgeShot({
    power01: p,
    windAccel,
    dist: round.dist,
    bull: round.bull,
    inner: round.inner,
    outer: round.outer,
    motion: round.motion,
    phaseReleaseSec: release,
  });
  assert.equal(j.reaches, true);
  const v = launchVelocity(p);
  const motionOffset = targetOffsetAtImpact(round.motion, release, j.tHit);
  const tc = targetCenterScreen({ W, H, dist: round.dist, outer: round.outer, motionOffset });
  const ball = ballScreenAt({
    W,
    H,
    t: j.tHit,
    vy: v.vy,
    vz: v.vz,
    windAccel,
    G,
    ballR: 12,
  });
  assert.ok(Math.abs(tc.x - (W / 2 + j.xErr * W)) < 1e-9);
  assert.ok(Math.abs(ball.x - tc.x - -j.xErr * W) < 1e-9);
  assert.ok(Math.abs(ball.y - tc.y - -j.yErr * W) < 1e-9);
  // 靶盘底缘在地面线：target center y + outer*W = groundYAt(dist)
  assert.ok(Math.abs(tc.y + round.outer * W - groundYAt(round.dist, H)) < 1e-9);
  // 半径随纵深缩小
  const near = ballScreenAt({ W, H, t: 0.01, vy: v.vy, vz: v.vz, windAccel, G, ballR: 12 });
  assert.ok(ball.r < near.r && ball.r > 0);
});

test('groundYAt / targetCenterScreen：z=0 为 0.88H，z=1 贴近地平线 0.36H，固定靶居中', () => {
  const H = 640;
  assert.ok(Math.abs(groundYAt(0, H) - 0.88 * H) < 1e-9);
  assert.ok(Math.abs(groundYAt(1, H) - 0.36 * H) < 1e-9);
  assert.ok(Math.abs(groundYAt(2, H) - 0.36 * H) < 1e-9);
  const tc = targetCenterScreen({ W: 360, H, dist: 0.5, outer: 0.072 });
  assert.ok(Math.abs(tc.x - 180) < 1e-9);
  assert.ok(Math.abs(tc.y - (groundYAt(0.5, H) - 0.072 * 360)) < 1e-9);
});

test('markScreenAt：上靶标记随靶盘移动，未上靶标记固定在到达靶面瞬间的屏幕落点', () => {
  const W = 400;
  const H = 700;
  const dist = 0.7;
  const outer = 0.055;
  const xErr = 0.04;
  const yErr = 0.12;
  const t1 = markScreenAt({ W, H, dist, outer, xErr, yErr, motionOffset: 0.01, follow: true });
  const t2 = markScreenAt({ W, H, dist, outer, xErr, yErr, motionOffset: -0.05, follow: true });
  // 上靶：随当前靶位平移，相对靶心偏移不变
  assert.ok(Math.abs(t2.x - t1.x - -0.06 * W) < 1e-9);
  assert.ok(Math.abs(t1.y - t2.y) < 1e-9);
  // 未上靶：无论靶盘后来移到哪里，落点与标签锚点都固定不动
  const m1 = markScreenAt({ W, H, dist, outer, xErr, yErr, motionOffset: 0.01, follow: false });
  const m2 = markScreenAt({ W, H, dist, outer, xErr, yErr, motionOffset: -0.05, follow: false });
  assert.ok(Math.abs(m1.x - W / 2) < 1e-9);
  assert.ok(Math.abs(m2.x - W / 2) < 1e-9);
  assert.ok(Math.abs(m1.y - m2.y) < 1e-9);
  assert.ok(Math.abs(m1.anchorX - m2.anchorX) < 1e-9);
  assert.ok(Math.abs(m1.anchorX - (W / 2 + xErr * W)) < 1e-9);
  // 命中瞬间（当前靶位 = xErr）上靶标记与未上靶固定落点重合
  const tImpact = markScreenAt({ W, H, dist, outer, xErr, yErr, motionOffset: xErr, follow: true });
  assert.ok(Math.abs(tImpact.x - W / 2) < 1e-9);
  assert.ok(Math.abs(tImpact.x - m1.x) < 1e-9);
  assert.ok(Math.abs(tImpact.y - m1.y) < 1e-9);
  const tcAtImpact = targetCenterScreen({ W, H, dist, outer, motionOffset: xErr });
  assert.ok(Math.abs(m1.y - (tcAtImpact.y - yErr * W)) < 1e-9);
});
