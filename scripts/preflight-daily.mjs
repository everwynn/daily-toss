// 离线预生成未来 N 天题目参数 + 约束断言（人工抽检用）
// 用法: node scripts/preflight-daily.mjs [天数，默认 90]
import { utc8DateKey } from '../src/date.js';
import { generateDaily, validateDaily } from '../src/daily.js';
import { CONFIG } from '../src/config.js';
import {
  vmax,
  windAccelOf,
  windMaxOffset,
  solveBullPower,
  flightToTarget,
  maxLateralSpeed,
  centerWindowSec,
} from '../src/physics.js';

const days = Number(process.argv[2] || 90);
const DAY_MS = 86400000;
const now = Date.now();

const r2 = (n) => (Math.round(n * 100) / 100).toFixed(2);
const r3 = (n) => (Math.round(n * 1000) / 1000).toFixed(3);
const sign = (dir) => (dir > 0 ? '→' : '←');

const lines = [];
lines.push('| 日期 | 题号 | R1 距/靶心力 | R2 距/靶心力 | R3 距/靶心力 | R4 距/靶心力 | R5 距/靶心力 | 风（R3–R5） | 移动靶（幅度/周期/速度/过中窗） |');
lines.push('|---|---|---|---|---|---|---|---|---|');

let bad = 0;
let minP = Infinity;
let maxP = -Infinity;
let minWindow = Infinity;

for (let i = 0; i < days; i++) {
  const dateKey = utc8DateKey(now + i * DAY_MS);
  const d = generateDaily(dateKey);
  const problems = validateDaily(d);
  if (problems.length) {
    bad += 1;
    console.error(`BAD ${dateKey}: ${problems.join('; ')}`);
  }

  // 逐轮独立断言：区间/阶梯/可解性/风偏移/移动靶公平/二维靶心可达
  const cells = [];
  const winds = [];
  const motions = [];
  d.rounds.forEach((r, idx) => {
    const R = CONFIG.ROUND_RANGES[idx];
    const dayProblems = [];
    if (!(r.dist >= R.dist[0] - 1e-9 && r.dist <= R.dist[1] + 1e-9)) dayProblems.push('dist range');
    if (!(r.dist <= 0.8 * CONFIG.PHYSICS.MAX_TRAVEL + 1e-9)) dayProblems.push('dist > 80% max travel');
    if (idx > 0 && !(r.outer < d.rounds[idx - 1].outer)) dayProblems.push('outer ladder');
    if (idx > 0 && !(r.bull < d.rounds[idx - 1].bull)) dayProblems.push('bull ladder');
    if (idx > 0 && !(r.dist > d.rounds[idx - 1].dist)) dayProblems.push('dist ladder');

    if (r.wind) {
      const off = windMaxOffset(r.wind.accel);
      if (off > CONFIG.WIND.maxOffsetRatio * r.outer + 1e-9) dayProblems.push('wind offset > 60% outer');
      const ratio = off / (CONFIG.WIND.maxOffsetRatio * r.outer);
      if (Math.abs(ratio - R.wind) > 1e-6) dayProblems.push('wind level ratio mismatch');
      winds.push(`R${idx + 1}${r.wind.level}${sign(r.wind.dir)}`);
    }
    if (r.motion) {
      const M = R.motion;
      const ampOuter = r.motion.amp / r.outer;
      if (!(ampOuter >= M.ampOuter[0] - 1e-9 && ampOuter <= M.ampOuter[1] + 1e-9)) dayProblems.push('motion amp range');
      if (!(r.motion.period >= M.period[0] - 1e-9 && r.motion.period <= M.period[1] + 1e-9)) dayProblems.push('motion period range');
      const speed = maxLateralSpeed(r.motion);
      if (speed > CONFIG.WIND.maxLateralSpeed + 1e-9) dayProblems.push('motion speed > 0.30 W/s');
      const win = centerWindowSec(r.motion, r.bull);
      if (!(win > 0.03)) dayProblems.push('center window too small');
      minWindow = Math.min(minWindow, win);
      motions.push(`R${idx + 1} A${r3(r.motion.amp)} T${r2(r.motion.period)} V${r2(speed)} W${r2(win)}s`);
    }

    const p = solveBullPower(r);
    if (p == null) {
      dayProblems.push('bull power unsolvable');
      cells.push(`${r3(r.dist)}/—`);
    } else {
      const f = flightToTarget({ power01: p, windAccel: windAccelOf(r.wind), dist: r.dist });
      if (!f.reaches || Math.abs(f.yHit - r.outer) > 1e-6) dayProblems.push('bull vertical residual');
      minP = Math.min(minP, p);
      maxP = Math.max(maxP, p);
      cells.push(`${r3(r.dist)}/${r2(p)}`);
    }

    if (dayProblems.length) {
      bad += 1;
      console.error(`BAD ${dateKey} R${idx + 1}: ${dayProblems.join('; ')}`);
    }
  });

  lines.push(
    `| ${dateKey} | #${String(Math.max(1, d.puzzleNumber)).padStart(3, '0')} | ${cells.join(' | ')} | ${winds.join(' ') || '无'} | ${motions.join(' · ') || '—'} |`
  );
}

console.log(lines.join('\n'));
console.log('');
console.log(`vmax ≈ ${vmax().toFixed(4)} W/s，最大可抛距离 ${CONFIG.PHYSICS.MAX_TRAVEL} W，R5 最远 ≤ ${(0.8 * CONFIG.PHYSICS.MAX_TRAVEL).toFixed(2)} W`);
console.log(
  `靶心力度范围 ${minP.toFixed(3)}–${maxP.toFixed(3)}；移动靶最小过中窗口 ${minWindow.toFixed(3)}s（阈值 >0.03s）`
);
console.log(`preflight: ${days} 天题目，坏题 ${bad} 个。`);
if (bad > 0) process.exit(1);
