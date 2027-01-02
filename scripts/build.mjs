import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createZip } from './zip.mjs';

const root = path.resolve(import.meta.dirname, '..');

const SHARE_URL_WEB = 'https://everwynn.github.io/daily-toss/';

// 构建期平台常量（esbuild define）。源码里以 typeof 守卫读取，Node 单测直跑未注入时走「主站」回退：
// - __PLATFORM__：平台标识 'web' | 'taptap' | '4399'（config.js 版权署名；main.js 是否注册 PWA）
// - __TAPTAP__：是否 TapTap 平台版（share.js 启用容器内分享降级；main.js 图卡预览改 dataURL）
// - __SHARE_URL__：分享链接；平台版（taptap / 4399）置空（分享文字 / 提示不带站外链接）
const PLATFORM_DEFINES = {
  web: { __PLATFORM__: '"web"', __TAPTAP__: 'false', __SHARE_URL__: JSON.stringify(SHARE_URL_WEB) },
  taptap: { __PLATFORM__: '"taptap"', __TAPTAP__: 'true', __SHARE_URL__: '""' },
  4399: { __PLATFORM__: '"4399"', __TAPTAP__: 'false', __SHARE_URL__: '""' },
};

// 平台版公共模板差异（--platform=taptap | 4399；主站构建原样输出模板）：
// 1) 去掉 PWA 两行 link（H5 平台版容器内无 manifest / sw.js / icons 文件）
// 2) 关于页承诺改中性表述（路线 B：为后续接激励视频留余地，见 docs/TapTap 小游戏发布方案.md §6 P1-5）
// 3) 分享卡说明去掉「含链接」（平台版分享链接置空）
// 4) 版权行去 Everwynn 署名改「© 一日一掂」（4 处静态文本；JS 侧 config.js 同步走 __PLATFORM__）
// 5) 关于页标语下方加古典五言座右铭（首选；押 -ang 韵）及配套样式
const PLATFORM_TEMPLATE_REPLACEMENTS = [
  ['<span>无广告</span>', '<span>轻量单机</span>'],
  [
    '<p class="rules-fine">纯静态页面、<strong>零后端</strong>；<strong>无追踪</strong>、不加载第三方脚本，不收集也不上传任何数据。成绩与设置只保存在本机浏览器，清缓存或换设备会丢失。</p>',
    '<p class="rules-fine">纯静态页面、<strong>零后端</strong>；不收集也不上传任何数据。成绩与设置只保存在本机浏览器，清缓存或换设备会丢失。</p>',
  ],
  ['复制文字卡含链接，好友点开即可开玩', '复制文字卡，和好友互晒今日成绩'],
  ['© Everwynn', '© 一日一掂'],
  [
    '.about-line { color:#4B5563; font-size:14px; font-weight:500; letter-spacing:.02em; line-height:1.55; text-align:center; text-wrap:balance; }',
    '.about-line { color:#4B5563; font-size:14px; font-weight:500; letter-spacing:.02em; line-height:1.55; text-align:center; text-wrap:balance; }\r\n.about-motto { margin-top:2px; font-family:"Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", serif; font-size:15px; font-weight:600; letter-spacing:.08em; line-height:1.8; color:#3F3325; text-align:center; text-wrap:balance; }',
  ],
  [
    '<p class="about-line" data-bind="slogan">每天一次出手，掂一掂今天的手感。</p>',
    '<p class="about-line" data-bind="slogan">每天一次出手，掂一掂今天的手感。</p>\r\n            <p class="about-motto">一日一掂量，寸心不慌张；<br>出手知轻重，日进自绵长。</p>',
  ],
];

// 平台专属模板差异：
// - taptap：右上角静音按钮下移 60px，避让宿主胶囊（真机实测后可再调）
// - 4399：基础版暂无专属项（静音键保持 12px；4399 标识常驻与 800×600 适配待认证通过、拿到后台素材与口径后再补）
const PLATFORM_EXTRA_REPLACEMENTS = {
  taptap: [
    [
      'top:calc(env(safe-area-inset-top, 0px) + 12px); right:16px; width:48px; height:48px;',
      'top:calc(env(safe-area-inset-top, 0px) + 72px); right:16px; width:48px; height:48px;',
    ],
  ],
  4399: [],
};

// 把「当前构建前」的主站模板转成平台版模板；找不到预期片段直接抛错（避免静默漏改）
export function transformTemplateForPlatform(html, platform) {
  if (platform !== 'taptap' && platform !== '4399') {
    throw new Error(`platform template: unsupported platform "${platform}"`);
  }
  const lines = html.split('\n');
  const kept = lines.filter(
    (line) => !line.includes('<link rel="manifest"') && !line.includes('<link rel="apple-touch-icon"')
  );
  if (lines.length - kept.length !== 2) {
    throw new Error(`${platform} template: expected exactly 2 PWA link lines to remove`);
  }
  let out = kept.join('\n');
  for (const [from, to] of [...PLATFORM_TEMPLATE_REPLACEMENTS, ...PLATFORM_EXTRA_REPLACEMENTS[platform]]) {
    if (!out.includes(from)) throw new Error(`${platform} template: snippet not found: ${from.slice(0, 48)}`);
    out = out.replaceAll(from, to);
  }
  if (out.includes('Everwynn')) throw new Error(`${platform} template: brand name "Everwynn" remains`);
  return out;
}

// 兼容既有导出（TapTap 单测引用）
export function transformTemplateForTapTap(html) {
  return transformTemplateForPlatform(html, 'taptap');
}

// 平台版输出位置（dist/<platform>/index.html + zip；不覆盖根 index.html）
const PLATFORM_OUTPUT = {
  taptap: { dir: 'dist/taptap', zipName: (v) => `daily-toss-taptap-v${v}.zip` },
  4399: { dir: 'dist/4399', zipName: (v) => `daily-toss-4399-v${v}.zip` },
};

// platform: 'web'（默认，与历史构建一致，写根 index.html）| 'taptap' / '4399'（写 dist/<platform>/index.html + zip，不覆盖根 index.html）
export async function buildSite(platform = 'web') {
  const defines = PLATFORM_DEFINES[platform];
  if (!defines) throw new Error(`unknown platform "${platform}" (expected web | taptap | 4399)`);

  const result = await build({
    entryPoints: [path.join(root, 'src/main.js')],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2020'],
    legalComments: 'none',
    write: false,
    define: defines,
  });

  // 内联时转义 </script，避免提前闭合脚本标签
  const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const template = await readFile(path.join(root, 'src/index.template.html'), 'utf8');
  if (!template.includes('/*__APP_JS__*/')) {
    throw new Error('template missing /*__APP_JS__*/ placeholder');
  }
  if (!template.includes('/*__BRAND_FONT_B64__*/')) {
    throw new Error('template missing /*__BRAND_FONT_B64__*/ placeholder');
  }
  // 首页品牌标题字体子集（Noto Serif SC Bold，SIL OFL 1.1；来源与许可见 assets/fonts/）
  const font = await readFile(path.join(root, 'assets/fonts/brand-title.woff2'));
  const fontB64 = font.toString('base64');
  const templateFor = platform === 'web' ? template : transformTemplateForPlatform(template, platform);
  const html = templateFor
    .replace('/*__APP_JS__*/', () => js)
    .replace('/*__BRAND_FONT_B64__*/', () => fontB64);
  const jsKb = (result.outputFiles[0].text.length / 1024).toFixed(1);
  const fontKb = (font.length / 1024).toFixed(1);

  const outSpec = PLATFORM_OUTPUT[platform];
  if (outSpec) {
    const distDir = path.join(root, outSpec.dir);
    await mkdir(distDir, { recursive: true });
    await writeFile(path.join(distDir, 'index.html'), html, 'utf8');
    const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    const zipName = outSpec.zipName(pkg.version);
    const zip = createZip([{ name: 'index.html', data: Buffer.from(html, 'utf8') }]);
    await writeFile(path.join(distDir, zipName), zip);
    console.log(
      `${outSpec.dir}/index.html built: ${(html.length / 1024).toFixed(1)} KB (js ${jsKb} KB, font ${fontKb} KB); ${outSpec.dir}/${zipName} (${(zip.length / 1024).toFixed(1)} KB)`
    );
    return { platform, html, zipPath: path.join(distDir, zipName) };
  }

  await writeFile(path.join(root, 'index.html'), html, 'utf8');
  console.log(`index.html built: ${(html.length / 1024).toFixed(1)} KB (js ${jsKb} KB, font ${fontKb} KB)`);
  return { platform, html };
}

// CLI：node scripts/build.mjs [--platform=web|taptap|4399]；作为模块被 import（测试）时不执行构建
const isCli = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  const arg = process.argv.slice(2).find((a) => a.startsWith('--platform='));
  const platform = arg ? arg.slice('--platform='.length) : 'web';
  await buildSite(platform);
}
