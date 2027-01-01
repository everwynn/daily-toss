// TapTap 平台版构建契约（方案 P0/P1）：模板变换（去 PWA / 关于页中性文案 / 静音键避让 / 分享卡提示）、
// build:taptap 产物（dist/taptap/index.html + zip）与 zip 结构。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildSite, transformTemplateForTapTap } from '../scripts/build.mjs';
import { createZip, crc32 } from '../scripts/zip.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const TEMPLATE = read('src/index.template.html');
const PKG = JSON.parse(read('package.json'));
// esbuild 默认 ascii charset：产物 JS 内非 ASCII 字符会转义（≤ U+00FF 用 \xXX，其余用 \uXXXX，十六进制大写），检查 JS 文案时需同时查转义形式
const escU = (s) =>
  [...s]
    .map((c) => {
      const code = c.charCodeAt(0);
      if (code < 128) return c;
      return code <= 0xff
        ? '\\x' + code.toString(16).toUpperCase().padStart(2, '0')
        : '\\u' + code.toString(16).toUpperCase().padStart(4, '0');
    })
    .join('');

test('TAPTAP-T1 主站模板保持原样（PWA 两行、关于页主站文案、静音键 12px、含链接提示）', () => {
  assert.ok(TEMPLATE.includes('<link rel="manifest" href="./manifest.webmanifest">'));
  assert.ok(TEMPLATE.includes('<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" sizes="180x180">'));
  assert.ok(TEMPLATE.includes('<span>无广告</span>'));
  assert.ok(TEMPLATE.includes('<strong>无追踪</strong>、不加载第三方脚本'));
  assert.ok(TEMPLATE.includes('复制文字卡含链接，好友点开即可开玩'));
  assert.ok(TEMPLATE.includes('top:calc(env(safe-area-inset-top, 0px) + 12px); right:16px; width:48px; height:48px;'));
  // 主站模板：版权仍为 Everwynn（4 处），无座右铭
  assert.equal((TEMPLATE.match(/© Everwynn/g) || []).length, 4);
  assert.ok(!TEMPLATE.includes('about-motto'));
});

test('TAPTAP-T2 transformTemplateForTapTap：去 PWA 两行 + 关于页中性表述 + 静音键下移 60px + 分享卡提示改口径 + 版权行与座右铭', () => {
  const out = transformTemplateForTapTap(TEMPLATE);
  // 删 2 行 PWA link，同时插入 1 行 motto 样式 + 1 行 motto HTML → 行数持平
  assert.equal(out.split('\n').length, TEMPLATE.split('\n').length);
  assert.ok(!out.includes('rel="manifest"'));
  assert.ok(!out.includes('rel="apple-touch-icon"'));
  // 关于页（路线 B 中性文案）
  assert.ok(out.includes('<span>轻量单机</span>'));
  assert.ok(!out.includes('<span>无广告</span>'));
  assert.ok(out.includes('纯静态页面、<strong>零后端</strong>；不收集也不上传任何数据。'));
  assert.ok(!out.includes('无追踪'));
  assert.ok(!out.includes('不加载第三方脚本'));
  assert.ok(out.includes('<span>无需登录</span>'));
  assert.ok(out.includes('<span>数据只存本机</span>'));
  // 静音键避让宿主胶囊
  assert.ok(out.includes('top:calc(env(safe-area-inset-top, 0px) + 72px); right:16px; width:48px; height:48px;'));
  // 分享卡提示去掉「含链接」
  assert.ok(!out.includes('复制文字卡含链接'));
  assert.ok(out.includes('复制文字卡，和好友互晒今日成绩'));
  // 版权行去 Everwynn（4 处 → © 一日一掂）
  assert.equal((out.match(/© 一日一掂/g) || []).length, 4);
  assert.ok(!out.includes('Everwynn'));
  // 关于页古典五言座右铭 + 配套样式
  assert.ok(out.includes('<p class="about-motto">一日一掂量，寸心不慌张；<br>出手知轻重，日进自绵长。</p>'));
  assert.ok(out.includes('.about-motto {'));
  // 座右铭不得用 DT Brand Serif：品牌子集仅 9 字（一 日 掂 每 今 分 寸「」），
  // 长句会部分命中粗宋体、其余回退系统宋体，同行粗细/字形割裂（v0.4.16 同源问题）
  const mottoRule = out.slice(out.indexOf('.about-motto {'), out.indexOf('}', out.indexOf('.about-motto {')) + 1);
  assert.ok(!mottoRule.includes('DT Brand Serif'));
  assert.ok(mottoRule.includes('font-family:"Songti SC"'));
  // 构建占位符仍在（下一步替换）
  assert.ok(out.includes('/*__APP_JS__*/'));
  assert.ok(out.includes('/*__BRAND_FONT_B64__*/'));
});

test('TAPTAP-T3 createZip：deflate 单文件包（CRC32 已知向量 + 本地头/EOCD 结构 + 可解压还原）', () => {
  assert.equal(crc32(Buffer.from('123456789', 'utf8')), 0xcbf43926);
  const data = Buffer.from('<html>一日一掂</html>', 'utf8');
  const zip = createZip([{ name: 'index.html', data }], { date: new Date(2027, 0, 1, 12, 0, 0) });
  // 本地文件头
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt16LE(8), 8); // deflate
  const nameLen = zip.readUInt16LE(26);
  assert.equal(zip.subarray(30, 30 + nameLen).toString('utf8'), 'index.html');
  const csize = zip.readUInt32LE(18);
  const usize = zip.readUInt32LE(22);
  assert.equal(usize, data.length);
  assert.equal(zip.readUInt32LE(14), crc32(data));
  assert.deepEqual(inflateRawSync(zip.subarray(30 + nameLen, 30 + nameLen + csize)), data);
  // EOCD 位于末尾
  const eocdAt = zip.length - 22;
  assert.equal(zip.readUInt32LE(eocdAt), 0x06054b50);
  assert.equal(zip.readUInt16LE(eocdAt + 10), 1); // 总条目数
  assert.equal(zip.readUInt32LE(eocdAt + 16), 30 + nameLen + csize); // 中央目录偏移
});

test('TAPTAP-T4 package.json 提供 build:taptap 脚本，原脚本不变', () => {
  assert.equal(PKG.scripts['build:taptap'], 'node scripts/build.mjs --platform=taptap');
  assert.equal(PKG.scripts.build, 'node scripts/build.mjs');
  assert.equal(PKG.scripts.test, 'node --test');
  assert.equal(PKG.scripts.preflight, 'node scripts/preflight-daily.mjs 90');
});

test('TAPTAP-T5 buildSite("taptap")：dist/taptap/index.html + daily-toss-taptap-v<version>.zip 完整契约', async () => {
  const { html, zipPath } = await buildSite('taptap');
  assert.equal(read('dist/taptap/index.html'), html);
  // 占位符已替换
  assert.ok(!html.includes('/*__APP_JS__*/'));
  assert.ok(!html.includes('/*__BRAND_FONT_B64__*/'));
  assert.ok(!html.includes('__TAPTAP__'));
  assert.ok(!html.includes('__SHARE_URL__'));
  // PWA 剥离
  assert.ok(!html.includes('manifest.webmanifest'));
  assert.ok(!html.includes('rel="apple-touch-icon"'));
  assert.ok(!html.includes('sw.js'));
  // 平台版文案（路线 B）
  assert.ok(!html.includes('<span>无广告</span>'));
  assert.ok(html.includes('<span>轻量单机</span>'));
  assert.ok(!html.includes('无追踪'));
  assert.ok(!html.includes('不加载第三方脚本'));
  assert.ok(html.includes('<span>无需登录</span>'));
  assert.ok(html.includes('<span>数据只存本机</span>'));
  // 版权行：© 一日一掂（模板 4 处 + JS config 同步折叠），不含 Everwynn
  assert.equal((html.match(/© 一日一掂/g) || []).length, 4);
  assert.ok(html.includes(escU('© 一日一掂'))); // JS 内：data-bind 绑定与分享图卡底部署名
  assert.ok(!html.includes('Everwynn'));
  // 关于页古典五言座右铭 + 样式
  assert.ok(html.includes('<p class="about-motto">一日一掂量，寸心不慌张；<br>出手知轻重，日进自绵长。</p>'));
  assert.ok(html.includes('.about-motto {'));
  // shareUrl 置空：无主站链接、无「含链接 / 含直达链接」提示（模板原文 + JS 转义形式都查）
  assert.ok(!html.includes('everwynn.github.io'));
  assert.ok(!html.includes('含链接'));
  assert.ok(!html.includes(escU('含链接')));
  assert.ok(!html.includes('含直达链接'));
  assert.ok(!html.includes(escU('含直达链接')));
  assert.ok(html.includes(escU('分享卡已复制'))); // 无链接版 toast 仍在
  // 静音键避让
  assert.ok(html.includes('top:calc(env(safe-area-inset-top, 0px) + 72px); right:16px; width:48px; height:48px;'));
  // zip：命名 + 根只有 index.html 且解压内容 == dist/taptap/index.html
  assert.equal(path.basename(zipPath), `daily-toss-taptap-v${PKG.version}.zip`);
  const zip = fs.readFileSync(zipPath);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const nameLen = zip.readUInt16LE(26);
  assert.equal(zip.subarray(30, 30 + nameLen).toString('utf8'), 'index.html');
  const csize = zip.readUInt32LE(18);
  const packed = inflateRawSync(zip.subarray(30 + nameLen, 30 + nameLen + csize));
  assert.equal(packed.toString('utf8'), html);
  const eocdAt = zip.length - 22;
  assert.equal(zip.readUInt32LE(eocdAt), 0x06054b50);
  assert.equal(zip.readUInt16LE(eocdAt + 10), 1);
});

test('TAPTAP-T6 buildSite：未知平台直接抛错（防拼写错误静默降级）', async () => {
  await assert.rejects(() => buildSite('nope'), /unknown platform/);
});
