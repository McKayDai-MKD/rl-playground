/* ================================================================ 统一顶栏与页脚 ==
   所有页面共用一份：品牌 → 实验路线（RL / GA / NN / 物流）→ 资料（知识库 / 路径 / 前沿）
   → 「数学符号」开关 → GitHub。页面里只放 <header id="siteNav"></header> 与
   <footer id="siteFoot"></footer>，这里负责注入 + 高亮当前页 + 数学符号开关。
   不用改任何页面的样式表：样式全部写在这里（st 标签注入）。
   ========================================================================= */
(() => {
  const path = location.pathname.replace(/\/index\.html$/, '/');
  const ROUTES = [
    { href: '/', label: '实验台', ico: 'M4 15 L10 9 L14 13 L20 6', key: 'home' },
    { href: '/rl/', label: 'RL 实验', ico: 'M4 10 V6 H8 M20 14 V18 H16 M4 6 H14 M18 18 H10', key: 'rl' },
    { href: '/ga/', label: '遗传算法', ico: 'M12 4 C7 8 7 16 12 20 M12 4 C17 8 17 16 12 20 M6 12 H18', key: 'ga' },
    { href: '/nn/', label: '神经网络', ico: 'M5 12 C8 6 16 18 19 12 M5 12 L19 7 M5 12 L19 17', key: 'nn' },
    { href: '/logistics/', label: '物流应用', ico: 'M3 7 H14 V17 H3 Z M14 10 H18 L21 13 V17 H14 M7 17 A2 2 0 1 0 7 21 A2 2 0 1 0 7 17 M17 17 A2 2 0 1 0 17 21 A2 2 0 1 0 17 17', key: 'logistics' },
    { href: '/ortools/', label: 'OR-Tools', ico: 'M4 18 H20 M4 18 V6 M7 15 L11 10 L14 13 L19 6', key: 'ortools' },
  ];
  const DOCS = [
    { href: '/wiki/', label: '知识库', sub: '19 个概念说成人话', key: 'wiki' },
    { href: '/path/', label: '学习路径', sub: '按「会做」排的路线', key: 'path' },
    { href: '/trends/', label: '前沿', sub: '2026 年 RL 的地图', key: 'trends' },
  ];
  // 页脚另列：OR-Tools（在 /logistics/#ortools）
  const EXTRA = [];
  const cur = ROUTES.find((r) => r.href === path) || DOCS.find((d) => d.href === path) || null;
  const isHome = path === '/' || path === '';

  const ico = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

  const css = `
.snav{position:sticky;top:0;z-index:50;margin:0 -32px;padding:0 32px;white-space:nowrap;
  background:rgba(10,11,14,.55);border-bottom:1px solid transparent;transition:background .25s ease,border-color .25s ease,padding .25s ease}
.snav.stuck{background:rgba(10,11,14,.80);border-bottom-color:var(--line);-webkit-backdrop-filter:saturate(1.4) blur(14px);backdrop-filter:saturate(1.4) blur(14px)}
.snav-in{display:flex;align-items:center;gap:10px;height:64px;transition:height .25s ease}
.snav.stuck .snav-in{height:54px}
.snav-brand{display:flex;align-items:center;gap:9px;font-weight:700;letter-spacing:-.02em;font-size:15px;color:var(--text);text-decoration:none;flex:0 0 auto}
.snav-brand:hover{color:var(--text);text-decoration:none}
.snav-brand b{color:var(--text);font-weight:800;font-size:15.5px;letter-spacing:-.02em}
.snav-brand .sn-t{color:var(--text-2);font-weight:600;font-size:15px;letter-spacing:-.01em}
.snav-brand .smark{width:24px;height:24px;flex:0 0 auto}
.snav-brand .smark path{fill:none!important;stroke:var(--acc);stroke-width:3.4;stroke-linecap:round;stroke-linejoin:round}
.snav-brand .smark circle:first-of-type{fill:var(--acc)}
.snav-brand .smark circle:last-of-type{fill:var(--acc-2)}
.snav-brand:hover .smark{transform:translateY(-1px)}
.snav-brand .smark{transition:transform .2s ease}
.snav-link{font-size:13px;color:var(--text-2);text-decoration:none;padding:6px 8px;border-radius:8px;border:1px solid transparent;white-space:nowrap;transition:color .2s,border-color .2s,background .2s}
.snav-link:hover{color:var(--text);text-decoration:none}
.snav-link.on{color:var(--acc-2);border-color:var(--acc-line);background:var(--acc-dim)}
.snav .mode{margin-left:0;border-radius:999px;padding:6px 10px;font-size:10px;letter-spacing:.06em;flex:0 0 auto}
.snav-right{margin-left:auto;display:flex;align-items:center;gap:10px}
.snav-k{font-family:var(--mono);font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--text-3);margin-right:2px}
.snav-docs{display:flex;gap:8px;font-size:13px;flex-wrap:wrap}
.snav-docs{display:flex;gap:6px;font-size:13px;flex-wrap:nowrap}
.snav-docs a{display:inline-flex;flex-direction:column;line-height:1.2;padding:5px 9px;border-radius:9px;color:var(--text-2);text-decoration:none;border:1px solid var(--line);white-space:nowrap;transition:border-color .2s,color .2s,background .2s}
.snav-docs a small{display:block}
.snav-docs a small{font-size:10px;color:var(--text-3);font-family:var(--mono);letter-spacing:.02em}
.snav-docs a:hover{border-color:var(--line-2);color:var(--text);text-decoration:none}
.snav-docs a.on{border-color:var(--acc-line);background:var(--acc-dim)}
.snav-docs a.on span{color:var(--acc-2)}
.snav-docs a.on small{color:var(--text-3)}
.snav-gh{display:inline-flex;align-items:center;gap:0;font-family:var(--mono);font-size:11px;letter-spacing:.04em;color:var(--text-2);text-decoration:none;padding:7px 8px;border-radius:999px;border:1px solid var(--line);flex:0 0 auto;transition:border-color .2s,color .2s}
.snav-gh:hover{color:var(--text);border-color:var(--line-2);text-decoration:none}
.snav-burger{display:none;margin-left:auto;appearance:none;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:7px 10px;font:inherit;font-size:12px;cursor:pointer}
.snav-mobile{display:none}
@media(max-width:1279px){
  .snav-k,.snav-docs,.snav-gh{display:none}
  .snav-burger{display:inline-flex;align-items:center;gap:6px}
  .snav .mode{margin-left:0}
  .snav-right{margin-left:auto}
  .snav.open .snav-mobile{display:block;border-top:1px solid rgba(255,255,255,.06);padding:14px 0 18px}
}
@media(max-width:560px){
  .snav{margin:0 -20px;padding:0 20px}
  .snav-brand .sn-t{display:none}
  .snav-brand{margin-right:4px}
}
.snav-mobile .sm-group{margin-bottom:14px}
.snav-mobile .sm-title{font-family:var(--mono);font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--text-3);margin:0 0 8px}
.snav-mobile .sm-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.snav-mobile a{display:block;padding:10px 12px;border:1px solid var(--line);border-radius:10px;color:var(--text-2);font-size:13px;text-decoration:none}
.snav-mobile a.on{border-color:var(--acc-line);background:var(--acc-dim);color:var(--acc-2)}
.snav-mobile a small{display:block;font-size:11px;color:var(--text-3);margin-top:2px}

.sfoot{border-top:1px solid var(--line);padding:34px 0 46px;color:var(--text-3);font-size:13px}
.sfoot-top{display:flex;justify-content:space-between;gap:16px 32px;flex-wrap:wrap;align-items:flex-start}
.sfoot .sf-brand{display:flex;align-items:center;gap:9px;font-weight:700;letter-spacing:-.02em;font-size:14px;color:var(--text)}
.sfoot .sf-brand b{color:var(--text);font-weight:800;font-size:14px}
.sfoot .sf-brand .sn-t{color:var(--text-2);font-weight:600;font-size:13.5px}
.sfoot .sf-brand .smark{width:22px;height:22px;flex:0 0 auto}
.sfoot .sf-brand .smark path{fill:none!important;stroke:var(--acc);stroke-width:3.4;stroke-linecap:round;stroke-linejoin:round}
.sfoot .sf-brand .smark circle:first-of-type{fill:var(--acc)}
.sfoot .sf-brand .smark circle:last-of-type{fill:var(--acc-2)}
.sfoot p{margin:8px 0 0;max-width:30em;font-size:12px;line-height:1.7;color:var(--text-3)}
.sfoot-cols{display:flex;gap:36px;flex-wrap:wrap}
.sfoot-cols .sf-col{}
.sfoot .sf-t{font-family:var(--mono);font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--text-3);display:block;margin-bottom:6px}
.sfoot .sf-l{display:flex;flex-direction:column;gap:4px}
.sfoot .sf-l a{color:var(--text-2);text-decoration:none;font-size:13px}
.sfoot .sf-l a:hover{color:var(--acc-2);text-decoration:none}
.sfoot .sf-l a.on{color:var(--acc-2)}
`;

  const style = () => {
    if (document.getElementById('snav-style')) return;
    const el = document.createElement('style');
    el.id = 'snav-style'; el.textContent = css;
    document.head.appendChild(el);
  };
  style();

  function paintHeader() {
    const hdr = document.getElementById('siteNav');
    if (!hdr) return;
    const navLinks = ROUTES.map((r) => `<a class="snav-link${cur && cur.key === r.key ? ' on' : ''}" href="${r.href}">${r.label}</a>`).join('');
    const docLinks = DOCS.map((d) => `<a class="${cur && cur.key === d.key ? 'on' : ''}" href="${d.href}"><span>${d.label}</span><small>${d.sub}</small></a>`).join('');
    const mobileRoutes = ROUTES.map((r) => `<a class="${cur && cur.key === r.key ? 'on' : ''}" href="${r.href}">${r.label}</a>`).join('');
    const mobileDocs = DOCS.map((d) => `<a class="${cur && cur.key === d.key ? 'on' : ''}" href="${d.href}">${d.label}<small>${d.sub}</small></a>`).join('');
    hdr.innerHTML = `
<div class="snav" id="snavBar">
  <div class="snav-in">
    <a class="snav-brand" href="/"><svg class="smark" viewBox="0 0 32 32" aria-hidden="true"><path d="M7 21 L12.5 12.5 L17 17.5 L25 7.5"/><circle cx="25" cy="7.5" r="3.1"/><circle cx="7" cy="21" r="1.5"/></svg><span class="sn-w"><b>Lab</b><span class="sn-t">Play</span></span></a>
    <nav class="snav-routes" aria-label="实验路线" style="display:flex;gap:2px;margin-left:10px">${navLinks}</nav>
    <span class="snav-k">资料</span>
    <div class="snav-docs">${docLinks}</div>
    <div class="snav-right">
      <button class="mode" id="modeBtn" aria-pressed="false" title="默认用日常的话讲；打开后显示数学符号">数学符号：关</button>
      <a class="snav-gh" href="https://github.com/McKayDai-MKD/rl-playground" target="_blank" rel="noopener" title="GitHub 源码">${ico('M9 19c-4.5 1.5-4.5-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21')}</a>
      <button class="snav-burger" id="snavBurger" aria-expanded="false" aria-controls="snavMobile" aria-label="打开导航">☰ 目录</button>
    </div>
  </div>
  <div class="snav-mobile" id="snavMobile">
    <div class="sm-group"><p class="sm-title">实验路线</p><div class="sm-grid">${mobileRoutes}</div></div>
    <div class="sm-group"><p class="sm-title">资料</p><div class="sm-grid">${mobileDocs}</div></div>
  </div>
</div>`;
    // 窄屏下隐藏实验路线横向链接，避免拥挤
    const mq = window.matchMedia('(max-width:1279px)');
    const routes = hdr.querySelector('.snav-routes');
    const applyMq = () => { if (routes) routes.style.display = mq.matches ? 'none' : 'flex'; };
    if (mq.addEventListener) mq.addEventListener('change', applyMq); else if (mq.addListener) mq.addListener(applyMq);
    applyMq();
    // 滚动收缩 + 毛玻璃
    const bar = hdr.querySelector('.snav');
    const onScroll = () => { if (bar) bar.classList.toggle('stuck', window.scrollY > 6); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    // 移动端展开
    const burger = hdr.querySelector('#snavBurger');
    if (burger) burger.addEventListener('click', () => {
      const open = bar.classList.toggle('open');
      burger.setAttribute('aria-expanded', String(open));
      burger.textContent = open ? '× 收起' : '☰ 目录';
    });
    // 当前页里已有的 modeBtn 被替换掉了，重新走一遍开关逻辑（与旧逻辑同款）
    const btn = document.getElementById('modeBtn');
    if (btn) {
      const KEY = 'rl-math-on';
      let on = false;
      try { on = localStorage.getItem(KEY) === '1'; } catch (e) {}
      const apply = () => {
        document.body.classList.toggle('show-math', on);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
        btn.textContent = on ? '数学符号：开' : '数学符号：关';
        document.querySelectorAll('details.math').forEach((d) => { if (on) d.open = true; });
      };
      btn.addEventListener('click', () => {
        on = !on;
        try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {}
        apply();
      });
      apply();
    }
  }

  function paintFooter() {
    const foot = document.getElementById('siteFoot');
    if (!foot) return;
    const col = (title, items) => {
      const lis = items.map((r) => `<a class="${cur && cur.key === r.key ? 'on' : ''}" href="${r.href}">${r.label}</a>`).join('');
      return `<div class="sf-col"><span class="sf-t">${title}</span><span class="sf-l">${lis}</span></div>`;
    };
    const docs = DOCS.map((d) => ({ href: d.href, label: d.label, key: d.key })).concat(EXTRA);
    foot.innerHTML = `<div class="sfoot"><div class="sfoot-top">
      <div><div class="sf-brand"><svg class="smark" viewBox="0 0 32 32" aria-hidden="true"><path d="M7 21 L12.5 12.5 L17 17.5 L25 7.5"/><circle cx="25" cy="7.5" r="3.1"/><circle cx="7" cy="21" r="1.5"/></svg><span class="sn-w"><b>Lab</b><span class="sn-t">Play</span></span></div>
        <p>不收集数据、不写 cookie、不联网。拖超参、点几下，全部在浏览器里算。</p></div>
      <div class="sfoot-cols">
        ${col('实验路线', ROUTES)}
        ${col('资料', docs)}
        <div class="sf-col"><span class="sf-t">联系 · 源码</span><span class="sf-l"><a href="mailto:daibinhua@gmail.com">daibinhua@gmail.com</a><a href="https://github.com/McKayDai-MKD/rl-playground/issues" target="_blank" rel="noopener">GitHub Issues</a><a href="https://github.com/McKayDai-MKD/rl-playground" target="_blank" rel="noopener">源码仓库</a></span></div>
      </div>
    </div></div>`;
  }

  paintHeader();
  paintFooter();
})();
