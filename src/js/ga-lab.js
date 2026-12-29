import { rng, makeGa, gaNextGen } from './sims.js';
import { $, COL, FONT, FX } from './rl-core.js';

/* ================================================================= 07 GA ==
   遗传算法：一群 01 串，每代「评价 → 选择 → 交叉 → 变异 → 下一代」。

   每一拍都是一个独立动效（rAF 驱动，逐步推进），不是一句话换一行：
     ① 评价函数：答案行逐位扫描，对上的位逐个点亮、适应度数字逐位累加
     ② 选择    ：高分个体被“提起”、标出「父母」
     ③ 交叉    ：父母之间画交叉线 → 孩子行逐位拼接（左半父母A / 右半父母B）
     ④ 变异    ：孩子的某一位翻转（闪烁 + 数字变化）
     ⑤ 下一代  ：新种群替换（逐行擦入）
   ========================================================================= */

const GA = (() => {
  const board = $('gaBoard');
  const ctx = board.getContext('2d');
  const chart = $('gaChart');
  const cctx = chart.getContext('2d');
  const ga = makeGa();
  let pop = ga.randomPopulation();
  let gen = 0;
  let snapshots = [];
  let viewNo = null;
  let what = '';
  let busy = false;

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

  function bitMatches(v) {
    const out = [];
    for (let i = 0; i < G; i++) out.push(((v >> i) & 1) === ((TARGET >> i) & 1));
    return out;
  }

  /* ---------- 动画基础设施：每拍 rAF 推进 ---------- */
  let beatRaf = 0;
  let beatToken = 0;
  function stopBeat() {
    if (beatRaf) { cancelAnimationFrame(beatRaf); beatRaf = 0; }
    beatToken++;
  }
  function runBeat(ms, drawFn) {
    stopBeat();
    const token = beatToken;
    return new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        if (token !== beatToken) return;
        const t = Math.min(1, (performance.now() - t0) / ms);
        drawFn(t);
        if (t < 1) beatRaf = requestAnimationFrame(tick);
        else { beatRaf = 0; resolve(); }
      };
      beatRaf = requestAnimationFrame(tick);
    });
  }
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOut = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

  /* ---------- 画布布局常量（各拍共用） ---------- */
  function layout(w, h, reserveBottom) {
    const padX = 14;
    const topPad = 46;
    const bottomPad = 10;
    const reserve = reserveBottom ? 62 : 0;
    const n = pop.length;
    const rowH = (h - topPad - bottomPad - reserve) / n;
    const geneW = Math.min(13, (w - padX * 2 - 70 - 34) / G);
    const cellsX = padX + 70;
    return { padX, topPad, bottomPad, reserve, n, rowH, geneW, cellsX, h, w };
  }

  // 画「答案行 + 说明」
  function drawAnswerRow(L, t) {
    const { padX, cellsX, geneW, w } = L;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('答案', padX, 12);
    for (let g = 0; g < G; g++) {
      const bit = (TARGET >> g) & 1;
      // 评价函数拍：答案位逐个亮起
      const lit = t == null ? 1 : Math.max(0, Math.min(1, t * G - g));
      ctx.fillStyle = bit ? `rgba(53,208,127,${0.35 + 0.5 * lit})` : `rgba(100,109,125,${0.25 + 0.3 * lit})`;
      ctx.fillRect(cellsX + g * geneW, 6, geneW - 2, 10);
    }
  }

  /*
    通用画布绘制。
    opts:
      hi:      高分高亮行（选择拍）
      parents: 被选中为父母的行（父母标记）
      focusPair:{p1,p2} 交叉/变异拍里强调的两行
      hoverRow: 当前拍聚焦的行（评价函数拍逐行扫）
      reveal:  0..1 每位的点亮程度（评价函数拍逐位）
      crossover: 交叉点列（评价函数/交叉拍）
      mutate:   变异列
      child:    {p1,p2} 父母原始位串
      childBits:孩子位串（数组）
      childReveal: 0..1 孩子拼接进度（交叉拍）
      mutateReveal: 0..1 变异翻转到哪了
      nextReveal: 0..1 下一代逐行替换进度
      pulseCell: {row,g} 闪烁的格子
      note: 底部注释
  */
  function drawBoard(p, opts) {
    const o = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const hasChild = o.child != null && o.childBits != null;
    const L = layout(w, h, hasChild);
    const { padX, topPad, bottomPad, rowH, geneW, cellsX, n } = L;
    const cellY = (i) => topPad + i * rowH;

    drawAnswerRow(L, o.answerReveal);
    // 说明文字（右上）
    ctx.fillStyle = COL.text3; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText('← 每一行都和答案逐位比：对上的位 = 适应度', w - padX, 30);

    // 主表
    for (let i = 0; i < n; i++) {
      const y = cellY(i);
      const isParent = o.parents && o.parents.includes(i);
      const isFocus = o.focusPair && (i === o.focusPair.p1 || i === o.focusPair.p2);
      const isHi = o.hi && o.hi.includes(i);
      const isHover = o.hoverRow === i;

      // 行高亮
      if (isParent || isFocus) {
        ctx.fillStyle = isFocus ? 'rgba(255,90,60,.16)' : 'rgba(255,90,60,.10)';
        // 选择拍：父母行向左伸出一点，像被“提起”
        const slide = o.parentLift ? -6 * easeOut(o.parentLift) : 0;
        ctx.fillRect(slide, y, w, rowH);
      }
      if (isHi) { ctx.fillStyle = 'rgba(53,208,127,.10)'; ctx.fillRect(0, y, w, rowH); }
      if (isHover) { ctx.fillStyle = 'rgba(255,255,255,.045)'; ctx.fillRect(0, y, w, rowH); }

      const bits = ga.bitsOf(p[i]);
      const f = ga.fitness(p[i]);
      const m = bitMatches(p[i]);
      for (let g = 0; g < G; g++) {
        const x = cellsX + g * geneW;
        // 评价函数拍：逐位点亮（reveal 控制每一位是否已亮）
        const lit = o.reveal == null ? 1 : Math.max(0, Math.min(1, o.reveal * G - g));
        const base = bits[g] ? (m[g] ? 'rgba(255,131,104,.95)' : 'rgba(255,90,60,.9)')
          : (m[g] ? 'rgba(100,109,125,.55)' : 'rgba(120,60,50,.9)');
        ctx.globalAlpha = 0.45 + 0.55 * lit;
        ctx.fillStyle = base;
        ctx.fillRect(x, y + rowH * 0.20, geneW - 2, rowH * 0.60);
        // 对上位的绿色小点（评价函数拍：显示“对上了”）
        if (m[g] && lit > 0.6) {
          ctx.globalAlpha = (lit - 0.6) / 0.4 * 0.9;
          ctx.fillStyle = 'rgba(53,208,127,.95)';
          ctx.fillRect(x + geneW * 0.25, y + rowH * 0.72, geneW - 2 - geneW * 0.5, 2);
        }
        ctx.globalAlpha = 1;
      }
      // 左边适应度数字（评价函数拍：逐位累加）
      const shownFit = o.fitReveal == null ? f
        : Math.round(Math.min(1, o.fitReveal) * f);
      ctx.fillStyle = shownFit >= G ? COL.ok : COL.acc2;
      ctx.font = '600 11px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(shownFit), padX + 26, y + rowH / 2);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left';
      ctx.fillText(String(i), padX + 2, y + rowH / 2);
      if (isParent && !isFocus) {
        ctx.fillStyle = 'rgba(255,176,46,.95)';
        ctx.font = '9px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'left';
        ctx.fillText('父母', padX + 42, y + rowH / 2);
      }
    }

    // 闪烁格子（变异拍）
    if (o.pulseCell) {
      const { row, g, a } = o.pulseCell;
      const x = cellsX + g * geneW;
      const y = cellY(row);
      ctx.fillStyle = `rgba(255,176,46,${a})`;
      ctx.fillRect(x - 2, y + rowH * 0.14, geneW + 2, rowH * 0.72);
      ctx.strokeStyle = `rgba(255,176,46,${Math.min(1, a * 1.6)})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 2, y + rowH * 0.14, geneW + 2, rowH * 0.72);
    }

    // 交叉预览区（底部）：父亲/母亲/孩子
    if (hasChild) {
      const base = h - 56;
      ctx.fillStyle = 'rgba(18,21,26,.96)';
      ctx.fillRect(0, base - 4, w, 60);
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
      drawRow('父亲', ga.bitsOf(o.child.p1), 'rgba(90,162,255,.85)', base);
      drawRow('母亲', ga.bitsOf(o.child.p2), 'rgba(255,131,104,.85)', base + 16);

      // 孩子：交叉拍逐位拼接；变异拍再翻一位
      const cb = o.childBits;
      const reveal = o.childReveal == null ? 1 : o.childReveal;
      const shown = Math.ceil(reveal * G);
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText('孩子', padX, base + 32 + 8);
      for (let g = 0; g < G; g++) {
        if (g >= shown) continue;
        const bit = cb[g];
        ctx.fillStyle = bit ? 'rgba(53,208,127,.9)' : 'rgba(100,109,125,.35)';
        ctx.fillRect(cellsX + g * geneW, base + 32 + 2, geneW - 2, 12);
      }

      // 交叉线（只画在预览区内）
      if (o.crossover != null) {
        const x = cellsX + o.crossover * geneW - 1;
        ctx.strokeStyle = COL.warn; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
        ctx.beginPath(); ctx.moveTo(x, base - 4); ctx.lineTo(x, base + 56); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = COL.warn; ctx.font = '10px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText('交叉点', Math.min(x + 4, w - 44), base - 2);
      }
      // 变异位高亮
      if (o.mutate != null) {
        const x = cellsX + o.mutate * geneW;
        ctx.fillStyle = 'rgba(255,176,46,.25)';
        ctx.fillRect(x, base + 34, geneW - 2, 16);
      }
    } else if (o.crossover != null) {
      // 没孩子时（公式联动），交叉线画全表
      const x = cellsX + o.crossover * geneW - 1;
      ctx.strokeStyle = COL.warn; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
      ctx.beginPath(); ctx.moveTo(x, topPad - 4); ctx.lineTo(x, h - bottomPad); ctx.stroke();
      ctx.setLineDash([]);
    }

    // 下一代替换：整张表逐行淡入
    if (o.nextReveal != null && o.nextReveal < 1) {
      ctx.fillStyle = `rgba(10,11,14,${0.75 * (1 - o.nextReveal)})`;
      ctx.fillRect(0, topPad, w, h - topPad - bottomPad);
    }

    if (o.note) {
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText(o.note, padX, h - 2);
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
    cctx.strokeStyle = 'rgba(53,208,127,.35)'; cctx.setLineDash([4, 3]); cctx.lineWidth = 1;
    cctx.beginPath(); cctx.moveTo(pad, yv(G)); cctx.lineTo(w - pad, yv(G)); cctx.stroke();
    cctx.setLineDash([]);
    cctx.strokeStyle = 'rgba(90,162,255,.7)'; cctx.lineWidth = 1.4; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.mean)));
    cctx.stroke();
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 2; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.best)));
    cctx.stroke();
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

  /* ---------- 五拍动效：评价函数 → 选择 → 交叉 → 变异 → 下一代 ---------- */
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
    const r2 = gaNextGen(before, ga, ga.rnd);
    const pair = r2.trace.pairs[0] || null;

    /* ── 拍 ①：评价函数 ──
       逐位扫描 + 逐行算分。让观众看到「适应度 = 对上几位」是数出来的 */
    what = `<span class="big">第 ${gen + 1} 代</span><b>① 评价函数</b>：拿每个候选和「答案」逐位比——对上的位点亮，<b>适应度 = 对上的位数</b>（满分 ${G}）。`;
    refresh();
    await runBeat(900, (t) => {
      const et = easeInOut(t);
      drawBoard(before, { answerReveal: et, reveal: et, fitReveal: et });
    });
    // 逐行扫描：每行依次亮起 —— 用 hoverRow 传给画布，由它负责高亮
    await runBeat(1100, (t) => {
      const cur = Math.min(before.length - 1, Math.floor(easeOut(t) * before.length));
      drawBoard(before, { hoverRow: cur });
    });

    /* ── 拍 ②：选择 ──
       高分个体「被提起」→ 标出父母 */
    const eliteIdx = rank.slice(0, Math.min(2, rank.length)).map((r) => r.i);
    const parentIdx = pair ? [eliteIdx[0], pair.i1, pair.i2].filter((v, i, a) => a.indexOf(v) === i) : eliteIdx;
    what = `<b>② 选择</b>：适应度高的更容易被选中当父母——<b>最高的 ${st0.best} 分</b>，它们被「提起」了（绿色 / 父母标签）。`;
    refresh();
    await runBeat(700, (t) => {
      drawBoard(before, { hi: eliteIdx, parents: parentIdx, parentLift: easeOut(t) });
    });
    await runBeat(500, (t) => {
      drawBoard(before, { hi: eliteIdx, parents: parentIdx, parentLift: 1 });
    });

    /* ── 拍 ③：交叉 ──
       画交叉线 → 孩子逐位拼接 */
    if (pair) {
      what = `<b>③ 交叉</b>：父母 #${pair.i1} 和 #${pair.i2} 在<b>第 ${pair.cut} 位切开</b>——孩子的<b>左半来自父亲</b>、<b>右半来自母亲</b>（看下面「父亲 / 母亲 / 孩子」三行）。`;
      refresh();
      await runBeat(1400, (t) => {
        const et = easeInOut(t);
        drawBoard(before, {
          parents: eliteIdx.concat([pair.i1, pair.i2]), crossover: pair.cut,
          focusPair: { p1: pair.i1, p2: pair.i2 },
          child: { p1: pair.p1, p2: pair.p2 },
          childBits: ga.bitsOf(pair.c1),
          childReveal: et,
        });
      });
      // ── 拍 ④：变异 ──（有变异才演）
      const flip = pair.f1 >= 0 ? pair.f1 : (pair.f2 >= 0 ? pair.f2 : -1);
      if (flip >= 0) {
        what = `<b>④ 变异</b>：孩子的<b>第 ${flip + 1} 位翻了一下</b>（闪烁那格）——这就是让基因库不至于「卡死」的那一下。`;
        refresh();
        await runBeat(900, (t) => {
          // 翻转动画：前半段标黄，后半段翻成最终值
          const showFlip = t > 0.5;
          const childBits = showFlip ? ga.bitsOf(pair.m1) : ga.bitsOf(pair.c1);
          const pulse = 0.15 + 0.55 * Math.abs(Math.sin(t * Math.PI * 2));
          drawBoard(before, {
            parents: eliteIdx.concat([pair.i1, pair.i2]), crossover: pair.cut,
            focusPair: { p1: pair.i1, p2: pair.i2 },
            child: { p1: pair.p1, p2: pair.p2 },
            childBits, childReveal: 1,
            mutate: flip,
            pulseCell: { row: 0, g: flip, a: pulse * 0.6 },
          });
        });
      }
    }

    /* ── 拍 ⑤：下一代 ──*/
    pop = r2.next; gen++;
    snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean });
    what = r2.stats.best >= G
      ? `<b>⑤ 下一代：全对！</b><span class="mini">${G} 位全对上了（${G} / ${G}）。一只「完美个体」出现了。</span>`
      : `<b>⑤ 下一代</b>：新种群替换旧的（逐行擦入）。<br>` +
        `<span class="mini">最好 ${st0.best} → <b>${r2.stats.best}</b>，平均 ${st0.mean.toFixed(1)} → <b>${r2.stats.mean.toFixed(1)}</b>。</span>`;
    refresh();
    await runBeat(700, (t) => {
      drawBoard(pop, { nextReveal: easeOut(t) });
    });
    drawBoard(pop, null);
    renderGens(); refresh();
    busy = false;
  }

  function reset() {
    stopBeat();
    pop = ga.randomPopulation();
    gen = 0; snapshots = [{ pop: pop.slice(), best: stats(pop).best, mean: stats(pop).mean }];
    viewNo = null; busy = false;
    what = '<span class="big">初始种群</span>12 条随机的 01 串。<b>顶部绿色那行是答案</b>（它自己不知道答案，我们只拿它来算分）。<br>' +
      '<span class="mini">每一行都和答案逐位比：<b style="color:#ff8368">亮红</b>=1 且对上 · <b style="color:#ff5a3c">暗红</b>=1 没对上 · <b style="color:#9aa4b4">灰</b>=0 且对上 · <b style="color:#7a4a40">棕</b>=0 没对上。左边数字=对上几位（适应度）。</span><br>' +
      '点「下一代」看 <b>① 评价函数 → ② 选择 → ③ 交叉 → ④ 变异 → ⑤ 下一代</b> 五拍，每一拍都有动画。';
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
      const opts = pulse.kind === 'fit'
        ? { hi: snapshots.length ? [0, 1] : null }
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
        if (r2.stats.best >= G) {
          what = `<span class="big">第 ${gen} 代：全对！</span>${G} 位全部和答案对上 —— <b>${G} / ${G}</b>。<br><span class="mini">一共用了 ${gen} 代。点「重新开始」换一批基因再跑一遍。</span>`;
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
