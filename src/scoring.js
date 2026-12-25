// 计分、评级、符号与今日手感词（纯函数）
import { CONFIG } from './config.js';

export const TIERS = ['perfect', 'good', 'near', 'miss'];

// 到达靶面瞬间二维径向距离 d 对应环级（GAME_SPEC §3.7）；非有限 → miss
export function tierOf(d, round) {
  if (!Number.isFinite(d)) return 'miss';
  if (d <= round.bull) return 'perfect';
  if (d <= round.inner) return 'good';
  if (d <= round.outer) return 'near';
  return 'miss';
}

export function tierRank(tier) {
  return TIERS.indexOf(tier);
}

export function bestTier(tiers) {
  let best = 'miss';
  for (const t of tiers) {
    if (tierRank(t) !== -1 && tierRank(t) < tierRank(best)) best = t;
  }
  return best;
}

export const roundBest = bestTier;

export function scoreFor(tier) {
  return CONFIG.SCORES[tier] ?? 0;
}

export function totalOf(roundTiers) {
  return roundTiers.reduce((sum, t) => sum + scoreFor(t), 0);
}

export function gradeOf(total) {
  for (const g of CONFIG.GRADES) {
    if (total >= g.min) return g;
  }
  return CONFIG.GRADES[CONFIG.GRADES.length - 1];
}

export function gradeByKey(key) {
  return CONFIG.GRADES.find((g) => g.key === key) || CONFIG.GRADES[CONFIG.GRADES.length - 1];
}

export function symbolOf(tier) {
  return CONFIG.SYMBOLS[tier] || CONFIG.SYMBOLS.miss;
}

export function symbolString(roundTiers) {
  return roundTiers.map(symbolOf).join('');
}

// 五轮符号串 → 环级数组（v0.4.15：历史记录回看与旧记录反查复用；非 5 符号 → []，未知符号兜底 miss）
export function tiersOfSymbols(symbols) {
  if (typeof symbols !== 'string') return [];
  const syms = [...symbols];
  if (syms.length !== 5) return [];
  return syms.map((s) => TIERS.find((t) => CONFIG.SYMBOLS[t] === s) || 'miss');
}

// 五轮全中靶心（v0.4.7）：严格 5 轮且每轮均为 perfect（= 500 分 / S / 手感词「一掂不差」/ 结算纸屑礼花条件）
export function isAllPerfect(rounds) {
  return Array.isArray(rounds) && rounds.length === 5 && rounds.every((r) => r === 'perfect');
}

// 今日手感词（GAME_SPEC §3.9）：仅由公开成绩字段派生，不引用任何题目参数
export function handFeelWordOf({ total = 0, gradeKey, rounds } = {}) {
  if (isAllPerfect(rounds)) return CONFIG.HAND_WORDS.allPerfect;
  if (total === 0) return CONFIG.HAND_WORDS.zero;
  const key = gradeKey || gradeOf(total).key;
  return CONFIG.HAND_WORDS[key] || CONFIG.HAND_WORDS.C;
}

// 靶面落点偏差文字（符号约定：xErr>0 靶在右 → 球偏靶心左侧；yErr>0 球偏高）
export function biasLabelOf(xErr, yErr) {
  if (!Number.isFinite(xErr) || !Number.isFinite(yErr)) return '未到靶面';
  const ax = Math.abs(xErr);
  const ay = Math.abs(yErr);
  if (ax < 1e-9 && ay < 1e-9) return '正中';
  if (ay >= ax) return yErr > 0 ? '偏高' : '偏低';
  return xErr > 0 ? '偏左' : '偏右';
}

// 近失短句（v0.3）：偏差方向 + 差在哪一环；perfect 返回空；仅局内展示，不改分不进分享卡
export function shotHintOf({ tier, d, reaches = true, xErr, yErr, round } = {}) {
  if (tier === 'perfect') return '';
  if (!reaches || !Number.isFinite(d) || !round) return '未到靶面 · 力度再大些';
  const bias = biasLabelOf(xErr, yErr);
  if (tier === 'good') {
    const gap = (d - round.bull) / Math.max(1e-9, round.inner - round.bull);
    return gap <= 0.34 ? `本发${bias} · 就差一点到靶心` : `本发${bias} · 已进内环，再准一点就是靶心`;
  }
  if (tier === 'near') {
    const gap = (d - round.inner) / Math.max(1e-9, round.outer - round.inner);
    return gap <= 0.34 ? `本发${bias} · 离内环只差一点` : `本发${bias} · 稳一稳就能进内环`;
  }
  const over = (d - round.outer) / Math.max(1e-9, round.outer);
  return over <= 0.15 ? `本发${bias} · 差一点就上环` : `本发${bias} · 离外环还差些`;
}
