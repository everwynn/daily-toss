import test from 'node:test';
import assert from 'node:assert/strict';
import { buildShareText, buildShareCardModel, shareCardFileName, isWeChatUA, shareCardUiFor, isTapTapContainer, SHARE_CARD } from '../src/share.js';
import { CONFIG } from '../src/config.js';

const BASE = {
  puzzleNumber: 42,
  gradeName: '手稳',
  total: 360,
  symbols: '🎯🟠🟡🎯🟡',
  streak: 7,
  handWord: '差之毫厘',
  url: 'https://dailytoss.app/',
};

test('buildShareText：三行格式（题号/评级总分/符号/streak·手感词·URL）', () => {
  const text = buildShareText(BASE);
  const lines = text.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '一日一掂 #042 · 手稳 360 分');
  assert.equal(lines[1], '🎯🟠🟡🎯🟡');
  assert.equal(lines[2], '🔥 连续 7 天 · 差之毫厘 · https://dailytoss.app/');
});

test('buildShareText：题号三位补零，>999 自然 4 位，≤0 clamp 为 #001', () => {
  assert.ok(buildShareText({ ...BASE, puzzleNumber: 1 }).includes('#001'));
  assert.ok(buildShareText({ ...BASE, puzzleNumber: 999 }).includes('#999'));
  assert.ok(buildShareText({ ...BASE, puzzleNumber: 1234 }).includes('#1234'));
  assert.ok(buildShareText({ ...BASE, puzzleNumber: 0 }).includes('#001'));
  assert.ok(buildShareText({ ...BASE, puzzleNumber: -5 }).includes('#001'));
});

test('buildShareText：名称取自 CONFIG.APP.name（单点配置）', () => {
  const text = buildShareText(BASE);
  assert.ok(text.startsWith(CONFIG.APP.name + ' '));
  assert.ok(buildShareText({ ...BASE, name: '今日分寸' }).startsWith('今日分寸 #042'));
  const { url: _omit, ...noUrl } = BASE;
  assert.ok(buildShareText(noUrl).includes(CONFIG.APP.shareUrl));
});

test('buildShareText：默认分享 URL 使用已填实的 GitHub Pages 上线地址', () => {
  assert.equal(CONFIG.APP.shareUrl, 'https://everwynn.github.io/daily-toss/');
  const { url: _omit, ...noUrl } = BASE;
  const third = buildShareText(noUrl).split('\n')[2];
  assert.equal(third, '🔥 连续 7 天 · 差之毫厘 · https://everwynn.github.io/daily-toss/');
});

test('buildShareText：严格 5 个符号，顺序保留 R1→R5', () => {
  const text = buildShareText(BASE);
  const symLine = text.split('\n')[1];
  assert.equal([...symLine].length, 5);
  assert.equal(symLine, '🎯🟠🟡🎯🟡');
});

test('buildShareText：不泄漏任何题目参数（无剧透）', () => {
  const text = buildShareText(BASE);
  const forbidden = [
    'dist', 'bull', 'inner', 'outer', 'wind', 'accel', 'motion', 'amp', 'period', 'phase',
    '靶距', '半径', '风向', '风力', '风速', '幅度', '周期', '相位',
  ];
  for (const word of forbidden) {
    assert.ok(!text.toLowerCase().includes(word.toLowerCase()), `leaked ${word}`);
  }
  assert.ok(!/\d+\.\d+/.test(text), 'unexpected decimal numbers in share text');
  assert.ok(!/环|MISS|PERFECT/.test(text), 'unexpected tier detail');
});

test('buildShareText：无手词时第三行不留多余分隔符', () => {
  const { handWord: _omit, ...noWord } = BASE;
  const third = buildShareText(noWord).split('\n')[2];
  assert.equal(third, '🔥 连续 7 天 · https://dailytoss.app/');
  assert.ok(!third.includes('· ·'));
});

test('buildShareText：使用 \\n 换行（兼容微信/QQ 逐行显示），不含 \\r 或空行', () => {
  const text = buildShareText(BASE);
  assert.ok(text.includes('\n'));
  assert.ok(!text.includes('\r'));
  assert.ok(!text.includes('\n\n'));
});

test('buildShareText：streak=0 时仍格式正确', () => {
  const text = buildShareText({ ...BASE, streak: 0 });
  assert.ok(text.includes('🔥 连续 0 天'));
});

// ---------- 分享图卡数据模型（P1-4） ----------
const CARD_BASE = {
  puzzleNumber: 42,
  gradeKey: 'A',
  total: 360,
  symbols: '🎯🟠🟡🎯🟡',
  rounds: ['perfect', 'good', 'near', 'perfect', 'near'],
  streak: 7,
  maxStreak: 12,
  handWord: '差之毫厘',
};

const CARD_KEYS = [
  'name', 'enName', 'copyright', 'puzzleNumber', 'puzzleLabel', 'total',
  'gradeKey', 'gradeName', 'handWord', 'tiers', 'symbols', 'streak',
  'maxStreak', 'url', 'urlText',
];

test('SHARE_CARD：1080×1440（3:4）且冻结不可改', () => {
  assert.equal(SHARE_CARD.width, 1080);
  assert.equal(SHARE_CARD.height, 1440);
  assert.ok(Object.isFrozen(SHARE_CARD));
});

test('buildShareCardModel：完整模型字段与默认单点配置一致', () => {
  const m = buildShareCardModel(CARD_BASE);
  assert.deepEqual(Object.keys(m).sort(), CARD_KEYS.slice().sort());
  assert.equal(m.name, CONFIG.APP.name);
  assert.equal(m.enName, CONFIG.APP.enName);
  assert.equal(m.copyright, CONFIG.APP.copyright);
  assert.equal(m.puzzleNumber, 42);
  assert.equal(m.puzzleLabel, '#042');
  assert.equal(m.total, 360);
  assert.equal(m.gradeKey, 'A');
  assert.equal(m.gradeName, '手稳');
  assert.equal(m.handWord, '差之毫厘');
  assert.deepEqual(m.tiers, ['perfect', 'good', 'near', 'perfect', 'near']);
  assert.equal(m.symbols, '🎯🟠🟡🎯🟡');
  assert.equal(m.streak, 7);
  assert.equal(m.maxStreak, 12);
  assert.equal(m.url, CONFIG.APP.shareUrl);
  assert.equal(m.urlText, 'everwynn.github.io/daily-toss');
});

test('buildShareCardModel：题号三位补零、>999 自然 4 位、≤0 clamp 为 #001', () => {
  for (const [input, label, num] of [
    [1, '#001', 1],
    [999, '#999', 999],
    [1234, '#1234', 1234],
    [0, '#001', 1],
    [-5, '#001', 1],
    ['abc', '#001', 1],
  ]) {
    const m = buildShareCardModel({ ...CARD_BASE, puzzleNumber: input });
    assert.equal(m.puzzleLabel, label);
    assert.equal(m.puzzleNumber, num);
  }
});

test('buildShareCardModel：tiers 优先 rounds，缺失/非法位置回退 symbols 反查，再回退 miss', () => {
  // rounds 缺失 → 由 symbols 反查
  const { rounds: _omit, ...noRounds } = CARD_BASE;
  assert.deepEqual(buildShareCardModel(noRounds).tiers, ['perfect', 'good', 'near', 'perfect', 'near']);
  // rounds 个别位置非法 → 按同位置 symbol 回退（index1 非法→🟠 good；index3 null→🎯 perfect）
  const mixed = buildShareCardModel({ ...CARD_BASE, rounds: ['perfect', 'bogus', 'near', null, 'good'] });
  assert.deepEqual(mixed.tiers, ['perfect', 'good', 'near', 'perfect', 'good']);
  assert.equal(mixed.symbols, '🎯🟠🟡🎯🟠');
  // rounds 长度不为 5 → 整体不用 rounds，改由 symbols 反查
  const badLen = buildShareCardModel({ ...CARD_BASE, rounds: ['perfect', 'good'], symbols: '🟡⚪🎯' });
  assert.deepEqual(badLen.tiers, ['near', 'miss', 'perfect', 'miss', 'miss']);
  // rounds 与 symbols 都无效 → 5 个 miss
  const none = buildShareCardModel({ puzzleNumber: 1 });
  assert.deepEqual(none.tiers, ['miss', 'miss', 'miss', 'miss', 'miss']);
  assert.equal(none.symbols, '⚪⚪⚪⚪⚪');
  const junk = buildShareCardModel({ ...CARD_BASE, rounds: null, symbols: 'xyz' });
  assert.deepEqual(junk.tiers, ['miss', 'miss', 'miss', 'miss', 'miss']);
});

test('buildShareCardModel：评级以白名单 gradeKey 为准，未知/缺失由 total 反推；数值钳位取整', () => {
  // 未知 gradeKey → 由 total 推评级
  const s = buildShareCardModel({ ...CARD_BASE, gradeKey: 'Z', total: 460 });
  assert.equal(s.gradeKey, 'S');
  assert.equal(s.gradeName, '今日手神');
  const zero = buildShareCardModel({ ...CARD_BASE, gradeKey: '', total: 0 });
  assert.equal(zero.gradeKey, 'C');
  assert.equal(zero.gradeName, '失了分寸');
  // total 取整并钳位 0..500
  assert.equal(buildShareCardModel({ ...CARD_BASE, total: -20 }).total, 0);
  assert.equal(buildShareCardModel({ ...CARD_BASE, total: 999 }).total, 500);
  assert.equal(buildShareCardModel({ ...CARD_BASE, total: 360.4 }).total, 360);
  assert.equal(buildShareCardModel({ ...CARD_BASE, total: NaN }).total, 0);
  // streak / maxStreak：非负取整，maxStreak 不小于 streak
  assert.equal(buildShareCardModel({ ...CARD_BASE, streak: -3 }).streak, 0);
  assert.equal(buildShareCardModel({ ...CARD_BASE, streak: 9, maxStreak: 2 }).maxStreak, 9);
  const floored = buildShareCardModel({ ...CARD_BASE, streak: 8.9, maxStreak: 10.7 });
  assert.equal(floored.streak, 8);
  assert.equal(floored.maxStreak, 10);
});

test('buildShareCardModel：handWord 去空白/非字符串置空；urlText 去协议与尾斜杠；缺省回落 CONFIG', () => {
  assert.equal(buildShareCardModel({ ...CARD_BASE, handWord: '  差之毫厘  ' }).handWord, '差之毫厘');
  assert.equal(buildShareCardModel({ ...CARD_BASE, handWord: 'a\n b' }).handWord, 'a b');
  assert.equal(buildShareCardModel({ ...CARD_BASE, handWord: 123 }).handWord, '');
  const custom = buildShareCardModel({ ...CARD_BASE, url: 'http://dailytoss.app/' });
  assert.equal(custom.url, 'http://dailytoss.app/');
  assert.equal(custom.urlText, 'dailytoss.app');
  const noSlash = buildShareCardModel({ ...CARD_BASE, url: 'https://example.com/a/b' });
  assert.equal(noSlash.urlText, 'example.com/a/b');
  const fallback = buildShareCardModel({ ...CARD_BASE, url: '', name: '', enName: '', copyright: '' });
  assert.equal(fallback.url, CONFIG.APP.shareUrl);
  assert.equal(fallback.name, CONFIG.APP.name);
  assert.equal(fallback.enName, CONFIG.APP.enName);
  assert.equal(fallback.copyright, CONFIG.APP.copyright);
});

test('buildShareCardModel：白名单字段不泄漏任何题目参数（无禁用词、无小数）', () => {
  const m = buildShareCardModel(CARD_BASE);
  const json = JSON.stringify(m);
  const forbidden = [
    'dist', 'bull', 'inner', 'outer', 'wind', 'accel', 'motion', 'amp', 'period', 'phase', 'seed',
    '靶距', '半径', '风向', '风力', '风速', '幅度', '周期', '相位',
  ];
  for (const word of forbidden) {
    assert.ok(!json.toLowerCase().includes(word.toLowerCase()), `leaked ${word}`);
  }
  assert.ok(!/\d+\.\d+/.test(json), 'unexpected decimal numbers in share card model');
  const allowed = new Set(CARD_KEYS);
  for (const [k, v] of Object.entries(m)) {
    assert.ok(allowed.has(k), `unexpected key ${k}`);
    assert.ok(v === null || ['string', 'number', 'object'].includes(typeof v));
  }
});

test('shareCardFileName：{app-slug}-###.png，随题号补零/clamp/4 位', () => {
  assert.equal(shareCardFileName(buildShareCardModel(CARD_BASE)), 'daily-toss-042.png');
  assert.equal(shareCardFileName({ puzzleNumber: 1 }), 'daily-toss-001.png');
  assert.equal(shareCardFileName({ puzzleNumber: 1234 }), 'daily-toss-1234.png');
  assert.equal(shareCardFileName({ puzzleNumber: 0 }), 'daily-toss-001.png');
  assert.equal(shareCardFileName({ puzzleNumber: 7, enName: 'Daily Toss' }), 'daily-toss-007.png');
  assert.equal(shareCardFileName({ puzzleNumber: 7, enName: '今日分寸' }), 'share-card-007.png');
  assert.equal(shareCardFileName(), 'daily-toss-001.png');
});

// ---------- 微信内置浏览器 UA 识别（v0.4.12：微信内隐藏无效系统分享，改显示右上角 ··· 转发引导） ----------
test('isWeChatUA：识别 iPhone / Android 微信 UA（大小写不敏感），其他环境与空值返回 false', () => {
  const iphoneWx =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x1800323c) NetType/WIFI Language/zh_CN';
  const androidWx =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.49.2600(0x28003133) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64';
  assert.equal(isWeChatUA(iphoneWx), true);
  assert.equal(isWeChatUA(androidWx), true);
  assert.equal(isWeChatUA('  microMessenger/8.0  '), true);
  // 非微信：桌面 Safari / Chrome、手机 QQ、微博
  assert.equal(isWeChatUA('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'), false);
  assert.equal(isWeChatUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'), false);
  assert.equal(isWeChatUA('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 QQ/9.0.70.6110'), false);
  assert.equal(isWeChatUA('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Mobile Safari/537.36 Weibo (iPhone; CPU iPhone OS 17_5 like Mac OS X)'), false);
  // 空值 / 非字符串安全返回 false
  assert.equal(isWeChatUA(), false);
  assert.equal(isWeChatUA(''), false);
  assert.equal(isWeChatUA(null), false);
  assert.equal(isWeChatUA(undefined), false);
  assert.equal(isWeChatUA(12345), false);
});

// ---------- 微信内分享图卡降级（v0.4.21：下载被微信拦截，隐藏保存按钮 + 引导长按相册） ----------
test('shareCardUiFor：微信内隐藏系统分享与保存图片按钮、显示转发引导与长按相册文案；非微信按环境降级', () => {
  // 微信内置浏览器：系统分享/保存图片均不可用，只留长按相册文案与右上角转发引导
  assert.deepEqual(shareCardUiFor({ canShareFile: true, inWeChat: true }), {
    showShareBtn: false,
    showSaveBtn: false,
    savePrimary: false,
    wxTipVisible: true,
    hintSaveText: '长按图片保存到相册',
  });
  // 非微信 + 支持文件分享：显示系统分享，保存图片为次按钮
  assert.deepEqual(shareCardUiFor({ canShareFile: true, inWeChat: false }), {
    showShareBtn: true,
    showSaveBtn: true,
    savePrimary: false,
    wxTipVisible: false,
    hintSaveText: '长按图片可保存',
  });
  // 非微信 + 不支持文件分享：隐藏系统分享，保存图片升为主按钮
  assert.deepEqual(shareCardUiFor({ canShareFile: false, inWeChat: false }), {
    showShareBtn: false,
    showSaveBtn: true,
    savePrimary: true,
    wxTipVisible: false,
    hintSaveText: '长按图片可保存',
  });
  // 默认参数（无参调用）与非布尔真值归一
  assert.deepEqual(shareCardUiFor(), {
    showShareBtn: false,
    showSaveBtn: true,
    savePrimary: true,
    wxTipVisible: false,
    hintSaveText: '长按图片可保存',
  });
  assert.equal(shareCardUiFor({ canShareFile: 1, inWeChat: 0 }).showShareBtn, true);
  assert.equal(shareCardUiFor({ canShareFile: 1, inWeChat: 1 }).showSaveBtn, false);
});

// ---------- TapTap 小游戏容器内分享图卡降级（平台版 P1-6） ----------
test('shareCardUiFor：TapTap 容器内不提供系统文件分享、保留保存按钮并改长按相册提示；微信优先', () => {
  assert.deepEqual(shareCardUiFor({ canShareFile: true, inWeChat: false, inTapTap: true }), {
    showShareBtn: false,
    showSaveBtn: true,
    savePrimary: true,
    wxTipVisible: false,
    hintSaveText: '长按图片可保存到相册',
  });
  // 微信规则优先（微信内仍隐藏保存按钮、显示转发引导）
  assert.deepEqual(shareCardUiFor({ canShareFile: true, inWeChat: true, inTapTap: true }), {
    showShareBtn: false,
    showSaveBtn: false,
    savePrimary: false,
    wxTipVisible: true,
    hintSaveText: '长按图片保存到相册',
  });
  // 显式 inTapTap:false 与默认（Node 无 tap 全局）行为保持主站原样
  assert.deepEqual(shareCardUiFor({ canShareFile: true, inWeChat: false, inTapTap: false }), {
    showShareBtn: true,
    showSaveBtn: true,
    savePrimary: false,
    wxTipVisible: false,
    hintSaveText: '长按图片可保存',
  });
  assert.equal(shareCardUiFor({ canShareFile: true, inWeChat: false }).showShareBtn, true);
});

test('isTapTapContainer：仅平台版构建启用（Node 下即使存在全局 tap 也为 false）', () => {
  assert.equal(isTapTapContainer(), false);
  globalThis.tap = {};
  try {
    assert.equal(isTapTapContainer(), false);
  } finally {
    delete globalThis.tap;
  }
});

test('buildShareText：分享链接置空（TapTap 平台版 shareUrl 为空）时第三行不带链接', () => {
  const third = buildShareText({ ...BASE, url: '' }).split('\n')[2];
  assert.equal(third, '🔥 连续 7 天 · 差之毫厘');
  assert.ok(!third.includes('http'));
  const { handWord: _omit, ...rest } = BASE;
  assert.equal(buildShareText({ ...rest, url: '' }).split('\n')[2], '🔥 连续 7 天');
});
