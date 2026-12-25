import test from 'node:test';
import assert from 'node:assert/strict';
import { shiftDateKey, recentDays, badgesOf, dayDetailOf } from '../src/progress.js';
import { defaultState } from '../src/storage.js';

test('shiftDateKey：跨月/跨年/闰年日期正确', () => {
  assert.equal(shiftDateKey('2026-12-23', 0), '2026-12-23');
  assert.equal(shiftDateKey('2026-12-23', -1), '2026-12-22');
  assert.equal(shiftDateKey('2027-01-01', -1), '2026-12-31');
  assert.equal(shiftDateKey('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDateKey('2028-03-01', -1), '2028-02-29');
  assert.equal(shiftDateKey('2026-03-01', -1), '2026-02-28');
});

test('recentDays：返回 7 天（从早到晚，最后一项为今天），空状态全灰', () => {
  const state = defaultState();
  const days = recentDays(state, '2026-12-24');
  assert.equal(days.length, 7);
  assert.equal(days[0].dateKey, '2026-12-18');
  assert.equal(days[6].dateKey, '2026-12-24');
  assert.equal(days[6].isToday, true);
  assert.ok(days.slice(0, 6).every((d) => d.isToday === false));
  assert.ok(days.every((d) => d.done === false && d.gradeKey === '' && d.total === null));
  assert.equal(days[6].day, 24);
  assert.equal(days[6].weekday, '四'); // 2026-12-24 周四
  assert.equal(days[0].weekday, '五'); // 2026-12-18 周五
});

test('recentDays：覆盖跨月；history 与今日 today 合并', () => {
  const state = defaultState();
  state.history = [
    { date: '2026-12-27', total: 360, gradeKey: 'A', symbols: '🎯🟠🟡🟡🟠' },
    { date: '2026-12-31', total: 460, gradeKey: 'S', symbols: '🎯🎯🎯🎯🟠' },
  ];
  // 今日 today 应被合并展示（即使 history 未含/已含）
  state.today = {
    dateKey: '2027-01-02',
    total: 250,
    gradeKey: 'B',
    symbols: '🟠🟡🟡🟡🟠',
    rounds: ['good', 'near', 'near', 'near', 'good'],
    finishedAt: 0,
    charmUsed: false,
    charmEarned: false,
  };
  const days = recentDays(state, '2027-01-02');
  assert.deepEqual(
    days.map((d) => d.dateKey),
    ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']
  );
  const byKey = Object.fromEntries(days.map((d) => [d.dateKey, d]));
  assert.equal(byKey['2026-12-27'].done, true);
  assert.equal(byKey['2026-12-27'].gradeKey, 'A');
  assert.equal(byKey['2026-12-27'].total, 360);
  assert.equal(byKey['2026-12-31'].gradeKey, 'S');
  assert.equal(byKey['2026-12-28'].done, false);
  assert.equal(byKey['2027-01-02'].done, true);
  assert.equal(byKey['2027-01-02'].gradeKey, 'B');
  assert.equal(byKey['2027-01-02'].isToday, true);
  assert.equal(byKey['2027-01-02'].day, 2);
});

test('recentDays：today.dateKey 不是今天时不合并', () => {
  const state = defaultState();
  state.today = {
    dateKey: '2026-12-20',
    total: 300,
    gradeKey: 'B',
    symbols: '🟠🟠🟠🟠🟠',
    rounds: ['good', 'good', 'good', 'good', 'good'],
    finishedAt: 0,
    charmUsed: false,
    charmEarned: false,
  };
  const days = recentDays(state, '2026-12-24');
  assert.ok(days.every((d) => d.done === false));
  assert.equal(days[6].isToday, true);
});

test('recentDays：EPOCH_DATE 之前全部标记 beforeStart（开服前占位）', () => {
  const state = defaultState();
  const days = recentDays(state, '2026-12-25');
  assert.equal(days.length, 7);
  assert.ok(days.every((d) => d.beforeStart === true));
  assert.equal(days[0].dateKey, '2026-12-19');
  assert.equal(days[6].dateKey, '2026-12-25');
  assert.equal(days[6].isToday, true);
  assert.ok(days.every((d) => d.done === false));
});

test('recentDays：上线首日 2027-01-01 仅今日 beforeStart=false', () => {
  const state = defaultState();
  const days = recentDays(state, '2027-01-01');
  assert.deepEqual(days.map((d) => d.beforeStart), [true, true, true, true, true, true, false]);
  assert.equal(days[0].dateKey, '2026-12-26');
  assert.equal(days[6].dateKey, '2027-01-01');
  assert.equal(days[6].isToday, true);
});

test('recentDays：开服前已完成优先——今日已完成 upcoming=false，其余未完成开服前日期仍占位', () => {
  const state = defaultState();
  state.today = {
    dateKey: '2026-12-25',
    total: 90,
    gradeKey: 'C',
    symbols: '🟠🟡⚪⚪⚪',
    rounds: ['good', 'near', 'miss', 'miss', 'miss'],
    finishedAt: 0,
    charmUsed: false,
    charmEarned: false,
  };
  const days = recentDays(state, '2026-12-25');
  assert.deepEqual(days.map((d) => d.upcoming), [true, true, true, true, true, true, false]);
  assert.equal(days[6].dateKey, '2026-12-25');
  assert.equal(days[6].isToday, true);
  assert.equal(days[6].done, true);
  assert.equal(days[6].gradeKey, 'C');
  assert.equal(days[6].beforeStart, true);
});

test('recentDays：开服前 history 已完成日期 upcoming=false，今日未完成仍占位', () => {
  const state = defaultState();
  state.history = [{ date: '2026-12-24', total: 360, gradeKey: 'A', symbols: '🎯🟠🟡🟡🟠' }];
  const days = recentDays(state, '2026-12-25');
  const byKey = Object.fromEntries(days.map((d) => [d.dateKey, d]));
  assert.equal(byKey['2026-12-24'].done, true);
  assert.equal(byKey['2026-12-24'].beforeStart, true);
  assert.equal(byKey['2026-12-24'].upcoming, false);
  assert.equal(byKey['2026-12-25'].done, false);
  assert.equal(byKey['2026-12-25'].beforeStart, true);
  assert.equal(byKey['2026-12-25'].upcoming, true);
  assert.equal(byKey['2026-12-25'].isToday, true);
});

test('recentDays：满 7 天（2027-01-07）及更晚全部 beforeStart=false', () => {
  const state = defaultState();
  assert.ok(recentDays(state, '2027-01-07').every((d) => d.beforeStart === false));
  const days = recentDays(state, '2027-01-30');
  assert.equal(days[0].dateKey, '2027-01-24');
  assert.ok(days.every((d) => d.beforeStart === false));
});

test('dayDetailOf：由 history 记录派生当日成绩模型（分数/评级/手感词/五轮环级）', () => {
  const model = dayDetailOf({ date: '2027-01-03', total: 460, gradeKey: 'S', symbols: '🎯🎯🎯🎯🟠' });
  assert.equal(model.dateKey, '2027-01-03');
  assert.equal(model.weekday, '日'); // 2027-01-03 周日
  assert.equal(model.puzzleNumber, 3);
  assert.equal(model.total, 460);
  assert.equal(model.gradeKey, 'S');
  assert.equal(model.gradeName, '今日手神');
  assert.equal(model.handWord, '手稳如尺');
  assert.deepEqual(model.tiers, ['perfect', 'perfect', 'perfect', 'perfect', 'good']);
  assert.equal(model.perfect, false);
  assert.equal(model.symbols, '🎯🎯🎯🎯🟠');
});

test('dayDetailOf：满分 500 全 perfect → 手感词「一掂不差」且 perfect=true；0 分 → 今日手滑', () => {
  const full = dayDetailOf({ date: '2027-01-01', total: 500, gradeKey: 'S', symbols: '🎯🎯🎯🎯🎯' });
  assert.equal(full.perfect, true);
  assert.equal(full.handWord, '一掂不差');
  assert.equal(full.puzzleNumber, 1);
  const zero = dayDetailOf({ date: '2027-01-02', total: 0, gradeKey: 'C', symbols: '⚪⚪⚪⚪⚪' });
  assert.equal(zero.perfect, false);
  assert.equal(zero.handWord, '今日手滑');
  assert.deepEqual(zero.tiers, ['miss', 'miss', 'miss', 'miss', 'miss']);
});

test('dayDetailOf：兼容 today 形状（dateKey）与缺省 gradeKey；异常输入返回 null', () => {
  const t = dayDetailOf({ dateKey: '2026-12-25', total: 300, symbols: '🟠🟠🟠🟠🟠' });
  assert.equal(t.dateKey, '2026-12-25');
  assert.equal(t.gradeKey, 'B');
  assert.equal(t.gradeName, '尚可');
  assert.equal(t.weekday, '五');
  // symbols 非法/缺失 → tiers 空数组、不命中满分
  const bad = dayDetailOf({ date: '2027-01-05', total: 120, gradeKey: 'C', symbols: 'xx' });
  assert.deepEqual(bad.tiers, []);
  assert.equal(bad.perfect, false);
  assert.equal(bad.handWord, '手生了些');
  // 非法输入
  assert.equal(dayDetailOf(null), null);
  assert.equal(dayDetailOf(undefined), null);
  assert.equal(dayDetailOf({}), null);
  assert.equal(dayDetailOf({ date: '2027/01/05', total: 100, gradeKey: 'C', symbols: '' }), null);
  assert.equal(dayDetailOf({ date: '2027-01-05', total: 'x', gradeKey: 'C', symbols: '' }), null);
});

test('badgesOf：按 maxStreak 点亮 初掂/三连掂/七日成习', () => {
  const mk = (maxStreak) => badgesOf({ maxStreak }).map((b) => b.earned);
  assert.deepEqual(mk(0), [false, false, false]);
  assert.deepEqual(mk(1), [true, false, false]);
  assert.deepEqual(mk(2), [true, false, false]);
  assert.deepEqual(mk(3), [true, true, false]);
  assert.deepEqual(mk(6), [true, true, false]);
  assert.deepEqual(mk(7), [true, true, true]);
  assert.deepEqual(mk(99), [true, true, true]);
  // 非法值安全兜底
  assert.deepEqual(badgesOf(null).map((b) => b.earned), [false, false, false]);
  assert.deepEqual(badgesOf({ maxStreak: 'x' }).map((b) => b.earned), [false, false, false]);
  assert.deepEqual(badgesOf({ maxStreak: -5 }).map((b) => b.earned), [false, false, false]);
  // 返回徽章元信息（id/icon/name/hint）
  const full = badgesOf({ maxStreak: 7 });
  assert.equal(full.length, 3);
  assert.deepEqual(full.map((b) => b.name), ['初掂', '三连掂', '七日成习']);
  assert.deepEqual(full.map((b) => b.icon), ['🎯', '🔥', '🌱']);
  assert.deepEqual(full.map((b) => b.minStreak), [1, 3, 7]);
});
