import test from 'node:test';
import assert from 'node:assert/strict';
import { createRun, registerShot, advanceRound, serializeProgress, restoreRun, roundTiersOf, completeDay } from '../src/state.js';
import { defaultState } from '../src/storage.js';
import { generateDaily } from '../src/daily.js';

const DAILY = generateDaily('2026-12-23');

test('createRun：初始状态（第 0 轮、0 发、5 轮空成绩）', () => {
  const run = createRun(DAILY);
  assert.equal(run.currentRound, 0);
  assert.equal(run.shotsInRound, 0);
  assert.deepEqual(run.bestTierPerRound, [null, null, null, null, null]);
  assert.deepEqual(run.shotsByRound, [[], [], [], [], []]);
  assert.equal(run.done, false);
});

test('registerShot：3 发未满不锁；满 3 发锁；PERFECT 提前锁', () => {
  const run = createRun(DAILY);
  let r = registerShot(run, 'near');
  assert.equal(r.best, 'near');
  assert.equal(r.locked, false);
  r = registerShot(run, 'good');
  assert.equal(r.best, 'good');
  assert.equal(r.locked, false);
  r = registerShot(run, 'miss');
  assert.equal(r.best, 'good');
  assert.equal(r.locked, true);
  assert.equal(run.shotsInRound, 3);

  const run2 = createRun(DAILY);
  registerShot(run2, 'good');
  const p = registerShot(run2, 'perfect');
  assert.equal(p.best, 'perfect');
  assert.equal(p.locked, true); // PERFECT 立即锁定
});

test('advanceRound：R1→R5 推进，第 5 轮结束 done=true', () => {
  const run = createRun(DAILY);
  for (let i = 0; i < 4; i++) {
    registerShot(run, 'perfect');
    assert.equal(advanceRound(run), false);
    assert.equal(run.currentRound, i + 1);
    assert.equal(run.shotsInRound, 0);
  }
  registerShot(run, 'good');
  assert.equal(advanceRound(run), true);
  assert.equal(run.done, true);
  assert.equal(run.currentRound, 4);
});

test('roundTiersOf：未完成轮兜底 miss，已有成绩保留', () => {
  const run = createRun(DAILY);
  run.bestTierPerRound = ['perfect', 'good', null, null, null];
  assert.deepEqual(roundTiersOf(run), ['perfect', 'good', 'miss', 'miss', 'miss']);
});

test('serializeProgress / restoreRun：完整往返一致', () => {
  const run = createRun(DAILY);
  registerShot(run, 'good');
  registerShot(run, 'near');
  advanceRound(run);
  registerShot(run, 'perfect');
  advanceRound(run);
  registerShot(run, 'miss'); // R3 第 1 发

  const progress = serializeProgress(run);
  assert.equal(progress.dateKey, DAILY.dateKey);
  assert.equal(progress.currentRound, 2);

  const restored = restoreRun(DAILY, progress);
  assert.ok(restored);
  assert.equal(restored.currentRound, 2);
  assert.equal(restored.shotsInRound, 1);
  assert.deepEqual(restored.shotsByRound, run.shotsByRound);
  assert.deepEqual(restored.bestTierPerRound, run.bestTierPerRound);
});

test('restoreRun：跨日 progress 作废返回 null（AC-18）', () => {
  const run = createRun(DAILY);
  const progress = serializeProgress(run);
  const otherDay = generateDaily('2026-12-24');
  assert.equal(restoreRun(otherDay, progress), null);
});

test('restoreRun：非法结构返回 null', () => {
  assert.equal(restoreRun(DAILY, null), null);
  assert.equal(restoreRun(DAILY, {}), null);
  assert.equal(restoreRun(DAILY, { dateKey: DAILY.dateKey, currentRound: 9, shotsByRound: [[], [], [], [], []] }), null);
  assert.equal(restoreRun(DAILY, { dateKey: DAILY.dateKey, currentRound: 0, shotsByRound: [[], [], [], []] }), null);
  assert.equal(
    restoreRun(DAILY, { dateKey: DAILY.dateKey, currentRound: 0, shotsByRound: [['hack'], [], [], [], []] }),
    null
  );
});

test('restoreRun：当前轮已锁定（3 发或 PERFECT）视为非法进行中状态', () => {
  // 已满 3 发
  const full = { dateKey: DAILY.dateKey, currentRound: 0, shotsByRound: [['miss', 'miss', 'miss'], [], [], [], []] };
  assert.equal(restoreRun(DAILY, full), null);
  // 已 PERFECT
  const perfect = { dateKey: DAILY.dateKey, currentRound: 1, shotsByRound: [['good'], ['perfect'], [], [], []] };
  assert.equal(restoreRun(DAILY, perfect), null);
});

test('completeDay：总分/评级/符号/streak/history 写入且清 progress', () => {
  const state = defaultState();
  state.progress = { dateKey: '2026-12-23', currentRound: 2, shotsByRound: [[], [], [], [], []] };
  const today = completeDay(state, '2026-12-23', ['perfect', 'good', 'near', 'perfect', 'good'], 1700000000000);
  assert.equal(today.total, 100 + 60 + 30 + 100 + 60);
  assert.equal(today.gradeKey, 'A');
  assert.equal(today.symbols, '🎯🟠🟡🎯🟠');
  assert.equal(state.streak, 1);
  assert.equal(state.maxStreak, 1);
  assert.equal(state.lastCompletedDate, '2026-12-23');
  assert.equal(state.progress, null);
  assert.equal(state.history.length, 1);
  assert.deepEqual(state.history[0], { date: '2026-12-23', total: 350, gradeKey: 'A', symbols: '🎯🟠🟡🎯🟠' });
  assert.equal(state.today.finishedAt, 1700000000000);
});

test('completeDay：连续两天 streak +1，maxStreak 保留最大值', () => {
  const state = defaultState();
  completeDay(state, '2026-12-22', ['perfect', 'perfect', 'perfect', 'perfect', 'perfect']);
  assert.equal(state.streak, 1);
  assert.equal(state.maxStreak, 1);
  assert.equal(state.today.gradeKey, 'S');
  completeDay(state, '2026-12-23', ['good', 'good', 'good', 'good', 'good']);
  assert.equal(state.streak, 2);
  assert.equal(state.maxStreak, 2);
  assert.equal(state.today.total, 300);
  assert.equal(state.history.length, 2);
  // 断签：隔一天再完成 → streak 归 1，maxStreak 保留 2
  completeDay(state, '2026-12-25', ['miss', 'miss', 'miss', 'miss', 'miss']);
  assert.equal(state.streak, 1);
  assert.equal(state.maxStreak, 2);
  assert.equal(state.today.gradeKey, 'C');
  assert.equal(state.history.length, 3);
});

test('completeDay：history 超过 30 条只保留最近 30', () => {
  const state = defaultState();
  for (let i = 0; i < 35; i++) {
    const d = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
    completeDay(state, d, ['near', 'near', 'near', 'near', 'near']);
  }
  assert.equal(state.history.length, 30);
  assert.equal(state.history[29].date, '2026-11-04');
});

test('completeDay：空/null 轮成绩兜底 miss，不崩溃', () => {
  const state = defaultState();
  const today = completeDay(state, '2026-12-23', [null, undefined, 'perfect', null, 'near']);
  assert.equal(today.total, 130);
  assert.equal(today.symbols, '⚪⚪🎯⚪🟡');
});

test('completeDay：同日重复调用幂等（不重复追加 history、不重复累加 streak）', () => {
  const state = defaultState();
  const first = completeDay(state, '2026-12-23', ['perfect', 'good', 'near', 'perfect', 'good'], 1700000000000);
  const second = completeDay(state, '2026-12-23', ['miss', 'miss', 'miss', 'miss', 'miss'], 1700000099999);
  assert.deepEqual(second, first);
  assert.equal(state.streak, 1);
  assert.equal(state.maxStreak, 1);
  assert.equal(state.history.length, 1);
  assert.equal(state.today.total, 350);
  assert.equal(state.today.finishedAt, 1700000000000);
});

test('completeDay：连续 7 天 → 获得 1 枚护身符，today.charmEarned=true', () => {
  const state = defaultState();
  const days = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'];
  for (const d of days) completeDay(state, d, ['good', 'good', 'good', 'good', 'good']);
  assert.equal(state.streak, 6);
  assert.equal(state.charms, 0);
  const today = completeDay(state, '2026-12-23', ['perfect', 'perfect', 'perfect', 'perfect', 'perfect']);
  assert.equal(state.streak, 7);
  assert.equal(state.charms, 1);
  assert.equal(today.charmEarned, true);
  assert.equal(today.charmUsed, false);
});

test('completeDay：漏签恰好 1 天且持有护身符 → 自动消耗 1 枚，保住连签', () => {
  const state = defaultState();
  // 造出 streak 2 且持 1 枚护身符（直接置位，专注测试抵扣路径）
  state.streak = 2;
  state.maxStreak = 2;
  state.charms = 1;
  state.lastCompletedDate = '2026-12-21';
  const today = completeDay(state, '2026-12-23', ['good', 'good', 'good', 'good', 'good']);
  assert.equal(state.streak, 3);
  assert.equal(state.charms, 0);
  assert.equal(state.lastCompletedDate, '2026-12-23');
  assert.equal(today.charmUsed, true);
  assert.equal(today.charmEarned, false);
  assert.equal(state.maxStreak, 3);
});

test('completeDay：漏签 ≥2 天不消耗护身符、连签重置为 1，maxStreak 保留', () => {
  const state = defaultState();
  state.streak = 9;
  state.maxStreak = 9;
  state.charms = 2;
  state.lastCompletedDate = '2026-12-20';
  const today = completeDay(state, '2026-12-23', ['miss', 'miss', 'miss', 'miss', 'miss']);
  assert.equal(state.streak, 1);
  assert.equal(state.maxStreak, 9);
  assert.equal(state.charms, 2);
  assert.equal(today.charmUsed, false);
  assert.equal(today.charmEarned, false);
});

test('completeDay：普通日 today 带 charmUsed=false / charmEarned=false', () => {
  const state = defaultState();
  const today = completeDay(state, '2026-12-23', ['near', 'near', 'near', 'near', 'near']);
  assert.equal(today.charmUsed, false);
  assert.equal(today.charmEarned, false);
});
