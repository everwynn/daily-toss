import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import {
  BACKUP_APP,
  BACKUP_FORMAT,
  BACKUP_ALG,
  BACKUP_HMAC_KEY,
  sha256Hex,
  hmacSha256Hex,
  canonicalJson,
  buildBackupExport,
  backupFileName,
  parseBackup,
  mergeBackupState,
} from '../src/backup.js';
import { defaultState, validateState } from '../src/storage.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const nodeSha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const nodeHmac = (key, msg) => createHmac('sha256', key).update(msg, 'utf8').digest('hex');

const hist = (date, total, gradeKey = 'A', symbols = '🎯🟠🟡🎯🟡') => ({ date, total, gradeKey, symbols });

const sampleToday = {
  dateKey: '2026-12-25',
  total: 360,
  gradeKey: 'A',
  symbols: '🎯🟠🟡🎯🟡',
  rounds: ['perfect', 'good', 'near', 'perfect', 'good'],
  finishedAt: 1735000000000,
  charmUsed: false,
  charmEarned: false,
};

const validProgress = {
  dateKey: '2026-12-25',
  currentRound: 2,
  shotsByRound: [['perfect'], ['good', 'near'], ['near'], [], []],
};

function sampleState(over = {}) {
  return {
    version: 1,
    streak: 3,
    maxStreak: 5,
    lastCompletedDate: '2026-12-25',
    history: [hist('2026-12-24', 300), hist('2026-12-25', 360)],
    soundOn: true,
    flags: { rulesSeen: true, firstShotTipSeen: true, onboardingSeen: true, windTipSeen: false, motionTipSeen: false },
    charms: 1,
    today: clone(sampleToday),
    progress: null,
    ...over,
  };
}

// 用公开常量手工构造合法签名信封（用于构造 data 非法的测试用例）
function signedEnvelope(data, app = BACKUP_APP, format = BACKUP_FORMAT) {
  return {
    app,
    format,
    exportedAt: 1735000000000,
    data,
    integrity: { alg: BACKUP_ALG, value: hmacSha256Hex(BACKUP_HMAC_KEY, canonicalJson({ app, format, data })) },
  };
}

// 2026-11-01 起第 day 天（1 起算）的日期串
function mkDate(day) {
  const dt = new Date(Date.UTC(2026, 10, day));
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${m}-${d}`;
}

// ---------- SHA-256 / HMAC-SHA256 ----------
test('sha256Hex：标准测试向量', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(
    sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
  );
});

test('sha256Hex：与 node:crypto 对拍（覆盖 0–130 字节分块边界与中文/emoji）', () => {
  for (let n = 0; n <= 130; n++) {
    const msg = 'x'.repeat(n);
    assert.equal(sha256Hex(msg), nodeSha256(msg), `len=${n}`);
  }
  for (const msg of ['一日一掂', '🎯🟠🟡', 'Daily Toss 2026', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64)]) {
    assert.equal(sha256Hex(msg), nodeSha256(msg), msg);
  }
});

test('hmacSha256Hex：与 node:crypto 对拍（含空 key、超长 key、中文 emoji）', () => {
  const cases = [
    ['', ''],
    ['key', 'The quick brown fox jumps over the lazy dog'],
    ['daily-toss-backup-integrity-v1', '{"app":"daily-toss","format":1}'],
    ['密钥', '一日一掂·存档🎯'],
    ['k'.repeat(63), 'short key boundary'],
    ['k'.repeat(64), 'exact block key boundary'],
    ['k'.repeat(65), 'long key must be hashed first'],
    ['k'.repeat(200), 'x'.repeat(500)],
  ];
  for (const [key, msg] of cases) {
    assert.equal(hmacSha256Hex(key, msg), nodeHmac(key, msg), `${key.slice(0, 12)} / ${msg.slice(0, 12)}`);
  }
});

test('hmacSha256Hex：输出恒为 64 位小写 hex', () => {
  const out = hmacSha256Hex(BACKUP_HMAC_KEY, 'abc');
  assert.match(out, /^[0-9a-f]{64}$/);
});

// ---------- canonicalJson ----------
test('canonicalJson：对象 key 递归排序，嵌套稳定', () => {
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(canonicalJson({ z: [{ y: 1, x: 2 }], a: { d: 4, c: 3 } }), '{"a":{"c":3,"d":4},"z":[{"x":2,"y":1}]}');
  const a = { b: { d: 1, c: 2 }, a: [3, 2, 1] };
  const b = { a: [3, 2, 1], b: { c: 2, d: 1 } };
  assert.equal(canonicalJson(a), canonicalJson(b));
});

test('canonicalJson：数组保序、跳过 undefined 属性、非有限数按 null', () => {
  assert.equal(canonicalJson([3, 1, 2]), '[3,1,2]');
  assert.equal(canonicalJson({ a: 1, b: undefined }), '{"a":1}');
  assert.equal(canonicalJson([undefined, 1]), '[null,1]');
  assert.equal(canonicalJson(null), 'null');
  assert.equal(canonicalJson(true), 'true');
  assert.equal(canonicalJson({ n: NaN, m: Infinity }), '{"m":null,"n":null}');
  assert.equal(canonicalJson('一日🎯'), '"一日🎯"');
});

// ---------- buildBackupExport ----------
test('buildBackupExport：信封结构与 integrity 字段', () => {
  const p = buildBackupExport(sampleState(), 1700000000000);
  assert.equal(p.app, 'daily-toss');
  assert.equal(p.format, 1);
  assert.equal(p.exportedAt, 1700000000000);
  assert.equal(p.integrity.alg, 'HMAC-SHA256');
  assert.match(p.integrity.value, /^[0-9a-f]{64}$/);
  assert.equal(p.integrity.value, hmacSha256Hex(BACKUP_HMAC_KEY, canonicalJson({ app: p.app, format: p.format, data: p.data })));
  assert.equal(p.data.version, 1);
  assert.equal(p.data.streak, 3);
  assert.equal(p.data.maxStreak, 5);
  assert.equal(p.data.lastCompletedDate, '2026-12-25');
  assert.equal(p.data.history.length, 2);
  assert.equal(p.data.soundOn, true);
  assert.equal(p.data.charms, 1);
  assert.deepEqual(p.data.today, sampleToday);
  assert.deepEqual(p.data.flags, sampleState().flags);
});

test('buildBackupExport：确定性——同输入同输出，exportedAt 不参与签名', () => {
  const st = sampleState();
  assert.deepEqual(buildBackupExport(st, 111), buildBackupExport(st, 111));
  assert.equal(buildBackupExport(st, 111).integrity.value, buildBackupExport(st, 222).integrity.value);
  assert.equal(buildBackupExport(st, 252).exportedAt, 252);
  // 非有限 now 回退当前时间（仍为整数 ms）
  assert.ok(Number.isInteger(buildBackupExport(st, NaN).exportedAt));
});

test('buildBackupExport：不含对局中状态（progress 不导出）', () => {
  const st = sampleState({ progress: validProgress });
  const p = buildBackupExport(st, 1);
  assert.equal('progress' in p.data, false);
  assert.equal('progress' in JSON.parse(JSON.stringify(p)).data, false);
});

test('buildBackupExport：脏数据先经 validateState 归一（非法回退/迁移）', () => {
  const dirty = {
    version: 1,
    streak: -3,
    maxStreak: 'x',
    history: [{ date: 'bad', total: 1 }, hist('2026-12-25', 360)],
    flags: { rulesSeen: true },
    charms: 99,
    progress: validProgress,
  };
  const p = buildBackupExport(dirty, 1);
  assert.equal(p.data.streak, 0);
  assert.equal(p.data.maxStreak, 0);
  assert.equal(p.data.history.length, 1);
  assert.equal(p.data.flags.rulesSeen, true);
  assert.equal(p.data.flags.onboardingSeen, true); // 旧存档迁移
  assert.equal(p.data.charms, 2); // 钳位到上限
  assert.equal('progress' in p.data, false);
  // 非对象输入 → 默认状态
  const d = buildBackupExport(null, 1);
  const expect = defaultState();
  delete expect.progress;
  assert.deepEqual(d.data, expect);
});

// ---------- backupFileName ----------
test('backupFileName：合法日期与兜底', () => {
  assert.equal(backupFileName('2026-12-25'), 'daily-toss-backup-2026-12-25.json');
  assert.equal(backupFileName('2026-1-5'), 'daily-toss-backup-unknown.json');
  assert.equal(backupFileName(''), 'daily-toss-backup-unknown.json');
  assert.equal(backupFileName(null), 'daily-toss-backup-unknown.json');
  assert.equal(backupFileName(20261225), 'daily-toss-backup-unknown.json');
});

// ---------- parseBackup ----------
test('parseBackup：导出 → 文本 → 导入 round-trip（缩进与紧凑 JSON 均可）', () => {
  const p = buildBackupExport(sampleState({ progress: validProgress }), 1700000000000);
  for (const text of [JSON.stringify(p, null, 2), JSON.stringify(p)]) {
    const r = parseBackup(text);
    assert.equal(r.ok, true);
    assert.deepEqual(r.data, p.data);
    assert.equal('progress' in r.data, false);
  }
});

test('parseBackup：invalid-json（空串/非 JSON/非字符串）', () => {
  for (const text of ['', '   ', 'not json', '{', null, undefined, 123, {}]) {
    const r = parseBackup(text);
    assert.equal(r.ok, false);
    assert.equal(r.error, 'invalid-json', String(text));
  }
});

test('parseBackup：unsupported（非对象/缺字段/app 或 format 不符）', () => {
  const p = buildBackupExport(sampleState(), 1);
  const cases = [
    '[]',
    '123',
    '"x"',
    'null',
    '{}',
    JSON.stringify({ ...p, app: 'other-app' }),
    JSON.stringify({ ...p, format: 2 }),
    JSON.stringify({ data: p.data, integrity: p.integrity }),
  ];
  for (const text of cases) {
    const r = parseBackup(text);
    assert.equal(r.ok, false);
    assert.equal(r.error, 'unsupported', text);
  }
});

test('parseBackup：invalid-integrity（缺失/结构/算法/hex 格式不符）', () => {
  const p = buildBackupExport(sampleState(), 1);
  const cases = [
    { ...p, integrity: undefined },
    { ...p, integrity: null },
    { ...p, integrity: 'x' },
    { ...p, integrity: { alg: 'SHA-256', value: p.integrity.value } },
    { ...p, integrity: { value: p.integrity.value } },
    { ...p, integrity: { alg: 'HMAC-SHA256', value: 'abc' } },
    { ...p, integrity: { alg: 'HMAC-SHA256', value: p.integrity.value.slice(0, 63) } },
    { ...p, integrity: { alg: 'HMAC-SHA256', value: p.integrity.value.toUpperCase() } },
    { ...p, integrity: { alg: 'HMAC-SHA256', value: p.integrity.value + '0' } },
    { ...p, integrity: { alg: 'HMAC-SHA256', value: 'z'.repeat(64) } },
  ];
  for (const obj of cases) {
    const r = parseBackup(JSON.stringify(obj));
    assert.equal(r.ok, false);
    assert.equal(r.error, 'invalid-integrity', JSON.stringify(obj.integrity));
  }
});

test('parseBackup：integrity-failed（数据被篡改/损坏）', () => {
  const p = buildBackupExport(sampleState(), 1);
  const tampered = [
    { ...p, data: { ...p.data, streak: p.data.streak + 1 } },
    { ...p, data: { ...p.data, maxStreak: 999 } },
    { ...p, data: { ...p.data, lastCompletedDate: '2026-12-26' } },
    { ...p, data: { ...p.data, history: [] } },
    { ...p, data: { ...p.data, charms: 2 } },
    { ...p, data: { ...p.data, today: null } },
    { ...p, data: { ...p.data, soundOn: false } },
  ];
  for (const obj of tampered) {
    const r = parseBackup(JSON.stringify(obj));
    assert.equal(r.ok, false);
    assert.equal(r.error, 'integrity-failed');
  }
  // 改签名为合法格式但不匹配
  const badSig = { ...p, integrity: { ...p.integrity, value: '0'.repeat(64) } };
  assert.equal(parseBackup(JSON.stringify(badSig)).error, 'integrity-failed');
  // 缺少 data 字段（签名按 {app,format} 重算不匹配）
  const noData = clone(p);
  delete noData.data;
  assert.equal(parseBackup(JSON.stringify(noData)).error, 'integrity-failed');
});

test('parseBackup：invalid-data（签名合法但 data 不是 v1 对象）', () => {
  for (const data of [null, undefined, 'x', 1, [], [1, 2], {}, { version: 2, streak: 1 }, { streak: 1 }]) {
    const env = signedEnvelope(data);
    const r = parseBackup(JSON.stringify(env));
    assert.equal(r.ok, false, JSON.stringify(data));
    assert.equal(r.error, 'invalid-data', JSON.stringify(data));
  }
});

test('parseBackup：签名合法但 data 携带 progress → 导入结果丢弃 progress', () => {
  const data = { ...sampleState(), progress: validProgress };
  const env = signedEnvelope(data);
  const r = parseBackup(JSON.stringify(env));
  assert.equal(r.ok, true);
  assert.equal('progress' in r.data, false);
  assert.equal(r.data.streak, 3);
});

// ---------- mergeBackupState ----------
test('mergeBackupState：空本地采纳远程成绩，保留本机声音设置', () => {
  const local = defaultState();
  const remote = sampleState({ soundOn: false });
  const merged = mergeBackupState(local, remote);
  assert.equal(merged.streak, 3);
  assert.equal(merged.maxStreak, 5);
  assert.equal(merged.lastCompletedDate, '2026-12-25');
  assert.equal(merged.history.length, 2);
  assert.deepEqual(merged.today, sampleToday);
  assert.equal(merged.charms, 1);
  assert.equal(merged.flags.rulesSeen, true);
  assert.equal(merged.flags.onboardingSeen, true);
  assert.equal(merged.flags.windTipSeen, false);
  assert.equal(merged.soundOn, true); // 本地默认 true，不被远程 false 覆盖
  assert.equal(merged.progress, null);
});

test('mergeBackupState：history 并集、同日取高分、升序', () => {
  const local = sampleState({
    history: [hist('2026-12-20', 200, 'B', 'local20'), hist('2026-12-22', 300, 'B', 'local22'), hist('2026-12-24', 350, 'A', 'local24')],
    today: null,
    lastCompletedDate: '2026-12-24',
  });
  const remote = {
    version: 1,
    history: [
      hist('2026-12-22', 280, 'B', 'remote22'),
      hist('2026-12-24', 420, 'A', 'remote24'),
      hist('2026-12-26', 100, 'C', 'remote26'),
    ],
  };
  const merged = mergeBackupState(local, remote);
  assert.deepEqual(
    merged.history.map((h) => [h.date, h.total]),
    [
      ['2026-12-20', 200],
      ['2026-12-22', 300],
      ['2026-12-24', 420],
      ['2026-12-26', 100],
    ]
  );
  assert.equal(merged.history[1].symbols, 'local22'); // 本地 300 > 远程 280
  assert.equal(merged.history[2].symbols, 'remote24'); // 远程 420 > 本地 350
});

test('mergeBackupState：history 同日同分保留本地', () => {
  const local = sampleState({ history: [hist('2026-12-22', 300, 'B', 'local')], today: null });
  const remote = { version: 1, history: [hist('2026-12-22', 300, 'B', 'remote')] };
  const merged = mergeBackupState(local, remote);
  assert.equal(merged.history.length, 1);
  assert.equal(merged.history[0].symbols, 'local');
});

test('mergeBackupState：history 合并后按日期保留最近 30 条', () => {
  const local = sampleState({
    history: Array.from({ length: 20 }, (_, i) => hist(mkDate(i + 1), 100)),
    today: null,
    lastCompletedDate: mkDate(20),
  });
  const remote = {
    version: 1,
    history: Array.from({ length: 20 }, (_, i) => hist(mkDate(i + 16), 100)),
  };
  const merged = mergeBackupState(local, remote);
  assert.equal(merged.history.length, 30);
  assert.equal(merged.history[0].date, mkDate(6));
  assert.equal(merged.history[29].date, mkDate(35));
  // 日期严格升序
  for (let i = 1; i < merged.history.length; i++) {
    assert.ok(merged.history[i - 1].date < merged.history[i].date);
  }
});

test('mergeBackupState：today 取更晚日期（双向）', () => {
  const local = sampleState({
    today: { ...sampleToday, dateKey: '2026-12-24', total: 500, gradeKey: 'S', symbols: 'local-today' },
    history: [hist('2026-12-24', 500, 'S', 'local-today')],
    lastCompletedDate: '2026-12-24',
  });
  const remote = {
    version: 1,
    today: { ...sampleToday, dateKey: '2026-12-25', total: 100, gradeKey: 'C', symbols: 'remote-today' },
    history: [hist('2026-12-25', 100, 'C', 'remote-today')],
  };
  const merged = mergeBackupState(local, remote);
  assert.equal(merged.today.dateKey, '2026-12-25');
  assert.equal(merged.today.total, 100);
  assert.equal(merged.today.symbols, 'remote-today');
  assert.deepEqual(merged.history.map((h) => h.date), ['2026-12-24', '2026-12-25']);

  // 本地 today 更新（12-25）、远程旧日期（12-24）→ 本地保留
  const merged2 = mergeBackupState(remote, local);
  assert.equal(merged2.today.dateKey, '2026-12-25');
  assert.equal(merged2.today.total, 100);
  assert.equal(merged2.today.symbols, 'remote-today');
});

test('mergeBackupState：today 同日取高分，同分保留本地；远程 today 补入 history', () => {
  const local = sampleState({
    today: { ...sampleToday, total: 300, symbols: 'local-today', gradeKey: 'B' },
    history: [],
  });
  const remote = {
    version: 1,
    today: { ...sampleToday, total: 420, symbols: 'remote-today', gradeKey: 'A' },
    history: [],
  };
  const m1 = mergeBackupState(local, remote);
  assert.equal(m1.today.total, 420);
  assert.equal(m1.today.symbols, 'remote-today');
  assert.equal(m1.history.length, 1);
  assert.equal(m1.history[0].total, 420);
  assert.equal(m1.history[0].symbols, 'remote-today');

  // 同分保留本地
  const remoteTie = { version: 1, today: { ...sampleToday, total: 300, symbols: 'remote-tie', gradeKey: 'B' }, history: [] };
  const m2 = mergeBackupState(local, remoteTie);
  assert.equal(m2.today.symbols, 'local-today');
  assert.equal(m2.history[0].symbols, 'local-today');

  // 本地 today 为空 → 采纳远程并补入 history
  const localNoToday = sampleState({ today: null, history: [hist('2026-12-20', 200)] });
  const m3 = mergeBackupState(localNoToday, remote);
  assert.equal(m3.today.total, 420);
  assert.deepEqual(m3.history.map((h) => h.date), ['2026-12-20', '2026-12-25']);
});

test('mergeBackupState：streak / lastCompletedDate 按更晚完成日；同日取较大 streak', () => {
  // 远程完成日更晚 → 远程 streak 生效；maxStreak 保留双方最大值
  const m1 = mergeBackupState(
    sampleState({ streak: 5, maxStreak: 9, lastCompletedDate: '2026-12-20', today: null }),
    { version: 1, streak: 2, maxStreak: 3, lastCompletedDate: '2026-12-25' }
  );
  assert.equal(m1.streak, 2);
  assert.equal(m1.lastCompletedDate, '2026-12-25');
  assert.equal(m1.maxStreak, 9);

  // 本地完成日更晚 → 本地 streak 生效；maxStreak 取远程更大值
  const m2 = mergeBackupState(
    sampleState({ streak: 4, maxStreak: 4, lastCompletedDate: '2026-12-25', today: null }),
    { version: 1, streak: 10, maxStreak: 10, lastCompletedDate: '2026-12-20' }
  );
  assert.equal(m2.streak, 4);
  assert.equal(m2.lastCompletedDate, '2026-12-25');
  assert.equal(m2.maxStreak, 10);

  // 同一完成日 → 取较大 streak，且 maxStreak ≥ streak
  const m3 = mergeBackupState(
    sampleState({ streak: 3, maxStreak: 3, lastCompletedDate: '2026-12-25', today: null }),
    { version: 1, streak: 6, maxStreak: 6, lastCompletedDate: '2026-12-25' }
  );
  assert.equal(m3.streak, 6);
  assert.equal(m3.lastCompletedDate, '2026-12-25');
  assert.equal(m3.maxStreak, 6);

  // 本地无完成日 → 远程提供；远程无完成日 → 本地保留
  const m4 = mergeBackupState(defaultState(), { version: 1, streak: 2, maxStreak: 2, lastCompletedDate: '2026-12-25' });
  assert.equal(m4.streak, 2);
  assert.equal(m4.lastCompletedDate, '2026-12-25');
  const m5 = mergeBackupState(sampleState({ today: null }), { version: 1 });
  assert.equal(m5.streak, 3);
  assert.equal(m5.lastCompletedDate, '2026-12-25');
});

test('mergeBackupState：charms 取大值且受上限钳位', () => {
  assert.equal(mergeBackupState(sampleState({ charms: 0 }), { version: 1, charms: 2 }).charms, 2);
  assert.equal(mergeBackupState(sampleState({ charms: 2 }), { version: 1, charms: 0 }).charms, 2);
  assert.equal(mergeBackupState(sampleState({ charms: 1 }), { version: 1, charms: 99 }).charms, 2);
});

test('mergeBackupState：flags 逐项 OR；soundOn 保留本地', () => {
  const local = sampleState({
    flags: { rulesSeen: false, firstShotTipSeen: false, onboardingSeen: false, windTipSeen: true, motionTipSeen: false },
    soundOn: false,
  });
  const remote = {
    version: 1,
    flags: { rulesSeen: true, firstShotTipSeen: false, onboardingSeen: true, windTipSeen: false, motionTipSeen: true },
    soundOn: true,
  };
  const merged = mergeBackupState(local, remote);
  assert.deepEqual(merged.flags, {
    rulesSeen: true,
    firstShotTipSeen: false,
    onboardingSeen: true,
    windTipSeen: true,
    motionTipSeen: true,
  });
  assert.equal(merged.soundOn, false);
  // 本地 soundOn true，远程 false → 仍保留本地 true
  assert.equal(mergeBackupState(sampleState({ soundOn: true }), { version: 1, soundOn: false }).soundOn, true);
});

test('mergeBackupState：保留本地 progress；同一天已完成则作废未完成进度', () => {
  const local = sampleState({ progress: validProgress, today: null, lastCompletedDate: '2026-12-24', history: [hist('2026-12-24', 300)] });
  // 远程今日（12-24）更早 → 进度保留
  const m1 = mergeBackupState(local, { version: 1, today: { ...sampleToday, dateKey: '2026-12-23', total: 200, gradeKey: 'B' } });
  assert.deepEqual(m1.progress, validProgress);
  // 远程无今日 → 进度保留
  const m2 = mergeBackupState(local, { version: 1, streak: 1 });
  assert.deepEqual(m2.progress, validProgress);
  // 远程 12-25 已完成 → 与本地进度同日，作废进度
  const m3 = mergeBackupState(local, { version: 1, today: sampleToday, lastCompletedDate: '2026-12-25' });
  assert.equal(m3.progress, null);
  assert.equal(m3.today.dateKey, '2026-12-25');
  // 远程 progress 字段被忽略（不会写入合并结果）
  const m4 = mergeBackupState(sampleState({ today: null }), { version: 1, progress: { ...validProgress, currentRound: 0 } });
  assert.equal(m4.progress, null);
});

test('mergeBackupState：不修改入参', () => {
  const local = sampleState({ progress: validProgress, history: [hist('2026-12-24', 300)] });
  const remote = sampleState({ streak: 9, history: [hist('2026-12-24', 450)] });
  const lSnap = clone(local);
  const rSnap = clone(remote);
  mergeBackupState(local, remote);
  assert.deepEqual(local, lSnap);
  assert.deepEqual(remote, rSnap);
});

test('mergeBackupState：复杂合并结果能通过 validateState（口径闭合）', () => {
  const local = sampleState({ progress: validProgress, today: null, history: [hist('2026-12-24', 300)] });
  const remote = buildBackupExport(
    sampleState({
      streak: 8,
      maxStreak: 12,
      lastCompletedDate: '2026-12-26',
      history: [hist('2026-12-24', 420), hist('2026-12-25', 360), hist('2026-12-26', 470, 'S')],
      today: { ...sampleToday, dateKey: '2026-12-26', total: 470, gradeKey: 'S' },
      charms: 2,
    }),
    1
  ).data;
  const merged = mergeBackupState(local, remote);
  assert.deepEqual(validateState(merged), merged);
  assert.equal(merged.streak, 8);
  assert.equal(merged.maxStreak, 12);
  assert.equal(merged.lastCompletedDate, '2026-12-26');
  assert.equal(merged.today.dateKey, '2026-12-26');
  assert.equal(merged.history.find((h) => h.date === '2026-12-24').total, 420);
  assert.deepEqual(merged.progress, validProgress); // 12-25 进行中进度保留（远程 12-26 已完成）
  assert.equal(merged.charms, 2);
});
