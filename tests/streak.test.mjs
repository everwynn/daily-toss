import test from 'node:test';
import assert from 'node:assert/strict';
import { dayDiff, nextStreak, displayStreak, settleStreak } from '../src/streak.js';

test('dayDiff：正负与跨月/跨年正确', () => {
  assert.equal(dayDiff('2026-12-24', '2026-12-23'), 1);
  assert.equal(dayDiff('2026-12-23', '2026-12-23'), 0);
  assert.equal(dayDiff('2026-12-23', '2026-12-24'), -1);
  assert.equal(dayDiff('2027-01-01', '2026-12-31'), 1);
  assert.equal(dayDiff('2027-02-01', '2027-01-31'), 1);
  assert.equal(dayDiff('2026-03-01', '2026-02-28'), 1);
});

test('nextStreak：首次完成为 1；连续 +1；断签归 1', () => {
  assert.equal(nextStreak({ streak: 0, lastCompletedDate: null, todayKey: '2026-12-23' }), 1);
  assert.equal(nextStreak({ streak: 1, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' }), 2);
  assert.equal(nextStreak({ streak: 7, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' }), 8);
  // 中间隔了一天 → 归 1
  assert.equal(nextStreak({ streak: 7, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23' }), 1);
  assert.equal(nextStreak({ streak: 7, lastCompletedDate: '2026-11-01', todayKey: '2026-12-23' }), 1);
});

test('nextStreak：同日重复调用幂等（不重复 +1）', () => {
  const args = { streak: 7, lastCompletedDate: '2026-12-23', todayKey: '2026-12-23' };
  assert.equal(nextStreak(args), 7);
  assert.equal(nextStreak(args), 7);
  // 同日但 streak 异常为 0 → 保底 1
  assert.equal(nextStreak({ streak: 0, lastCompletedDate: '2026-12-23', todayKey: '2026-12-23' }), 1);
});

test('nextStreak：跨月/跨年连续正确累加', () => {
  assert.equal(nextStreak({ streak: 3, lastCompletedDate: '2026-12-31', todayKey: '2027-01-01' }), 4);
  assert.equal(nextStreak({ streak: 3, lastCompletedDate: '2027-01-31', todayKey: '2027-02-01' }), 4);
  // 闰年 2/29 → 3/1
  assert.equal(nextStreak({ streak: 9, lastCompletedDate: '2028-02-29', todayKey: '2028-03-01' }), 10);
});

test('displayStreak：断签显示 0，当日/昨日完成显示 streak', () => {
  assert.equal(displayStreak({ streak: 0, lastCompletedDate: null, todayKey: '2026-12-23' }), 0);
  assert.equal(displayStreak({ streak: 7, lastCompletedDate: '2026-12-23', todayKey: '2026-12-23' }), 7);
  assert.equal(displayStreak({ streak: 7, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' }), 7);
  assert.equal(displayStreak({ streak: 7, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23' }), 0);
  assert.equal(displayStreak({ streak: 7, lastCompletedDate: '2026-11-01', todayKey: '2026-12-23' }), 0);
});

test('nextStreak / displayStreak：漏签恰好 1 天且持有护身符 → 连签保住', () => {
  // 漏 1 天无护身符 → 归 1
  assert.equal(nextStreak({ streak: 7, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23', charms: 0 }), 1);
  // 漏 1 天有护身符 → streak + 1
  assert.equal(nextStreak({ streak: 7, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23', charms: 1 }), 8);
  // 漏 ≥2 天有护身符也不救
  assert.equal(nextStreak({ streak: 7, lastCompletedDate: '2026-12-20', todayKey: '2026-12-23', charms: 2 }), 1);
  // 展示：漏 1 天有护身符 → 仍显示原连签；无护身符/漏 ≥2 天 → 0
  assert.equal(displayStreak({ streak: 7, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23', charms: 0 }), 0);
  assert.equal(displayStreak({ streak: 7, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23', charms: 1 }), 7);
  assert.equal(displayStreak({ streak: 7, lastCompletedDate: '2026-12-20', todayKey: '2026-12-23', charms: 2 }), 0);
});

test('settleStreak：首次/连续/同日幂等', () => {
  assert.deepEqual(
    settleStreak({ streak: 0, maxStreak: 0, charms: 0, lastCompletedDate: null, todayKey: '2026-12-23' }),
    { streak: 1, maxStreak: 1, charms: 0, charmUsed: false, charmEarned: false }
  );
  assert.deepEqual(
    settleStreak({ streak: 2, maxStreak: 5, charms: 0, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' }),
    { streak: 3, maxStreak: 5, charms: 0, charmUsed: false, charmEarned: false }
  );
  // 同日幂等：不 +1、不发放不消耗
  assert.deepEqual(
    settleStreak({ streak: 7, maxStreak: 7, charms: 1, lastCompletedDate: '2026-12-23', todayKey: '2026-12-23' }),
    { streak: 7, maxStreak: 7, charms: 1, charmUsed: false, charmEarned: false }
  );
  // 同日但 streak 异常为 0 → 保底 1
  assert.equal(
    settleStreak({ streak: 0, maxStreak: 0, charms: 0, lastCompletedDate: '2026-12-23', todayKey: '2026-12-23' }).streak,
    1
  );
});

test('settleStreak：每连续 7 天得 1 枚护身符，上限 2 枚不累积', () => {
  // 6 → 7：获得第 1 枚
  assert.deepEqual(
    settleStreak({ streak: 6, maxStreak: 6, charms: 0, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' }),
    { streak: 7, maxStreak: 7, charms: 1, charmUsed: false, charmEarned: true }
  );
  // 13 → 14：获得第 2 枚
  assert.deepEqual(
    settleStreak({ streak: 13, maxStreak: 13, charms: 1, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' }),
    { streak: 14, maxStreak: 14, charms: 2, charmUsed: false, charmEarned: true }
  );
  // 20 → 21：已满 2 枚不再累积
  assert.deepEqual(
    settleStreak({ streak: 20, maxStreak: 20, charms: 2, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' }),
    { streak: 21, maxStreak: 21, charms: 2, charmUsed: false, charmEarned: false }
  );
  // 非 7 倍数不发
  assert.equal(
    settleStreak({ streak: 7, maxStreak: 7, charms: 0, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' }).charmEarned,
    false
  );
});

test('settleStreak：漏签恰好 1 天 → 消耗 1 枚护身符并保住连签；本次到 7 倍数仍可再得', () => {
  // streak 2 → 3（漏 1 天，1 枚 → 0 枚）
  assert.deepEqual(
    settleStreak({ streak: 2, maxStreak: 2, charms: 1, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23' }),
    { streak: 3, maxStreak: 3, charms: 0, charmUsed: true, charmEarned: false }
  );
  // streak 6 → 7（漏 1 天）：消耗 1 枚后本次刚好 7 连 → 又获得 1 枚（净不变）
  assert.deepEqual(
    settleStreak({ streak: 6, maxStreak: 6, charms: 1, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23' }),
    { streak: 7, maxStreak: 7, charms: 1, charmUsed: true, charmEarned: true }
  );
  // streak 6 → 7（漏 1 天，持 2 枚）：消耗 1 得 1（净 2）
  assert.deepEqual(
    settleStreak({ streak: 6, maxStreak: 6, charms: 2, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23' }),
    { streak: 7, maxStreak: 7, charms: 2, charmUsed: true, charmEarned: true }
  );
});

test('settleStreak：漏签 ≥2 天或无护身符 → 重置为 1 且不消耗，maxStreak 保留', () => {
  // 漏 1 天但无护身符 → 重置 1
  assert.deepEqual(
    settleStreak({ streak: 6, maxStreak: 9, charms: 0, lastCompletedDate: '2026-12-21', todayKey: '2026-12-23' }),
    { streak: 1, maxStreak: 9, charms: 0, charmUsed: false, charmEarned: false }
  );
  // 漏 2 天（diff=3）有护身符也不消耗
  assert.deepEqual(
    settleStreak({ streak: 10, maxStreak: 10, charms: 2, lastCompletedDate: '2026-12-20', todayKey: '2026-12-23' }),
    { streak: 1, maxStreak: 10, charms: 2, charmUsed: false, charmEarned: false }
  );
  // 首次完成
  assert.deepEqual(
    settleStreak({ streak: 0, maxStreak: 0, charms: 2, lastCompletedDate: null, todayKey: '2026-12-23' }),
    { streak: 1, maxStreak: 1, charms: 2, charmUsed: false, charmEarned: false }
  );
});

test('settleStreak：入参越界/非法兜底（charms 钳位、NaN streak）', () => {
  const r = settleStreak({ streak: NaN, maxStreak: -1, charms: 9, lastCompletedDate: null, todayKey: '2026-12-23' });
  assert.equal(r.streak, 1);
  assert.equal(r.maxStreak, 1);
  assert.equal(r.charms, 2); // 钳位到上限
  const r2 = settleStreak({ streak: -3, maxStreak: 'x', charms: -2, lastCompletedDate: '2026-12-22', todayKey: '2026-12-23' });
  assert.equal(r2.streak, 1);
  assert.equal(r2.maxStreak, 1);
  assert.equal(r2.charms, 0);
});
