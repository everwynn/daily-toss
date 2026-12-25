// 分享图卡渲染（平台层）：Canvas 2D 生成 1080×1440（3:4）PNG 图片
// 只读 buildShareCardModel 的白名单公开字段；颜色全部取自 CONFIG.COLORS（禁止散落色值）
import { CONFIG } from './config.js';
import { SHARE_CARD } from './share.js';

const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
// 品牌衬线：与首页/结算页标题同源（内联 @font-face；未就绪时回退系统宋体栈）
const BRAND_FONT = '"DT Brand Serif", "Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", serif';
const TITLE_SIZE = 82;

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

// 等宽字距文本总宽（含字间间距）
function spacedTextWidth(ctx, text, spacing) {
  const chars = Array.from(text);
  if (!chars.length) return 0;
  let width = 0;
  for (const ch of chars) width += ctx.measureText(ch).width;
  return width + spacing * (chars.length - 1);
}

// 等宽字距居中文本（避免依赖 ctx.letterSpacing，跨浏览器一致）
function drawSpacedText(ctx, text, cx, y, spacing) {
  const chars = Array.from(text);
  if (!chars.length) return;
  const width = spacedTextWidth(ctx, text, spacing);
  let x = cx - width / 2;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (const ch of chars) {
    ctx.fillText(ch, x, y);
    x += ctx.measureText(ch).width + spacing;
  }
  ctx.textAlign = prevAlign;
}

// 胶囊标签（水平/垂直居中）
function drawPill(ctx, text, cx, cy, { bg, fg, font, padX = 28, height = 56 }) {
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + padX * 2;
  roundRectPath(ctx, cx - w / 2, cy - height / 2, w, height, height / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 2);
  ctx.textBaseline = 'alphabetic';
}

function drawHills(ctx, C, horizon) {
  // 远山（最远、最浅、最冷）
  ctx.fillStyle = C.hillFar;
  ctx.beginPath();
  ctx.moveTo(-20, horizon);
  ctx.quadraticCurveTo(90, 296, 190, 252);
  ctx.quadraticCurveTo(300, 302, 420, 306);
  ctx.quadraticCurveTo(540, 270, 660, 246);
  ctx.quadraticCurveTo(770, 294, 880, 302);
  ctx.quadraticCurveTo(980, 282, 1100, 266);
  ctx.lineTo(1100, horizon);
  ctx.closePath();
  ctx.fill();
  // 中山
  ctx.fillStyle = C.hillMid;
  ctx.beginPath();
  ctx.moveTo(-20, horizon);
  ctx.quadraticCurveTo(80, 324, 170, 302);
  ctx.quadraticCurveTo(320, 334, 470, 316);
  ctx.quadraticCurveTo(640, 292, 780, 306);
  ctx.quadraticCurveTo(940, 326, 1100, 310);
  ctx.lineTo(1100, horizon);
  ctx.closePath();
  ctx.fill();
  // 近山（最浅低矮，贴地平线）
  ctx.fillStyle = C.hillNear;
  ctx.beginPath();
  ctx.moveTo(-20, horizon);
  ctx.quadraticCurveTo(120, 342, 280, 336);
  ctx.quadraticCurveTo(460, 328, 620, 340);
  ctx.quadraticCurveTo(820, 350, 1100, 338);
  ctx.lineTo(1100, horizon);
  ctx.closePath();
  ctx.fill();
}

function drawBadge(ctx, C, tier, bx, by, r) {
  const hit = tier === 'perfect' || tier === 'good' || tier === 'near';
  ctx.beginPath();
  ctx.arc(bx, by, r, 0, Math.PI * 2);
  if (tier === 'perfect') ctx.fillStyle = C.ringBull;
  else if (tier === 'good') ctx.fillStyle = C.ringMid;
  else if (tier === 'near') ctx.fillStyle = C.ringOuter;
  else ctx.fillStyle = C.chipMissBg;
  ctx.fill();
  // 明确边界（浅色环在浅底上不丢轮廓）
  ctx.strokeStyle = C.ringOutline;
  ctx.lineWidth = 3;
  ctx.stroke();

  if (hit) {
    // 同心靶环纹：内环 + 靶心
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.58, 0, Math.PI * 2);
    ctx.strokeStyle = C.bullOutline;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = C.bullOutline;
    ctx.fill();
  } else {
    // 失：空心灰点（与中靶在形状 + 文字上双编码）
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = C.sub;
    ctx.fill();
  }
}

// 品牌标「日环」（方案 A）：三环日轮 + 中心朱红球 + 地平线「一」；坐标按 120 设计稿等比缩放
function drawBrandMark(ctx, C, x, y, size) {
  const s = size / 120;
  const cx = x + 60 * s;
  const cy = y + 53 * s;
  ctx.save();
  // 纸感底（天空 → 纸）圆角块 + 轻投影
  ctx.save();
  ctx.shadowColor = C.shadow;
  ctx.shadowBlur = size * 0.28;
  ctx.shadowOffsetY = size * 0.09;
  roundRectPath(ctx, x, y, size, size, 28 * s);
  const sky = ctx.createLinearGradient(x, y, x, y + size);
  sky.addColorStop(0, C.skyTop);
  sky.addColorStop(0.62, C.paper);
  ctx.fillStyle = sky;
  ctx.fill();
  ctx.restore();
  // 三环靶盘 / 旭日
  ctx.beginPath();
  ctx.arc(cx, cy, 29 * s, 0, Math.PI * 2);
  ctx.fillStyle = C.ringOuter;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 20.5 * s, 0, Math.PI * 2);
  ctx.fillStyle = C.ringMid;
  ctx.fill();
  ctx.strokeStyle = C.paper;
  ctx.lineWidth = 2.6 * s;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 12.5 * s, 0, Math.PI * 2);
  ctx.fillStyle = C.ringBull;
  ctx.fill();
  // 靶心纸孔 + 朱红球（正击中靶心）
  ctx.beginPath();
  ctx.arc(cx, cy, 8 * s, 0, Math.PI * 2);
  ctx.fillStyle = C.paper;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 5.4 * s, 0, Math.PI * 2);
  ctx.fillStyle = C.ball;
  ctx.fill();
  // 高光
  ctx.beginPath();
  ctx.moveTo(x + 57.2 * s, y + 50.9 * s);
  ctx.quadraticCurveTo(x + 58.4 * s, y + 49.3 * s, x + 60.5 * s, y + 49.2 * s);
  ctx.strokeStyle = C.card;
  ctx.lineWidth = 1.7 * s;
  ctx.lineCap = 'round';
  ctx.stroke();
  // 地平线 = 「一」
  ctx.beginPath();
  ctx.moveTo(x + 22 * s, y + 95 * s);
  ctx.lineTo(x + 98 * s, y + 95 * s);
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 5.6 * s;
  ctx.stroke();
  ctx.restore();
}

// 渲染分享图卡：成功返回 1080×1440 的 canvas，环境不支持 Canvas 2D 时返回 null
export function renderShareCard(model) {
  if (typeof document === 'undefined' || !model || typeof model !== 'object') return null;
  const W = SHARE_CARD.width;
  const H = SHARE_CARD.height;
  const C = CONFIG.COLORS;
  let canvas;
  let ctx;
  try {
    canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return null;

  const CX = W / 2;
  const HORIZON = 360;

  // 1) 纸底
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, W, H);

  // 2) 天空三段渐变（与舞台同色板：skyTop → skyMid → skyCold）
  const sky = ctx.createLinearGradient(0, 0, 0, HORIZON);
  sky.addColorStop(0, C.skyTop);
  sky.addColorStop(0.55, C.skyMid);
  sky.addColorStop(1, C.skyCold);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, HORIZON);

  // 3) 地面（groundFar → paper，自然过渡到卡片纸底）
  const ground = ctx.createLinearGradient(0, HORIZON, 0, HORIZON + 200);
  ground.addColorStop(0, C.groundFar);
  ground.addColorStop(1, C.paper);
  ctx.fillStyle = ground;
  ctx.fillRect(0, HORIZON, W, 200);

  // 4) 三层远山 + 5) 地平线
  drawHills(ctx, C, HORIZON);
  ctx.fillStyle = C.horizon;
  ctx.fillRect(0, HORIZON - 1.5, W, 3);

  // 6) 标题：英文眉题（等宽字距）+ 品牌锁合（日环 + 名称，v0.4.10 对齐结算页头部）
  ctx.fillStyle = C.sub;
  ctx.font = `700 26px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  drawSpacedText(ctx, String(model.enName || '').toUpperCase(), CX, 88, 9);

  const nameText = String(model.name || '');
  const lockupCY = 168; // 锁合行垂直中线（与 eyebrow 保留旧版同等的 ~22px 间距）
  const logoSize = 116; // 按结算页 logo 32 / 标题 21 的体量等比放大
  const lockupGap = 26; // 参考结算页 gap 7 / logo 32 比例
  const titleSpacing = TITLE_SIZE * 0.12; // .12em，与首页/结算页标题一致
  ctx.font = `700 ${TITLE_SIZE}px ${BRAND_FONT}`;
  const nameW = spacedTextWidth(ctx, nameText, titleSpacing);
  const lockupW = logoSize + (nameText ? lockupGap + nameW : 0);
  const lockupX = CX - lockupW / 2;
  drawBrandMark(ctx, C, Math.round(lockupX), Math.round(lockupCY - logoSize / 2), logoSize);
  if (nameText) {
    const nameCX = lockupX + logoSize + lockupGap + nameW / 2;
    // 按实测字形包围盒把中文名视觉中心对齐锁合中线（不依赖字体度量常数）
    const m = ctx.measureText(nameText);
    const ascent = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : TITLE_SIZE * 0.88;
    const descent = Number.isFinite(m.actualBoundingBoxDescent) ? m.actualBoundingBoxDescent : 0;
    ctx.fillStyle = C.ink;
    ctx.textBaseline = 'alphabetic';
    drawSpacedText(ctx, nameText, nameCX, lockupCY + (ascent - descent) / 2, titleSpacing);
  }

  // 7) 主卡片（轻投影 + 细描边）
  const cardX = 76;
  const cardY = 392;
  const cardW = W - cardX * 2;
  const cardH = 806;
  ctx.save();
  ctx.shadowColor = C.shadow;
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 16;
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 44);
  ctx.fillStyle = C.card;
  ctx.fill();
  ctx.restore();
  roundRectPath(ctx, cardX, cardY, cardW, cardH, 44);
  ctx.strokeStyle = C.cardLine;
  ctx.lineWidth = 3;
  ctx.stroke();

  // 7.1 题号 pill
  drawPill(ctx, `今日 ${model.puzzleLabel || '#001'}`, CX, cardY + 64, {
    bg: C.pillBg,
    fg: C.ink,
    font: `700 28px ${FONT}`,
    padX: 30,
    height: 54,
  });

  // 7.2 超大总分（数字 + 小「分」整体居中）
  const totalText = String(model.total ?? 0);
  const numFont = `800 196px ${FONT}`;
  const unitFont = `600 46px ${FONT}`;
  const unitText = '分';
  ctx.font = numFont;
  const numW = ctx.measureText(totalText).width;
  ctx.font = unitFont;
  const unitW = ctx.measureText(unitText).width;
  const gapNumUnit = 10;
  const totalStartX = CX - (numW + gapNumUnit + unitW) / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.ink;
  ctx.font = numFont;
  ctx.fillText(totalText, totalStartX, 678);
  ctx.fillStyle = C.sub;
  ctx.font = unitFont;
  ctx.fillText(unitText, totalStartX + numW + gapNumUnit, 672);

  // 7.3 评级
  ctx.textAlign = 'center';
  ctx.fillStyle = C.ink;
  ctx.font = `700 50px ${FONT}`;
  ctx.fillText(`${model.gradeName || ''} · ${model.gradeKey || ''}`, CX, 754);

  // 7.4 今日手感词 pill（无手感词则不画）
  const handWord = typeof model.handWord === 'string' ? model.handWord : '';
  if (handWord) {
    drawPill(ctx, `今日手感 · ${handWord}`, CX, 822, {
      bg: C.accentSoft,
      fg: C.accentText,
      font: `700 30px ${FONT}`,
      padX: 30,
      height: 56,
    });
  }

  // 7.5 5 个环级徽章（R1→R5）+ 环级文字 + 轮次
  const tiers = Array.isArray(model.tiers) ? model.tiers : [];
  const badgeY = 938;
  const badgeR = 44;
  const badgeStep = 146;
  const badgeStart = CX - badgeStep * 2;
  for (let i = 0; i < 5; i++) {
    const raw = tiers[i];
    const tier = raw === 'perfect' || raw === 'good' || raw === 'near' || raw === 'miss' ? raw : 'miss';
    const bx = badgeStart + badgeStep * i;
    drawBadge(ctx, C, tier, bx, badgeY, badgeR);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 30px ${FONT}`;
    ctx.fillStyle = tier === 'miss' ? C.sub : C.ink;
    ctx.fillText(CONFIG.TIER_LABEL[tier] || '', bx, 1026);
    ctx.font = `600 22px ${FONT}`;
    ctx.fillStyle = C.sub;
    ctx.fillText(`R${i + 1}`, bx, 1060);
  }

  // 7.6 分隔线 + 连签行
  ctx.fillStyle = C.cardLine;
  ctx.fillRect(cardX + 64, 1096, cardW - 128, 2);
  ctx.textAlign = 'center';
  ctx.font = `600 34px ${FONT}`;
  ctx.fillStyle = C.ink;
  ctx.fillText(`🔥 连续 ${model.streak ?? 0} 天 · 最长 ${model.maxStreak ?? 0} 天`, CX, 1158);

  // 8) 页脚：仅版权行置底居中（v0.4.10 去掉站点地址与底部品牌标）
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 26px ${FONT}`;
  ctx.fillStyle = C.muted;
  ctx.fillText(String(model.copyright || ''), CX, 1366);

  return canvas;
}

function blobFromDataUrl(dataUrl) {
  try {
    const m = /^data:([^;,]+);base64,(.*)$/.exec(String(dataUrl || ''));
    if (!m) return null;
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: m[1] });
  } catch {
    return null;
  }
}

// canvas → PNG Blob；toBlob 不可用/失败时降级 toDataURL(base64)
export function shareCardToBlob(canvas) {
  return new Promise((resolve) => {
    if (!canvas) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (b) => {
      if (settled) return;
      settled = true;
      resolve(b || null);
    };
    const fallback = () => {
      try {
        finish(blobFromDataUrl(canvas.toDataURL('image/png')));
      } catch {
        finish(null);
      }
    };
    try {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob((b) => {
          if (b) finish(b);
          else fallback();
        }, 'image/png');
      } else {
        fallback();
      }
    } catch {
      fallback();
    }
  });
}
