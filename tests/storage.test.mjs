import test from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, defaultState, validateState, createStorage } from '../src/storage.js';

function mockBackend(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function brokenBackend() {
  return {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('denied');
    },
    removeItem() {
      throw new Error('denied');
    },
  };
}

const validToday = {
  dateKey: '2026-12-23',
  total: 360,
  gradeKey: 'A',
  symbols: '🎯🟠🟡🎯🟡',
  rounds: ['perfect', 'good', 'near', 'perfect', 'good'],
  finishedAt: 1735000000000,
  charmUsed: false,
  charmEarned: false,
};

const validProgress = {
  dateKey: '2026-12-23',
  currentRound: 2,
  shotsByRound: [['perfect'], ['good', 'near'], ['near'], [], []],
};

test('defaultState：完整默认结构', () => {
  const s = defaultState();
  assert.equal(s.version, 1);
  assert.equal(s.streak, 0);
  assert.equal(s.maxStreak, 0);
  assert.equal(s.lastCompletedDate, null);
  assert.deepEqual(s.history, []);
  assert.equal(s.soundOn, true);
  assert.deepEqual(s.flags, {
    rulesSeen: false,
    firstShotTipSeen: false,
    onboardingSeen: false,
    windTipSeen: false,
    motionTipSeen: false,
  });
  assert.equal(s.charms, 0);
  assert.equal(s.today, null);
  assert.equal(s.progress, null);
});

test('validateState：非对象/空/版本不符 → 默认值', () => {
  assert.deepEqual(validateState(null), defaultState());
  assert.deepEqual(validateState(undefined), defaultState());
  assert.deepEqual(validateState('x'), defaultState());
  assert.deepEqual(validateState([]), defaultState());
  assert.deepEqual(validateState({ version: 2, streak: 5 }), defaultState());
  assert.deepEqual(validateState({ streak: 5 }), defaultState()); // 缺 version
});

test('validateState：合法完整状态完整保留', () => {
  const raw = {
    version: 1,
    streak: 7,
    maxStreak: 10,
    lastCompletedDate: '2026-12-23',
    history: [{ date: '2026-12-23', total: 360, gradeKey: 'A', symbols: '🎯🟠🟡🎯🟡' }],
    soundOn: false,
    flags: { rulesSeen: true, firstShotTipSeen: true, onboardingSeen: true, windTipSeen: true, motionTipSeen: true },
    charms: 2,
    today: validToday,
    progress: validProgress,
  };
  const s = validateState(raw);
  assert.equal(s.streak, 7);
  assert.equal(s.maxStreak, 10);
  assert.equal(s.lastCompletedDate, '2026-12-23');
  assert.equal(s.history.length, 1);
  assert.equal(s.soundOn, false);
  assert.equal(s.flags.rulesSeen, true);
  assert.equal(s.flags.firstShotTipSeen, true);
  assert.equal(s.flags.onboardingSeen, true);
  assert.equal(s.flags.windTipSeen, true);
  assert.equal(s.flags.motionTipSeen, true);
  assert.equal(s.charms, 2);
  assert.deepEqual(s.today, validToday);
  assert.deepEqual(s.progress, validProgress);
});

test('validateState：非法字段逐项回退默认（AC-20）', () => {
  const s = validateState({
    version: 1,
    streak: -3,
    maxStreak: 'many',
    lastCompletedDate: '2026/12/23',
    soundOn: 'yes',
    history: 'not-array',
    flags: { rulesSeen: 'true', firstShotTipSeen: 1 },
  });
  assert.equal(s.streak, 0);
  assert.equal(s.maxStreak, 0);
  assert.equal(s.lastCompletedDate, null);
  assert.equal(s.soundOn, true);
  assert.deepEqual(s.history, []);
  assert.deepEqual(s.flags, {
    rulesSeen: false,
    firstShotTipSeen: false,
    onboardingSeen: false,
    windTipSeen: false,
    motionTipSeen: false,
  });
  assert.equal(s.charms, 0);
});

test('validateState：maxStreak 小于 streak 时自动修正', () => {
  const s = validateState({ version: 1, streak: 9, maxStreak: 2 });
  assert.equal(s.streak, 9);
  assert.equal(s.maxStreak, 9);
});

test('validateState：history 过滤非法项并截断 30 条', () => {
  const history = [];
  for (let i = 0; i < 40; i++) {
    const d = new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
    history.push({ date: d, total: 300 + i, gradeKey: 'B', symbols: '🟠🟠🟠🟠🟠' });
  }
  history.push({ date: 'bad', total: 100, gradeKey: 'B', symbols: '' });
  history.push({ date: '2026-12-01', total: 999, gradeKey: 'B', symbols: '' }); // total > 500
  history.push(null);
  const s = validateState({ version: 1, history });
  assert.equal(s.history.length, 30);
  // 保留最后 30 条合法项
  assert.equal(s.history[0].total, 310);
  assert.equal(s.history[s.history.length - 1].total, 339);
});

test('validateState：today 非法 → null；缺 finishedAt → 0', () => {
  assert.equal(validateState({ version: 1, today: { ...validToday, total: 501 } }).today, null);
  assert.equal(validateState({ version: 1, today: { ...validToday, rounds: ['perfect'] } }).today, null);
  assert.equal(validateState({ version: 1, today: { ...validToday, rounds: ['x', 'y', 'z', 'a', 'b'] } }).today, null);
  assert.equal(validateState({ version: 1, today: { ...validToday, dateKey: 'x' } }).today, null);
  const noTs = validateState({ version: 1, today: { ...validToday, finishedAt: 'now' } });
  assert.equal(noTs.today.finishedAt, 0);
  assert.equal(noTs.today.total, 360);
});

test('validateState：progress 非法 → null', () => {
  assert.equal(validateState({ version: 1, progress: { ...validProgress, currentRound: 5 } }).progress, null);
  assert.equal(validateState({ version: 1, progress: { ...validProgress, currentRound: -1 } }).progress, null);
  assert.equal(validateState({ version: 1, progress: { ...validProgress, shotsByRound: [] } }).progress, null);
  assert.equal(
    validateState({ version: 1, progress: { ...validProgress, shotsByRound: [['perfect'], [], [], [], ['a', 'b', 'c', 'd']] } }).progress,
    null
  );
  // 超过 3 发不合法
  assert.equal(
    validateState({ version: 1, progress: { ...validProgress, shotsByRound: [['miss', 'miss', 'miss', 'miss'], [], [], [], []] } }).progress,
    null
  );
});

test('validateState：progress 当前轮已锁定（3 发或 perfect）→ 丢弃 progress', () => {
  const full = {
    dateKey: '2026-12-23',
    currentRound: 1,
    shotsByRound: [['perfect'], ['miss', 'miss', 'miss'], [], [], []],
  };
  assert.equal(validateState({ version: 1, progress: full }).progress, null);
  const perfect = {
    dateKey: '2026-12-23',
    currentRound: 0,
    shotsByRound: [['good', 'perfect'], [], [], [], []],
  };
  assert.equal(validateState({ version: 1, progress: perfect }).progress, null);
  // 非当前轮锁定不影响恢复（只校验当前轮）
  const prevLocked = {
    dateKey: '2026-12-23',
    currentRound: 2,
    shotsByRound: [['miss', 'miss', 'miss'], ['perfect'], ['near'], [], []],
  };
  const s = validateState({ version: 1, progress: prevLocked });
  assert.deepEqual(s.progress, prevLocked);
});

test('validateState：charms 越界钳位/非法回退（AC-25）', () => {
  assert.equal(validateState({ version: 1, charms: 9 }).charms, 2);
  assert.equal(validateState({ version: 1, charms: 2 }).charms, 2);
  assert.equal(validateState({ version: 1, charms: 0 }).charms, 0);
  assert.equal(validateState({ version: 1, charms: -1 }).charms, 0);
  assert.equal(validateState({ version: 1, charms: 1.5 }).charms, 0);
  assert.equal(validateState({ version: 1, charms: '2' }).charms, 0);
  assert.equal(validateState({ version: 1 }).charms, 0); // 旧存档缺省 → 0
});

test('validateState：旧存档迁移与 flags 扩展（v0.3）', () => {
  // 旧存档看过规则（rulesSeen:true）且无 onboardingSeen → 迁移为 onboardingSeen:true
  const old = validateState({ version: 1, flags: { rulesSeen: true, firstShotTipSeen: false } });
  assert.equal(old.flags.onboardingSeen, true);
  assert.equal(old.flags.windTipSeen, false);
  assert.equal(old.flags.motionTipSeen, false);
  // 显式 onboardingSeen:false 不被覆盖
  const explicit = validateState({ version: 1, flags: { rulesSeen: true, onboardingSeen: false } });
  assert.equal(explicit.flags.onboardingSeen, false);
  // rulesSeen:false 且无 onboardingSeen → 保持 false（新用户走首访引导）
  const fresh = validateState({ version: 1, flags: { rulesSeen: false } });
  assert.equal(fresh.flags.onboardingSeen, false);
  // 非布尔 flag 回退 false
  const bad = validateState({ version: 1, flags: { onboardingSeen: 'yes', windTipSeen: 1, motionTipSeen: null } });
  assert.equal(bad.flags.onboardingSeen, false);
  assert.equal(bad.flags.windTipSeen, false);
  assert.equal(bad.flags.motionTipSeen, false);
});

test('validateState：today.charmUsed/charmEarned 仅接受布尔，默认 false', () => {
  const oldToday = { ...validToday };
  delete oldToday.charmUsed;
  delete oldToday.charmEarned;
  const migrated = validateState({ version: 1, today: oldToday });
  assert.equal(migrated.today.charmUsed, false);
  assert.equal(migrated.today.charmEarned, false);
  const coerced = validateState({
    version: 1,
    today: { ...validToday, charmUsed: 'yes', charmEarned: 1 },
  });
  assert.equal(coerced.today.charmUsed, false);
  assert.equal(coerced.today.charmEarned, false);
  const flagged = validateState({
    version: 1,
    today: { ...validToday, charmUsed: true, charmEarned: true },
  });
  assert.equal(flagged.today.charmUsed, true);
  assert.equal(flagged.today.charmEarned, true);
});

test('validateState：未知字段丢弃', () => {
  const s = validateState({ version: 1, streak: 2, evil: 'x', today2: 1 });
  assert.equal('evil' in s, false);
  assert.equal('today2' in s, false);
});

test('createStorage：正常后端读写闭环，键名为 dailyToss.v1.state', () => {
  const backend = mockBackend();
  const st = createStorage(backend);
  assert.equal(st.degraded, false);
  const { state, degraded } = st.load();
  assert.equal(degraded, false);
  assert.deepEqual(state, defaultState());
  state.streak = 3;
  assert.equal(st.save(state), true);
  assert.ok(backend.map.has(STORAGE_KEY));
  const again = st.load();
  assert.equal(again.state.streak, 3);
});

test('createStorage：损坏 JSON → 默认值不崩溃', () => {
  const backend = mockBackend({ [STORAGE_KEY]: '{not json' });
  const st = createStorage(backend);
  const { state, degraded } = st.load();
  assert.deepEqual(state, defaultState());
  assert.equal(degraded, false);
});

test('createStorage：load 时 getItem 抛错 → degraded:true 且回退内存态', () => {
  const backend = {
    setItem() {},
    removeItem() {},
    getItem() {
      throw new Error('SecurityError');
    },
  };
  const st = createStorage(backend);
  assert.equal(st.degraded, false); // 探测阶段未抛错
  const { state, degraded } = st.load();
  assert.equal(degraded, true);
  assert.equal(st.degraded, true);
  assert.deepEqual(state, defaultState());
  // 之后读取均返回内存态，save 不抛错
  const s = defaultState();
  s.streak = 4;
  assert.equal(st.save(s), true);
  const again = st.load();
  assert.equal(again.degraded, true);
  assert.equal(again.state.streak, 4);
});

test('createStorage：非法内容经 validateState 回退，不崩溃', () => {
  const backend = mockBackend({ [STORAGE_KEY]: JSON.stringify({ version: 1, streak: -9, today: { bad: true } }) });
  const st = createStorage(backend);
  const { state } = st.load();
  assert.equal(state.streak, 0);
  assert.equal(state.today, null);
});

test('createStorage：未知版本 JSON → 默认值', () => {
  const backend = mockBackend({ [STORAGE_KEY]: JSON.stringify({ version: 99, streak: 4 }) });
  const st = createStorage(backend);
  assert.deepEqual(st.load().state, defaultState());
});

test('createStorage：后端不可用 → 内存降级可玩不报错（AC-10）', () => {
  const st = createStorage(brokenBackend());
  assert.equal(st.degraded, true);
  const s = defaultState();
  s.streak = 5;
  // 降级时 save 不抛出，load 返回内存态
  assert.equal(st.save(s), true);
  const { state, degraded } = st.load();
  assert.equal(degraded, true);
  assert.equal(state.streak, 5);
});

test('createStorage：无后端（null）→ 降级', () => {
  const st = createStorage(null);
  assert.equal(st.degraded, true);
  assert.equal(st.load().degraded, true);
  assert.equal(st.save(defaultState()), true);
});

test('createStorage：setItem 写满/抛错时切换降级不崩溃', () => {
  let failNext = false;
  const map = new Map();
  const flaky = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      if (failNext) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
    removeItem: (k) => map.delete(k),
  };
  const st = createStorage(flaky);
  const s = defaultState();
  s.streak = 2;
  assert.equal(st.save(s), true);
  failNext = true;
  const s2 = defaultState();
  s2.streak = 4;
  assert.equal(st.save(s2), false);
  assert.equal(st.degraded, true);
  // 降级后 load 返回内存最新值
  assert.equal(st.load().state.streak, 4);
});
