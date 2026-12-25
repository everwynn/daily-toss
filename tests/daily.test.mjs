import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDaily, generatePractice, validateDaily, validateRound, DAILY_OVERRIDES } from '../src/daily.js';
import { CONFIG } from '../src/config.js';
import {
  windMaxOffset,
  vmax,
  windAccelOf,
  solveBullPower,
  flightToTarget,
  maxLateralSpeed,
  centerWindowSec,
} from '../src/physics.js';
import { utc8DateKey, puzzleNumberFor } from '../src/date.js';
import { fnv1a } from '../src/prng.js';

const ROUNDS = CONFIG.ROUND_RANGES;
const DAY = 86400000;

test('generateDaily：同日期完全确定（多次调用深相等），使用 v2 种子域', () => {
  const a = generateDaily('2026-12-23');
  const b = generateDaily('2026-12-23');
  assert.deepEqual(a, b);
  assert.equal(a.dateKey, '2026-12-23');
  assert.equal(a.rounds.length, 5);
  assert.equal(a.puzzleNumber, puzzleNumberFor('2026-12-23'));
  assert.equal(a.seed, fnv1a('daily-toss-v2:2026-12-23'));
});

test('generateDaily：不同日期不同题；UTC+8 日期键与运行机器时区无关', () => {
  const a = generateDaily('2026-12-23');
  const b = generateDaily('2026-12-24');
  assert.notDeepEqual(a.rounds.map((r) => r.dist), b.rounds.map((r) => r.dist));
  const now = Date.UTC(2026, 11, 23, 15, 0, 0); // 2026-12-23 23:00 UTC+8
  assert.equal(utc8DateKey(now), '2026-12-23');
});

test('单日参数结构：区间/半径/风/移动靶均符合 v1.2 规格', () => {
  const d = generateDaily('2027-01-01');
  d.rounds.forEach((r, i) => {
    const R = ROUNDS[i];
    assert.ok(r.dist >= R.dist[0] - 1e-9 && r.dist <= R.dist[1] + 1e-9, `R${i + 1} dist`);
    assert.equal(r.bull, R.bull);
    assert.equal(r.inner, R.inner);
    assert.equal(r.outer, R.outer);
    assert.ok(r.bull < r.inner && r.inner < r.outer);
    if (R.wind == null) {
      assert.equal(r.wind, null);
    } else {
      assert.ok(r.wind && (r.wind.dir === 1 || r.wind.dir === -1));
      assert.ok(r.wind.accel > 0);
      assert.ok(['轻', '中', '强'].includes(r.wind.level));
    }
    if (R.motion == null) {
      assert.equal(r.motion, null, `R${i + 1} fixed target`);
    } else {
      assert.ok(r.motion, `R${i + 1} moving target`);
      const ampOuter = r.motion.amp / r.outer;
      assert.ok(ampOuter >= R.motion.ampOuter[0] - 1e-9 && ampOuter <= R.motion.ampOuter[1] + 1e-9);
      assert.ok(r.motion.period >= R.motion.period[0] - 1e-9 && r.motion.period <= R.motion.period[1] + 1e-9);
      assert.ok(r.motion.phase >= 0 && r.motion.phase < Math.PI * 2 + 1e-9);
      assert.ok(maxLateralSpeed(r.motion) <= CONFIG.WIND.maxLateralSpeed + 1e-9);
      assert.ok(centerWindowSec(r.motion, r.bull) > 0);
    }
  });
  // 固定靶 R1–R3 / 移动靶 R4–R5
  assert.deepEqual(d.rounds.map((r) => !!r.motion), [false, false, false, true, true]);
});

test('难度阶梯：靶距递增、环半径递减（配置表固定不变量）', () => {
  for (let i = 1; i < 5; i++) {
    assert.ok(ROUNDS[i].dist[0] > ROUNDS[i - 1].dist[0]); // 区间整体后移
    assert.ok(ROUNDS[i].dist[1] > ROUNDS[i - 1].dist[1]);
    assert.ok(ROUNDS[i].bull < ROUNDS[i - 1].bull);
    assert.ok(ROUNDS[i].inner < ROUNDS[i - 1].inner);
    assert.ok(ROUNDS[i].outer < ROUNDS[i - 1].outer);
  }
  const d = generateDaily('2027-02-14');
  assert.ok(d.rounds[4].dist > d.rounds[0].dist);
  for (let i = 1; i < 5; i++) assert.ok(d.rounds[i].outer < d.rounds[i - 1].outer);
});

test('可解性：最远靶距 ≤ 最大可抛距离的 80%（MAX_TRAVEL 冻结 1.10）', () => {
  const maxDist = ROUNDS[4].dist[1];
  assert.ok(maxDist <= 0.8 * CONFIG.PHYSICS.MAX_TRAVEL + 1e-9);
  assert.ok(Math.abs(CONFIG.PHYSICS.MAX_TRAVEL - 1.1) < 1e-9);
  assert.ok(maxDist / CONFIG.PHYSICS.MAX_TRAVEL <= 0.8);
});

test('风力上限：三档风最大偏移 ≤ 60%×outer，且按 0.4/0.7/1.0 分档', () => {
  const d = generateDaily('2027-03-08');
  for (let i = 2; i < 5; i++) {
    const r = d.rounds[i];
    const offset = windMaxOffset(r.wind.accel);
    assert.ok(offset <= CONFIG.WIND.maxOffsetRatio * r.outer + 1e-9, `R${i + 1} wind offset`);
    const ratio = offset / (CONFIG.WIND.maxOffsetRatio * r.outer);
    assert.ok(Math.abs(ratio - ROUNDS[i].wind) < 1e-6);
  }
  assert.equal(d.rounds[2].wind.level, '轻');
  assert.equal(d.rounds[3].wind.level, '中');
  assert.equal(d.rounds[4].wind.level, '强');
});

test('二维靶心可达（含风）：solveBullPower 有效且纵向残差 ~0', () => {
  let minP = 1;
  let maxP = 0;
  for (let k = 0; k < 90; k++) {
    const dateKey = new Date(Date.UTC(2026, 11, 23) + k * DAY).toISOString().slice(0, 10);
    const d = generateDaily(dateKey);
    for (const r of d.rounds) {
      const p = solveBullPower(r);
      assert.ok(p != null && p >= 0 && p <= 1, `${dateKey} bull power`);
      const f = flightToTarget({ power01: p, windAccel: windAccelOf(r.wind), dist: r.dist });
      assert.ok(f.reaches);
      assert.ok(Math.abs(f.yHit - r.outer) < 1e-6, `${dateKey} yHit residual`);
      minP = Math.min(minP, p);
      maxP = Math.max(maxP, p);
    }
  }
  assert.ok(minP >= 0.55 && maxP <= 0.97, `bull power range ${minP}..${maxP}`);
});

test('validateDaily/validateRound：合法题零问题；人为破坏能被检出', () => {
  const d = generateDaily('2027-05-01');
  assert.deepEqual(validateDaily(d), []);

  const badDist = { ...d.rounds[0], dist: 99 };
  assert.ok(validateRound(0, badDist).length > 0);

  const badOrder = { ...d.rounds[0], bull: 0.2, inner: 0.1 };
  assert.ok(validateRound(0, badOrder).some((p) => p.includes('radius')));

  const badWind = { ...d.rounds[2], wind: { dir: 1, accel: 10, level: '强' } };
  assert.ok(validateRound(2, badWind).some((p) => p.includes('wind')));

  const unexpectedWind = { ...d.rounds[1], wind: { dir: 1, accel: 0.001, level: '轻' } };
  assert.ok(validateRound(1, unexpectedWind).some((p) => p.includes('unexpected')));

  const unexpectedMotion = { ...d.rounds[0], motion: { amp: 0.05, period: 3, phase: 0 } };
  assert.ok(validateRound(0, unexpectedMotion).some((p) => p.includes('unexpected motion')));

  const missingMotion = { ...d.rounds[3], motion: null };
  assert.ok(validateRound(3, missingMotion).some((p) => p.includes('missing motion')));

  const fastMotion = { ...d.rounds[4], motion: { ...d.rounds[4].motion, amp: 0.9, period: 0.5 } };
  assert.ok(validateRound(4, fastMotion).some((p) => p.includes('motion')));

  const short = { ...d, rounds: d.rounds.slice(0, 4) };
  assert.ok(validateDaily(short).length > 0);

  // 缺失/非对象轮次不抛异常，且能被检出
  const withNull = { ...d, rounds: [null, ...d.rounds.slice(1)] };
  assert.ok(validateDaily(withNull).some((p) => p.includes('R1') && p.includes('missing round')));
  // 相邻轮靶距倒挂会被阶梯校验检出
  const inverted = {
    ...d,
    rounds: d.rounds.map((r, i) => (i === 1 ? { ...r, dist: d.rounds[0].dist - 0.01 } : r)),
  };
  assert.ok(validateDaily(inverted).some((p) => p.includes('ladder dist')));
});

test('未来 90 天遍历：零坏题、题号连续、确定性、风与移动靶全部约束', () => {
  const start = Date.UTC(2026, 11, 23);
  let bad = 0;
  let prevPuzzle = null;
  for (let i = 0; i < 90; i++) {
    const dateKey = new Date(start + i * DAY).toISOString().slice(0, 10);
    const d = generateDaily(dateKey);
    const problems = validateDaily(d);
    if (problems.length) {
      bad += 1;
      console.error(dateKey, problems);
    }
    assert.equal(d.puzzleNumber, puzzleNumberFor(dateKey));
    if (prevPuzzle != null) assert.equal(d.puzzleNumber, prevPuzzle + 1);
    prevPuzzle = d.puzzleNumber;
    for (let r = 0; r < 5; r++) {
      const R = ROUNDS[r];
      const rd = d.rounds[r];
      assert.ok(rd.dist >= R.dist[0] - 1e-9 && rd.dist <= R.dist[1] + 1e-9, `${dateKey} R${r + 1} range`);
      if (r > 0) assert.ok(rd.outer < d.rounds[r - 1].outer, `${dateKey} outer ladder`);
      if (r > 0) assert.ok(rd.dist > d.rounds[r - 1].dist, `${dateKey} R${r + 1} dist ladder`);
      if (R.motion) {
        assert.ok(centerWindowSec(rd.motion, rd.bull) > 0.03, `${dateKey} R${r + 1} center window`);
        assert.ok(maxLateralSpeed(rd.motion) <= 0.3 + 1e-9, `${dateKey} R${r + 1} speed`);
      }
    }
    assert.ok(d.rounds[4].dist > d.rounds[0].dist, `${dateKey} R5 > R1`);
    assert.deepEqual(generateDaily(dateKey), d);
  }
  assert.equal(bad, 0);
});

test('应急覆盖表：默认空；合法覆盖生效；非法覆盖被忽略并回退生成结果', () => {
  assert.deepEqual(DAILY_OVERRIDES, {});
  const dateKey = '2030-01-01';
  const orig = generateDaily(dateKey);
  const custom = orig.rounds.map((r, i) => ({ ...r, dist: ROUNDS[i].dist[0] }));
  DAILY_OVERRIDES[dateKey] = custom;
  try {
    const overridden = generateDaily(dateKey);
    assert.deepEqual(overridden.rounds.map((r) => r.dist), ROUNDS.map((r) => r.dist[0]));
    const other = generateDaily('2030-01-02');
    assert.deepEqual(other, generateDaily('2030-01-02'));

    // 非法覆盖（靶距越界）不生效，回退到正常生成结果
    DAILY_OVERRIDES[dateKey] = custom.map((r, i) => (i === 0 ? { ...r, dist: 99 } : r));
    const fallback = generateDaily(dateKey);
    assert.deepEqual(fallback, orig);
    assert.deepEqual(validateDaily(fallback), []);
  } finally {
    delete DAILY_OVERRIDES[dateKey];
  }
  assert.deepEqual(generateDaily(dateKey), orig);
});

test('vmax 常量自洽（供 preflight/测试共用）', () => {
  assert.ok(vmax() > 1.8 && vmax() < 1.95);
});

test('generatePractice：同 seedKey 深相等，独立种子域（与每日题隔离）', () => {
  const a = generatePractice('p-1');
  const b = generatePractice('p-1');
  assert.deepEqual(a, b);
  assert.equal(a.dateKey, 'practice');
  assert.equal(a.puzzleNumber, 0);
  assert.equal(a.practice, true);
  assert.equal(a.practiceKey, 'p-1');
  assert.equal(a.seed, fnv1a('daily-toss-practice-v1:p-1'));
  assert.equal(a.rounds.length, 5);
  assert.deepEqual(validateDaily(a), []);
});

test('generatePractice：不同 seedKey 不同题；与每日题种子/题目不同', () => {
  const p1 = generatePractice('p-1');
  const p2 = generatePractice('p-2');
  assert.notEqual(p1.seed, p2.seed);
  assert.notDeepEqual(p1.rounds.map((r) => r.dist), p2.rounds.map((r) => r.dist));
  const daily = generateDaily('2026-12-23');
  assert.notEqual(p1.seed, daily.seed);
  // 同字符 key 也不会与当日题相同种子（种子域前缀不同）
  const sameKey = generatePractice('2026-12-23');
  assert.notEqual(sameKey.seed, daily.seed);
  assert.notDeepEqual(sameKey.rounds.map((r) => r.dist), daily.rounds.map((r) => r.dist));
});

test('generatePractice：100 个随机种子零坏题（区间/阶梯/风偏/移动靶/靶心可达）', () => {
  for (let i = 0; i < 100; i++) {
    const p = generatePractice(`seed-${i}`);
    assert.deepEqual(validateDaily(p), [], `seed-${i}`);
  }
});
