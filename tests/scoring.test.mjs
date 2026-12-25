import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIERS,
  tierOf,
  tierRank,
  bestTier,
  roundBest,
  scoreFor,
  totalOf,
  gradeOf,
  gradeByKey,
  symbolOf,
  symbolString,
  tiersOfSymbols,
  handFeelWordOf,
  isAllPerfect,
  biasLabelOf,
  shotHintOf,
} from '../src/scoring.js';
import { CONFIG } from '../src/config.js';

const ROUND = { dist: 0.5, bull: 0.016, inner: 0.04, outer: 0.072 };

test('tierOf：二维 d 边界包含关系（非有限 → miss）', () => {
  assert.equal(tierOf(0, ROUND), 'perfect');
  assert.equal(tierOf(ROUND.bull, ROUND), 'perfect');
  assert.equal(tierOf(ROUND.bull + 1e-9, ROUND), 'good');
  assert.equal(tierOf(ROUND.inner, ROUND), 'good');
  assert.equal(tierOf(ROUND.inner + 1e-9, ROUND), 'near');
  assert.equal(tierOf(ROUND.outer, ROUND), 'near');
  assert.equal(tierOf(ROUND.outer + 1e-9, ROUND), 'miss');
  assert.equal(tierOf(5, ROUND), 'miss');
  assert.equal(tierOf(NaN, ROUND), 'miss');
  assert.equal(tierOf(Infinity, ROUND), 'miss');
});

test('tierRank / bestTier / roundBest：取最高档，空数组兜底 miss', () => {
  assert.ok(tierRank('perfect') < tierRank('good'));
  assert.ok(tierRank('good') < tierRank('near'));
  assert.ok(tierRank('near') < tierRank('miss'));
  assert.equal(bestTier([]), 'miss');
  assert.equal(bestTier(['miss', 'near', 'good']), 'good');
  assert.equal(bestTier(['near', 'perfect', 'miss']), 'perfect');
  assert.equal(bestTier(['miss', 'miss', 'miss']), 'miss');
  assert.equal(roundBest, bestTier);
});

test('scoreFor：100/60/30/0', () => {
  assert.equal(scoreFor('perfect'), 100);
  assert.equal(scoreFor('good'), 60);
  assert.equal(scoreFor('near'), 30);
  assert.equal(scoreFor('miss'), 0);
  assert.equal(scoreFor('unknown'), 0);
});

test('totalOf：5 轮求和 0–500；S 实际最小可达 460（450–459 空档保持阈值 450）', () => {
  assert.equal(totalOf(['perfect', 'perfect', 'perfect', 'perfect', 'perfect']), 500);
  assert.equal(totalOf(['miss', 'miss', 'miss', 'miss', 'miss']), 0);
  assert.equal(totalOf(['perfect', 'good', 'near', 'miss', 'good']), 100 + 60 + 30 + 0 + 60);
  // 枚举 4^5 可达总分：450–459 不可达，460 可达
  const reachable = new Set();
  const choices = [100, 60, 30, 0];
  for (const a of choices) for (const b of choices) for (const c of choices) for (const d of choices) for (const e of choices) {
    reachable.add(a + b + c + d + e);
  }
  for (let s = 450; s <= 459; s++) assert.equal(reachable.has(s), false, `${s} should be unreachable`);
  assert.equal(reachable.has(460), true);
  assert.equal(reachable.size, 35);
});

test('gradeOf：评级边界 ≥450 S / 350–449 A / 200–349 B / <200 C', () => {
  assert.equal(gradeOf(500).key, 'S');
  assert.equal(gradeOf(460).key, 'S');
  assert.equal(gradeOf(450).key, 'S');
  assert.equal(gradeOf(449).key, 'A');
  assert.equal(gradeOf(350).key, 'A');
  assert.equal(gradeOf(349).key, 'B');
  assert.equal(gradeOf(200).key, 'B');
  assert.equal(gradeOf(199).key, 'C');
  assert.equal(gradeOf(0).key, 'C');
  assert.equal(gradeOf(450).name, '今日手神');
  assert.equal(gradeOf(400).name, '手稳');
  assert.equal(gradeOf(300).name, '尚可');
  assert.equal(gradeOf(100).name, '失了分寸');
});

test('gradeByKey：命中与未知兜底 C', () => {
  assert.equal(gradeByKey('S').min, 450);
  assert.equal(gradeByKey('C').key, 'C');
  assert.equal(gradeByKey('ZZ').key, 'C');
});

test('symbolString：严格 5 个符号且对应四档', () => {
  const s = symbolString(['perfect', 'good', 'near', 'perfect', 'miss']);
  assert.equal(s, '🎯🟠🟡🎯⚪');
  assert.equal([...s].length, 5);
  assert.equal(TIERS.length, 4);
  for (const t of TIERS) assert.ok(CONFIG.SYMBOLS[t]);
  assert.equal(symbolOf('miss'), '⚪');
});

test('tiersOfSymbols：五轮符号串反推环级（v0.4.15 历史回看）', () => {
  assert.deepEqual(tiersOfSymbols('🎯🟠🟡🎯⚪'), ['perfect', 'good', 'near', 'perfect', 'miss']);
  assert.deepEqual(tiersOfSymbols('🎯🎯🎯🎯🎯'), ['perfect', 'perfect', 'perfect', 'perfect', 'perfect']);
  // 未知符号兜底 miss
  assert.deepEqual(tiersOfSymbols('🎯🟠🟡🎯❓'), ['perfect', 'good', 'near', 'perfect', 'miss']);
  // 非 5 长度 / 非字符串 → []
  assert.deepEqual(tiersOfSymbols('🎯🟠🟡🎯'), []);
  assert.deepEqual(tiersOfSymbols('🎯🟠🟡🎯🎯🎯'), []);
  assert.deepEqual(tiersOfSymbols(''), []);
  assert.deepEqual(tiersOfSymbols(null), []);
  assert.deepEqual(tiersOfSymbols(undefined), []);
  assert.deepEqual(tiersOfSymbols(123), []);
});

test('handFeelWordOf：优先级 全 perfect → total=0 → 按评级', () => {
  const H = CONFIG.HAND_WORDS;
  // 全 perfect 优先于评级 S
  assert.equal(handFeelWordOf({ total: 500, gradeKey: 'S', rounds: ['perfect', 'perfect', 'perfect', 'perfect', 'perfect'] }), H.allPerfect);
  assert.equal(handFeelWordOf({ total: 500, gradeKey: 'S', rounds: ['perfect', 'perfect', 'perfect', 'perfect'] }), H.S);
  // total=0 优先于 grade C
  assert.equal(handFeelWordOf({ total: 0, gradeKey: 'C', rounds: ['miss', 'miss', 'miss', 'miss', 'miss'] }), H.zero);
  // S（非全 perfect，如 460）→ 手稳如尺
  assert.equal(handFeelWordOf({ total: 460, gradeKey: 'S', rounds: ['perfect', 'perfect', 'perfect', 'perfect', 'good'] }), H.S);
  assert.equal(handFeelWordOf({ total: 360, gradeKey: 'A', rounds: ['perfect', 'good', 'near', 'perfect', 'good'] }), H.A);
  assert.equal(handFeelWordOf({ total: 300, gradeKey: 'B', rounds: ['good', 'good', 'good', 'good', 'good'] }), H.B);
  assert.equal(handFeelWordOf({ total: 100, gradeKey: 'C', rounds: ['near', 'miss', 'miss', 'miss', 'miss'] }), H.C);
  // 未传 gradeKey 时由 total 推导
  assert.equal(handFeelWordOf({ total: 360, rounds: [] }), H.A);
  // 未知 gradeKey 兜底 C
  assert.equal(handFeelWordOf({ total: 123, gradeKey: 'ZZ', rounds: [] }), H.C);
});

test('isAllPerfect：严格 5 轮且全部 perfect（满分 500 / 纸屑礼花条件）', () => {
  assert.equal(isAllPerfect(['perfect', 'perfect', 'perfect', 'perfect', 'perfect']), true);
  // 含非 perfect 档位 → false
  assert.equal(isAllPerfect(['perfect', 'perfect', 'perfect', 'perfect', 'good']), false);
  assert.equal(isAllPerfect(['near', 'perfect', 'perfect', 'perfect', 'perfect']), false);
  assert.equal(isAllPerfect(['perfect', 'perfect', 'perfect', 'perfect', 'miss']), false);
  // 长度非 5 → false
  assert.equal(isAllPerfect(['perfect', 'perfect', 'perfect', 'perfect']), false);
  assert.equal(isAllPerfect(['perfect', 'perfect', 'perfect', 'perfect', 'perfect', 'perfect']), false);
  assert.equal(isAllPerfect([]), false);
  // 非数组/空值/字符串 → false
  assert.equal(isAllPerfect(null), false);
  assert.equal(isAllPerfect(undefined), false);
  assert.equal(isAllPerfect('perfect'), false);
  assert.equal(isAllPerfect('🎯🎯🎯🎯🎯'), false);
});

test('biasLabelOf：偏高/偏低/偏左/偏右符号约定', () => {
  assert.equal(biasLabelOf(0, 0), '正中');
  assert.equal(biasLabelOf(0.001, 0.02), '偏高');
  assert.equal(biasLabelOf(0.001, -0.02), '偏低');
  // xErr>0 靶在右 → 球落在靶心左侧
  assert.equal(biasLabelOf(0.03, 0.001), '偏左');
  assert.equal(biasLabelOf(-0.03, 0.001), '偏右');
  assert.equal(biasLabelOf(NaN, NaN), '未到靶面');
});

test('shotHintOf：perfect 空串；未到靶面/非法兜底力度提示', () => {
  assert.equal(shotHintOf({ tier: 'perfect', d: 0, reaches: true, xErr: 0, yErr: 0, round: ROUND }), '');
  assert.equal(shotHintOf({ tier: 'miss', d: Infinity, reaches: false, xErr: NaN, yErr: NaN, round: ROUND }), '未到靶面 · 力度再大些');
  assert.equal(shotHintOf({ tier: 'near', d: NaN, reaches: true, xErr: 0, yErr: 0, round: ROUND }), '未到靶面 · 力度再大些');
  assert.equal(shotHintOf({ tier: 'near', d: 0.05, reaches: true, xErr: 0, yErr: 0.05 }), '未到靶面 · 力度再大些'); // 无 round
});

test('shotHintOf：good / near / miss 两档近失短句（含偏差方向）', () => {
  // good：贴近靶心 vs 靠近内环边缘
  const goodNear = shotHintOf({ tier: 'good', d: ROUND.bull + (ROUND.inner - ROUND.bull) * 0.2, reaches: true, xErr: 0, yErr: 0.012, round: ROUND });
  assert.ok(goodNear.includes('本发偏高') && goodNear.includes('就差一点到靶心'));
  const goodFar = shotHintOf({ tier: 'good', d: ROUND.bull + (ROUND.inner - ROUND.bull) * 0.8, reaches: true, xErr: 0.02, yErr: 0.001, round: ROUND });
  assert.ok(goodFar.includes('本发偏左') && goodFar.includes('已进内环'));

  // near：贴近内环 vs 靠近外环
  const nearNear = shotHintOf({ tier: 'near', d: ROUND.inner + (ROUND.outer - ROUND.inner) * 0.2, reaches: true, xErr: 0, yErr: -0.03, round: ROUND });
  assert.ok(nearNear.includes('本发偏低') && nearNear.includes('离内环只差一点'));
  const nearFar = shotHintOf({ tier: 'near', d: ROUND.inner + (ROUND.outer - ROUND.inner) * 0.8, reaches: true, xErr: -0.03, yErr: 0.001, round: ROUND });
  assert.ok(nearFar.includes('本发偏右') && nearFar.includes('稳一稳就能进内环'));

  // miss：差一点上环 vs 离外环还差些
  const missEdge = shotHintOf({ tier: 'miss', d: ROUND.outer * 1.1, reaches: true, xErr: 0, yErr: 0.05, round: ROUND });
  assert.ok(missEdge.includes('本发偏高') && missEdge.includes('差一点就上环'));
  const missFar = shotHintOf({ tier: 'miss', d: ROUND.outer * 1.5, reaches: true, xErr: 0.05, yErr: 0.001, round: ROUND });
  assert.ok(missFar.includes('本发偏左') && missFar.includes('离外环还差些'));
});
