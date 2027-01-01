/* ================================================================ 统一顶栏与页脚 ==
   两级结构（而不是一排 9 个平级菜单）：
     实验  ▾  强化学习 RL / 遗传算法 GA / 神经网络 NN / 物流应用 / OR-Tools
     学习  ▾  知识库 / 学习路径 / 前沿
       关于 ▾  关于本站 / GitHub
   → 桌面端：品牌 + 两个下拉 + 关于 + 右侧（数学符号 / GitHub / 菜单按钮）
   → 移动端 / 窄屏：☰ 菜单 → 分组抽屉（同两组 + 关于）
   页面里只放 <header id="siteNav"></header> 与 <footer id="siteFoot"></footer>。
   ========================================================================= */
(() => {
  const path = location.pathname.replace(/\/index\.html$/, '/') || '/';
  const EXPS = [
    { href: '/rl/', label: '强化学习 RL', sub: '6 个实验 · 走一步改一个数', ico: 'M4 10 V6 H8 M20 14 V18 H16 M4 6 H14 M18 18 H10' },
    { href: '/ga/', label: '遗传算法 GA', sub: '2 个实验 · 一群候选好的留下', ico: 'M12 4 C7 8 7 16 12 20 M12 4 C17 8 17 16 12 20 M6 12 H18' },
    { href: '/nn/', label: '神经网络 NN', sub: '11 个实验 · 5 基础 + 6 应用', ico: 'M5 12 C8 6 16 18 19 12 M5 12 L19 7 M5 12 L19 17' },
    { href: '/logistics/', label: '物流应用', sub: '13 个实验 · 场内 + 板车 + 电动化', ico: 'M3 7 H14 V17 H3 Z M14 10 H18 L21 13 V17 H14 M7 17 A2 2 0 1 0 7 21 A2 2 0 1 0 7 17 M17 17 A2 2 0 1 0 17 21 A2 2 0 1 0 17 17',
      children: [
        { label: '场内 · 路线到禁行', items: [
          { href: '/logistics/#routelab', label: '10 路线配载' },
          { href: '/logistics/#loadlab', label: '11 装车 RL' },
          { href: '/logistics/#agvlab', label: '12 AGV 调度' },
          { href: '/logistics/#sortlab', label: '13 分拣格口' },
          { href: '/logistics/#trucklab', label: '14 卡车禁行' },
        ]},
        { label: '板车（轿运车）· 独立一整页', items: [
          { href: '/board/', label: '轿运车（板车）总览' },
          { href: '/board/#packlab', label: '② 板位配载' },
          { href: '/board/#orderlab', label: '③ 装车顺序' },
          { href: '/board/#axle', label: '④ 轴荷与重心' },
          { href: '/board/#merge', label: '⑤ 凑板' },
          { href: '/board/#height', label: '⑥ 限高' },
        ]},
        { label: '电动化车队 · 独立一整页', items: [
          { href: '/ev/', label: '电动化车队总览' },
          { href: '/ev/#evlab', label: '② 电耗与补能' },
          { href: '/ev/#evvrplab', label: '③ 带电量路线' },
          { href: '/ev/#chglab', label: '④ 充电排班' },
          { href: '/ev/#phmlab', label: '⑤ 健康阈值' },
          { href: '/ev/#rullab', label: '⑥ 剩余寿命' },
          { href: '/ev/#repairlab', label: '⑦ 先修谁' },
          { href: '/ev/#piles', label: '⑧ 车桩比' },
          { href: '/ev/#resale', label: '⑨ 退役残值' },
        ]},
        { label: '横切 · 扰动 / 运力', items: [
          { href: '/logistics/#batt', label: '多需求方争电池' },
          { href: '/logistics/#dstlab', label: '扰动与协同（滚动重优化）' },
          { href: '/logistics/#fleetcap', label: '31 运力供给' },
          { href: '/logistics/#mzlab', label: '34 多温区冷链' },
          { href: '/logistics/#mzlab', label: '34 多温区冷链' },
        ]},
      ] },
    { href: '/ortools/', label: 'OR-Tools', sub: '5 个实验 · 给最优解或证明没有更好', ico: 'M4 18 H20 M4 18 V6 M7 15 L11 10 L14 13 L19 6' },
  ];
  const LEARN = [
    { href: '/wiki/', label: '知识库', sub: '24 条说成人话', ico: 'M5 5 H19 V19 H5 Z M9 9 H15 M9 13 H15 M9 17 H13' },
    { href: '/path/', label: '学习路径', sub: '按「会做」排的路线', ico: 'M5 19 L19 5 M5 5 H10 M14 19 H19' },
    { href: '/trends/', label: '前沿', sub: '2026 年 RL 的地图', ico: 'M4 17 L9 11 L13 14 L20 6 M15 6 H20 V11' },
  ];
  const ABOUT = [
    { href: '/about/', label: '关于本站', sub: '为什么做它、不做什么', ico: 'M12 8 V8.01 M12 11 V16 M12 3 A9 9 0 1 0 12 21 A9 9 0 1 0 12 3 Z' },
  ];

  const ALL = [...EXPS, ...LEARN, ...ABOUT];
  const cur = ALL.find((r) => r.href === path) || null;
  const isExp = !!cur && EXPS.includes(cur);
  const isLogistics = path.startsWith('/logistics');
  const isLearn = !!cur && LEARN.includes(cur);
  const isAbout = !!cur && ABOUT.includes(cur);

  const ico = (d) => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

  const css = `
.snav{position:sticky;top:0;z-index:60;margin:0;padding:0 32px;
  background:rgba(10,11,14,.55);border-bottom:1px solid transparent;transition:background .25s ease,border-color .25s ease}
.snav.stuck{background:rgba(10,11,14,.86);border-bottom-color:var(--line);-webkit-backdrop-filter:saturate(1.4) blur(14px);backdrop-filter:saturate(1.4) blur(14px)}
.snav-in{display:flex;align-items:center;gap:6px;height:64px;transition:height .25s ease;position:relative}
.snav.stuck .snav-in{height:54px}
.snav-brand{display:flex;align-items:center;gap:9px;font-weight:700;letter-spacing:-.02em;font-size:15px;color:var(--text);text-decoration:none;flex:0 0 auto;margin-right:10px}
.snav-brand:hover{color:var(--text);text-decoration:none}
.snav-brand b{color:var(--text);font-weight:800;font-size:15.5px;letter-spacing:-.02em}
.snav-brand .sn-t{color:var(--text-2);font-weight:600;font-size:15px;letter-spacing:-.01em}
.snav-brand .smark{width:24px;height:24px;flex:0 0 auto;transition:transform .2s ease}
.snav-brand .smark path{fill:none!important;stroke:var(--acc);stroke-width:3.4;stroke-linecap:round;stroke-linejoin:round}
.snav-brand .smark circle:first-of-type{fill:var(--acc)}
.snav-brand .smark circle:last-of-type{fill:var(--acc-2)}
.snav-brand:hover .smark{transform:translateY(-1px)}
.snav-main{display:flex;align-items:center;gap:2px}
.snav-dd{position:relative}
.snav-btn{appearance:none;border:0;background:transparent;font:inherit;font-size:13px;color:var(--text-2);padding:8px 12px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;line-height:1.2}
.snav-btn:hover{color:var(--text);background:rgba(255,255,255,.04)}
.snav-btn.on{color:var(--acc-2);background:var(--acc-dim)}
.snav-btn .car{font-size:10px;opacity:.7;transition:transform .2s ease}
.snav-dd.open .snav-btn .car{transform:rotate(180deg)}
.snav-panel{display:none;position:absolute;top:calc(100% + 8px);left:0;min-width:300px;background:rgba(13,16,20,.98);
  border:1px solid var(--line);border-radius:12px;padding:8px;box-shadow:0 18px 40px rgba(0,0,0,.45);z-index:70}
.snav-dd.open .snav-panel{display:block}
.snav-panel::before{content:"";position:absolute;left:0;right:0;top:-14px;height:14px}
.snav-panel.has-child{display:none}
.snav-dd.open .snav-panel.has-child{display:block}
.snav-panel a{display:flex;gap:10px;align-items:flex-start;padding:9px 10px;border-radius:9px;text-decoration:none;color:var(--text-2)}
.snav-panel a:hover{background:rgba(255,255,255,.05);color:var(--text);text-decoration:none}
.snav-panel a.on{background:var(--acc-dim);color:var(--acc-2)}
.snav-panel a svg{flex:0 0 auto;margin-top:2px;color:var(--text-3)}
.snav-panel a.on svg,.snav-panel a:hover svg{color:var(--acc-2)}
.snav-panel .pt{display:block;font-size:13px;color:var(--text);font-weight:600;letter-spacing:-.01em}
.snav-panel a.on .pt{color:var(--acc-2)}
.snav-panel .ps{display:block;font-size:11px;color:var(--text-3);margin-top:1px;line-height:1.45}
.snav-panel .ph{font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--text-3);padding:6px 10px 4px}

.snav-child-wrap{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 6px;padding:2px 0 6px;margin-top:2px;border-top:1px solid var(--line)}
.snav-dd[data-dd="exp"] .snav-panel.has-child{min-width:560px;display:none}
.snav-dd[data-dd="exp"].open .snav-panel.has-child{display:block}
.snav-child{display:block}
.snav-child h5{font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--acc);margin:6px 8px 4px;font-weight:600}
.snav-child a{display:block;padding:5px 8px;border-radius:7px;font-size:12px;color:var(--text-2);text-decoration:none;white-space:nowrap}
.snav-child a:hover{background:rgba(255,255,255,.05);color:var(--text)}
.snav-child a.on{color:var(--acc-2)}
.snav-panel .pc-more{display:block;color:var(--text-3);font-size:11px;margin-top:2px;padding-left:27px}

.snav .mode{margin-left:2px;border-radius:999px;padding:6px 10px;font-size:10px;letter-spacing:.06em;flex:0 0 auto}
.snav-right{margin-left:auto;display:flex;align-items:center;gap:8px}
.snav-gh{display:inline-flex;align-items:center;gap:0;font-family:var(--mono);font-size:11px;letter-spacing:.04em;color:var(--text-2);text-decoration:none;padding:7px 8px;border-radius:999px;border:1px solid var(--line);flex:0 0 auto;transition:border-color .2s,color .2s}
.snav-gh:hover{color:var(--text);border-color:var(--line-2);text-decoration:none}
.snav-burger{display:none;appearance:none;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:7px 10px;font:inherit;font-size:12px;cursor:pointer}
.snav-mobile{display:none}
@media(max-width:960px){
  .snav-main{display:none}
  .snav-burger{display:inline-flex;align-items:center;gap:6px}
  .snav.open .snav-mobile{display:block;border-top:1px solid var(--line);padding:14px 0 18px;max-height:calc(100vh - 60px);overflow:auto}
  .snav.open .snav-in{border-bottom:0}
}
@media(max-width:560px){
  .snav{padding:0 20px}
  .snav-brand .sn-t{display:none}
  .snav-brand{margin-right:2px}
  .snav-gh{display:none}
  .snav-mobile .sm-list{grid-template-columns:1fr}
}
.snav-mobile .sm-group{margin-bottom:16px}
.snav-mobile .sm-title{font-family:var(--mono);font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--text-3);margin:0 0 8px}
.snav-mobile .sm-list{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.snav-mobile a{display:flex;gap:9px;align-items:flex-start;padding:10px 12px;border:1px solid var(--line);border-radius:10px;color:var(--text-2);font-size:13px;text-decoration:none}
.snav-mobile a svg{flex:0 0 auto;margin-top:2px;color:var(--text-3)}
.snav-mobile a.on{border-color:var(--acc-line);background:var(--acc-dim);color:var(--acc-2)}
.snav-mobile a.on svg{color:var(--acc-2)}
.snav-mobile a b{display:block;font-weight:600}
.snav-mobile a small{display:block;font-size:11px;color:var(--text-3);margin-top:2px;line-height:1.4}
.snav-mobile a.on small{color:var(--text-3)}
.snav-mobile .sm-sub{grid-column:1/-1;margin:2px 0 8px;padding:8px 12px;border:1px dashed var(--line);border-radius:10px;background:var(--surface)}
.snav-mobile .sm-sub-g{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;margin-bottom:4px}
.snav-mobile .sm-sub-g:last-child{margin-bottom:0}
.snav-mobile .sm-sub-g b{font-family:var(--mono);font-size:9px;letter-spacing:.1em;color:var(--acc);flex:0 0 100%}
.snav-mobile .sm-sub-g a{display:inline-block;padding:0;border:0;border-radius:0;font-size:11.5px;color:var(--text-2);background:none}
.snav-mobile .sm-sub-g a:hover{color:var(--acc-2)}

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

  const item = (r, mobile) => mobile
    ? `<a class="${cur && cur.href === r.href ? 'on' : ''}" href="${r.href}">${ico(r.ico)}<span><b>${r.label}</b>${r.sub ? `<small>${r.sub}</small>` : ''}</span></a>`
    : `<a class="${cur && cur.href === r.href ? 'on' : ''}" href="${r.href}">${ico(r.ico)}<span><span class="pt">${r.label}</span>${r.sub ? `<span class="ps">${r.sub}</span>` : ''}</span></a>`;

  function paintHeader() {
    const hdr = document.getElementById('siteNav');
    if (!hdr) return;
    const childBlock = (r) => {
      if (!r.children || !r.children.length) return '';
      return `<div class="snav-child-wrap">${r.children.map((g) => `<div class="snav-child"><h5>${g.label}</h5>${g.items.map((it) => `<a class="${path === it.href ? 'on' : ''}" href="${it.href}">${it.label}</a>`).join('')}</div>`).join('')}</div>`;
    };
    const dd = (id, label, items, active) => `
      <div class="snav-dd" data-dd="${id}">
        <button type="button" class="snav-btn${active ? ' on' : ''}" aria-expanded="false" aria-haspopup="true">${label}<span class="car">▾</span></button>
        <div class="snav-panel${items.some((r) => r.children) ? ' has-child' : ''}" role="menu">${items.map((r) => `${item(r, false)}${childBlock(r)}`).join('')}</div>
      </div>`;
    const mobileSub = (r) => {
      if (!r.children || !r.children.length) return '';
      return `<div class="sm-sub">${r.children.map((g) => `<div class="sm-sub-g"><b>${g.label}</b>${g.items.map((it) => `<a href="${it.href}">${it.label}</a>`).join('')}</div>`).join('')}</div>`;
    };
    const mobileGroup = (title, items) => `<div class="sm-group"><p class="sm-title">${title}</p><div class="sm-list">${items.map((r) => item(r, true) + mobileSub(r)).join('')}</div></div>`;
    hdr.innerHTML = `
<div class="snav" id="snavBar">
  <div class="snav-in">
    <a class="snav-brand" href="/" aria-label="回到首页"><svg class="smark" viewBox="0 0 32 32" aria-hidden="true"><path d="M7 21 L12.5 12.5 L17 17.5 L25 7.5"/><circle cx="25" cy="7.5" r="3.1"/><circle cx="7" cy="21" r="1.5"/></svg><span class="sn-w"><b>Lab</b><span class="sn-t">Play</span></span></a>
    <nav class="snav-main" aria-label="主导航">
      ${dd('exp', '实验', EXPS, isExp)}
      ${dd('learn', '学习', LEARN, isLearn)}
      ${dd('about', '关于', ABOUT, isAbout)}
    </nav>
    <div class="snav-right">
      <button class="mode" id="modeBtn" aria-pressed="false" title="默认用日常的话讲；打开后显示数学符号">数学符号：关</button>
      <a class="snav-gh" href="https://github.com/McKayDai-MKD/rl-playground" target="_blank" rel="noopener" title="GitHub 源码">${ico('M9 19c-4.5 1.5-4.5-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21')}</a>
      <button class="snav-burger" id="snavBurger" aria-expanded="false" aria-controls="snavMobile" aria-label="打开导航">☰ 菜单</button>
    </div>
  </div>
  <div class="snav-mobile" id="snavMobile">
    ${mobileGroup('实验 · 30 个', EXPS)}
    ${mobileGroup('学习', LEARN)}
    ${mobileGroup('关于', ABOUT)}
  </div>
</div>`;

    const bar = hdr.querySelector('.snav');
    const onScroll = () => { if (bar) bar.classList.toggle('stuck', window.scrollY > 6); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    // 桌面下拉：悬停即开、离开稍等再关（给鼠标留「移进面板」的时间，防手抖关掉）
    const dds = Array.from(hdr.querySelectorAll('.snav-dd'));
    const closeAll = (except) => dds.forEach((d) => { if (d !== except) { d.classList.remove('open'); const b = d.querySelector('.snav-btn'); if (b) b.setAttribute('aria-expanded', 'false'); } d._pinned = false; });
    dds.forEach((d) => {
      const b = d.querySelector('.snav-btn');
      d._pinned = false;
      let t = 0;
      const open = () => { clearTimeout(t); t = 0; closeAll(d); d.classList.add('open'); b.setAttribute('aria-expanded', 'true'); };
      const close = () => { clearTimeout(t); t = setTimeout(() => { d.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); }, 380); };
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        clearTimeout(t);
        // 悬停已经把面板打开 → 这次点击 = 钉住（不随鼠标离开而关）；没开 → 点击也打开并钉住
        // 点外面 / Esc / 点链接会取消钉住并关
        const wasOpen = d.classList.contains('open');
        closeAll(d);
        d.classList.add('open');
        d._pinned = true;
        b.setAttribute('aria-expanded', 'true');
      });
      d.addEventListener('mouseenter', () => { clearTimeout(t); t = 0; open(); });
      d.addEventListener('mouseleave', () => { if (d._pinned) return; close(); });
    });
    // 点面板里的链接后关掉
    hdr.querySelectorAll('.snav-panel a').forEach((a) => a.addEventListener('click', () => closeAll(null)));
    document.addEventListener('click', (e) => { if (!e.target.closest('.snav-dd')) closeAll(null); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeAll(null); if (bar) { bar.classList.remove('open'); const bg = hdr.querySelector('#snavBurger'); if (bg) { bg.setAttribute('aria-expanded', 'false'); bg.textContent = '☰ 菜单'; } } } });

    // 移动端抽屉
    const burger = hdr.querySelector('#snavBurger');
    if (burger) burger.addEventListener('click', () => {
      const open = bar.classList.toggle('open');
      burger.setAttribute('aria-expanded', String(open));
      burger.textContent = open ? '× 收起' : '☰ 菜单';
    });

    // 数学符号开关（modeBtn 被重绘掉了，重新绑定，逻辑同旧版）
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
      const lis = items.map((r) => `<a class="${cur && cur.href === r.href ? 'on' : ''}" href="${r.href}">${r.label}</a>`).join('');
      return `<div class="sf-col"><span class="sf-t">${title}</span><span class="sf-l">${lis}</span></div>`;
    };
    const flat = (arr) => arr.map((r) => ({ href: r.href, label: r.label }));
    foot.innerHTML = `<div class="sfoot"><div class="sfoot-top">
      <div><div class="sf-brand"><svg class="smark" viewBox="0 0 32 32" aria-hidden="true"><path d="M7 21 L12.5 12.5 L17 17.5 L25 7.5"/><circle cx="25" cy="7.5" r="3.1"/><circle cx="7" cy="21" r="1.5"/></svg><span class="sn-w"><b>Lab</b><span class="sn-t">Play</span></span></div>
        <p>不收集数据、不写 cookie、不联网。拖超参、点几下，全部在浏览器里算。</p></div>
      <div class="sfoot-cols">
        ${col('实验', flat(EXPS))}
        ${col('学习', flat(LEARN))}
        <div class="sf-col"><span class="sf-t">关于 · 联系</span><span class="sf-l"><a class="${isAbout ? 'on' : ''}" href="/about/">关于本站</a><a href="mailto:daibinhua@gmail.com">daibinhua@gmail.com</a><a href="https://github.com/McKayDai-MKD/rl-playground/issues" target="_blank" rel="noopener">GitHub Issues</a><a href="https://github.com/McKayDai-MKD/rl-playground" target="_blank" rel="noopener">源码仓库</a></span></div>
      </div>
    </div></div>`;
  }

  paintHeader();
  paintFooter();
})();
