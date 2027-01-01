// 分享卡：纯文本（Wordle 式）与分享图卡数据模型（均不剧透任何题目参数）
import { CONFIG } from './config.js';
import { TIERS, gradeOf } from './scoring.js';

// 微信内置浏览器识别（iOS / Android 微信 UA 均含 MicroMessenger，企业微信同样命中）
export function isWeChatUA(ua = '') {
  return /MicroMessenger/i.test(String(ua || ''));
}

function puzzleLabelOf(puzzleNumber) {
  // 与 ui.padPuzzle 一致：发布日锚点之前的开发期日期兜底为 #001
  return '#' + String(Math.max(1, Number(puzzleNumber) || 1)).padStart(3, '0');
}

export function buildShareText({
  puzzleNumber,
  gradeName,
  total,
  symbols,
  streak,
  handWord = '',
  url = CONFIG.APP.shareUrl,
  name = CONFIG.APP.name,
}) {
  const num = puzzleLabelOf(puzzleNumber);
  const third = [`🔥 连续 ${streak} 天`, handWord, url].filter(Boolean).join(' · ');
  return `${name} ${num} · ${gradeName} ${total} 分\n${symbols}\n${third}`;
}

// 分享图卡尺寸（3:4 PNG）
export const SHARE_CARD = Object.freeze({ width: 1080, height: 1440 });

function toInt(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function tierOfSymbolChar(ch) {
  for (const t of TIERS) {
    if (CONFIG.SYMBOLS[t] === ch) return t;
  }
  return null;
}

// 5 个环级：优先 rounds；缺失/非法位置回退 symbol 反查；再无则 miss
function normalizeTiers(rounds, symbols) {
  const fromRounds = Array.isArray(rounds) && rounds.length === 5 ? rounds : null;
  const chars = typeof symbols === 'string' ? Array.from(symbols) : [];
  const tiers = [];
  for (let i = 0; i < 5; i++) {
    const r = fromRounds && TIERS.includes(fromRounds[i]) ? fromRounds[i] : null;
    tiers.push(r || tierOfSymbolChar(chars[i]) || 'miss');
  }
  return tiers;
}

// 分享图卡数据模型：仅白名单公开字段（题号/总分/评级/手感词/5 环级/连签/URL/版权）
export function buildShareCardModel({
  puzzleNumber,
  gradeKey = '',
  total = 0,
  symbols = '',
  rounds = [],
  streak = 0,
  maxStreak = 0,
  handWord = '',
  url = CONFIG.APP.shareUrl,
  name = CONFIG.APP.name,
  enName = CONFIG.APP.enName,
  copyright = CONFIG.APP.copyright,
} = {}) {
  const num = Math.max(1, toInt(puzzleNumber, 1));
  const maxTotal = CONFIG.ROUND_RANGES.length * (Number(CONFIG.SCORES.perfect) || 0);
  const rawTotal = Number(total);
  const totalInt = Math.max(0, Math.min(maxTotal, Number.isFinite(rawTotal) ? Math.round(rawTotal) : 0));
  const knownGrade = CONFIG.GRADES.find((g) => g.key === gradeKey);
  const grade = knownGrade || gradeOf(totalInt);
  const streakInt = Math.max(0, toInt(streak, 0));
  const maxStreakInt = Math.max(streakInt, Math.max(0, toInt(maxStreak, 0)));
  const tiers = normalizeTiers(rounds, symbols);
  const urlStr = typeof url === 'string' && url ? url : CONFIG.APP.shareUrl;
  return {
    name: typeof name === 'string' && name ? name : CONFIG.APP.name,
    enName: typeof enName === 'string' && enName ? enName : CONFIG.APP.enName,
    copyright: typeof copyright === 'string' && copyright ? copyright : CONFIG.APP.copyright,
    puzzleNumber: num,
    puzzleLabel: puzzleLabelOf(num),
    total: totalInt,
    gradeKey: grade.key,
    gradeName: grade.name,
    handWord: typeof handWord === 'string' ? handWord.trim().replace(/\s+/g, ' ') : '',
    tiers,
    symbols: tiers.map((t) => CONFIG.SYMBOLS[t]).join(''),
    streak: streakInt,
    maxStreak: maxStreakInt,
    url: urlStr,
    urlText: urlStr.replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
  };
}

// 图卡下载文件名：{app-slug}-###.png（题号补零，clamp ≥ 1）
export function shareCardFileName(model = {}) {
  const num = Math.max(1, toInt(model && model.puzzleNumber, 1));
  const en = model && typeof model.enName === 'string' && model.enName ? model.enName : CONFIG.APP.enName;
  const slug = String(en).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'share-card';
  return `${slug}-${String(num).padStart(3, '0')}.png`;
}

// 分享图卡操作区按环境降级（v0.4.21）：
// - 微信内置浏览器：navigator.share 不可用、网页下载（a[download]）被拦截，长按图片是保存图卡的唯一可靠路径
//   → 隐藏「系统分享图片」与「保存图片」按钮，显示右上角 ··· 转发引导与「长按图片保存到相册」文案
// - TapTap 小游戏容器（宿主注入全局 tap，仅平台版构建 __TAPTAP__ 下生效）：系统文件分享不可靠 → 不提供「系统分享图片」；
//   保留「保存图片」（WebView 下载可能被拦截，失败可长按）并把提示改为长按保存到相册
// - 其他环境：系统分享仅在 canShareFile 时显示，否则「保存图片」升为主按钮
// TapTap 小游戏容器检测：仅平台版构建（__TAPTAP__）下检测宿主注入的全局 tap；主站 / 单测环境恒为 false
export function isTapTapContainer() {
  return typeof __TAPTAP__ !== 'undefined' && !!__TAPTAP__ && typeof tap !== 'undefined';
}

export function shareCardUiFor({ canShareFile = false, inWeChat = false, inTapTap = isTapTapContainer() } = {}) {
  const wx = !!inWeChat;
  const tapEnv = !!inTapTap && !wx;
  const showShareBtn = !!canShareFile && !wx && !tapEnv;
  return {
    showShareBtn,
    showSaveBtn: !wx,
    savePrimary: !wx && !showShareBtn,
    wxTipVisible: wx,
    hintSaveText: wx ? '长按图片保存到相册' : tapEnv ? '长按图片可保存到相册' : '长按图片可保存',
  };
}
