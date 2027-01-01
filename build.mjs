// Build the deployable site into ./dist — zero dependencies.
// dist/ is disposable; src/ is the source of truth.
//
// Pages (pretty URLs, one directory per route — same shape the existing sites use):
//   /               首页（四个实验）
//   /wiki/          知识库（12 个概念）
//   /path/          学习路径（四阶段 + 过关标准）
//   /about/         关于本站
//   /404.html
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const ORIGIN = 'https://labplay.dev';
const SRC = resolve(ROOT, 'src');
const DIST = resolve(ROOT, 'dist');

// 只清内容、不删 dist 目录本身：本地预览服务占用目录时 rmSync 会失败。
mkdirSync(resolve(DIST, 'assets'), { recursive: true });
for (const e of readdirSync(DIST)) rmSync(resolve(DIST, e), { recursive: true, force: true });
mkdirSync(resolve(DIST, 'assets'), { recursive: true });

const PAGES = [
  { file: 'index.html', out: 'index.html', url: '/', title: '强化学习实验台' },
  { file: 'rl.html', out: 'rl/index.html', url: '/rl/', title: '强化学习实验' },
  { file: 'ga.html', out: 'ga/index.html', url: '/ga/', title: '遗传算法' },
  { file: 'nn.html', out: 'nn/index.html', url: '/nn/', title: '神经网络' },
  { file: 'logistics.html', out: 'logistics/index.html', url: '/logistics/', title: '物流应用' },
  { file: 'board.html', out: 'board/index.html', url: '/board/', title: '轿运车（板车）' },
  { file: 'ev.html', out: 'ev/index.html', url: '/ev/', title: '电动化车队' },
  { file: 'ortools.html', out: 'ortools/index.html', url: '/ortools/', title: 'OR-Tools' },
  { file: 'wiki.html', out: 'wiki/index.html', url: '/wiki/', title: '知识库' },
  { file: 'path.html', out: 'path/index.html', url: '/path/', title: '学习路径' },
  { file: 'trends.html', out: 'trends/index.html', url: '/trends/', title: '前沿' },
  { file: 'about.html', out: 'about/index.html', url: '/about/', title: '关于' },
];

for (const p of PAGES) {
  const dir = resolve(DIST, p.out, '..');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(DIST, p.out), readFileSync(resolve(SRC, p.file)));
}

// copy assets (js)
writeFileSync(resolve(DIST, 'assets', 'favicon.svg'), readFileSync(resolve(SRC, 'favicon.svg')));
for (const f of ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'og-image.png', 'og-fleet.png', 'og-27.png', 'og-28.png', 'og-29.png', 'og-30.png']) {
  writeFileSync(resolve(DIST, 'assets', f), readFileSync(resolve(SRC, 'img', f)));
}
writeFileSync(resolve(DIST, 'site.webmanifest'), readFileSync(resolve(SRC, 'site.webmanifest')));
for (const f of ['sims.js', 'rl-core.js', 'rl-step-fx.js', 'rl-lab.js', 'ga-code.js', 'ga-lab.js', 'sched-lab.js', 'pack-lab.js', 'route-lab.js', 'load-lab.js', 'agv-lab.js', 'sort-lab.js', 'truck-lab.js', 'order-lab.js', 'evan-lab.js', 'chg-lab.js', 'evvrp-lab.js', 'phm-lab.js', 'disturb-lab.js', 'batt-lab.js', 'fleet-lab.js', 'rul-lab.js', 'repair-lab.js', 'axle-lab.js', 'merge-lab.js', 'height-lab.js', 'piles-lab.js', 'resale-lab.js', 'multizone-lab.js', 'multizone-lab.js', 'nn-math.js', 'nn-e2e.js', 'nn-lab.js', 'nn-apps.js', 'nav.js', 'ort-model.js', 'ort-lab.js']) {
  writeFileSync(resolve(DIST, 'assets', f), readFileSync(resolve(SRC, 'js', f)));
}

// llms.txt（GEO：给 AI 引擎看的站点说明书）
writeFileSync(resolve(DIST, 'llms.txt'), readFileSync(resolve(SRC, 'llms.txt')));

// llms.txt（GEO：给 AI 引擎看的站点说明书）
writeFileSync(resolve(DIST, 'llms.txt'), readFileSync(resolve(SRC, 'llms.txt')));

// robots
writeFileSync(resolve(DIST, 'robots.txt'), `User-agent: *
Allow: /

Sitemap: ${ORIGIN}/sitemap.xml
LLMs-Txt: ${ORIGIN}/llms.txt
`);

// sitemap —— lastmod 取每页源文件的 git 最后提交日期（没有 git 时退回今天）
// 为什么：全部写成「今天」会被爬虫当成假 lastmod 直接忽略（MKEO-S1-N3）。
import { execSync } from 'node:child_process';
const today = new Date().toISOString().slice(0, 10);
function lastmodOf(file) {
  try {
    const d = execSync(`git log -1 --format=%cs -- src/${file}`, { cwd: ROOT, encoding: 'utf8' }).trim();
    return d || today;
  } catch (e) { return today; }
}
// 内容页的「真实最后改动日」手工标注（git 一天里改多次时，全部同一天 → 爬虫会忽略 lastmod）
// ★ 2026-12-31 有实际内容改动：PHM 32/33、物流子菜单、wiki 24 条、口径 38 实验
// ★ 2026-12-31 有实际内容改动：PHM 32/33、物流子菜单、wiki 24 条、口径 38 实验
// ★ 2026-12-31：当天有实际内容改动（PHM 32/33、物流子菜单、wiki 24 条），全部更新到当天
const CONTENT_DATE = {
  'rl.html': '2026-12-29', 'ga.html': '2026-12-29', 'nn.html': '2026-12-30',
  'logistics.html': '2027-01-01', 'board.html': '2027-01-01', 'ev.html': '2027-01-01', 'ortools.html': '2026-12-30', 'wiki.html': '2027-01-01',
  'path.html': '2026-12-31', 'trends.html': '2026-12-29', 'about.html': '2026-12-31', 'index.html': '2027-01-01',
};
function lastmodFor(file) {
  const fromGit = lastmodOf(file);
  const c = CONTENT_DATE[file];
  return c && c < fromGit ? c : fromGit;
}
writeFileSync(resolve(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PAGES.map((p) => `  <url><loc>${ORIGIN}${p.url}</loc><lastmod>${lastmodFor(p.file)}</lastmod><changefreq>monthly</changefreq><priority>${p.url === '/' ? '1.0' : '0.8'}</priority></url>`).join('\n')}
</urlset>
`);

// headers
writeFileSync(resolve(DIST, '_headers'), `/*
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: strict-origin-when-cross-origin
  X-Content-Type-Options: nosniff
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; font-src 'self'; frame-ancestors 'self'

/assets/*
  Cache-Control: public, max-age=0, must-revalidate
`);

// 404
writeFileSync(resolve(DIST, '404.html'), `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>页面不存在 · 强化学习实验台</title><style>body{background:#0a0b0e;color:#eef1f6;font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0}p a{color:#ff8368}</style></head>
<body><div style="text-align:center"><h1>404</h1><p>这个地址没有内容。回实验台首页 → <a href="/">labplay.dev</a></p></div></body></html>`);

console.log('built ->', DIST);
for (const f of ['index.html', 'rl/index.html', 'ga/index.html', 'nn/index.html', 'logistics/index.html', 'wiki/index.html', 'path/index.html', 'trends/index.html', 'about/index.html', 'assets/sims.js', 'assets/rl-core.js', 'assets/rl-lab.js', 'assets/ga-lab.js', 'assets/sched-lab.js', 'assets/pack-lab.js', 'assets/route-lab.js', 'assets/load-lab.js', 'assets/agv-lab.js', 'assets/sort-lab.js', 'assets/truck-lab.js', 'assets/order-lab.js', 'assets/evan-lab.js', 'assets/chg-lab.js', 'assets/evvrp-lab.js', 'assets/phm-lab.js', 'assets/disturb-lab.js', 'assets/nn-math.js', 'assets/nn-lab.js', 'assets/nn-apps.js', 'assets/nav.js', 'assets/ort-lab.js', 'robots.txt', 'sitemap.xml', '_headers', '404.html']) {
  console.log(' ', f, statSync(resolve(DIST, f)).size, 'bytes');
}
