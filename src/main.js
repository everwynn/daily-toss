// 入口：装配各模块、维护全局对局流程、跨日三重检查、调试钩子 window.__daily（仅 ?debug=1）
import { CONFIG } from './config.js';
import { utc8DateKey, puzzleNumberFor, msToNextUtc8Midnight, formatCountdown } from './date.js';
import { generateDaily, generatePractice } from './daily.js';
import {
  resolvePower,
  solveBullPower,
  flightToTarget,
  windAccelOf,
  timeToNextCenter,
  judgeShot,
} from './physics.js';
import { gradeByKey, symbolOf, handFeelWordOf, totalOf, gradeOf, symbolString, shotHintOf, isAllPerfect } from './scoring.js';
import { displayStreak, dayDiff } from './streak.js';
import { recentDays, badgesOf, dayDetailOf } from './progress.js';
import {
  createRun,
  registerShot,
  advanceRound,
  serializeProgress,
  restoreRun,
  roundTiersOf,
  completeDay,
} from './state.js';
import { createStorage, defaultState } from './storage.js';
import { buildBackupExport, parseBackup, mergeBackupState, backupFileName, BACKUP_MAX_BYTES } from './backup.js';
import * as audio from './audio.js';
import { createInput } from './input.js';
import { buildShareText, buildShareCardModel, shareCardFileName, isWeChatUA, isTapTapContainer } from './share.js';
import { renderShareCard, shareCardToBlob } from './shareCard.js';
import { createStage } from './stage.js';
import * as ui from './ui.js';
import * as celebrate from './celebrate.js';
import { registerPwa } from './pwa.js';

const $ = (id) => document.getElementById(id);

// ---------- 运行期状态 ----------
let storage = null;
let state = null;
let stage = null;
let daily = null;
let run = null;
let dateKey = '';
let screen = 'rules';
let shotInFlight = false;
let roundLocked = false;
let rrState = null; // 轮结算浮层展示中：{ peek: boolean } | null
let peekTimer = 0;
let pendingSummary = null; // 第 5 轮完成后的结算载荷：{ practice: boolean, result } | null
let practiceSeq = 0;
let combo = 0; // 环级连击计数（good/perfect 连续）
let perfectCombo = 0; // 神准连中计数
let degradedNotified = false;
let debugEnabled = false;
let debugNow = null;
let chargeStep = 0;
let pendingBullTimer = 0;
let pendingBullResolve = null;
// 本轮落点标记缓存（同轮内暂停/继续可恢复；换轮/换局清空）
let marksOwner = null;
let marksRound = -1;
let roundMarks = [];
let shareCard = null; // 图卡预览中：{ url, file, fileName, title, text, model } | null
let dayDetailFocus = null; // 「当日成绩」回看浮层打开前的触发按钮（关闭后焦点回退）
let homeDoneCollapsedOn = ''; // 首页今日成绩卡收起态对应的 dateKey（v0.4.17：会话内记忆，跨日/刷新恢复默认展开）

const now = () => (debugNow == null ? Date.now() : debugNow);

// ---------- 存储 ----------
function getBackend() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function saveState() {
  if (!storage) return false;
  const ok = storage.save(state);
  if (!ok && !degradedNotified) {
    degradedNotified = true;
    ui.toast('当前环境无法保存记录，仅本次有效', 2400);
  }
  return ok;
}

// ---------- 待发的 shootBull（非 instant）取消 ----------
function cancelPendingBull() {
  if (pendingBullTimer) {
    clearTimeout(pendingBullTimer);
    pendingBullTimer = 0;
  }
  if (pendingBullResolve) {
    const resolve = pendingBullResolve;
    pendingBullResolve = null;
    resolve(null);
  }
}

// ---------- 首页 / 对局流转 ----------
function isBlocked() {
  return (
    screen !== 'game' ||
    !run ||
    run.done ||
    roundLocked ||
    shotInFlight ||
    !!pendingBullTimer ||
    !!pendingBullResolve
  );
}

function dismissPeek() {
  if (peekTimer) {
    clearTimeout(peekTimer);
    peekTimer = 0;
  }
  if (rrState && rrState.peek) {
    rrState = null;
    ui.hideRoundResult();
  }
}

function isPractice(runObj = run) {
  return !!(runObj && runObj.daily && runObj.daily.practice);
}

function renderHome() {
  const pn = puzzleNumberFor(dateKey);
  const doneToday = !!(state.today && state.today.dateKey === dateKey);
  const prog = state.progress && state.progress.dateKey === dateKey ? state.progress : null;
  const mode = doneToday ? 'done' : prog ? 'continue' : 'idle';
  const handWord = doneToday
    ? handFeelWordOf({ total: state.today.total, gradeKey: state.today.gradeKey, rounds: state.today.rounds })
    : '';
  const charms = state.charms || 0;
  const gapDays = state.lastCompletedDate ? dayDiff(dateKey, state.lastCompletedDate) : null;
  const collapsed = doneToday && homeDoneCollapsedOn === dateKey;
  ui.renderHome({
    puzzleNumber: pn,
    dateKey,
    mode,
    streakShown: displayStreak({
      streak: state.streak,
      lastCompletedDate: state.lastCompletedDate,
      todayKey: dateKey,
      charms,
    }),
    maxStreak: state.maxStreak,
    charms,
    charmPending: !doneToday && charms > 0 && gapDays === 2,
    days: recentDays(state, dateKey),
    badges: badgesOf(state),
    today: doneToday ? state.today : null,
    gradeName: doneToday ? gradeByKey(state.today.gradeKey).name : '',
    handWord,
    continueRound: prog ? prog.currentRound : 0,
    continueShotsUsed: prog ? prog.shotsByRound[prog.currentRound].length : 0,
    collapsed,
  });
}

function goHome() {
  closeShareCard();
  ui.hideDayDetail();
  dayDetailFocus = null;
  celebrate.stopCelebrate();
  cancelPendingBull();
  dismissPeek();
  rrState = null;
  pendingSummary = null;
  if (isPractice()) {
    // 退出练习局：本局丢弃（不保存练习进度）
    run = null;
    combo = 0;
    perfectCombo = 0;
  }
  shotInFlight = false;
  roundLocked = false;
  ui.setBackDisabled(false);
  if (stage) {
    stage.setActive(false);
    stage.clearAll();
  }
  screen = 'home';
  ui.hideRoundResult();
  ui.hideFloatTip();
  ui.showScreen('home');
  renderHome();
  tickCountdown();
}

function startOrContinue() {
  checkRollover();
  audio.unlockAudio();
  if (state.today && state.today.dateKey === dateKey) return; // 今日已完成，当日锁定
  if (isPractice()) {
    run = null;
    combo = 0;
    perfectCombo = 0;
  }
  if (!daily) daily = generateDaily(dateKey);
  if (!run) {
    combo = 0;
    perfectCombo = 0;
    run = state.progress && state.progress.dateKey === dateKey ? restoreRun(daily, state.progress) : null;
    if (!run) {
      run = createRun(daily);
      if (state.progress) {
        state.progress = null;
        saveState();
      }
    }
  }
  enterRound(run.currentRound);
}

// 自由练习：独立种子域随机 5 轮（与当日题目隔离；不计成绩、不写任何每日记录）
function startPractice() {
  checkRollover();
  closeShareCard();
  celebrate.stopCelebrate();
  audio.unlockAudio();
  if (!daily) daily = generateDaily(dateKey);
  let pDaily = null;
  for (let i = 0; i < 8; i++) {
    practiceSeq += 1;
    pDaily = generatePractice(`${practiceSeq}-${now()}-${Math.floor(Math.random() * 1e9)}`);
    if (pDaily.seed !== daily.seed) break;
  }
  cancelPendingBull();
  dismissPeek();
  rrState = null;
  pendingSummary = null;
  run = createRun(pDaily);
  combo = 0;
  perfectCombo = 0;
  marksOwner = null;
  marksRound = -1;
  roundMarks = [];
  enterRound(run.currentRound);
}

// 一次性微教学提示：练习局只改内存不落盘（保持「练习不写存储」）
function showTipOnce(flag, msg) {
  if (!state.flags || state.flags[flag]) return;
  state.flags[flag] = true;
  if (!isPractice()) saveState();
  ui.showFloatTip(msg, 4200);
}

function enterRound(index) {
  if (!run || index < 0 || index > 4) return;
  cancelPendingBull();
  shotInFlight = false;
  ui.setBackDisabled(false);
  roundLocked = run.shotsByRound[index].length >= 3 || run.bestTierPerRound[index] === 'perfect';
  if (roundLocked) {
    goHome();
    return;
  }
  dismissPeek();
  rrState = null;
  ui.hideRoundResult();
  ui.hideFloatTip();
  if (marksOwner !== run || marksRound !== index) {
    marksOwner = run;
    marksRound = index;
    roundMarks = [];
  }
  stage.setRound({ index, round: run.daily.rounds[index] });
  ui.setHud({ roundIndex: index, shotsUsed: run.shotsInRound, practice: isPractice() });
  screen = 'game';
  ui.showScreen('game');
  stage.setActive(true);
  for (const m of roundMarks) stage.addMark(m);
  stage.draw();

  // 首次对局横拉微教学 → 首次遇风（R3）→ 首次移动靶（R4）
  const round = run.daily.rounds[index];
  if (!state.flags.firstShotTipSeen) {
    showTipOnce('firstShotTipSeen', '按住屏幕左右滑动蓄力，松手出手');
  } else if (index >= 2 && round.wind && !state.flags.windTipSeen) {
    showTipOnce('windTipSeen', '有风了：顺风减力、逆风加力（看风标）');
  } else if (index >= 3 && round.motion && !state.flags.motionTipSeen) {
    showTipOnce('motionTipSeen', '移动靶：等靶晃回中间时出手');
  }
}

// ---------- 发射与结算 ----------
function doLaunch({ power, instant = false, phaseReleaseSec, fromBull = false }) {
  if (checkRollover()) return false; // 跨日：旧题作废并回首页
  if (screen !== 'game' || !run || run.done || roundLocked || shotInFlight) return false;
  if (!fromBull && (pendingBullTimer || pendingBullResolve)) return false; // 待发 shootBull 期间禁止手动发射
  dismissPeek();
  chargeStep = 0;
  shotInFlight = true;
  audio.unlockAudio();
  audio.play('launch');
  ui.setBackDisabled(true); // 修 M3：飞行中禁用暂停/返回
  const ph = phaseReleaseSec == null ? stage.roundTimeSec() : phaseReleaseSec;
  const ok = stage.launch({ power, phaseReleaseSec: ph, instant }, onSettle);
  if (!ok) {
    shotInFlight = false;
    ui.setBackDisabled(false);
    return false;
  }
  return true;
}

// 环级连击标签（不改分）：good/perfect 连续累计；perfect 额外累计神准连中
function comboLabelOf(tier) {
  if (tier === 'perfect' || tier === 'good') {
    combo += 1;
    if (tier === 'perfect') perfectCombo += 1;
    else perfectCombo = 0;
  } else {
    combo = 0;
    perfectCombo = 0;
  }
  if (perfectCombo >= 2) return `🎯 神准连中 ×${perfectCombo}`;
  if (combo >= 2) return `手感来了 ×${combo}`;
  return '';
}

// Android 轻触觉（不支持安全跳过）
function hapticOf(tier) {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    if (tier === 'perfect') navigator.vibrate([10, 30, 16]);
    else if (tier === 'good') navigator.vibrate(8);
  } catch {
    /* 部分环境禁用 vibrate：忽略 */
  }
}

// 练习结算载荷（结构与 today 对齐，供 ui.renderSummary 复用；不写存储）
function practiceResultOf(runObj) {
  const tiers = roundTiersOf(runObj);
  const total = totalOf(tiers);
  const grade = gradeOf(total);
  return {
    dateKey: 'practice',
    total,
    gradeKey: grade.key,
    symbols: symbolString(tiers),
    rounds: tiers.slice(),
    handWord: handFeelWordOf({ total, gradeKey: grade.key, rounds: tiers }),
  };
}

function onSettle(judge, meta) {
  shotInFlight = false;
  ui.setBackDisabled(false);
  const resolveBull = pendingBullResolve;
  if (resolveBull) pendingBullResolve = null;

  if (!run || screen !== 'game' || run.done) {
    if (resolveBull) resolveBull(null);
    return;
  }

  const rIdx = run.currentRound;
  const round = run.daily.rounds[rIdx];
  const practice = isPractice();
  const tier = judge.tier;
  const res = registerShot(run, tier);
  const usedShots = run.shotsInRound; // advanceRound 前捕获
  const comboLabel = comboLabelOf(tier);
  hapticOf(tier);

  if (judge.reaches) {
    if (marksOwner !== run || marksRound !== rIdx) {
      marksOwner = run;
      marksRound = rIdx;
      roundMarks = [];
    }
    const mark = { xErr: judge.xErr, yErr: judge.yErr, tier };
    roundMarks.push(mark);
    if (roundMarks.length > 3) roundMarks.shift();
    stage.addMark(mark);

    audio.play('land', { tier, power: meta.power });
    if (tier === 'perfect') audio.play('perfect');
    else if (tier === 'good' || tier === 'near') audio.play('ring', { tier });
    else audio.play('miss');
  } else {
    audio.play('miss');
  }
  ui.setHud({ roundIndex: rIdx, shotsUsed: usedShots, practice });
  if (resolveBull) resolveBull(tier);

  const shotHint = shotHintOf({ tier, d: judge.d, reaches: judge.reaches, xErr: judge.xErr, yErr: judge.yErr, round });
  const card = {
    symbol: symbolOf(res.best),
    tierLabel: CONFIG.TIER_LABEL[res.best],
    score: CONFIG.SCORES[res.best],
    combo: comboLabel,
  };

  if (res.locked) {
    roundLocked = true;
    const ended = advanceRound(run);
    if (ended) {
      if (practice) {
        // 练习局：不写任何每日记录，仅准备练习结算
        pendingSummary = { practice: true, result: practiceResultOf(run) };
        ui.showRoundResult({
          ...card,
          sub: '练习 5 轮打完 · 不计入今日成绩',
          buttonLabel: '查看练习成绩',
        });
      } else {
        // 第 5 轮：立即结算落盘，避免刷新丢失（completeDay 同日幂等）
        pendingSummary = { practice: false, result: completeDay(state, dateKey, roundTiersOf(run), now()) };
        saveState();
        ui.showRoundResult({ ...card, sub: '5 轮打完 · 来看看今日成绩', buttonLabel: '查看今日成绩' });
      }
    } else {
      if (!practice) {
        state.progress = serializeProgress(run);
        saveState();
      }
      const base =
        tier === 'perfect' && usedShots === 1
          ? `第 ${rIdx + 1}/5 轮完成 · 一球锁定`
          : `第 ${rIdx + 1}/5 轮完成 · 用 ${usedShots} 发`;
      const sub = shotHint ? `${base} · ${shotHint}` : base;
      ui.showRoundResult({ ...card, sub, buttonLabel: '下一轮' });
    }
    rrState = { peek: false };
    return;
  }

  if (!practice) {
    state.progress = serializeProgress(run);
    saveState();
  }
  const base = `还有 ${3 - usedShots} 发 · 取最好成绩`;
  const sub = shotHint ? `${base} · ${shotHint}` : base;
  ui.showRoundResult({ ...card, sub, peek: true });
  rrState = { peek: true };
  if (peekTimer) clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    peekTimer = 0;
    if (rrState && rrState.peek) {
      rrState = null;
      ui.hideRoundResult();
    }
  }, 1500);
}

function onRrBtn() {
  if (!rrState) return;
  if (rrState.peek) {
    dismissPeek();
    return;
  }
  rrState = null;
  ui.hideRoundResult();
  if (pendingSummary) {
    const p = pendingSummary;
    pendingSummary = null;
    if (p.practice) showPracticeSummary(p.result);
    else showSummary(p.result);
    return;
  }
  if (!run || run.done) {
    goHome();
    return;
  }
  enterRound(run.currentRound);
}

// ---------- 日结算与分享 ----------
function handWordOf(todayObj) {
  return handFeelWordOf({ total: todayObj.total, gradeKey: todayObj.gradeKey, rounds: todayObj.rounds });
}

function showSummary(todayObj) {
  closeShareCard();
  cancelPendingBull();
  const wx = inWeChatBrowser();
  ui.renderSummary({
    practice: false,
    puzzleNumber: puzzleNumberFor(todayObj.dateKey),
    today: todayObj,
    gradeName: gradeByKey(todayObj.gradeKey).name,
    handWord: handWordOf(todayObj),
    streakShown: displayStreak({
      streak: state.streak,
      lastCompletedDate: state.lastCompletedDate,
      todayKey: todayObj.dateKey,
      charms: state.charms || 0,
    }),
    maxStreak: state.maxStreak,
    charms: state.charms || 0,
    canNativeShare: !wx && typeof navigator !== 'undefined' && typeof navigator.share === 'function',
    inWeChat: wx,
  });
  screen = 'summary';
  ui.showScreen('summary');
  if (stage) stage.setActive(false);
  audio.play('summary', { gradeKey: todayObj.gradeKey });
  tickCountdown();
  // 五轮全中靶心：每日结算专属纸屑礼花（延迟 620ms 与盖章同步；不写存储、首页不重播、练习不放）
  if (isAllPerfect(todayObj.rounds)) celebrate.celebratePerfect(620);
  else celebrate.stopCelebrate();
}

// 练习结算：复用结算屏（置灰「练习结算 · 不计入」），不写任何每日记录
function showPracticeSummary(result) {
  closeShareCard();
  celebrate.stopCelebrate();
  cancelPendingBull();
  if (isPractice()) {
    run = null;
    combo = 0;
    perfectCombo = 0;
  }
  ui.renderSummary({
    practice: true,
    puzzleNumber: 0,
    today: result,
    gradeName: gradeByKey(result.gradeKey).name,
    handWord: result.handWord || '',
    streakShown: displayStreak({
      streak: state.streak,
      lastCompletedDate: state.lastCompletedDate,
      todayKey: dateKey,
      charms: state.charms || 0,
    }),
    maxStreak: state.maxStreak,
    charms: state.charms || 0,
    canNativeShare: false,
    inWeChat: false,
  });
  screen = 'summary';
  ui.showScreen('summary');
  if (stage) stage.setActive(false);
  audio.play('summary', { gradeKey: result.gradeKey });
  tickCountdown();
}

// 微信内置浏览器（UA 含 MicroMessenger）：系统分享/文件分享不可用，改用右上角 ··· 转发引导
function inWeChatBrowser() {
  try {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    return isWeChatUA(ua);
  } catch {
    return false;
  }
}

function todayForShare() {
  return state.today && state.today.dateKey === dateKey ? state.today : null;
}

function shareTextFor(todayObj) {
  return buildShareText({
    puzzleNumber: puzzleNumberFor(todayObj.dateKey),
    gradeName: gradeByKey(todayObj.gradeKey).name,
    total: todayObj.total,
    symbols: todayObj.symbols,
    streak: displayStreak({
      streak: state.streak,
      lastCompletedDate: state.lastCompletedDate,
      todayKey: todayObj.dateKey,
      charms: state.charms || 0,
    }),
    handWord: handWordOf(todayObj),
  });
}

async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 权限被拒 → 降级 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function onShareClick(btn) {
  const t = todayForShare();
  if (!t) return;
  const ok = await copyText(shareTextFor(t));
  if (ok) {
    ui.flashButton(btn, '已复制 ✓');
    ui.toast(__SHARE_URL__ ? '分享卡已复制 · 含直达链接' : '分享卡已复制');
  } else {
    ui.toast('复制失败，请长按手动复制');
  }
}

async function onNativeShare() {
  if (inWeChatBrowser()) return;
  const t = todayForShare();
  if (!t || typeof navigator.share !== 'function') return;
  try {
    await navigator.share({
      title: `${CONFIG.APP.name} ${ui.padPuzzle(puzzleNumberFor(t.dateKey))}`,
      text: shareTextFor(t),
    });
  } catch {
    /* 用户取消或系统不支持：静默 */
  }
}

// ---------- 分享图卡（Canvas 1080×1440 PNG，P1-4） ----------
function shareModelFor(todayObj) {
  return buildShareCardModel({
    puzzleNumber: puzzleNumberFor(todayObj.dateKey),
    gradeKey: todayObj.gradeKey,
    total: todayObj.total,
    symbols: todayObj.symbols,
    rounds: todayObj.rounds,
    streak: displayStreak({
      streak: state.streak,
      lastCompletedDate: state.lastCompletedDate,
      todayKey: todayObj.dateKey,
      charms: state.charms || 0,
    }),
    maxStreak: state.maxStreak || 0,
    handWord: handWordOf(todayObj),
  });
}

function closeShareCard() {
  if (shareCard) {
    try {
      URL.revokeObjectURL(shareCard.url);
    } catch {
      /* 忽略释放失败 */
    }
    shareCard = null;
  }
  ui.hideShareCard();
}

// ---------- 「当日成绩」回看（v0.4.15：点打卡条已完成圆点；只读摘要，不写存储） ----------
function findDayRecord(key) {
  const hist = Array.isArray(state.history) ? state.history : [];
  for (let i = hist.length - 1; i >= 0; i--) {
    if (hist[i] && hist[i].date === key) return hist[i];
  }
  if (state.today && state.today.dateKey === key) {
    return { date: state.today.dateKey, total: state.today.total, gradeKey: state.today.gradeKey, symbols: state.today.symbols };
  }
  return null;
}

function isDayDetailOpen() {
  const overlay = $('dayDetailOverlay');
  return !!(overlay && overlay.classList.contains('active'));
}

function openDayDetail(btn) {
  const key = btn && btn.dataset ? btn.dataset.date : '';
  if (!key) return;
  const model = dayDetailOf(findDayRecord(key));
  if (!model) return; // 无记录不弹（未完成格本就不是按钮；极端异常记录同样静默）
  dayDetailFocus = btn;
  ui.showDayDetail(model);
  const closeBtn = $('dayDetailCloseBtn');
  if (closeBtn) closeBtn.focus();
}

function closeDayDetail() {
  if (!isDayDetailOpen()) return;
  ui.hideDayDetail();
  const back = dayDetailFocus;
  dayDetailFocus = null;
  if (back && document.contains(back) && typeof back.focus === 'function') back.focus();
}

// 图卡名称用内联品牌衬线：等字体就绪后再绘制（失败/超时则回退系统宋体栈）
async function ensureBrandFont() {
  try {
    if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') return;
    let timer = null;
    try {
      await Promise.race([
        document.fonts.load('700 82px "DT Brand Serif"', '一日一掂'),
        new Promise((resolve) => {
          timer = setTimeout(resolve, 1200);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    /* 字体加载失败：Canvas 字体栈自动回退 */
  }
}

async function openShareCard() {
  const t = todayForShare();
  if (!t) return;
  await ensureBrandFont();
  const model = shareModelFor(t);
  let canvas = null;
  try {
    canvas = renderShareCard(model);
  } catch {
    canvas = null;
  }
  const blob = canvas ? await shareCardToBlob(canvas) : null;
  if (!blob) {
    ui.toast('图卡生成失败，请改用复制文字卡');
    return;
  }
  closeShareCard();
  let url = '';
  try {
    url = URL.createObjectURL(blob);
  } catch {
    url = '';
  }
  if (!url) {
    ui.toast('图卡生成失败，请改用复制文字卡');
    return;
  }
  const fileName = shareCardFileName(model);
  let file = null;
  try {
    if (typeof File === 'function') file = new File([blob], fileName, { type: 'image/png' });
  } catch {
    file = null;
  }
  const wx = inWeChatBrowser();
  let canShareFile = false;
  if (!wx && file && typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    try {
      canShareFile = !!navigator.canShare({ files: [file] });
    } catch {
      canShareFile = false;
    }
  }
  // v0.4.21：微信内置浏览器读不到 blob: 内存地址（长按保存报「保存图片到手机失败」），图卡预览改用 dataURL；TapTap 平台版容器同样保守处理
  let imgUrl = url;
  if ((wx || isTapTapContainer()) && canvas) {
    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (typeof dataUrl === 'string' && dataUrl.indexOf('data:image/png') === 0) imgUrl = dataUrl;
    } catch {
      /* 生成失败回退 blob URL */
    }
  }
  shareCard = {
    url,
    file,
    fileName,
    title: `${CONFIG.APP.name} ${model.puzzleLabel}`,
    text: shareTextFor(t),
    model,
  };
  ui.showShareCard({ url: imgUrl, canShareFile, inWeChat: wx });
}

function onShareCardSave(btn) {
  if (!shareCard) return;
  let ok = false;
  try {
    const a = document.createElement('a');
    a.href = shareCard.url;
    a.download = shareCard.fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    ok = true;
  } catch {
    ok = false;
  }
  if (ok) {
    ui.flashButton(btn, '已开始下载 ✓');
    ui.toast('图卡已保存 · 也可长按图片保存');
  } else {
    ui.toast('保存失败，请长按图片保存');
  }
}

async function onShareCardShare() {
  if (inWeChatBrowser()) return;
  if (!shareCard || !shareCard.file) return;
  if (typeof navigator.share !== 'function') return;
  try {
    // 仅带 title + files：部分 WebKit 版本在 files 与 text 同传时会拒绝
    await navigator.share({ title: shareCard.title, files: [shareCard.file] });
  } catch {
    /* 用户取消或系统不支持：静默 */
  }
}

async function onShareCardCopy(btn) {
  let text = shareCard ? shareCard.text : '';
  if (!text) {
    const t = todayForShare();
    if (t) text = shareTextFor(t);
  }
  if (!text) return;
  const ok = await copyText(text);
  if (ok) {
    ui.flashButton(btn, '已复制 ✓');
    ui.toast(__SHARE_URL__ ? '文字分享卡已复制 · 含直达链接' : '文字分享卡已复制');
  } else {
    ui.toast('复制失败，请长按手动复制');
  }
}

// ---------- 规则 / 关于 ----------
function openRules() {
  screen = 'rules';
  ui.showScreen('rules');
  const scroller = document.querySelector('#rules .rules-scroll');
  if (scroller) scroller.scrollTop = 0;
}

function closeRules() {
  if (!state.flags.rulesSeen) {
    state.flags.rulesSeen = true;
    saveState();
  }
  goHome();
}

// ---------- 首访三步引导（v0.3） ----------
function markOnboardingSeen() {
  let dirty = false;
  if (!state.flags.onboardingSeen) {
    state.flags.onboardingSeen = true;
    dirty = true;
  }
  if (!state.flags.rulesSeen) {
    state.flags.rulesSeen = true;
    dirty = true;
  }
  if (dirty) saveState();
}

function onboardingStart() {
  audio.unlockAudio();
  markOnboardingSeen();
  if (state.today && state.today.dateKey === dateKey) goHome();
  else startOrContinue();
}

function onboardingRules() {
  markOnboardingSeen();
  openRules();
}

function onboardingSkip() {
  markOnboardingSeen();
  goHome();
}

function openAbout() {
  screen = 'about';
  // v0.4.21：微信内无法下载文件，关于页备份区显示「用浏览器打开后导出/导入」提示
  const wxNote = $('backupWxNote');
  if (wxNote) wxNote.hidden = !inWeChatBrowser();
  ui.showScreen('about');
}

// ---------- 存档导出 / 导入（P1-8，v0.4.20） ----------
const BACKUP_ERROR_TOAST = {
  'invalid-json': '无法读取：文件不是有效的存档 JSON',
  unsupported: '存档格式不受支持',
  'invalid-integrity': '存档校验失败：文件可能被修改或损坏',
  'integrity-failed': '存档校验失败：文件可能被修改或损坏',
  'invalid-data': '存档内容无效',
};

// 解析 + 冲突合并 + 落盘（关于页按钮与 __daily.importBackup 共用同一路径）；不覆盖本机 progress
function applyImportedState(text) {
  const parsed = parseBackup(text);
  if (!parsed.ok) return parsed;
  state = mergeBackupState(state, parsed.data);
  saveState();
  renderHome();
  return { ok: true };
}

function onBackupExport(btn) {
  // v0.4.21：微信内置浏览器拦截网页下载（原生提示「可在浏览器打开此网页来下载文件」），改为引导浏览器打开
  if (inWeChatBrowser()) {
    ui.toast('微信内无法下载 · 请用浏览器打开后导出', 2600);
    return;
  }
  let json = '';
  try {
    json = JSON.stringify(buildBackupExport(state, now()), null, 2);
  } catch {
    ui.toast('导出失败，请稍后再试');
    return;
  }
  let ok = false;
  let url = '';
  try {
    url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = backupFileName(dateKey);
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    ok = true;
  } catch {
    ok = false;
  }
  if (url) {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* 释放失败忽略 */
      }
    }, 1000);
  }
  if (ok) {
    ui.flashButton(btn, '已导出 ✓');
    ui.toast('存档已导出 · 请妥善保存文件');
  } else {
    ui.toast('导出失败，请稍后再试');
  }
}

function onBackupPick() {
  const input = $('backupImportInput');
  if (input) input.click();
}

function readFileText(file) {
  if (file && typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    try {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsText(file);
    } catch (err) {
      reject(err);
    }
  });
}

async function onBackupFile(e) {
  const input = e.currentTarget;
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > BACKUP_MAX_BYTES) {
    ui.toast('存档文件过大，无法导入');
    return;
  }
  let text = '';
  try {
    text = await readFileText(file);
  } catch {
    ui.toast(BACKUP_ERROR_TOAST['invalid-json']);
    return;
  }
  const r = applyImportedState(text);
  if (r.ok) {
    ui.flashButton($('backupImportBtn'), '已导入 ✓');
    ui.toast('存档已导入 · 已按合并策略更新');
  } else {
    ui.toast(BACKUP_ERROR_TOAST[r.error] || '存档内容无效');
  }
}

// ---------- 静音 ----------
function toggleMute() {
  state.soundOn = !state.soundOn;
  audio.setMuted(!state.soundOn);
  ui.setMute(state.soundOn);
  saveState();
  if (state.soundOn) {
    audio.unlockAudio();
    audio.play('ring', { tier: 'good' });
  }
}

// ---------- 跨日三重检查（boot / visibilitychange / 每秒 tick）+ 发射前 ----------
// 返回 true 表示发生了跨日切换（已重置并回到首页/刷新首页）
function checkRollover() {
  const today = utc8DateKey(now());
  if (today === dateKey) return false;
  const wasGameLike = screen === 'game' || screen === 'summary';
  closeShareCard();
  celebrate.stopCelebrate();
  cancelPendingBull();
  dateKey = today;
  homeDoneCollapsedOn = '';
  daily = null;
  run = null;
  pendingSummary = null;
  combo = 0;
  perfectCombo = 0;
  shotInFlight = false;
  roundLocked = false;
  dismissPeek();
  rrState = null;
  if (stage) {
    stage.setActive(false);
    stage.clearAll();
  }
  ui.setBackDisabled(false);
  let dirty = false;
  if (state.progress && state.progress.dateKey !== today) {
    state.progress = null;
    dirty = true;
  }
  if (dirty) saveState();
  if (wasGameLike) goHome();
  else if (screen === 'home') renderHome();
  // P1-5 收尾（v0.4.20）：跨 0 点换题提示（对局/结算被打回首页时说明旧题作废）
  ui.toast(wasGameLike ? '跨日了 · 旧题已作废，新题已刷新' : '新的一天 · 新题已刷新', 2400);
  return true;
}

function tickCountdown() {
  ui.setCountdown(formatCountdown(msToNextUtc8Midnight(now())));
}

function tick() {
  checkRollover();
  tickCountdown();
  // 后台 rAF 被节流时按解析时间补结算（修 M3 / P-6）
  if (shotInFlight && stage) stage.sync();
}

function onVisible() {
  if (document.visibilityState === 'visible') {
    tick();
    if (stage) stage.sync();
  }
}

let resizeRaf = 0;
function onResize() {
  if (resizeRaf) cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    if (stage) stage.resize();
  });
}

// ---------- 输入装配 ----------
function bindInput() {
  createInput($('stage'), {
    getDragMaxPx: () => stage.width * CONFIG.LAYOUT.dragMaxRatio,
    cancelDist: CONFIG.LAYOUT.cancelDist,
    onPress() {
      audio.unlockAudio();
      if (screen !== 'game') return;
      if (rrState && rrState.peek) dismissPeek();
      chargeStep = 0;
    },
    onDrag(d) {
      if (isBlocked()) return;
      stage.setAim({ dx: d.dx, power: d.power });
      const step = Math.min(4, Math.ceil(d.power * 4));
      if (d.power > 0.04 && step > chargeStep) {
        chargeStep = step;
        audio.play('charge', { power: step / 4 });
      }
    },
    onCancel() {
      chargeStep = 0;
      if (screen === 'game') stage.cancelAim();
    },
    onLaunch(d) {
      if (isBlocked()) {
        stage.cancelAim();
        return;
      }
      doLaunch({ power: d.power });
    },
  });
}

function bindEvents() {
  $('startBtn').addEventListener('click', startOrContinue);
  $('continueBtn').addEventListener('click', startOrContinue);
  $('homeCardBtn').addEventListener('click', () => openShareCard());
  $('shareBtn').addEventListener('click', (e) => onShareClick(e.currentTarget));
  // v0.4.17 首页今日成绩卡收起/展开（会话内记忆；收起后焦点移到成绩条，展开后焦点移到收起按钮）
  $('homeDoneBar').addEventListener('click', () => {
    if (!(state.today && state.today.dateKey === dateKey)) return;
    homeDoneCollapsedOn = '';
    ui.setHomeDoneCollapsed(false);
    const btn = $('homeDoneCollapseBtn');
    if (btn) btn.focus();
  });
  $('homeDoneCollapseBtn').addEventListener('click', () => {
    if (!(state.today && state.today.dateKey === dateKey)) return;
    homeDoneCollapsedOn = dateKey;
    ui.setHomeDoneCollapsed(true);
    const bar = $('homeDoneBar');
    if (bar) bar.focus();
  });
  $('rulesBtn').addEventListener('click', openRules);
  $('aboutBtn').addEventListener('click', openAbout);
  $('rulesCloseBtn').addEventListener('click', closeRules);
  $('aboutCloseBtn').addEventListener('click', goHome);
  $('backupExportBtn').addEventListener('click', (e) => onBackupExport(e.currentTarget));
  $('backupImportBtn').addEventListener('click', onBackupPick);
  $('backupImportInput').addEventListener('change', onBackupFile);
  $('backHomeBtn').addEventListener('click', () => {
    if (shotInFlight) return; // 修 M3：飞行中忽略
    goHome();
  });
  $('rrBtn').addEventListener('click', onRrBtn);
  $('summaryCardBtn').addEventListener('click', () => openShareCard());
  $('summaryShareBtn').addEventListener('click', (e) => onShareClick(e.currentTarget));
  $('summaryNativeShareBtn').addEventListener('click', onNativeShare);
  $('shareCardCloseBtn').addEventListener('click', closeShareCard);
  $('shareCardSaveBtn').addEventListener('click', (e) => onShareCardSave(e.currentTarget));
  $('shareCardShareBtn').addEventListener('click', onShareCardShare);
  $('shareCardCopyBtn').addEventListener('click', (e) => onShareCardCopy(e.currentTarget));
  $('shareCardOverlay').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeShareCard();
  });
  $('homeWeek').addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('.week-hit') : null;
    if (btn) openDayDetail(btn);
  });
  $('dayDetailCloseBtn').addEventListener('click', closeDayDetail);
  $('dayDetailOverlay').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeDayDetail();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (shareCard) closeShareCard();
    else if (isDayDetailOpen()) closeDayDetail();
  });
  $('summaryHomeBtn').addEventListener('click', goHome);
  $('practiceBtn').addEventListener('click', startPractice);
  $('summaryPracticeBtn').addEventListener('click', startPractice);
  $('summaryAgainBtn').addEventListener('click', startPractice);
  $('onboardingStartBtn').addEventListener('click', onboardingStart);
  $('onboardingRulesBtn').addEventListener('click', onboardingRules);
  $('onboardingSkipBtn').addEventListener('click', onboardingSkip);
  $('muteBtn').addEventListener('click', toggleMute);
}

// ---------- 调试钩子 window.__daily（仅 ?debug=1 安装，生产不暴露） ----------
function installDebug() {
  const emptyBull = () => ({
    ok: false,
    power: 0,
    releaseDelayMs: 0,
    tier: null,
    done: Promise.resolve(null),
  });

  window.__daily = {
    // 顶层字段与 storage schema 对齐（修 M6 / GAME_ARCH §5.8）
    info() {
      const curRound = run && run.daily ? run.daily.rounds[run.currentRound] : null;
      return {
        dateKey,
        puzzleNumber: Math.max(1, puzzleNumberFor(dateKey)),
        screen,
        streak: state.streak,
        charms: state.charms,
        today: state.today ? JSON.parse(JSON.stringify(state.today)) : null,
        progress: state.progress ? JSON.parse(JSON.stringify(state.progress)) : null,
        soundOn: state.soundOn,
        storageDegraded: storage ? storage.degraded : true,
        practice: isPractice(),
        onboardingSeen: !!(state.flags && state.flags.onboardingSeen),
        run: run
          ? {
              currentRound: run.currentRound,
              shotsInRound: run.shotsInRound,
              shotsByRound: run.shotsByRound.map((a) => a.slice()),
              bestTierPerRound: run.bestTierPerRound.slice(),
              done: run.done,
              practice: isPractice(),
            }
          : null,
        round: curRound
          ? {
              dist: curRound.dist,
              bull: curRound.bull,
              inner: curRound.inner,
              outer: curRound.outer,
              wind: curRound.wind ? { ...curRound.wind } : null,
              motion: curRound.motion ? { ...curRound.motion } : null,
            }
          : null,
        stage: stage ? { width: stage.width, height: stage.height } : null,
        debugEnabled,
      };
    },
    start() {
      startOrContinue();
      return screen === 'game' && !!run;
    },
    jump(name) {
      if (name === 'home') goHome();
      else if (name === 'game') startOrContinue();
      else if (name === 'practice') startPractice();
      else if (name === 'rules') openRules();
      else if (name === 'about') openAbout();
      else if (name === 'onboarding') {
        screen = 'onboarding';
        ui.showScreen('onboarding');
      } else if (name === 'summary') {
        const t = todayForShare();
        if (t) showSummary(t);
      }
      return screen;
    },
    // 水平像素位移（正负均可，取 |dxPx|）模拟横拉发射
    shoot(dxPx = 0, opts = {}) {
      const dragMaxPx = stage.width * CONFIG.LAYOUT.dragMaxRatio;
      const n = Number(dxPx);
      if (!Number.isFinite(n)) return { ok: false, power: 0 };
      const power = resolvePower(n, dragMaxPx);
      const ok = doLaunch({ power, instant: !!opts.instant });
      return { ok, power };
    },
    // 自动力度（含风补偿）+ 移动靶到达时刻过中对齐；默认立即结算
    shootBull(opts = {}) {
      const instant = opts.instant !== false;
      if (checkRollover()) return emptyBull();
      if (screen !== 'game' || !run || run.done || roundLocked || shotInFlight || pendingBullTimer || pendingBullResolve) {
        return emptyBull();
      }
      const round = run.daily.rounds[run.currentRound];
      const power = solveBullPower(round);
      if (power == null) return emptyBull();
      const windAccel = windAccelOf(round.wind);
      const f = flightToTarget({ power01: power, windAccel, dist: round.dist, G: CONFIG.PHYSICS.G });
      if (!f.reaches) return emptyBull();
      const tHit = f.tHit;
      const judgeAt = (phaseReleaseSec) =>
        judgeShot({
          power01: power,
          windAccel,
          dist: round.dist,
          bull: round.bull,
          inner: round.inner,
          outer: round.outer,
          motion: round.motion,
          phaseReleaseSec,
        });
      const waitToCenter = (tNow) => (round.motion ? timeToNextCenter(round.motion, tNow + tHit) : 0);

      if (instant) {
        const tNow = stage.roundTimeSec();
        const delaySec = waitToCenter(tNow);
        const pred = judgeAt(tNow + delaySec);
        const ok = doLaunch({ power, instant: true, phaseReleaseSec: tNow + delaySec });
        const tier = ok ? pred.tier : null;
        return {
          ok,
          power,
          releaseDelayMs: Math.round(delaySec * 1000),
          tier,
          done: Promise.resolve(tier),
        };
      }

      // 非 instant：等待移动靶过中后按真实轮时间发射（真正走完飞行动画与结算）
      const tNow = stage.roundTimeSec();
      const delaySec = waitToCenter(tNow);
      const pred = judgeAt(tNow + delaySec);
      let resolveDone;
      const done = new Promise((res) => {
        resolveDone = res;
      });
      pendingBullResolve = resolveDone;
      let attempts = 0;

      const scheduleAttempt = (delayMs) => {
        pendingBullTimer = setTimeout(() => {
          pendingBullTimer = 0;
          if (screen !== 'game' || !run || run.done || roundLocked || shotInFlight) {
            cancelPendingBull();
            return;
          }
          // 定时器可能抖动/被节流：发射前复核相位，偏移过大则重新对齐一次
          if (round.motion) {
            const check = judgeAt(stage.roundTimeSec());
            if (Math.abs(check.xErr) > round.bull * 0.6 && attempts < 6) {
              attempts += 1;
              const extra = timeToNextCenter(round.motion, stage.roundTimeSec() + tHit);
              scheduleAttempt(Math.max(0, Math.round(extra * 1000)));
              return;
            }
          }
          const launched = doLaunch({
            power,
            instant: false,
            phaseReleaseSec: stage.roundTimeSec(),
            fromBull: true,
          });
          if (!launched) cancelPendingBull();
        }, Math.max(0, delayMs));
      };
      scheduleAttempt(Math.round(delaySec * 1000));

      return {
        ok: true,
        power,
        releaseDelayMs: Math.round(delaySec * 1000),
        tier: pred.tier,
        done,
      };
    },
    rrNext() {
      onRrBtn();
      return screen;
    },
    // 仅 ?debug=1 生效：固定"当前时间"（ms），传 null 恢复真实时钟；用于跨日测试
    setNow(ms) {
      if (!debugEnabled) return false;
      if (ms == null) {
        debugNow = null;
      } else {
        const n = Number(ms);
        if (!Number.isFinite(n)) return false;
        debugNow = n;
      }
      checkRollover();
      tickCountdown();
      return true;
    },
    generateDaily(key) {
      return generateDaily(key);
    },
    // v0.4.20：存档导出/导入（与关于页按钮同一路径；返回 JSON 文本 / { ok, error? }）
    exportBackup() {
      return JSON.stringify(buildBackupExport(state, now()), null, 2);
    },
    importBackup(text) {
      return applyImportedState(typeof text === 'string' ? text : JSON.stringify(text));
    },
    // 修 M5：重建 defaultState 并保存，同时清空内存中的 run/daily/pendingSummary/rrState/shotInFlight 等
    resetState() {
      cancelPendingBull();
      celebrate.stopCelebrate();
      if (peekTimer) {
        clearTimeout(peekTimer);
        peekTimer = 0;
      }
      state = defaultState();
      degradedNotified = false;
      saveState();
      audio.setMuted(false);
      ui.setMute(true);
      debugNow = null;
      daily = null;
      run = null;
      pendingSummary = null;
      rrState = null;
      practiceSeq = 0;
      combo = 0;
      perfectCombo = 0;
      shotInFlight = false;
      roundLocked = false;
      chargeStep = 0;
      marksOwner = null;
      marksRound = -1;
      roundMarks = [];
      dateKey = utc8DateKey(now());
      homeDoneCollapsedOn = '';
      if (stage) {
        stage.setActive(false);
        stage.clearAll();
      }
      ui.setBackDisabled(false);
      ui.hideRoundResult();
      ui.hideFloatTip();
      ui.resetTransient();
      goHome();
      return true;
    },
  };
}

// ---------- 启动 ----------
function boot() {
  ui.fillStaticTexts();
  debugEnabled = new URLSearchParams(window.location.search).get('debug') === '1';

  storage = createStorage(getBackend());
  const loaded = storage.load();
  state = loaded.state;
  if (loaded.degraded) {
    degradedNotified = true;
    ui.toast('当前环境无法保存记录，仅本次有效', 2600);
  }

  dateKey = utc8DateKey(now());
  if (state.progress && state.progress.dateKey !== dateKey) {
    state.progress = null;
    saveState();
  }

  audio.setMuted(!state.soundOn);
  ui.setMute(state.soundOn);

  stage = createStage($('stage'));
  stage.resize();
  stage.setActive(false);
  bindInput();
  bindEvents();
  if (debugEnabled) installDebug();

  tick();
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('resize', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

  if (!state.flags.onboardingSeen && !state.flags.rulesSeen) {
    screen = 'onboarding';
    ui.showScreen('onboarding');
  } else {
    goHome();
  }
  if (typeof __PLATFORM__ === 'undefined' || __PLATFORM__ === 'web') registerPwa(); // 构建期常量：平台版（taptap / 4399）不注册 Service Worker
}

boot();
