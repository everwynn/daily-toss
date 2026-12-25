import test from 'node:test';
import assert from 'node:assert/strict';
import { fnv1a, mulberry32, lerp, clamp } from '../src/prng.js';

test('fnv1a：同一字符串确定、不同字符串不同、uint32 范围', () => {
  assert.equal(fnv1a('daily-toss-v1:2026-12-23'), fnv1a('daily-toss-v1:2026-12-23'));
  assert.notEqual(fnv1a('2026-12-23'), fnv1a('2026-12-24'));
  assert.notEqual(fnv1a('a'), fnv1a('b'));
  const h = fnv1a('每天一次出手');
  assert.ok(Number.isInteger(h) && h >= 0 && h <= 0xffffffff);
});

test('fnv1a：空串返回初始偏移基值', () => {
  assert.equal(fnv1a(''), 0x811c9dc5);
});

test('mulberry32：同种子序列完全一致且落在 [0,1)', () => {
  const a = mulberry32(12345);
  const b = mulberry32(12345);
  for (let i = 0; i < 100; i++) {
    const x = a();
    const y = b();
    assert.equal(x, y);
    assert.ok(x >= 0 && x < 1);
  }
});

test('mulberry32：不同种子序列不同', () => {
  const a = mulberry32(1);
  const b = mulberry32(2);
  const seqA = Array.from({ length: 8 }, a);
  const seqB = Array.from({ length: 8 }, b);
  assert.notDeepEqual(seqA, seqB);
});

test('lerp / clamp', () => {
  assert.equal(lerp(0, 10, 0), 0);
  assert.equal(lerp(0, 10, 0.5), 5);
  assert.equal(lerp(0.3, 0.42, 1), 0.42);
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(clamp(0.5, 0, 1), 0.5);
});
