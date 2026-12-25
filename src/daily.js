// 每日题目确定性生成 + 生成期校验 + 应急覆盖表（纯函数）
import { CONFIG } from './config.js';
import { fnv1a, mulberry32, lerp, clamp } from './prng.js';
import { puzzleNumberFor } from './date.js';
import {
  vmax,
  windMaxOffset,
  windAccelOf,
  solveBullPower,
  flightToTarget,
  maxLateralSpeed,
  centerWindowSec,
} from './physics.js';

// 应急覆盖表：{ 'YYYY-MM-DD': [round×5] }（默认空，仅异常日期补丁）
export const DAILY_OVERRIDES = {};

const WIND_LEVEL = { 0.4: '轻', 0.7: '中', 1.0: '强' };
const TAU = Math.PI * 2;

function windLevelOf(ratio) {
  return WIND_LEVEL[ratio] || '强';
}

function buildWind(R) {
  const tMax = (2 * vmax()) / CONFIG.PHYSICS.G;
  const accel = (R.wind * 2 * CONFIG.WIND.maxOffsetRatio * R.outer) / (tMax * tMax);
  return { accel, level: windLevelOf(R.wind) };
}

function buildMotion(R, rng) {
  const M = R.motion;
  const ampOuter = clamp(lerp(M.ampOuter[0], M.ampOuter[1], rng()), M.ampOuter[0], M.ampOuter[1]);
  const period = clamp(lerp(M.period[0], M.period[1], rng()), M.period[0], M.period[1]);
  const phase = rng() * TAU;
  return { amp: ampOuter * R.outer, period, phase };
}

function buildRound(i, rng) {
  const R = CONFIG.ROUND_RANGES[i];
  const dist = clamp(lerp(R.dist[0], R.dist[1], rng()), R.dist[0], R.dist[1]);

  let wind = null;
  if (R.wind != null) {
    const dir = rng() < 0.5 ? 1 : -1; // +1 顺风（推向远方）/ -1 逆风（推回玩家）
    wind = { dir, ...buildWind(R) };
  }

  let motion = null;
  if (R.motion) {
    motion = buildMotion(R, rng);
  }

  return { dist, bull: R.bull, inner: R.inner, outer: R.outer, wind, motion };
}

// 兜底钳位：重取样仍失败时保证所有参数回到区间内（确定性）
// prevDist：上一轮靶距，保证相邻轮靶距严格递增（重叠区间内钳到上一轮之上）
function clampRound(i, round, prevDist) {
  const R = CONFIG.ROUND_RANGES[i];
  let dist = clamp(Number.isFinite(round.dist) ? round.dist : R.dist[0], R.dist[0], R.dist[1]);
  if (Number.isFinite(prevDist) && !(dist > prevDist)) {
    dist = Math.min(R.dist[1], prevDist + 1e-4);
  }
  const out = {
    dist,
    bull: R.bull,
    inner: R.inner,
    outer: R.outer,
    wind: null,
    motion: null,
  };
  if (R.wind != null) {
    const dir = round.wind && (round.wind.dir === 1 || round.wind.dir === -1) ? round.wind.dir : 1;
    out.wind = { dir, ...buildWind(R) };
  }
  if (R.motion) {
    const M = R.motion;
    const ampOuter = round.motion
      ? clamp(round.motion.amp / R.outer, M.ampOuter[0], M.ampOuter[1])
      : (M.ampOuter[0] + M.ampOuter[1]) / 2;
    const period = round.motion ? clamp(round.motion.period, M.period[0], M.period[1]) : (M.period[0] + M.period[1]) / 2;
    const rawPhase = round.motion && Number.isFinite(round.motion.phase) ? round.motion.phase : 0;
    const phase = ((rawPhase % TAU) + TAU) % TAU;
    out.motion = { amp: ampOuter * R.outer, period, phase };
  }
  return out;
}

// 单轮生成期校验：返回问题列表（空 = 合法）
export function validateRound(i, round) {
  const R = CONFIG.ROUND_RANGES[i];
  const eps = 1e-9;
  const problems = [];
  if (!round || typeof round !== 'object') return ['missing round'];

  if (!(round.dist >= R.dist[0] - eps && round.dist <= R.dist[1] + eps)) problems.push('dist out of range');
  if (!(round.bull <= round.inner && round.inner <= round.outer)) problems.push('radius order');
  if (
    Math.abs(round.bull - R.bull) > eps ||
    Math.abs(round.inner - R.inner) > eps ||
    Math.abs(round.outer - R.outer) > eps
  ) {
    problems.push('radius mismatch');
  }
  if (round.dist > 0.8 * CONFIG.PHYSICS.MAX_TRAVEL + eps) problems.push('unsolvable (>80% max travel)');

  // 风：区间、上限、档位
  if (R.wind == null) {
    if (round.wind) problems.push('unexpected wind');
  } else if (!round.wind) {
    problems.push('missing wind');
  } else {
    if (round.wind.dir !== 1 && round.wind.dir !== -1) problems.push('wind dir');
    if (!(round.wind.accel > 0)) problems.push('wind accel');
    if (round.wind.accel && windMaxOffset(round.wind.accel) > CONFIG.WIND.maxOffsetRatio * round.outer + 1e-9) {
      problems.push('wind exceeds 60% outer');
    }
    if (round.wind.level !== windLevelOf(R.wind)) problems.push('wind level');
  }

  // 移动靶：范围、速度上限、过中窗口
  if (R.motion == null) {
    if (round.motion) problems.push('unexpected motion');
  } else if (!round.motion) {
    problems.push('missing motion');
  } else {
    const M = R.motion;
    const m = round.motion;
    const ampOuter = m.amp / R.outer;
    if (!(ampOuter >= M.ampOuter[0] - 1e-9 && ampOuter <= M.ampOuter[1] + 1e-9)) problems.push('motion amp out of range');
    if (!(m.period >= M.period[0] - 1e-9 && m.period <= M.period[1] + 1e-9)) problems.push('motion period out of range');
    if (!(m.phase >= 0 && m.phase < TAU + 1e-9)) problems.push('motion phase out of range');
    if (maxLateralSpeed(m) > CONFIG.WIND.maxLateralSpeed + 1e-9) problems.push('motion speed exceeds limit');
    if (!(centerWindowSec(m, round.bull) > 0)) problems.push('no center window');
  }

  // 二维靶心可达（含风）：固定 45° 力度存在且纵向精确到靶心
  const p = solveBullPower(round);
  if (p == null) {
    problems.push('bull unreachable');
  } else {
    const f = flightToTarget({
      power01: p,
      windAccel: windAccelOf(round.wind),
      dist: round.dist,
    });
    if (!f.reaches || Math.abs(f.yHit - round.outer) > 1e-6) problems.push('bull vertical residual');
  }

  return problems;
}

export function validateDaily(daily) {
  if (!daily || !Array.isArray(daily.rounds) || daily.rounds.length !== 5) return ['bad rounds length'];
  const problems = [];
  daily.rounds.forEach((r, i) => {
    validateRound(i, r).forEach((p) => problems.push(`R${i + 1}: ${p}`));
  });
  for (let i = 1; i < 5; i++) {
    const prev = daily.rounds[i - 1];
    const cur = daily.rounds[i];
    if (!prev || typeof prev !== 'object' || !cur || typeof cur !== 'object') continue;
    if (!(cur.bull < prev.bull)) problems.push(`ladder bull R${i + 1}`);
    if (!(cur.outer < prev.outer)) problems.push(`ladder outer R${i + 1}`);
    if (!(cur.dist > prev.dist)) problems.push(`ladder dist R${i + 1}`);
  }
  return problems;
}

function buildRounds(rng) {
  const rounds = [];
  for (let i = 0; i < 5; i++) {
    const prevDist = i > 0 ? rounds[i - 1].dist : -Infinity;
    let round = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const cand = buildRound(i, rng);
      round = cand;
      if (cand.dist > prevDist && validateRound(i, cand).length === 0) break;
    }
    if (!(round.dist > prevDist) || validateRound(i, round).length > 0) round = clampRound(i, round, prevDist);
    rounds.push(round);
  }
  return rounds;
}

// 练习出题（v0.3）：独立种子域，随机 5 轮；不读每日题、不写存储
export function generatePractice(seedKey) {
  const key = String(seedKey);
  const seed = fnv1a('daily-toss-practice-v1:' + key);
  const rng = mulberry32(seed);
  return {
    dateKey: 'practice',
    puzzleNumber: 0,
    seed,
    practice: true,
    practiceKey: key,
    rounds: buildRounds(rng),
  };
}

export function generateDaily(dateKey) {
  const seed = fnv1a('daily-toss-v2:' + dateKey);
  const rng = mulberry32(seed);
  const rounds = buildRounds(rng);
  const puzzleNumber = puzzleNumberFor(dateKey);
  // 应急覆盖表：必须通过同一套校验（含阶梯/靶距递增），非法覆盖忽略并回退生成结果
  const override = DAILY_OVERRIDES[dateKey];
  let out = rounds;
  if (Array.isArray(override)) {
    const candidate = { dateKey, puzzleNumber, seed, rounds: override };
    if (validateDaily(candidate).length === 0) out = override;
  }
  return {
    dateKey,
    puzzleNumber,
    seed,
    rounds: out,
  };
}
