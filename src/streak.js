// streak / 连续天数 / 连签护身符（纯函数）
import { CONFIG } from './config.js';

const DAY_MS = 86400000;

// a - b 的天数差
export function dayDiff(a, b) {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / DAY_MS);
}

export function nextStreak({ streak = 0, lastCompletedDate = null, todayKey, charms = 0 }) {
  if (lastCompletedDate === todayKey) return streak > 0 ? streak : 1;
  const diff = lastCompletedDate ? dayDiff(todayKey, lastCompletedDate) : null;
  if (diff === 1) return streak + 1;
  if (diff === 2 && charms > 0) return streak + 1; // 漏签恰好 1 天：护身符抵扣，保住连签
  return 1;
}

// 展示用：连续天数（断签显示 0；漏 1 天且持有护身符时尚未断签）
export function displayStreak({ streak = 0, lastCompletedDate = null, todayKey, charms = 0 }) {
  if (!lastCompletedDate) return 0;
  const diff = dayDiff(todayKey, lastCompletedDate);
  if (diff === 0 || diff === 1) return streak;
  if (diff === 2 && charms > 0) return streak;
  return 0;
}

// 日结算：统一给出 { streak, maxStreak, charms, charmUsed, charmEarned }（不修改入参）
// 规则：连续 +1；漏 1 天且持有护身符 → 消耗 1 枚并 +1（若本次又到 7 的倍数仍可再得）；
//       漏 ≥2 天不消耗、重置为 1；连续值到 charmEvery 的倍数且未满上限 → +1 枚；同日幂等不发放不消耗。
export function settleStreak({ streak = 0, maxStreak = 0, charms = 0, lastCompletedDate = null, todayKey } = {}) {
  const { charmEvery, maxCharms } = CONFIG.STREAK;
  const curCharms = Math.max(0, Math.min(maxCharms, Number.isFinite(charms) ? Math.trunc(charms) : 0));
  const curStreak = Number.isFinite(streak) && streak > 0 ? Math.trunc(streak) : 0;
  const curMax = Math.max(Number.isFinite(maxStreak) && maxStreak > 0 ? Math.trunc(maxStreak) : 0, curStreak);
  const diff = lastCompletedDate ? dayDiff(todayKey, lastCompletedDate) : null;

  // 同日幂等：不消耗、不发放
  if (diff === 0) {
    const s = Math.max(curStreak, 1);
    return { streak: s, maxStreak: Math.max(curMax, s), charms: curCharms, charmUsed: false, charmEarned: false };
  }

  let next = 1;
  let used = false;
  let nextCharms = curCharms;
  if (diff === 1) {
    next = curStreak + 1;
  } else if (diff === 2 && curCharms > 0) {
    used = true;
    nextCharms = curCharms - 1;
    next = curStreak + 1;
  }

  let earned = false;
  if (next > 1 && next % charmEvery === 0 && nextCharms < maxCharms) {
    nextCharms = Math.min(maxCharms, nextCharms + 1);
    earned = true;
  }

  return {
    streak: next,
    maxStreak: Math.max(curMax, next),
    charms: nextCharms,
    charmUsed: used,
    charmEarned: earned,
  };
}
