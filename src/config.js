// 单点配置：改名称/副标题/标语只需改这里（AC-19）
export const CONFIG = {
  APP: {
    name: '一日一掂',
    enName: 'Daily Toss',
    subtitle: '每日抛投手感挑战｜掂一掂出手的分寸',
    slogan: '每天一次出手，掂一掂今天的手感。',
    version: '0.5.0',
    // 构建期注入：平台版（taptap / 4399）置空（scripts/build.mjs）；单测未注入时回退主站地址
    shareUrl: typeof __SHARE_URL__ !== 'undefined' ? __SHARE_URL__ : 'https://everwynn.github.io/daily-toss/',
    // 版权署名：平台版（taptap / 4399）用中文名（避免第三方品牌署名）；主站保持 Everwynn；单测未注入时回退主站
    copyright: typeof __PLATFORM__ !== 'undefined' && __PLATFORM__ !== 'web' ? '© 一日一掂' : '© Everwynn',
  },

  // 题号 #001 锚点（UTC+8 日期），发布日确定后冻结
  EPOCH_DATE: '2027-01-01',

  // 布局（W = 舞台 CSS 宽度；launchX/launchY 为画面比例）
  LAYOUT: {
    launchX: 0.50,             // 前景底部正中
    launchY: 0.84,             // 弹弓叉口 y（画面高度比例）
    dragMaxRatio: 0.58,        // 满力度水平行程 = 0.58W（CSS px）
    cancelDist: 8,             // 水平位移 < 8 CSS px 松手 = 取消
    fixedElevationRad: Math.PI / 4, // 固定 45° 仰角（唯一输入为力度）
  },

  // 纵深伪透视（仅渲染用；判定与绘制同尺度，见 GAME_ARCH §5.3）
  VIEW: {
    horizonY: 0.36,            // 地平线 y（H 比例），灭点 x=0.5W
    groundBaseY: 0.88,         // z=0 地面线 y（H 比例）
    depthSpan: 1.0,            // z=1.0 时地面线到达地平线（W 单位）
    ballShrink: 0.45,          // 最远处球半径相对前景缩小比例
    gridZ: [0.2, 0.4, 0.6, 0.8], // 地面透视横线纵深刻度（z=1 与地平线重合，不再单列）
  },

  // 物理（W 归一化单位）。VMAX = sqrt(G * MAX_TRAVEL) ≈ 1.876 W/s
  PHYSICS: {
    G: 3.2,          // 重力 W/s²
    MAX_TRAVEL: 1.10, // 最大可抛距离（纵深，45°），满足 R5: 0.85/1.10 = 77.3% ≤ 80%
  },

  // 生成区间表（源自 GAME_SPEC v1.2 §4）。wind = 允许最大风偏移的占用比（null = 无风）
  ROUND_RANGES: [
    { dist: [0.30, 0.42], bull: 0.020, inner: 0.050, outer: 0.090, wind: null, motion: null }, // R1 固定
    { dist: [0.40, 0.52], bull: 0.018, inner: 0.046, outer: 0.082, wind: null, motion: null }, // R2 固定
    { dist: [0.50, 0.62], bull: 0.016, inner: 0.040, outer: 0.072, wind: 0.4,  motion: null }, // R3 固定 轻风
    {
      dist: [0.60, 0.72], bull: 0.014, inner: 0.034, outer: 0.062, wind: 0.7,
      motion: { ampOuter: [0.9, 1.2], period: [2.8, 3.4] },
    }, // R4 移动 中风
    {
      dist: [0.70, 0.85], bull: 0.012, inner: 0.028, outer: 0.052, wind: 1.0,
      motion: { ampOuter: [1.2, 1.6], period: [2.0, 2.6] },
    }, // R5 移动 强风
  ],

  WIND: {
    maxOffsetRatio: 0.6,     // 风最大纵向偏移 ≤ 0.6 × 外环半径
    maxLateralSpeed: 0.30,   // 移动靶最大横向速度上限（W/s）
    // dir: +1 = 顺风（推向远方）, -1 = 逆风（推向玩家）；沿纵深 z 施加 accel
  },

  SCORES: { perfect: 100, good: 60, near: 30, miss: 0 },

  GRADES: [
    // 注：可达总分 450–459 为空档，S 实际最小可达 460；阈值按 GAME_SPEC §3.5 保持 450
    { min: 450, key: 'S', name: '今日手神' },
    { min: 350, key: 'A', name: '手稳' },
    { min: 200, key: 'B', name: '尚可' },
    { min: 0, key: 'C', name: '失了分寸' },
  ],

  // 今日手感词（GAME_SPEC §3.9）；仅由公开成绩字段派生
  HAND_WORDS: {
    allPerfect: '一掂不差',
    zero: '今日手滑',
    S: '手稳如尺',
    A: '差之毫厘',
    B: '尚在分寸',
    C: '手生了些',
  },

  // 连签护身符（v0.3）：每连续完成 charmEvery 天得 1 枚，最多持有 maxCharms 枚
  STREAK: { charmEvery: 7, maxCharms: 2 },

  // 里程碑徽章（v0.3）：由 maxStreak 派生，不新增存储
  BADGES: [
    { id: 'first', icon: '🎯', name: '初掂', hint: '完成第 1 天', minStreak: 1 },
    { id: 'three', icon: '🔥', name: '三连掂', hint: '连续 3 天', minStreak: 3 },
    { id: 'seven', icon: '🌱', name: '七日成习', hint: '连续 7 天', minStreak: 7 },
  ],

  SYMBOLS: { perfect: '🎯', good: '🟠', near: '🟡', miss: '⚪' },

  TIER_LABEL: { perfect: '神准', good: '稳', near: '近', miss: '失' },

  // 色板 token（全部画布颜色集中于此，stage.js / shareCard.js 禁止散落色值；背景对比度约束见 GAME_SPEC §5.1）
  COLORS: {
    paper: '#F7F3EA',
    ink: '#23272F',
    sub: '#6B7280',
    ball: '#E4572E',
    ringOuter: '#F2B33D',
    ringMid: '#EF8A3C',
    ringBull: '#D94F2B',
    // 背景：天空（暖杏 → 米白 → 淡冷灰蓝，补齐「清晨暖橙 → 淡蓝」）
    skyTop: '#FBEFD9',
    skyMid: '#F4F0E6',
    skyCold: '#DEE9EC',
    // 背景：三层远山（越远越冷越浅）
    hillFar: '#D3D4CC',
    hillMid: '#D6CDBB',
    hillNear: '#CEC4AE',
    // 背景：地面与透视网格 / 地平线
    groundFar: '#EFE8DA',
    ground: '#E7DFCF',
    horizon: 'rgba(35,39,47,0.26)',
    groundLineFar: 'rgba(35,39,47,0.035)',
    groundLineMid: 'rgba(35,39,47,0.125)',
    groundLine: 'rgba(35,39,47,0.135)',
    // 背景：程序化纸纹与极淡暗角
    grainDot: 'rgba(120,104,78,0.07)',
    grainLight: 'rgba(255,255,255,0.09)',
    grainFiber: 'rgba(120,104,78,0.045)',
    vignetteIn: 'rgba(116,100,72,0)',
    vignetteOut: 'rgba(116,100,72,0.07)',
    // 线稿 / 描边 / 阴影（原散落于 stage.js 的 rgba 收口于此）
    shadow: 'rgba(35,39,47,0.11)',
    ringOutline: 'rgba(35,39,47,0.5)',
    bullOutline: 'rgba(247,243,234,0.9)',
    windInk: 'rgba(35,39,47,0.58)',
    rail: 'rgba(35,39,47,0.18)',
    leader: 'rgba(35,39,47,0.38)',
    labelBg: 'rgba(253,251,245,0.94)',
    labelBorder: 'rgba(35,39,47,0.16)',
    slingBand: 'rgba(35,39,47,0.5)',
    ballOutline: 'rgba(35,39,47,0.25)',
    ballSpec: 'rgba(255,255,255,0.75)',
    aimTrack: 'rgba(35,39,47,0.14)',
    fxGray: 'rgba(35,39,47,0.45)',
    wood: '#8B5E3C',
    woodDark: '#6F482C',
    // 分享图卡（shareCard.js 专用；与页面/舞台同源色板）
    card: '#FDFBF5',
    cardLine: 'rgba(35,39,47,0.12)',
    muted: '#5F6672',
    pillBg: 'rgba(35,39,47,0.06)',
    accentSoft: 'rgba(217,79,43,0.10)',
    accentText: '#AD4E1C',
    chipMissBg: 'rgba(35,39,47,0.07)',
  },
};
