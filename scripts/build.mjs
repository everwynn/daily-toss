import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

const result = await build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  legalComments: 'none',
  write: false,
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
const html = template
  .replace('/*__APP_JS__*/', () => js)
  .replace('/*__BRAND_FONT_B64__*/', () => fontB64);
await writeFile(path.join(root, 'index.html'), html, 'utf8');
console.log(`index.html built: ${(html.length / 1024).toFixed(1)} KB (js ${(result.outputFiles[0].text.length / 1024).toFixed(1)} KB, font ${(font.length / 1024).toFixed(1)} KB)`);
