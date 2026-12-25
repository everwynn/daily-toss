import test from 'node:test';
import assert from 'node:assert/strict';
import { utc8DateKey, dateKeyToMs, puzzleNumberFor, msToNextUtc8Midnight, formatCountdown } from '../src/date.js';
import { CONFIG } from '../src/config.js';

test('utc8DateKey：UTC+8 边界与设备时区无关', () => {
  // 2026-12-23 15:59:59 UTC = 2026-12-23 23:59:59 UTC+8
  assert.equal(utc8DateKey(Date.UTC(2026, 11, 23, 15, 59, 59)), '2026-12-23');
  // 2026-12-23 16:00:00 UTC = 2026-12-24 00:00:00 UTC+8
  assert.equal(utc8DateKey(Date.UTC(2026, 11, 23, 16, 0, 0)), '2026-12-24');
  // 2026-12-23 00:00:00 UTC = 2026-12-23 08:00 UTC+8
  assert.equal(utc8DateKey(Date.UTC(2026, 11, 23, 0, 0, 0)), '2026-12-23');
});

test('puzzleNumberFor：锚点日为 #001，逐日 +1，跨月/跨年正确', () => {
  const epoch = CONFIG.EPOCH_DATE;
  const plus = (days) => new Date(dateKeyToMs(epoch) + days * 86400000).toISOString().slice(0, 10);

  // 默认锚点取自 CONFIG.EPOCH_DATE：改配置一处即可，无需同步改测试日期
  assert.equal(puzzleNumberFor(epoch), 1);
  assert.equal(puzzleNumberFor(plus(1)), 2);
  assert.equal(puzzleNumberFor(plus(9)), 10);
  assert.equal(puzzleNumberFor(plus(30)), 31);
  assert.equal(puzzleNumberFor(plus(365)), 366);
  assert.equal(puzzleNumberFor(plus(-1)), 0);
  assert.equal(puzzleNumberFor(plus(-30)), -29);

  // 显式锚点：跨月 / 跨年 / 前一天与 CONFIG.EPOCH_DATE 无关
  assert.equal(puzzleNumberFor('2027-02-01', '2027-01-31'), 2);
  assert.equal(puzzleNumberFor('2028-01-01', '2027-12-31'), 2);
  assert.equal(puzzleNumberFor('2028-01-01', '2027-01-01'), 366);
  assert.equal(puzzleNumberFor('2027-01-01', '2027-01-02'), 0);
});

test('dateKeyToMs 与 dateKey 互逆', () => {
  assert.equal(new Date(dateKeyToMs('2026-12-23')).toISOString().slice(0, 10), '2026-12-23');
});

test('msToNextUtc8Midnight：23:59:59 剩 1s，00:00 整剩 24h', () => {
  // 2026-12-23 23:59:59 UTC+8 = 15:59:59 UTC
  assert.equal(msToNextUtc8Midnight(Date.UTC(2026, 11, 23, 15, 59, 59)), 1000);
  // 2026-12-24 00:00:00 UTC+8 = 16:00:00 UTC (前一天)
  assert.equal(msToNextUtc8Midnight(Date.UTC(2026, 11, 23, 16, 0, 0)), 86400000);
  // 2026-12-23 12:00:00 UTC+8 = 04:00:00 UTC
  assert.equal(msToNextUtc8Midnight(Date.UTC(2026, 11, 23, 4, 0, 0)), 12 * 3600 * 1000);
});

test('formatCountdown：补零与边界', () => {
  assert.equal(formatCountdown(0), '00:00:00');
  assert.equal(formatCountdown(999), '00:00:00');
  assert.equal(formatCountdown(1000), '00:00:01');
  assert.equal(formatCountdown(3600000 + 62000), '01:01:02');
  assert.equal(formatCountdown(23 * 3600000 + 59 * 60000 + 59000), '23:59:59');
  assert.equal(formatCountdown(-500), '00:00:00');
});
