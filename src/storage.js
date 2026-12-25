// localStorage 封装：单键 JSON、字段合法性校验回退、内存降级（AC-10 / AC-20）
import { CONFIG } from './config.js';

export const STORAGE_KEY = 'dailyToss.v1.state';

const TIERS = ['perfect', 'good', 'near', 'miss'];
const FLAG_KEYS = ['rulesSeen', 'firstShotTipSeen', 'onboardingSeen', 'windTipSeen', 'motionTipSeen'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const isTier = (v) => TIERS.includes(v);

export function defaultState() {
  return {
    version: 1,
    streak: 0,
    maxStreak: 0,
    lastCompletedDate: null,
    history: [],
    soundOn: true,
    flags: {
      rulesSeen: false,
      firstShotTipSeen: false,
      onboardingSeen: false,
      windTipSeen: false,
      motionTipSeen: false,
    },
    charms: 0,
    today: null,
    progress: null,
  };
}

// 逐字段校验：非法/缺失 → 默认值，未知字段丢弃
export function validateState(raw) {
  const out = defaultState();
  if (!raw || typeof raw !== 'object' || raw.version !== 1) return out;

  if (isInt(raw.streak) && raw.streak >= 0) out.streak = raw.streak;
  if (isInt(raw.maxStreak) && raw.maxStreak >= 0) out.maxStreak = raw.maxStreak;
  if (out.maxStreak < out.streak) out.maxStreak = out.streak;
  if (isInt(raw.charms) && raw.charms >= 0) out.charms = Math.min(raw.charms, CONFIG.STREAK.maxCharms);

  if (typeof raw.lastCompletedDate === 'string' && DATE_RE.test(raw.lastCompletedDate)) {
    out.lastCompletedDate = raw.lastCompletedDate;
  }

  if (Array.isArray(raw.history)) {
    out.history = raw.history
      .filter(
        (h) =>
          h &&
          typeof h === 'object' &&
          typeof h.date === 'string' &&
          DATE_RE.test(h.date) &&
          isInt(h.total) &&
          h.total >= 0 &&
          h.total <= 500 &&
          typeof h.gradeKey === 'string' &&
          typeof h.symbols === 'string'
      )
      .map((h) => ({ date: h.date, total: h.total, gradeKey: h.gradeKey, symbols: h.symbols }))
      .slice(-30);
  }

  if (typeof raw.soundOn === 'boolean') out.soundOn = raw.soundOn;

  if (raw.flags && typeof raw.flags === 'object') {
    for (const k of FLAG_KEYS) {
      if (typeof raw.flags[k] === 'boolean') out.flags[k] = raw.flags[k];
    }
    // 旧存档迁移（v0.3）：见过规则的老用户不重复首访引导
    if (raw.flags.rulesSeen === true && typeof raw.flags.onboardingSeen !== 'boolean') {
      out.flags.onboardingSeen = true;
    }
  }

  if (raw.today && typeof raw.today === 'object') {
    const t = raw.today;
    const ok =
      typeof t.dateKey === 'string' &&
      DATE_RE.test(t.dateKey) &&
      isInt(t.total) &&
      t.total >= 0 &&
      t.total <= 500 &&
      Array.isArray(t.rounds) &&
      t.rounds.length === 5 &&
      t.rounds.every(isTier) &&
      typeof t.symbols === 'string' &&
      typeof t.gradeKey === 'string';
    if (ok) {
      out.today = {
        dateKey: t.dateKey,
        total: t.total,
        gradeKey: t.gradeKey,
        symbols: t.symbols,
        rounds: t.rounds.slice(),
        finishedAt: isInt(t.finishedAt) ? t.finishedAt : 0,
        charmUsed: t.charmUsed === true,
        charmEarned: t.charmEarned === true,
      };
    }
  }

  if (raw.progress && typeof raw.progress === 'object') {
    const p = raw.progress;
    const ok =
      typeof p.dateKey === 'string' &&
      DATE_RE.test(p.dateKey) &&
      isInt(p.currentRound) &&
      p.currentRound >= 0 &&
      p.currentRound <= 4 &&
      Array.isArray(p.shotsByRound) &&
      p.shotsByRound.length === 5 &&
      p.shotsByRound.every((a) => Array.isArray(a) && a.length <= 3 && a.every(isTier));
    if (ok) {
      // 当前轮必须未锁定（<3 发且非 perfect），与 restoreRun 口径一致
      const cur = p.shotsByRound[p.currentRound];
      const locked = cur.length >= 3 || cur.includes('perfect');
      if (!locked) {
        out.progress = {
          dateKey: p.dateKey,
          currentRound: p.currentRound,
          shotsByRound: p.shotsByRound.map((a) => a.slice()),
        };
      }
    }
  }

  return out;
}

export function createStorage(backend) {
  let degraded = false;
  let ok = false;
  let mem = defaultState();

  try {
    if (!backend) throw new Error('no storage backend');
    const probe = '__dailytoss_probe__';
    backend.setItem(probe, '1');
    backend.removeItem(probe);
    ok = true;
  } catch {
    degraded = true;
    ok = false;
  }

  return {
    get degraded() {
      return degraded;
    },
    load() {
      if (!ok) return { state: mem, degraded: true };
      let raw;
      try {
        raw = backend.getItem(STORAGE_KEY);
      } catch {
        // load 异常同样置降级（AC-10 / GAME_ARCH §5.4）
        degraded = true;
        ok = false;
        return { state: mem, degraded: true };
      }
      if (!raw) return { state: defaultState(), degraded: false };
      try {
        return { state: validateState(JSON.parse(raw)), degraded: false };
      } catch {
        // 损坏 JSON 属数据非法：回退默认但不视为存储不可用
        return { state: defaultState(), degraded: false };
      }
    },
    save(state) {
      if (!ok) {
        mem = state;
        return true;
      }
      try {
        backend.setItem(STORAGE_KEY, JSON.stringify(state));
        return true;
      } catch {
        degraded = true;
        ok = false;
        mem = state;
        return false;
      }
    },
  };
}
