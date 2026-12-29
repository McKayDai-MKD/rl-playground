import { rng, makeGa, gaNextGen } from './sims.js';
import { $, COL, FONT, FX } from './rl-core.js';

/* ================================================================= 07 GA ==
   遗传算法：一群 01 串，每代「选好的 → 配对交叉 → 偶尔变异」。
   与 RL 对照：RL 走一步改一个数；GA 一次改一整群。

   画布上四拍把一代讲清楚：
     ① 选择：算出每个个体的适应度（对上的位数），高分当父母
     ② 交叉：两个父母在随机位置切开，各拿一段拼成孩子
     ③ 变异：孩子的某一位偶尔翻转
     ④ 下一代：新种群替换旧的
   —— 每一拍都真的把父母/孩子/切开位置画出来，不是只写一行字。
   ========================================================================= */

const GA = (() => {
  const board = $('gaBoard');
  const ctx = board.getContext('2d');
  const chart = $('gaChart');
  const cctx = chart.getContext('2d');
  const ga = makeGa();
  let pop = ga.randomPopulation();
  let gen = 0;
  let snapshots = [];     // [{pop, best, mean}] 下标 = 代数
  let viewNo = null;      // 回看第几代
  let what = '';
  let busy = false;
  let anim = 0;
  // 当前拍的演示数据（画布用）

  const TARGET = ga.target;
  const G = ga.G;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function stats(p) {
    const fit = p.map((v) => ga.fitness(v));
    return { best: Math.max.apply(null, fit), mean: fit.reduce((a, b) => a + b, 0) / fit.length, fit };
  }

  // 每位的适应度：该位对上了就是 1
  function bitMatches(v) {
    const out = [];
    for (let i = 0; i < G; i++) out.push(((v >> i) & 1) === ((TARGET >> i) & 1));
    return out;
  }

  /* ---------- 画布：种群面板 ---------- */
  function drawBoard(p, opts) {
    const { hi = null, crossover = null, mutate = null, parents = null,
      child = null, note = '', focusPair = null, childBits = null } = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const n = p.length;
    const padX = 14;
    const topPad = 44;               // 顶部留出「答案」那一行
    const bottomPad = 10;
    const reserve = child != null ? 58 : 0;   // 交叉预览占底部
    const rowH = (h - topPad - bottomPad - reserve) / n;
    const geneW = Math.min(13, (w - padX * 2 - 70 - 34) / G);
    const cellsX = padX + 70;
    const cellY = (i) => topPad + i * rowH;

    // 顶端：目标答案（藏着的那串）—— 每一代都在和它比
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('答案', padX, 12);
    for (let g = 0; g < G; g++) {
      const bit = (TARGET >> g) & 1;
      ctx.fillStyle = bit ? 'rgba(53,208,127,.85)' : 'rgba(100,109,125,.5)';
      ctx.fillRect(cellsX + g * geneW, 6, geneW - 2, 10);
    }
    ctx.fillStyle = COL.text3; ctx.textAlign = 'right';
    ctx.fillText('← 每一行都要和这串比：对上的位 = 适应度', w - padX, 30);

    for (let i = 0; i < n; i++) {
      const y = cellY(i);
      const isParent = parents && parents.includes(i);
      const isFocus = focusPair && (i === focusPair.p1 || i === focusPair.p2);
      if (isParent || isFocus) {
        ctx.fillStyle = isFocus ? 'rgba(255,90,60,.16)' : 'rgba(255,90,60,.08)';
        ctx.fillRect(0, y, w, rowH);
      }
      if (hi != null && hi.includes(i)) {
        ctx.fillStyle = 'rgba(53,208,127,.10)'; ctx.fillRect(0, y, w, rowH);
      }
      const bits = ga.bitsOf(p[i]);
      const f = ga.fitness(p[i]);
      const m = bitMatches(p[i]);
      for (let g = 0; g < G; g++) {
        const x = cellsX + g * geneW;
        // 对上的位：亮色；没对上：暗色（加一道淡红）
        ctx.fillStyle = bits[g] ? (m[g] ? 'rgba(255,131,104,.95)' : 'rgba(255,90,60,.9)')
          : (m[g] ? 'rgba(100,109,125,.55)' : 'rgba(120,60,50,.9)');
        ctx.fillRect(x, y + rowH * 0.20, geneW - 2, rowH * 0.60);
      }
      // 左侧：适应度数字
      ctx.fillStyle = f >= G ? COL.ok : COL.acc2;
      ctx.font = '600 11px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(f), padX + 26, y + rowH / 2);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(String(i), padX + 8, y + rowH / 2);
      if (isParent && !isFocus) {
        ctx.fillStyle = 'rgba(255,176,46,.9)';
        ctx.font = '9px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'left';
        ctx.fillText('父母', padX + 42, y + rowH / 2);
      }
    }

    // 交叉预览：父亲 / 母亲 / 孩子 三行，画在画布底部独立区（不抢主表）
    if (child != null && childBits != null) {
      const base = h - 52;
      // 独立面板
      ctx.fillStyle = 'rgba(18,21,26,.96)';
      ctx.fillRect(0, base - 4, w, 56);
      ctx.strokeStyle = 'rgba(255,176,46,.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, base - 4); ctx.lineTo(w, base - 4); ctx.stroke();
      const drawRow = (label, bits, color, yy) => {
        ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(label, padX, yy + 8);
        for (let g = 0; g < G; g++) {
          ctx.fillStyle = bits[g] ? color : 'rgba(100,109,125,.35)';
          ctx.fillRect(cellsX + g * geneW, yy + 2, geneW - 2, 12);
        }
      };
      drawRow('父亲', ga.bitsOf(child.p1), 'rgba(90,162,255,.85)', base);
      drawRow('母亲', ga.bitsOf(child.p2), 'rgba(255,131,104,.85)', base + 16);
      drawRow('孩子', childBits, 'rgba(53,208,127,.9)', base + 32);
    }

    // 交叉线：只画在「父母-孩子」预览区（有 child 时）；否则画整张表（公式联动用）
    if (crossover != null) {
      const x = cellsX + crossover * geneW - 1;
      ctx.strokeStyle = COL.warn; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
      ctx.beginPath();
      if (child != null) {
        // 只覆盖预览区三行
        ctx.moveTo(x, h - 52); ctx.lineTo(x, h + 2);
      } else {
        ctx.moveTo(x, topPad - 4); ctx.lineTo(x, h - bottomPad - reserve);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COL.warn; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const ly = child != null ? h - 48 : topPad - 16;
      ctx.fillText('交叉点', Math.min(x + 4, w - 44), ly);
    }
    // 变异位：整列泛黄 + 标注（预览区时只标预览区）
    if (mutate != null) {
      const x = cellsX + mutate * geneW;
      ctx.fillStyle = 'rgba(255,176,46,.22)';
      if (child != null) {
        ctx.fillRect(x, h - 52, geneW - 2, 50);
      } else {
        ctx.fillRect(x, topPad - 2, geneW - 2, h - topPad - bottomPad - reserve + 2);
      }
      ctx.fillStyle = COL.warn; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const ly = child != null ? h - 48 : topPad - 16;
      ctx.fillText('变异', Math.min(x + 2, w - 30), ly);
    }
    // 底部小注释
    if (note) {
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText(note, padX, h - 2);
    }
  }

  /* ---------- 适应度曲线 ---------- */
  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (snapshots.length < 2) {
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center';
      cctx.fillText('多推几代，这里画出适应度曲线', w / 2, h / 2);
      return;
    }
    const pad = 18, n = snapshots.length;
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const yv = (v) => h - pad - (v / G) * (h - pad * 2);
    // 目标线（满分）
    cctx.strokeStyle = 'rgba(53,208,127,.35)'; cctx.setLineDash([4, 3]); cctx.lineWidth = 1;
    cctx.beginPath(); cctx.moveTo(pad, yv(G)); cctx.lineTo(w - pad, yv(G)); cctx.stroke();
    cctx.setLineDash([]);
    // 平均
    cctx.strokeStyle = 'rgba(90,162,255,.7)'; cctx.lineWidth = 1.4; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.mean)));
    cctx.stroke();
    // 最好
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 2; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.best)));
    cctx.stroke();
    // 当前点
    const last = snapshots[snapshots.length - 1];
    cctx.fillStyle = COL.acc2; cctx.beginPath(); cctx.arc(x(n - 1), yv(last.best), 3, 0, Math.PI * 2); cctx.fill();
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left'; cctx.textBaseline = 'alphabetic';
    cctx.fillText('—最好  —平均  ┄满分', pad, 14);
    cctx.textAlign = 'right'; cctx.fillText('第 ' + (n - 1) + ' 代', w - pad, 14);
  }

  function refresh() {
    const st = stats(pop);
    $('gaGen').textContent = String(gen);
    $('gaBest').textContent = st.best + ' / ' + G;
    $('gaMean').textContent = st.mean.toFixed(1);
    $('gaWhat').innerHTML = what;
    drawChart();
  }

  /* ---------- 代次步表（点回看） ---------- */
  function renderGens() {
    const box = $('gaGens');
    if (!box) return;
    box.innerHTML = snapshots.map((s2, i) => {
      const on = viewNo === i ? ' on' : '';
      return `<button type="button" class="st${on}" data-gen="${i}" title="第 ${i} 代，点一下回看">${i}</button>`;
    }).join('');
    box.querySelectorAll('button[data-gen]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.gen;
        viewNo = i; pop = snapshots[i].pop.slice(); gen = i;
        what = `<span class="big">第 ${i} 代（回看）</span>最好适应度 <b>${snapshots[i].best}</b> / ${G}，平均 <b>${snapshots[i].mean.toFixed(1)}</b>。` +
          `<br><span class="mini">点「下一代」回到最新一代继续演化。</span>`;
        drawBoard(pop, null); renderGens(); refresh();
      });
    });
  }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  /* ---------- 四拍：真的把一代讲出来 ---------- */
  async function nextGen() {
    if (busy) return;
    busy = true;
    if (viewNo != null) {
      const last = snapshots[snapshots.length - 1];
      pop = last.pop.slice(); gen = snapshots.length - 1; viewNo = null;
    }
    const before = pop.slice();
    const st0 = stats(before);
    const rank = before.map((v, i) => ({ i, f: ga.fitness(v) })).sort((a, b) => b.f - a.f);

    // 先算出这一代的配对，这样「选择」拍能准确标出被选中的父母
    const r2 = gaNextGen(before, ga, ga.rnd);
    const pair = r2.trace.pairs[0] || null;
    const eliteIdx = rank.slice(0, Math.min(2, rank.length)).map((r) => r.i);
    const parentIdx = pair ? [eliteIdx[0], pair.i1, pair.i2].filter((v, i, a) => a.indexOf(v) === i) : eliteIdx;

    // ① 选择：强调高分个体（绿色高亮最好的几个）+ 本次被选中的父母
    what = `<span class="big">第 ${gen + 1} 代</span><b>① 选择</b>：算出每个个体的适应度（对上的位数），<b>最高 ${st0.best} / ${G}</b>。` +
      `绿色这几行是这次被挑中的父母（适应度高的更容易被选中）。`;
    drawBoard(before, { hi: eliteIdx, parents: parentIdx });
    refresh();
    await sleep(1200);

    // ② 交叉：真的拿两个父母在某个位置切开，拼出孩子
    if (pair) {
      const cut = pair.cut;
      what = `<b>② 交叉</b>：父母 #${pair.i1} 和 #${pair.i2} 在<b>第 ${cut} 位切开</b>，左半来自一个、右半来自另一个，拼出孩子（下面三行：父亲 / 母亲 / 孩子）。`;
      drawBoard(before, {
        parents: eliteIdx.concat([pair.i1, pair.i2]), crossover: cut,
        focusPair: { p1: pair.i1, p2: pair.i2 },
        child: { p1: pair.p1, p2: pair.p2 },
        childBits: ga.bitsOf(pair.c1),
      });
      refresh();
      await sleep(1500);
      // ③ 变异：标出这次变异的位（若有）
      if (pair.f1 >= 0 || pair.f2 >= 0) {
        const flip = pair.f1 >= 0 ? pair.f1 : pair.f2;
        what = `<b>③ 变异</b>：孩子的某一位偶尔翻转（这次第 ${flip + 1} 位）——这就是让基因库不至于卡死的那一下。`;
        drawBoard(before, {
          parents: eliteIdx.concat([pair.i1, pair.i2]), crossover: cut, mutate: flip,
          focusPair: { p1: pair.i1, p2: pair.i2 },
          child: { p1: pair.p1, p2: pair.p2 },
          childBits: ga.bitsOf(pair.m1),
        });
        refresh();
        await sleep(1300);
      }
    }

    // ④ 下一代：真正换血
    pop = r2.next; gen++;
    snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean });
    what = r2.stats.best >= G
      ? `<b>④ 下一代：全对！</b><span class="mini">16 位全和答案对上了（${G} / ${G}）。恭喜，一只「完美个体」出现了。</span>`
      : `<b>④ 下一代</b>：新种群替换旧的。<br>` +
        `<span class="mini">最好适应度 ${st0.best} → <b>${r2.stats.best}</b>，平均 ${st0.mean.toFixed(1)} → <b>${r2.stats.mean.toFixed(1)}</b></span>`;
    drawBoard(pop, null);
    renderGens(); refresh();
    busy = false;
  }

  function reset() {
    pop = ga.randomPopulation();
    gen = 0; snapshots = [{ pop: pop.slice(), best: stats(pop).best, mean: stats(pop).mean }];
    viewNo = null; busy = false;
    what = '<span class="big">初始种群</span>12 条随机的 01 串。<b>顶部那行绿色是答案</b>（它不知道答案，我们只是拿它来算分）。<br>' +
      '<span class="mini">每行一位一位和答案比：<b style="color:#ff8368">亮红</b>=1 且对上 · <b style="color:#ff5a3c">暗红</b>=1 但没对上 · <b style="color:#9aa4b4">灰</b>=0 且对上 · <b style="color:#7a4a40">棕</b>=0 但没对上。左边数字=对上了几位。</span><br>' +
      '点「下一代」看 ①选择 → ②交叉 → ③变异 → ④下一代 四拍，一趟一代。';
    drawBoard(pop, null);
    renderGens();
    refresh();
  }

  /* ---------- 公式令牌联动画布 ---------- */
  let pulse = null;
  document.addEventListener('rl-fx-token', (e) => {
    const role = String(e.detail || '');
    if (!role.startsWith('ga-')) return;
    pulse = { kind: role.slice(3), at: performance.now() };
    const tick = () => {
      if (!pulse) return;
      const t = (performance.now() - pulse.at) / 900;
      const opts = pulse.kind === 'fit' ? { hi: snapshots.length ? snapshots[snapshots.length - 1].pop.map((_, i) => i).slice(0, 2) : null }
        : pulse.kind === 'cross' ? { crossover: Math.floor(G / 2) }
        : { mutate: Math.floor(G / 2) };
      drawBoard(pop, opts);
      if (t < 1) requestAnimationFrame(tick);
      else { pulse = null; drawBoard(pop, null); }
    };
    requestAnimationFrame(tick);
  });

  /* ---------- 控件 ---------- */
  $('gaNext').addEventListener('click', nextGen);
  $('gaReset').addEventListener('click', reset);

  $('gaPop').addEventListener('input', (e) => {
    $('gaPopO').textContent = e.target.value;
    ga.cfg.pop = +e.target.value;
    reset();
  });
  $('gaMut').addEventListener('input', (e) => {
    $('gaMutO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.mutRate = +e.target.value;
  });
  $('gaCr').addEventListener('input', (e) => {
    $('gaCrO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.crossRate = +e.target.value;
  });

  // 模式：① 一代一代看 ② 连跑多代
  let autoTimer = null;
  function setGaMode(mode) {
    $('gaTabStep').classList.toggle('on', mode === 'step');
    $('gaTabAuto').classList.toggle('on', mode === 'auto');
    $('gaTabStep').setAttribute('aria-selected', mode === 'step');
    $('gaTabAuto').setAttribute('aria-selected', mode === 'auto');
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (mode === 'auto') {
      autoTimer = setInterval(() => {
        if (busy) return;
        if (snapshots.length >= 80) {
          clearInterval(autoTimer); autoTimer = null; setGaMode('step');
          what = `<span class="big">跑了 80 代</span>还没全对——试试把「变异率」调大一点，或者换一批初始基因。`;
          refresh(); return;
        }
        const r2 = gaNextGen(pop, ga, ga.rnd);
        pop = r2.next; gen++;
        snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean });
        // 满分了：停下来宣布胜利
        if (r2.stats.best >= G) {
          what = `<span class="big">第 ${gen} 代：全对！</span>16 位全部和答案对上 —— <b>${G} / ${G}</b>。` +
            `<br><span class="mini">一共用了 ${gen} 代。点「重新开始」换一批基因再跑一遍。</span>`;
          drawBoard(pop, null); renderGens(); refresh();
          setGaMode('step');
          return;
        }
        what = `<span class="big">第 ${gen} 代（连跑中）</span>最好适应度 <b>${r2.stats.best}</b> / ${G}，平均 <b>${r2.stats.mean.toFixed(1)}</b>`;
        drawBoard(pop, null); renderGens(); refresh();
      }, 300);
    }
  }
  $('gaTabStep').addEventListener('click', () => setGaMode('step'));
  $('gaTabAuto').addEventListener('click', () => setGaMode('auto'));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' && !e.target.closest('input,textarea')) nextGen();
  });
  window.addEventListener('resize', () => { drawBoard(pop, null); drawChart(); });

  reset();
  return {};
})();
