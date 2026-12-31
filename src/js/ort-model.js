// 建模区块：问题域（人话）→ 解题域（变量 / 目标 / 约束）的翻译演示
import { $ } from './rl-core.js';

(() => {
  const wrap = $('mmWrap');
  if (!wrap) return;

  // 四道题：人话 → 变量 / 目标 / 约束（HTML 内联，<b> 高亮）
  const DATA = {
    lp: {
      q: '一家家具厂：桌子利润 30、椅子利润 20。每张桌子用 2 份木料 + 1 份工；每把椅子用 1 份木料 + 2 份工。木料只有 18 份，工只有 16 份。<b>各做多少，总利润最大？</b>',
      a: '做多少张桌子（x）、多少把椅子（y）',
      vars: 'x = 桌子的数量，y = 椅子的数量（x ≥ 0, y ≥ 0）',
      obj: 'max  30x + 20y',
      con: '2x + y ≤ 18（木料）　　x + 2y ≤ 16（工）　　x, y ≥ 0',
      pit: '漏掉「x, y 不能是负数」，会算出「卖出负张桌子」的最优解。',
    },
    sched: {
      q: '一家咖啡店 8 个班次分给 4 个店员。每人最多 3 班，不能连着上两个夜班。<b>怎么排让大家都干自己爱干的？</b>',
      a: '每个班次派给谁',
      vars: 'x[i][p] ∈ {0,1}：第 i 个班是不是派给第 p 个人（i=1..8, p=1..4）',
      obj: 'max  Σ 偏好[i][p] · x[i][p]（每个人干的是不是他爱干的）',
      con: '每个班恰好 1 人：Σ_p x[i][p] = 1　　每人 ≤ 3 班：Σ_i x[i][p] ≤ 3　　夜班不连排：x[2][p]+x[3][p] ≤ 1（同理 6/7）',
      pit: '「每人至少一班」也是约束——漏了它，求解器会把所有班都给最喜欢的人。',
    },
    vrp: {
      q: '仓库出发要给 6 个客户送货再回仓库。<b>顺序怎么排，总里程最短？</b>',
      a: '先送谁、后送谁的顺序',
      vars: 'x[i][j] ∈ {0,1}：从点 i 直接开到点 j 吗（0 是仓库）',
      obj: 'min  Σ 距离[i][j] · x[i][j]',
      con: '每个客户恰好被访问一次：Σ_i x[i][j] = 1、Σ_j x[i][j] = 1；离开的数量 = 进入的数量（流守恒）；不能走断路',
      pit: '只写「每点进出各一次」会得到好几个小圈——还要约束「不能提前回仓库」这种子回路。',
    },
    pick: {
      q: '一个 10kg 的背包，5 件商品（重量、价值已知）。<b>每件要么拿要么不拿，怎么装价值最大？</b>',
      a: '每件拿还是不拿',
      vars: 'x[i] ∈ {0,1}：第 i 件拿（1）还是不拿（0）',
      obj: 'max  Σ 价值[i] · x[i]',
      con: 'Σ 重量[i] · x[i] ≤ 10（装得下）　x[i] ∈ {0,1}（不能拿半件）',
      pit: '允许 x 取小数（连续）就是「分数背包」——能拿 0.4 件，现实里不存在。',
    },
  };

  const qEl = $('mmQ'), aEl = $('mmA'), varEl = $('mmVar'), objEl = $('mmObj'), conEl = $('mmCon'), pitEl = $('mmPit'), arrowEl = $('mmArrowTxt');

  let cur = 'lp';
  let playing = false;

  function splitHtml(html) {
    // 把一段 HTML 拆成「一段一段的小块」，每块后面跟着一个 <b>…</b>
    // 简化：按 <b> 标记切成若干个 span，逐个淡入
    const parts = [];
    let rest = html;
    let guard = 0;
    while (rest && guard++ < 20) {
      const i = rest.indexOf('<b>');
      if (i < 0) { if (rest.trim()) parts.push(rest); break; }
      const j = rest.indexOf('</b>', i);
      if (j < 0) { parts.push(rest); break; }
      parts.push(rest.slice(0, i));
      parts.push(rest.slice(i, j + 4));
      rest = rest.slice(j + 4);
    }
    return parts.filter((x) => x !== '');
  }

  function paint(animate) {
    const d = DATA[cur];
    qEl.innerHTML = d.q;
    aEl.innerHTML = d.a;
    varEl.innerHTML = d.vars;
    objEl.innerHTML = d.obj;
    conEl.innerHTML = d.con;
    pitEl.innerHTML = d.pit;
    if (arrowEl) arrowEl.textContent = cur === 'lp' ? '翻译 ↓ 一句话 → 三个式子：变量、目标、约束'
      : cur === 'sched' ? '翻译 ↓ 「谁上哪个班」→ 0/1 变量 + 求和约束'
      : cur === 'vrp' ? '翻译 ↓ 「顺序」→ 选边变量 + 进出守恒'
      : '翻译 ↓ 「拿不拿」→ 0/1 变量 + 容量约束';
  }

  // 播放：把「目标」「约束」那些式子逐个亮出来
  async function play() {
    if (playing) return;
    playing = true;
    const d = DATA[cur];
    const targets = [
      [objEl, splitHtml(d.obj)],
      [conEl, splitHtml(d.con)],
    ];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // 先把目标 / 约束清空，再逐块亮出
    for (const [el, parts] of targets) {
      el.innerHTML = parts.map((p, i) => `<span class="mm-lit" data-i="${i}">${p}</span>`).join(' ');
    }
    // 先亮变量（一个整体），再逐块亮目标、再逐块亮约束
    if (varEl) { varEl.style.opacity = '0.35'; await sleep(280); varEl.style.opacity = '1'; await sleep(300); }
    for (const [el] of targets) {
      const lits = [...el.querySelectorAll('.mm-lit')];
      for (const l of lits) { l.classList.add('on'); await sleep(200); }
      await sleep(260);
    }
    // 最后把原始 HTML 还原（避免残留）
    paint(false);
    playing = false;
  }

  document.querySelectorAll('.mm-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (playing) return;
      cur = btn.dataset.m;
      document.querySelectorAll('.mm-tab').forEach((b) => b.classList.toggle('on', b === btn));
      paint(false);
      const hint = $('mmHint');
      if (hint) hint.textContent = '点「播放」看每一行怎么被翻译出来';
    });
  });
  const playBtn = $('mmPlay');
  if (playBtn) playBtn.addEventListener('click', play);
  paint(false);
})();
