// 近 7 天打卡条与里程碑徽章（纯函数派生，不新增存储）
import { CONFIG } from './config.js';
import { dateKeyToMs, puzzleNumberFor } from './date.js';
import { gradeByKey, gradeOf, handFeelWordOf, isAllPerfect, tiersOfSymbols } from './scoring.js';

const DAY_MS = 86400000;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

export function shiftDateKey(dateKey, delta) {
  return new Date(dateKeyToMs(dateKey) + delta * DAY_MS).toISOString().slice(0, 10);
}

// 近 days 天（默认 7，从早到晚，含今天）：完成标记取 history，再合并今日 today（dateKey === todayKey）
// beforeStart：该日早于发布锚点 EPOCH_DATE（v0.4.13）
// upcoming：开服前且未完成 → 淡化占位（已完成优先，v0.4.14：开服前已玩过的日期照常显示完成评级）
export function recentDays(state, todayKey, days = 7) {
  const n = Math.max(1, Math.trunc(Number(days)) || 7);
  const byDate = new Map();
  const history = state && Array.isArray(state.history) ? state.history : [];
  for (const h of history) {
    if (h && typeof h.date === 'string') byDate.set(h.date, h);
  }
  const today = state && state.today;
  if (today && today.dateKey === todayKey) byDate.set(today.dateKey, today);

  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const dateKey = shiftDateKey(todayKey, -i);
    const rec = byDate.get(dateKey) || null;
    const ms = dateKeyToMs(dateKey);
    const beforeStart = dateKey < CONFIG.EPOCH_DATE;
    out.push({
      dateKey,
      day: Number(dateKey.slice(8, 10)),
      weekday: WEEKDAYS[new Date(ms).getUTCDay()],
      done: !!rec,
      isToday: i === 0,
      beforeStart,
      upcoming: beforeStart && !rec,
      total: rec ? rec.total : null,
      gradeKey: rec && typeof rec.gradeKey === 'string' ? rec.gradeKey : '',
      symbols: rec && typeof rec.symbols === 'string' ? rec.symbols : '',
    });
  }
  return out;
}

// 「当日成绩」回看（v0.4.15）：由 history 记录 { date, total, gradeKey, symbols } 派生只读展示模型
// 兼容 today 形状（dateKey）；字段非法 → null。连签/护身符等当日瞬时状态未入 history，不在此还原
export function dayDetailOf(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const dateKey = typeof rec.date === 'string' ? rec.date : typeof rec.dateKey === 'string' ? rec.dateKey : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const n = Number(rec.total);
  if (!Number.isFinite(n)) return null;
  const total = Math.max(0, Math.min(500, Math.trunc(n)));
  const symbols = typeof rec.symbols === 'string' ? rec.symbols : '';
  const tiers = tiersOfSymbols(symbols);
  const rounds = tiers.length === 5 ? tiers : [];
  const grade = typeof rec.gradeKey === 'string' && rec.gradeKey ? gradeByKey(rec.gradeKey) : gradeOf(total);
  const perfect = isAllPerfect(rounds) || total >= 500;
  const handWord = perfect ? CONFIG.HAND_WORDS.allPerfect : handFeelWordOf({ total, gradeKey: grade.key, rounds });
  const ms = dateKeyToMs(dateKey);
  return {
    dateKey,
    weekday: WEEKDAYS[new Date(ms).getUTCDay()],
    puzzleNumber: Math.max(1, puzzleNumberFor(dateKey)),
    total,
    gradeKey: grade.key,
    gradeName: grade.name,
    handWord,
    tiers: rounds,
    perfect,
    symbols,
  };
}

// 3 枚里程碑徽章：由 maxStreak 派生
export function badgesOf(state) {
  const raw = state && state.maxStreak;
  const maxStreak = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 0;
  return CONFIG.BADGES.map((b) => ({ ...b, earned: maxStreak >= b.minStreak }));
}
