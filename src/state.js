// 对局状态机（纯函数）：轮 / 发 / 轮成绩 / 中途进度 / 日结算
import { bestTier, totalOf, gradeOf, symbolString } from './scoring.js';
import { settleStreak } from './streak.js';

export function createRun(daily) {
  return {
    daily,
    currentRound: 0,
    shotsInRound: 0,
    bestTierPerRound: [null, null, null, null, null],
    shotsByRound: [[], [], [], [], []],
    done: false,
  };
}

export function registerShot(run, tier) {
  const idx = run.currentRound;
  run.shotsByRound[idx].push(tier);
  run.shotsInRound = run.shotsByRound[idx].length;
  const best = bestTier(run.shotsByRound[idx]);
  run.bestTierPerRound[idx] = best;
  const locked = best === 'perfect' || run.shotsInRound >= 3;
  return { roundIndex: idx, tier, best, locked };
}

// 返回 true 表示 5 轮全部结束
export function advanceRound(run) {
  if (run.currentRound >= 4) {
    run.done = true;
    return true;
  }
  run.currentRound += 1;
  run.shotsInRound = 0;
  return false;
}

export function serializeProgress(run) {
  return {
    dateKey: run.daily.dateKey,
    currentRound: run.currentRound,
    shotsByRound: run.shotsByRound.map((a) => a.slice()),
  };
}

// 中途进度恢复；返回值非法/跨日/当前轮已锁定 → null
export function restoreRun(daily, progress) {
  if (!progress || progress.dateKey !== daily.dateKey) return null;
  if (!Number.isInteger(progress.currentRound) || progress.currentRound < 0 || progress.currentRound > 4) return null;
  if (!Array.isArray(progress.shotsByRound) || progress.shotsByRound.length !== 5) return null;
  const run = createRun(daily);
  for (let i = 0; i < 5; i++) {
    const arr = progress.shotsByRound[i];
    if (!Array.isArray(arr) || arr.length > 3 || arr.some((t) => !['perfect', 'good', 'near', 'miss'].includes(t))) {
      return null;
    }
    run.shotsByRound[i] = arr.slice();
    run.bestTierPerRound[i] = arr.length ? bestTier(arr) : null;
  }
  run.currentRound = progress.currentRound;
  run.shotsInRound = run.shotsByRound[run.currentRound].length;
  // 当前轮已被锁定（已满 3 发或已 PERFECT）不应作为进行中状态
  const cur = run.shotsByRound[run.currentRound];
  if (cur.length >= 3 || run.bestTierPerRound[run.currentRound] === 'perfect') return null;
  return run;
}

export function roundTiersOf(run) {
  return run.bestTierPerRound.map((t) => t || 'miss');
}

// 日结算：写入 today / streak / maxStreak / charms / history，清空 progress（同日重复调用幂等，不重复追加 history）
export function completeDay(state, dateKey, roundTiers, now = Date.now()) {
  if (state.today && state.today.dateKey === dateKey) {
    return state.today;
  }
  const tiers = roundTiers.map((t) => t || 'miss');
  const total = totalOf(tiers);
  const grade = gradeOf(total);
  const symbols = symbolString(tiers);
  const settled = settleStreak({
    streak: state.streak || 0,
    maxStreak: state.maxStreak || 0,
    charms: state.charms || 0,
    lastCompletedDate: state.lastCompletedDate,
    todayKey: dateKey,
  });
  state.streak = settled.streak;
  state.maxStreak = settled.maxStreak;
  state.charms = settled.charms;
  state.lastCompletedDate = dateKey;
  state.history = [...(state.history || []), { date: dateKey, total, gradeKey: grade.key, symbols }].slice(-30);
  state.today = {
    dateKey,
    total,
    gradeKey: grade.key,
    symbols,
    rounds: tiers.slice(),
    finishedAt: now,
    charmUsed: settled.charmUsed,
    charmEarned: settled.charmEarned,
  };
  state.progress = null;
  return state.today;
}
