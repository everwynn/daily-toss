// DOM UI：屏幕路由、静态文案填充（AC-19）、首页状态机（护身符/7天条/徽章）、HUD（练习标）、浮层（连击/弹入/分享图卡预览/当日成绩回看）、日结算（含手感词、环级徽章、练习复用、滚数/盖章/错峰揭示）、轻提示、倒计时
import { CONFIG } from './config.js';
import { isAllPerfect, tiersOfSymbols, TIERS } from './scoring.js';
import { shareCardUiFor } from './share.js';

const $ = (id) => document.getElementById(id);

let toastTimer = 0;
let floatTipTimer = 0;
let summaryPractice = false;
let totalAnimRaf = 0;
const summaryTimers = [];

// 结算动效定时器：重渲染/清屏时统一取消，避免旧揭示落到新结算页
function clearSummaryTimers() {
  while (summaryTimers.length) clearTimeout(summaryTimers.pop());
}

function laterSummary(delay, fn) {
  summaryTimers.push(
    setTimeout(() => {
      fn();
    }, delay)
  );
}

function prefersReducedMotion() {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function cancelTotalAnim() {
  if (totalAnimRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(totalAnimRaf);
  totalAnimRaf = 0;
}

// 总分滚数：rAF 620ms easeOutCubic；reduced-motion / 0 分 / 无 rAF 时直接落到目标值
// 返回是否真正启动了滚数动画（结算卡后续揭示与 620ms 滚数同步；未启动则立即展示）
function animateTotal(target) {
  cancelTotalAnim();
  const el = $('summaryTotal');
  if (!el) return false;
  const end = Math.max(0, Math.round(Number(target) || 0));
  if (end <= 0 || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
    el.textContent = String(end);
    return false;
  }
  const t0 = performance.now();
  const dur = 620;
  el.textContent = '0';
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = String(Math.round(end * eased));
    if (p < 1) {
      totalAnimRaf = requestAnimationFrame(step);
    } else {
      totalAnimRaf = 0;
      el.textContent = String(end);
    }
  };
  totalAnimRaf = requestAnimationFrame(step);
  return true;
}

// ---------- 单点配置联动（AC-19）：title / meta / 首页 / 规则 / 关于 / 版权 ----------
export function fillStaticTexts() {
  const { APP } = CONFIG;
  document.title = `${APP.name} · ${APP.enName}`;
  const desc = document.querySelector('meta[name="description"]');
  if (desc) desc.setAttribute('content', `${APP.subtitle} · ${APP.slogan}`);
  const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appleTitle) appleTitle.setAttribute('content', APP.name);
  document.querySelectorAll('[data-bind]').forEach((el) => {
    const key = el.getAttribute('data-bind');
    if (key === 'copyright') el.textContent = APP.copyright;
    else if (typeof APP[key] === 'string') el.textContent = APP[key];
  });
  const ver = $('aboutVersion');
  if (ver) ver.textContent = APP.version;
}

// ---------- 屏幕路由（round-result 浮层独立管理，不参与单活动切换） ----------
export function showScreen(name) {
  document.querySelectorAll('.screen[data-screen]').forEach((el) => {
    el.classList.toggle('active', el.getAttribute('data-screen') === name);
  });
  document.body.dataset.screen = name;
}

export function padPuzzle(n) {
  // 发布日锚点（EPOCH_DATE）之前的开发期日期：题号兜底显示为 #001
  const v = Math.max(1, Number(n) || 1);
  return '#' + String(v).padStart(3, '0');
}

// ---------- 近 7 天打卡条 / 里程碑徽章（由 progress.js 派生数据渲染） ----------
function renderWeek(days) {
  const wrap = $('homeWeek');
  if (!wrap) return;
  wrap.replaceChildren();
  for (const d of days || []) {
    // v0.4.13：开服前日期淡化占位；今日未完成（pending）用空心圈与漏签灰点区分
    // v0.4.14：已完成优先——开服前已完成的日期照常显示评级橙点，仅 d.upcoming（开服前且未完成）用淡化占位
    // v0.4.15：已完成格（含今天）为按钮，点按回看「当日成绩」；未完成/占位格保持静态不可点
    const upcoming = !!d.upcoming;
    const pending = !upcoming && d.isToday && !d.done;
    const cell = document.createElement('div');
    cell.className =
      'week-cell' +
      (upcoming ? ' upcoming' : (d.done ? ' done' : '') + (d.isToday ? ' today' : '') + (pending ? ' pending' : ''));
    cell.setAttribute('role', 'listitem');
    const wd = document.createElement('span');
    wd.className = 'week-wd';
    wd.textContent = !upcoming && d.isToday ? '今' : d.weekday;
    const dot = document.createElement('span');
    dot.className = 'week-dot';
    dot.textContent = upcoming ? '' : d.done ? d.gradeKey || '✓' : '·';
    const day = document.createElement('span');
    day.className = 'week-day';
    day.textContent = String(d.day);
    if (d.done) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'week-hit';
      btn.dataset.date = d.dateKey;
      btn.setAttribute('title', `${d.dateKey} · 已完成 · 点按回看当日成绩`);
      btn.setAttribute(
        'aria-label',
        `${d.dateKey} 周${d.weekday} 已完成${d.gradeKey ? ` 评级 ${d.gradeKey}` : ''}${d.isToday ? '（今天）' : ''} · 点按回看当日成绩`
      );
      btn.append(wd, dot, day);
      cell.append(btn);
    } else {
      cell.setAttribute('title', upcoming ? `${d.dateKey} · 尚未开放` : `${d.dateKey} · 未完成`);
      cell.setAttribute(
        'aria-label',
        upcoming
          ? `${d.dateKey} 周${d.weekday} 尚未开放`
          : `${d.dateKey} 周${d.weekday} 未完成${d.isToday ? '（今天）' : ''}`
      );
      const inner = document.createElement('div');
      inner.className = 'week-static';
      inner.append(wd, dot, day);
      cell.append(inner);
    }
    wrap.appendChild(cell);
  }
}

function renderBadges(badges) {
  const wrap = $('homeBadges');
  if (!wrap) return;
  wrap.replaceChildren();
  for (const b of badges || []) {
    const chip = document.createElement('span');
    chip.className = 'badge-chip' + (b.earned ? ' earned' : '');
    chip.setAttribute('title', `${b.name} · ${b.hint} · ${b.earned ? '已达成' : '未达成'}`);
    chip.setAttribute('aria-label', `${b.name} ${b.hint} ${b.earned ? '已达成' : '未达成'}`);
    const icon = document.createElement('span');
    icon.className = 'badge-icon';
    icon.textContent = b.icon;
    const name = document.createElement('span');
    name.textContent = b.name;
    chip.append(icon, name);
    wrap.appendChild(chip);
  }
}

// ---------- 首页状态机：idle / continue / done ----------
export function renderHome({
  puzzleNumber,
  dateKey,
  mode,
  streakShown,
  maxStreak,
  charms = 0,
  charmPending = false,
  days = [],
  badges = [],
  today,
  gradeName,
  handWord,
  continueRound,
  continueShotsUsed,
  collapsed = false,
}) {
  $('homePuzzle').textContent = `今日 ${padPuzzle(puzzleNumber)}`;
  $('homeDate').textContent = dateKey;
  $('homeStreakN').textContent = String(streakShown);
  $('homeMaxStreak').textContent = String(maxStreak || 0);

  const { charmEvery, maxCharms } = CONFIG.STREAK;
  const charmEl = $('homeCharm');
  if (charmEl) {
    const n = Math.max(0, Math.min(maxCharms, Math.trunc(Number(charms) || 0)));
    charmEl.classList.toggle('pending', !!charmPending);
    charmEl.textContent = charmPending
      ? `🛡️ 护身符 ${n}/${maxCharms} · 今天完成自动抵扣，续上连签`
      : `🛡️ 护身符 ${n}/${maxCharms} · 连续 ${charmEvery} 天得 1 枚 · 漏 1 天自动抵扣`;
  }
  renderWeek(days);
  renderBadges(badges);

  const homeEl = $('home');
  if (homeEl) homeEl.dataset.mode = mode;

  $('homeIdle').hidden = mode !== 'idle';
  $('homeContinue').hidden = mode !== 'continue';
  $('homeDone').hidden = mode !== 'done';

  if (mode === 'continue') {
    const used = Math.max(0, Math.min(3, continueShotsUsed || 0));
    $('continueHint').textContent = `第 ${continueRound + 1}/5 轮 · 本轮已用 ${used} 发`;
  }
  if (mode === 'done' && today) {
    $('homeTotal').textContent = String(today.total);
    $('homeGrade').textContent = `${gradeName} · ${today.gradeKey}`;
    const hw = $('homeHandWord');
    if (hw) {
      hw.textContent = handWord ? `今日手感 · ${handWord}` : '';
      hw.hidden = !handWord;
    }
    // v0.4.17 收起态一行成绩条：总分 + 评级 + 5 枚环级徽章（与结算/回看/图卡同源 badgeNode）
    // v0.4.18 展开卡内徽章同源化：原 emoji 符号行换为同款 5 枚环级徽章（含环级标签与 aria-label）
    const tiers = tiersForSummary(today);
    const tiersText = tiers.length ? `五轮环级：${tiers.map((t) => CONFIG.TIER_LABEL[t] || '').join('、')}` : '';
    const symbolsWrap = $('homeSymbols');
    if (symbolsWrap) {
      symbolsWrap.replaceChildren(...tiers.map((t, i) => badgeNode(t, i)));
      symbolsWrap.setAttribute('aria-label', tiersText || '五轮环级');
    }
    const bar = $('homeDoneBar');
    if (bar) {
      $('homeDoneBarTotal').textContent = String(today.total);
      // 收起条胶囊用短评级名（去掉「今日」前缀，完整评级名保留在 aria-label）
      $('homeDoneBarGrade').textContent = `${gradeName.replace(/^今日/, '')} · ${today.gradeKey}`;
      bar.setAttribute(
        'aria-label',
        `今日成绩 ${today.total} 分 · ${gradeName} ${today.gradeKey}${tiersText ? ` · ${tiersText}` : ''} · 点按展开`
      );
    }
    const barBadges = $('homeDoneBarBadges');
    if (barBadges) barBadges.replaceChildren(...tiers.map((t, i) => badgeNode(t, i)));
    setHomeDoneCollapsed(!!collapsed);
  }
}

// v0.4.17 首页今日成绩卡收起/展开：收起态只留一行成绩条（隐藏卡与分享按钮），aria-expanded 同步
export function setHomeDoneCollapsed(collapsed) {
  const c = !!collapsed;
  const bar = $('homeDoneBar');
  if (bar) {
    bar.hidden = !c;
    bar.setAttribute('aria-expanded', c ? 'false' : 'true');
  }
  const body = $('homeDoneBody');
  if (body) body.hidden = c;
  const collapseBtn = $('homeDoneCollapseBtn');
  if (collapseBtn) collapseBtn.setAttribute('aria-expanded', c ? 'false' : 'true');
}

// ---------- 对局 HUD（练习局显示「练习」小标） ----------
export function setHud({ roundIndex, shotsUsed, practice = false }) {
  $('hudRound').textContent = `第 ${roundIndex + 1}/5 轮`;
  const modeEl = $('hudMode');
  if (modeEl) modeEl.hidden = !practice;
  const dots = $('hudShots').children;
  for (let i = 0; i < dots.length; i++) {
    dots[i].classList.toggle('on', i < shotsUsed);
  }
}

// 飞行中禁用暂停/返回（修 M3）
export function setBackDisabled(disabled) {
  const btn = $('backHomeBtn');
  if (!btn) return;
  btn.disabled = !!disabled;
  btn.setAttribute('aria-disabled', disabled ? 'true' : 'false');
}

// ---------- 轮结算浮层（连击轻标签 + 符号弹入，reduced-motion 关闭） ----------
export function showRoundResult({ symbol, tierLabel, score, sub, buttonLabel, peek, combo }) {
  $('rrSymbol').textContent = symbol;
  $('rrTier').textContent = tierLabel;
  $('rrScore').textContent = `+${score} 分`;
  const comboEl = $('rrCombo');
  if (comboEl) {
    comboEl.textContent = combo || '';
    comboEl.hidden = !combo;
  }
  $('rrSub').textContent = sub || '';
  const sym = $('rrSymbol');
  if (sym) {
    sym.classList.remove('pop');
    if (!peek && !prefersReducedMotion()) {
      void sym.offsetWidth; // 重触发弹入动画
      sym.classList.add('pop');
    }
  }
  const btn = $('rrBtn');
  if (buttonLabel) {
    btn.textContent = buttonLabel;
    btn.hidden = false;
  } else {
    btn.hidden = true;
  }
  const el = $('roundResult');
  el.classList.toggle('peek', !!peek);
  el.classList.add('active');
}

export function hideRoundResult() {
  const el = $('roundResult');
  el.classList.remove('active');
  el.classList.remove('peek');
}

// ---------- 结算卡环级徽章（与分享图卡 drawBadge 同源的同心靶环；类色替代内联 fill） ----------
const SVG_NS = 'http://www.w3.org/2000/svg';

// 优先 today.rounds；旧记录回退按 symbols 反查（tiersOfSymbols）；异常兜底空数组
function tiersForSummary(today) {
  if (!today) return [];
  if (Array.isArray(today.rounds) && today.rounds.length === 5) {
    return today.rounds.map((t) => (TIERS.includes(t) ? t : 'miss'));
  }
  return tiersOfSymbols(today.symbols);
}

function badgeNode(tier, index) {
  const item = document.createElement('span');
  item.className = `summary-badge t-${tier}`;
  item.style.setProperty('--i', String(index));
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 28 28');
  svg.setAttribute('class', 'badge-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const hit = tier !== 'miss';
  const disc = document.createElementNS(SVG_NS, 'circle');
  disc.setAttribute('class', 'badge-disc');
  disc.setAttribute('cx', '14');
  disc.setAttribute('cy', '14');
  disc.setAttribute('r', '11');
  svg.appendChild(disc);
  if (hit) {
    const ring = document.createElementNS(SVG_NS, 'circle');
    ring.setAttribute('class', 'badge-ring');
    ring.setAttribute('cx', '14');
    ring.setAttribute('cy', '14');
    ring.setAttribute('r', '6.4');
    svg.appendChild(ring);
  }
  const dot = document.createElementNS(SVG_NS, 'circle');
  dot.setAttribute('class', 'badge-dot');
  dot.setAttribute('cx', '14');
  dot.setAttribute('cy', '14');
  dot.setAttribute('r', hit ? '2.2' : '1.8');
  svg.appendChild(dot);
  const label = document.createElement('span');
  label.className = 'badge-label';
  label.textContent = CONFIG.TIER_LABEL[tier] || '';
  item.append(svg, label);
  return item;
}

// ---------- 日结算（v0.4.7：品牌头 + 分段纸感卡 + 环级徽章 + 满分描边/标签；练习模式复用并置灰） ----------
export function renderSummary({
  practice = false,
  puzzleNumber,
  today,
  gradeName,
  handWord,
  streakShown,
  maxStreak,
  charms = 0,
  canNativeShare,
  inWeChat = false,
}) {
  clearSummaryTimers();
  summaryPractice = !!practice;
  const perfect = !summaryPractice && isAllPerfect(today && today.rounds);
  const sum = $('summary');
  if (sum) {
    sum.classList.toggle('is-practice', summaryPractice);
    sum.classList.toggle('is-perfect', perfect);
    sum.setAttribute('aria-label', summaryPractice ? '练习结算' : '今日结算');
  }

  const eb = $('summaryEyebrow');
  if (eb) eb.textContent = summaryPractice ? '练习结算 · 不计入' : '今日结算';
  $('summaryPuzzle').textContent = summaryPractice ? '随机热身 · 5 轮' : padPuzzle(puzzleNumber);
  const animated = animateTotal(today ? today.total : 0);
  $('summaryGrade').textContent = `${gradeName} · ${today ? today.gradeKey : ''}`;
  const hw = $('summaryHandWord');
  if (hw) {
    hw.textContent = handWord ? `${summaryPractice ? '本次' : '今日'}手感 · ${handWord}` : '';
    hw.hidden = !handWord;
  }

  const tiers = tiersForSummary(today);
  const badgesWrap = $('summaryBadges');
  if (badgesWrap) {
    badgesWrap.replaceChildren(...tiers.map((t, i) => badgeNode(t, i)));
    badgesWrap.setAttribute(
      'aria-label',
      tiers.length ? `五轮环级：${tiers.map((t) => CONFIG.TIER_LABEL[t] || '').join('、')}` : '五轮环级'
    );
  }
  const tagEl = $('summaryPerfectTag');
  if (tagEl) tagEl.hidden = !perfect;

  const streakEl = $('summaryStreak');
  if (streakEl) {
    streakEl.textContent = `🔥 连续 ${streakShown} 天 · 最长 ${maxStreak || 0} 天`;
    streakEl.hidden = summaryPractice;
  }
  const noteEl = $('summaryPracticeNote');
  if (noteEl) {
    noteEl.textContent = '练习不计分 · 不破连签 · 不影响今日成绩';
    noteEl.hidden = !summaryPractice;
  }

  const charmEl = $('summaryCharm');
  if (charmEl) {
    let text = '';
    if (!summaryPractice && today) {
      const { charmEvery, maxCharms } = CONFIG.STREAK;
      const n = Math.max(0, Math.min(maxCharms, Math.trunc(Number(charms) || 0)));
      const parts = [];
      if (today.charmUsed) parts.push(`已自动消耗 1 枚护身符，保住连签（剩 ${n} 枚）`);
      if (today.charmEarned) parts.push(`连签满 ${charmEvery} 天，获得 1 枚护身符（共 ${n} 枚）`);
      if (parts.length) text = `🛡️ ${parts.join(' · ')}`;
    }
    charmEl.textContent = text;
    charmEl.hidden = !text;
  }
  const cd = $('summaryCountdown');
  if (cd) cd.hidden = summaryPractice;

  const cardBtn = $('summaryCardBtn');
  if (cardBtn) cardBtn.hidden = summaryPractice;
  const shareBtn = $('summaryShareBtn');
  if (shareBtn) shareBtn.hidden = summaryPractice;
  const nativeBtn = $('summaryNativeShareBtn');
  if (nativeBtn) nativeBtn.hidden = summaryPractice || inWeChat || !canNativeShare;
  const wxTip = $('summaryWxTip');
  if (wxTip) wxTip.hidden = summaryPractice || !inWeChat;
  const againBtn = $('summaryAgainBtn');
  if (againBtn) againBtn.hidden = !summaryPractice;
  const practiceBtn = $('summaryPracticeBtn');
  if (practiceBtn) practiceBtn.hidden = summaryPractice;
  const homeBtn = $('summaryHomeBtn');
  if (homeBtn) homeBtn.textContent = '返回首页';

  // 动效编排（v0.4.7）：滚数 620ms → 评级 620 → 手感词 680 → 五徽章 700 起 60ms 错峰 → 满分标签 1000
  const gradeEl = $('summaryGrade');
  const badgeEls = badgesWrap ? Array.from(badgesWrap.children) : [];
  for (const el of [gradeEl, hw, tagEl, ...badgeEls]) {
    if (el) el.classList.remove('stamp', 'pop', 'reveal-wait');
  }
  if (prefersReducedMotion()) return;

  const showStamp = (el) => {
    if (!el || el.hidden) return;
    void el.offsetWidth;
    el.classList.add('stamp');
  };
  const showPop = (el) => {
    if (!el || el.hidden) return;
    void el.offsetWidth;
    el.classList.add('pop');
  };

  if (!animated) {
    showStamp(gradeEl);
    showStamp(hw);
    for (const b of badgeEls) showPop(b);
    showPop(tagEl);
    return;
  }

  // 滚数期间先隐藏等待：到点再逐段揭示
  const waits = [];
  if (gradeEl) waits.push(gradeEl);
  if (hw && !hw.hidden) waits.push(hw);
  for (const b of badgeEls) waits.push(b);
  if (tagEl && !tagEl.hidden) waits.push(tagEl);
  for (const el of waits) el.classList.add('reveal-wait');

  const revealLater = (delay, el, cls) => {
    laterSummary(delay, () => {
      if (!el || el.hidden) return;
      el.classList.remove('reveal-wait');
      void el.offsetWidth;
      el.classList.add(cls);
    });
  };
  if (gradeEl) revealLater(620, gradeEl, 'stamp');
  if (hw && !hw.hidden) revealLater(680, hw, 'stamp');
  if (badgeEls.length) {
    laterSummary(700, () => {
      for (const b of badgeEls) {
        if (b.hidden) continue;
        b.classList.remove('reveal-wait');
        void b.offsetWidth;
        b.classList.add('pop');
      }
    });
  }
  if (tagEl && !tagEl.hidden) revealLater(1000, tagEl, 'pop');
}

// ---------- 倒计时（每次由调用方用 msToNextUtc8Midnight 重算） ----------
// v0.4.7：结算胶囊仅每日模式显示静态时间（练习结算隐藏胶囊，改用 .summary-note 说明），不再写 .is-note 文案
export function setCountdown(text) {
  const finalHour = /^00:/.test(text);
  const homeEl = $('homeCountdown');
  if (homeEl) {
    const homeTime = $('homeCountdownTime');
    if (homeTime) {
      homeTime.textContent = text;
      homeEl.classList.toggle('final-hour', finalHour);
    } else {
      homeEl.textContent = `距明日新题 ${text}`;
    }
  }
  if (summaryPractice) return;
  const sumEl = $('summaryCountdown');
  if (sumEl) {
    const sumLabel = $('summaryCountdownLabel');
    const sumTime = $('summaryCountdownTime');
    if (sumLabel && sumTime) {
      sumLabel.textContent = '明日新题';
      sumTime.hidden = false;
      sumTime.textContent = text;
      sumEl.classList.toggle('final-hour', finalHour);
    } else {
      sumEl.textContent = `明日新题 ${text}`;
    }
  }
}

// ---------- 静音图标 ----------
export function setMute(soundOn) {
  const btn = $('muteBtn');
  btn.textContent = soundOn ? '🔊' : '🔇';
  btn.setAttribute('aria-label', soundOn ? '静音' : '开启音效');
}

// ---------- 轻提示 / 首次对局悬浮提示 ----------
export function toast(msg, ms = 1600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    toastTimer = 0;
  }, ms);
}

export function showFloatTip(msg, ms = 4200) {
  const el = $('floatTip');
  el.textContent = msg;
  el.classList.add('show');
  if (floatTipTimer) clearTimeout(floatTipTimer);
  floatTipTimer = setTimeout(() => {
    el.classList.remove('show');
    floatTipTimer = 0;
  }, ms);
}

export function hideFloatTip() {
  const el = $('floatTip');
  if (el) el.classList.remove('show');
  if (floatTipTimer) clearTimeout(floatTipTimer);
  floatTipTimer = 0;
}

// ---------- 「当日成绩」回看浮层（v0.4.15：点击打卡条已完成圆点弹出，只读成绩摘要；v0.4.16：移除与五枚环级徽章重复的符号行） ----------
export function showDayDetail(model) {
  if (!model) return;
  const dateEl = $('dayDetailDate');
  if (dateEl) dateEl.textContent = `${model.dateKey} 周${model.weekday}`;
  const pz = $('dayDetailPuzzle');
  if (pz) pz.textContent = padPuzzle(model.puzzleNumber);
  const totalEl = $('dayDetailTotal');
  if (totalEl) totalEl.textContent = String(model.total);
  const gradeEl = $('dayDetailGrade');
  if (gradeEl) gradeEl.textContent = `${model.gradeName} · ${model.gradeKey}`;
  const hw = $('dayDetailHandWord');
  if (hw) {
    hw.textContent = model.handWord || '';
    hw.hidden = !model.handWord;
  }
  const badgesWrap = $('dayDetailBadges');
  if (badgesWrap) {
    const tiers = Array.isArray(model.tiers) ? model.tiers : [];
    badgesWrap.replaceChildren(...tiers.map((t, i) => badgeNode(t, i)));
    badgesWrap.setAttribute(
      'aria-label',
      tiers.length ? `五轮环级：${tiers.map((t) => CONFIG.TIER_LABEL[t] || '').join('、')}` : '五轮环级'
    );
  }
  const tag = $('dayDetailPerfectTag');
  if (tag) tag.hidden = !model.perfect;
  const overlay = $('dayDetailOverlay');
  if (overlay) overlay.classList.add('active');
}

export function hideDayDetail() {
  const overlay = $('dayDetailOverlay');
  if (overlay) overlay.classList.remove('active');
}

// ---------- 分享图卡预览浮层 ----------
export function showShareCard({ url, canShareFile, inWeChat = false }) {
  const img = $('shareCardImg');
  if (img) img.src = url;
  // v0.4.21：微信内置浏览器降级（隐藏系统分享与保存图片按钮，引导长按保存到相册与右上角转发）
  const view = shareCardUiFor({ canShareFile, inWeChat });
  const shareBtn = $('shareCardShareBtn');
  if (shareBtn) {
    shareBtn.hidden = !view.showShareBtn;
    shareBtn.className = 'btn primary big';
  }
  const saveBtn = $('shareCardSaveBtn');
  if (saveBtn) {
    saveBtn.hidden = !view.showSaveBtn;
    saveBtn.className = view.savePrimary ? 'btn primary big' : 'btn big';
  }
  const wxTip = $('shareCardWxTip');
  if (wxTip) wxTip.hidden = !view.wxTipVisible;
  const hintSave = $('shareCardHintSave');
  if (hintSave) hintSave.textContent = view.hintSaveText;
  const overlay = $('shareCardOverlay');
  if (overlay) overlay.classList.add('active');
}

export function hideShareCard() {
  const overlay = $('shareCardOverlay');
  if (overlay) overlay.classList.remove('active');
  const img = $('shareCardImg');
  if (img) img.removeAttribute('src');
  const shareBtn = $('shareCardShareBtn');
  if (shareBtn) shareBtn.hidden = true;
  const saveBtn = $('shareCardSaveBtn');
  if (saveBtn) saveBtn.hidden = false;
  const wxTip = $('shareCardWxTip');
  if (wxTip) wxTip.hidden = true;
  const hintSave = $('shareCardHintSave');
  if (hintSave) hintSave.textContent = '长按图片可保存';
}

// 清空隐藏屏中的旧局动态文本、动效类与 HUD 状态（resetState 用，避免 AC-23 旧局残留）
export function resetTransient() {
  cancelTotalAnim();
  clearSummaryTimers();
  hideShareCard();
  hideDayDetail();
  summaryPractice = false;
  const sum = $('summary');
  if (sum) {
    sum.classList.remove('is-practice', 'is-perfect');
    sum.setAttribute('aria-label', '今日结算');
  }
  setHud({ roundIndex: 0, shotsUsed: 0 });
  for (const id of [
    'rrSymbol',
    'rrTier',
    'rrScore',
    'rrCombo',
    'rrSub',
    'summaryEyebrow',
    'summaryPuzzle',
    'summaryTotal',
    'summaryGrade',
    'summaryHandWord',
    'summaryStreak',
    'summaryCharm',
    'summaryPracticeNote',
    'homeTotal',
    'homeGrade',
    'homeHandWord',
    'homeDoneBarTotal',
    'homeDoneBarGrade',
    'continueHint',
  ]) {
    const el = $(id);
    if (el) el.textContent = '';
  }
  // v0.4.17/v0.4.18 折叠态与展开卡徽章复位（清空徽章与 aria-label，回到展开初始态）
  const doneBarBadges = $('homeDoneBarBadges');
  if (doneBarBadges) doneBarBadges.replaceChildren();
  const homeBadgesWrap = $('homeSymbols');
  if (homeBadgesWrap) {
    homeBadgesWrap.replaceChildren();
    homeBadgesWrap.setAttribute('aria-label', '五轮环级');
  }
  const doneBar = $('homeDoneBar');
  if (doneBar) doneBar.removeAttribute('aria-label');
  setHomeDoneCollapsed(false);
  for (const id of [
    'homeHandWord',
    'summaryHandWord',
    'summaryCharm',
    'summaryPerfectTag',
    'summaryPracticeNote',
    'rrCombo',
    'hudMode',
    'summaryAgainBtn',
    'summaryWxTip',
  ]) {
    const el = $(id);
    if (el) el.hidden = true;
  }
  const eb = $('summaryEyebrow');
  if (eb) eb.textContent = '今日结算';
  const badgesWrap = $('summaryBadges');
  if (badgesWrap) {
    badgesWrap.replaceChildren();
    badgesWrap.setAttribute('aria-label', '五轮环级');
  }
  const streakEl = $('summaryStreak');
  if (streakEl) streakEl.hidden = false;
  const cdEl = $('summaryCountdown');
  if (cdEl) {
    cdEl.hidden = false;
    cdEl.classList.remove('final-hour');
  }
  for (const id of ['summaryGrade', 'summaryHandWord', 'summaryPerfectTag']) {
    const el = $(id);
    if (el) el.classList.remove('stamp', 'pop', 'reveal-wait');
  }
  const sym = $('rrSymbol');
  if (sym) sym.classList.remove('pop');
  const rrBtn = $('rrBtn');
  if (rrBtn) {
    rrBtn.textContent = '';
    rrBtn.hidden = true;
  }
  const nativeBtn = $('summaryNativeShareBtn');
  if (nativeBtn) nativeBtn.hidden = true;
  const shareBtn = $('summaryShareBtn');
  if (shareBtn) shareBtn.hidden = false;
  const cardBtn = $('summaryCardBtn');
  if (cardBtn) cardBtn.hidden = false;
  const practiceBtn = $('summaryPracticeBtn');
  if (practiceBtn) practiceBtn.hidden = false;
  const homeBtn = $('summaryHomeBtn');
  if (homeBtn) homeBtn.textContent = '返回首页';
}

// 按钮短暂反馈（复制成功）
export function flashButton(btn, tmpText, ms = 1500) {
  const orig = btn.dataset.origText || btn.textContent;
  btn.dataset.origText = orig;
  btn.textContent = tmpText;
  if (btn.__flashTimer) clearTimeout(btn.__flashTimer);
  btn.__flashTimer = setTimeout(() => {
    btn.textContent = orig;
    btn.__flashTimer = 0;
  }, ms);
}
