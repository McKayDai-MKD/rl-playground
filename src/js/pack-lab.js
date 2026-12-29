import { makeGaPack, gaPackNext, gaPackNextMemetic } from './sims.js';
import { $, COL, FONT, FX } from './rl-core.js';

/* ================================================================= 09 GA·车厢配板 ==
   真实业务场景：一车 8 个托盘位（或 7 个），8 张托盘各就各位。
   约束：重不压轻（层 0 放重货）、后送先装（先卸的只能靠车门）；软约束：左右不偏载。
   基因 = 一个排列：第 i 个位子放第几号托盘。
   适应度 = 100 − 偏载 − 违规惩罚；满分 ≈ 100。
   画布：车厢俯视图（车头在左、车门在右），每个位子画一个托盘块。
   ========================================================================= */

const PACK = (() => {
  const board = $('packBoard');
  const ctx = board.getContext('2d');
  const chart = $('packChart');
  const cctx = chart.getContext('2d');
  let ga = makeGaPack();
  let pop = [];
  let gen = 0;
  let snapshots = [];
  let viewNo = null;
  let what = '';
  let busy = false;
  let autoTimer = null;
  let pulse = null;
  let epoch = 0;             // 每次 reset/切档位 +1；旧动画看到过期就停手
  let localSearch = false;   // 局部搜索精修（Memoetic 开关）

  // 位板数（7 或 8）由分段按钮控制
  const segN = $('packN');
  let nSlots = 8;
  // 两个位板数各自最合适的变异率（实测：8 位用 0.12 有上升过程；7 位用 0.2 才过得了 91 分）
  const BEST_MUT = { 8: 0.12, 7: 0.20 };

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function evalOf(perm) { return ga.evaluate(perm); }
  function bestOf(p) {
    let bi = 0, bf = -1;
    for (let i = 0; i < p.length; i++) { const e = evalOf(p[i]); if (e.fit > bf) { bf = e.fit; bi = i; } }
    return { i: bi, ev: evalOf(p[bi]) };
  }
  function meanOf(p) {
    let s = 0;
    for (const v of p) s += evalOf(v).fit;
    return s / p.length;
  }

  /* ---------- 画布：车厢俯视图 ---------- */
  // 颜色：按卸货点分（1=红最先卸，4=灰最后卸）
  const STOP_COLOR = { 1: '#ff5a3c', 2: '#ffb02e', 3: '#5aa2ff', 4: '#8b93a1' };

  function slotGeom(w, h) {
    const padX = 16, padTop = 40, padBottom = 46;
    const topH = 34;                    // 车头/车尾标注区
    const boxX = padX + 4, boxY = padTop + topH;
    const boxW = w - padX * 2 - 8, boxH = h - padTop - topH - padBottom;
    const n = ga.nSlots;
    // 每个位子的中心 (x,y)
    const centers = ga.slots.map((s) => {
      const cx = boxX + 10 + s.x * (boxW - 20);
      const cy = s.side === 'L' ? boxY + boxH * 0.30 : boxY + boxH * 0.70;
      return { cx, cy, side: s.side, zone: s.zone };
    });
    return { boxX, boxY, boxW, boxH, centers, n };
  }

  function drawBoard(p, opts) {
    const o = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const g = slotGeom(w, h);
    const ev = o.ev || evalOf(p);

    // 车厢外框
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(g.boxX, g.boxY, g.boxW, g.boxH, 10); ctx.stroke();

    // 车头（左）车门（右）标注
    ctx.fillStyle = COL.text3; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('车头', g.boxX + 2, g.boxY - 10);
    ctx.fillText('← 纵深 →', g.boxX + g.boxW / 2 - 26, g.boxY - 10);
    ctx.textAlign = 'right';
    ctx.fillText('车门', g.boxX + g.boxW - 2, g.boxY - 10);

    // 左右两侧标注（左列 / 右列）
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('左', g.boxX + 6, g.boxY + g.boxH * 0.30);
    ctx.fillText('右', g.boxX + 6, g.boxY + g.boxH * 0.70);

    // 每个位子 + 托盘（块大一点，4 列布局：8 位板时左右各 4 列）
    const sbw = 58, sbh = 46;
    for (let s = 0; s < g.n; s++) {
      const c = g.centers[s];
      const pi = p[s];
      const pa = ga.pallets[pi];
      const bad = ev.bad[s];
      const wrong = bad && (bad.heavyUp || bad.order);
      const hot = o.hotSlots && o.hotSlots.includes(s);
      const pop = o.pop != null ? 0.55 + 0.45 * o.pop : 1;

      // 位子底框
      ctx.fillStyle = 'rgba(255,255,255,.03)';
      ctx.strokeStyle = wrong ? COL.acc : (hot ? COL.acc2 : COL.line);
      ctx.lineWidth = hot ? 2 : 1;
      const bx = c.cx - sbw / 2, by = c.cy - sbh / 2;
      ctx.beginPath(); ctx.roundRect(bx, by, sbw, sbh, 6);
      ctx.fill(); ctx.stroke();

      // 托盘块（按重量上色：越重越亮）
      const t = Math.min(1, pa.kg / 800);
      ctx.fillStyle = `rgba(255,90,60,${0.10 + 0.30 * t * pop})`;
      ctx.beginPath(); ctx.roundRect(bx + 3, by + 3, sbw - 6, sbh - 6, 4); ctx.fill();
      ctx.strokeStyle = STOP_COLOR[pa.stop]; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(bx + 3, by + 3, sbw - 6, sbh - 6, 4); ctx.stroke();

      // 托盘号 + 重量（右上角小徽标是卸货点）
      ctx.fillStyle = COL.text; ctx.font = 'bold 13px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(pi + 1), c.cx - 4, c.cy - 7);
      ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillStyle = COL.text2;
      ctx.fillText(pa.kg + 'kg', c.cx, c.cy + 8);
      // 右上角徽标：卸货点（数字）
      ctx.fillStyle = STOP_COLOR[pa.stop];
      ctx.font = 'bold 9px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'top';
      ctx.fillText('卸' + pa.stop, bx + sbw - 5, by + 4);

      // 违规标记
      if (wrong) {
        ctx.fillStyle = COL.acc; ctx.font = 'bold 11px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'right'; ctx.textBaseline = 'top';
        ctx.fillText(bad.heavyUp ? '压' : '序', bx + sbw - 2, by + 1);
      }

      // 交叉高亮：这一拍刚换过托盘的位子，用橙色粗框闪一下
      if (o.crossSlots && o.crossSlots.includes(s)) {
        ctx.strokeStyle = COL.warn; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.roundRect(bx - 2, by - 2, sbw + 4, sbh + 4, 8); ctx.stroke();
      }
    }

    // 偏载条（底部）：左/右总重
    const barY = h - 30, barX = g.boxX, barW = g.boxW;
    const maxSide = 2000;
    const lw = Math.min(1, ev.left / maxSide) * barW * 0.46;
    const rw = Math.min(1, ev.right / maxSide) * barW * 0.46;
    ctx.fillStyle = COL.blue; ctx.fillRect(barX, barY, lw, 8);
    ctx.fillStyle = COL.warn; ctx.fillRect(barX + barW - rw, barY, rw, 8);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('左 ' + ev.left + 'kg', barX, barY + 22);
    ctx.textAlign = 'right';
    ctx.fillText('右 ' + ev.right + 'kg', barX + barW, barY + 22);
    ctx.textAlign = 'center';
    const diff = ev.load.diff;
    ctx.fillStyle = diff > 300 ? COL.acc : COL.text3;
    ctx.fillText('偏载 ' + diff + 'kg', barX + barW / 2, barY + 22);

    // 底部读数：把扣分拆开，让人能自己验算（100 − 偏载扣 − 违规扣 = 适应度）
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const sideCut = ev.sidePen * 10, badCut = ev.penalty * 10 - sideCut;
    ctx.fillText(`适应度 ${ev.fit.toFixed(1)} = 100 − 偏载${sideCut.toFixed(1)} − 违规${badCut.toFixed(1)}`, g.boxX, 18);
    // 第二行：违规数
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText(`   序错 ${ev.orderBad} 处、重错 ${ev.heavyUp} 处（各扣 8）`, g.boxX, 31);
    if (o.note) {
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(o.note, w - g.boxX, 18);
    }

    // 种群缩略图：12 个方案排成 12 格小方块，高亮正在看的那条（让人知道「不是只有 1 个方案」）
    // 没显式传 popFit 时，就用当前 pop 现算（回看/连跑/动画都能自动带上）
    if (!o.popFit && pop.length) {
      o.popFit = pop.map((v) => evalOf(v).fit);
      if (o.viewIdx == null) {
        // 正在看哪条：找和当前画布 p 相同的那条；找不到就找最好的
        const key = p.join(',');
        const at = pop.findIndex((v) => v.join(',') === key);
        o.viewIdx = at >= 0 ? at : bestOf(pop).i;
      }
    }
    if (o.popFit) {
      const cols = 6, cw = 12, ch = 7, gap = 3;
      const gx = w - g.boxX - cols * cw - (cols - 1) * gap;
      const gy = 30;
      ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = COL.text3;
      ctx.fillText('12 个方案 ▸', gx - 58, gy);
      for (let i = 0; i < o.popFit.length; i++) {
        const col = i % cols, row = Math.floor(i / cols);
        const x = gx + col * (cw + gap), y = gy + row * (ch + gap);
        const f = Math.max(0, Math.min(100, o.popFit[i])) / 100;
        ctx.fillStyle = `rgba(255,90,60,${0.15 + 0.65 * f})`;
        ctx.fillRect(x, y, cw, ch);
        if (i === o.viewIdx) {
          ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.4;
          ctx.strokeRect(x - 0.5, y - 0.5, cw + 1, ch + 1);
        }
      }
    }
  }

  /* ---------- 曲线 ---------- */
  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (snapshots.length < 2) {
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center'; cctx.textBaseline = 'middle';
      cctx.fillText('多推几代，这里画出适应度曲线', w / 2, h / 2);
      return;
    }
    const pad = 18, n = snapshots.length;
    const max = 100;
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const yv = (v) => h - pad - (Math.max(0, Math.min(max, v)) / max) * (h - pad * 2);
    cctx.strokeStyle = 'rgba(90,162,255,.7)'; cctx.lineWidth = 1.4; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.mean)));
    cctx.stroke();
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 2; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.best)));
    cctx.stroke();
    const last = snapshots[snapshots.length - 1];
    cctx.fillStyle = COL.acc2; cctx.beginPath(); cctx.arc(x(n - 1), yv(last.best), 3, 0, Math.PI * 2); cctx.fill();
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left'; cctx.textBaseline = 'alphabetic';
    cctx.fillText('—最好  —平均', pad, 14);
    cctx.textAlign = 'right'; cctx.fillText('第 ' + (n - 1) + ' 代', w - pad, 14);
  }

  function refresh() {
    const b = bestOf(pop);
    $('packGen').textContent = String(gen);
    $('packBest').textContent = b.ev.fit.toFixed(1);
    $('packMean').textContent = meanOf(pop).toFixed(1);
    $('packWhat').innerHTML = what;
    drawChart();
  }

  function renderGens() {
    const box = $('packGens');
    if (!box) return;
    box.innerHTML = snapshots.map((s2, i) => {
      const on = viewNo === i ? ' on' : '';
      return `<button type="button" class="st${on}" data-gen="${i}">${i}</button>`;
    }).join('');
    box.querySelectorAll('button[data-gen]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.gen;
        viewNo = i;
        const snap = snapshots[i];
        pop = snap.pop.slice(); gen = i;
        what = `<span class="big">第 ${i} 代（回看）</span>最好适应度 <b>${snap.best.toFixed(1)}</b>，平均 <b>${snap.mean.toFixed(1)}</b>。` +
          `<br><span class="mini">点「下一代」回到最新一代继续演化。</span>`;
        drawBoard(snap.bestPerm || pop[0], { ev: snap.ev });
        renderGens(); refresh();
      });
    });
  }

  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  function raf(ms, drawFn) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        const t = Math.min(1, (performance.now() - t0) / ms);
        drawFn(t);
        if (t < 1) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  /* ---------- 下一代：四拍动画 ---------- */
  async function nextGen() {
    if (busy) return;
    busy = true;
    const g = ga;                 // 绑住这一拍用的 ga，中途切档位也不会用错
    const myEpoch = epoch;
    if (viewNo != null) {
      const last = snapshots[snapshots.length - 1];
      pop = last.pop.slice(); gen = snapshots.length - 1; viewNo = null;
    }
    const before = pop.map((c) => c.slice());
    if (before.length === 0 || before[0].length !== g.nSlots) { busy = false; return; }
    const b0 = bestOf(before);
    const r2 = localSearch ? gaPackNextMemetic(before, g) : gaPackNext(before, g);
    const bi = r2.stats.bestIdx;
    const evNew = r2.evals[bi];
    const newBest = r2.next[bi];

    // ① 评价
    what = `<span class="big">第 ${gen + 1} 代</span><b>① 评价</b>：每个方案各自摆一遍车厢，逐位算「压错 / 序错 / 偏载」。` +
      `<br><span class="mini">当前最好：适应度 ${b0.ev.fit.toFixed(1)}（序错 ${b0.ev.orderBad}、重错 ${b0.ev.heavyUp}、偏载 ${b0.ev.load.diff}kg）</span>`;
    refresh();
    await raf(900, (t) => drawBoard(before[b0.i], { ev: b0.ev, pop: easeOut(t) }));
    if (myEpoch !== epoch) { busy = false; return; }

    // ② 选择：把最好的两条提出来
    what = `<b>② 选择</b>：适应度最高的两条当父母（锦标赛：随机挑两条，留更好的）。`;
    refresh();
    await raf(700, (t) => drawBoard(before[b0.i], { ev: b0.ev, pop: 1 - 0.5 * easeOut(t) }));
    if (myEpoch !== epoch) { busy = false; return; }

    // ③ 交叉：交换几个位子上的托盘（同时指出「哪两位换了」）
    const scored = before.map((v, i) => ({ v, f: g.evaluate(v).fit })).sort((a, b) => b.f - a.f);
    const p1 = scored[0].v, p2 = scored[1].v;
    const crossPos = [];
    for (let s = 0; s < g.n; s++) if (p1[s] !== p2[s]) crossPos.push(s);
    const child = p1.slice();
    let swappedPair = [];
    if (crossPos.length) {
      const s = crossPos[Math.floor(Math.random() * crossPos.length)];
      const want = p2[s]; const at = child.indexOf(want);
      if (at !== s) { child[s] = want; child[at] = p1[s]; swappedPair = [s, at].sort((a, b) => a - b); }
    }
    what = `<b>③ 交叉</b>：` + (swappedPair.length
      ? `把 <b>位${swappedPair[0] + 1}</b> 和 <b>位${swappedPair[1] + 1}</b> 上的托盘互换——橙色框就是换了的两格（孩子还是 8 个托盘各一次，不会重复不会少）。`
      : '父母本来就不一样多了，这次没有可换的位子。');
    refresh();
    await raf(800, (t) => drawBoard(child, { ev: g.evaluate(child), pop: 1, crossSlots: swappedPair }));
    if (myEpoch !== epoch) { busy = false; return; }

    // ④ 变异：随机对调
    const mutChild = child.slice();
    let mutPair = [];
    if (Math.random() < 0.9) {
      const i = Math.floor(Math.random() * g.n), j = Math.floor(Math.random() * g.n);
      const tmp = mutChild[i]; mutChild[i] = mutChild[j]; mutChild[j] = tmp;
      mutPair = [i, j].sort((a, b) => a - b);
    }
    what = `<b>④ 变异</b>：` + (mutPair.length ? `随机对调 <b>位${mutPair[0] + 1}</b> 和 <b>位${mutPair[1] + 1}</b> 上的托盘` : '这次没有变异') +
      '——防止卡在同一个答案。';
    refresh();
    await raf(600, (t) => drawBoard(mutChild, { ev: g.evaluate(mutChild), pop: 1, crossSlots: mutPair }));
    if (myEpoch !== epoch) { busy = false; return; }

    // ⑤ 下一代
    pop = r2.next; gen++;
    snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean, ev: evNew, bestPerm: newBest });
    const improved = r2.stats.best > b0.ev.fit + 1e-9;
    what = improved
      ? `<b>⑤ 下一代</b>：新种群。适应度从 <b>${b0.ev.fit.toFixed(1)}</b> → <b>${r2.stats.best.toFixed(1)}</b> 变好了！`
      : `<b>⑤ 下一代</b>：新种群。适应度 <b>${r2.stats.best.toFixed(1)}</b>（上一代 ${b0.ev.fit.toFixed(1)}）。`;
    refresh();
    await raf(700, (t) => drawBoard(newBest, { ev: evNew, pop: 0.4 + 0.6 * easeOut(t) }));
    if (myEpoch !== epoch) { busy = false; return; }
    drawBoard(newBest, { ev: evNew });
    renderGens();
    busy = false;
  }

  function reset() {
    epoch++;
    ga = makeGaPack({ nSlots, mutRate: BEST_MUT[nSlots] });
    if ($('packMut')) { $('packMut').value = String(BEST_MUT[nSlots]); }
    if ($('packMutO')) { $('packMutO').textContent = BEST_MUT[nSlots].toFixed(2); }
    pop = Array.from({ length: 12 }, () => ga.randomChromosome());
    gen = 0;
    const b = bestOf(pop);
    snapshots = [{ pop: pop.slice(), best: b.ev.fit, mean: meanOf(pop), ev: b.ev, bestPerm: pop[b.i] }];
    viewNo = null; busy = false;
    what = '<span class="big">初始配板</span>12 个随意摆的装车方案——托盘是乱放的，重货可能压轻货、先卸的货可能被堵在最里面。<br>' +
      '<span class="mini">每个方块是一个托盘位：<b>数字=托盘号</b>，左下=重量，右上=第几个卸货点。<b>颜色=卸货点</b>（红最先卸 → 灰最后卸）。<br>' +
      '画布底部那行「100 − 偏载 − 违规」就是适应度，能自己算一遍。</span><br>' +
      '点「下一代」看 GA 怎么把托盘摆到既不压货、又不挡门的位置。';
    drawBoard(pop[b.i], { ev: b.ev });
    renderGens();
    refresh();
  }

  /* ---------- 控件 ---------- */
  $('packNext').addEventListener('click', nextGen);
  $('packReset').addEventListener('click', reset);

  $('packAuto').addEventListener('click', () => {
    if (autoTimer) {
      clearInterval(autoTimer); autoTimer = null; $('packAuto').textContent = '连跑多代'; return;
    }
    $('packAuto').textContent = '暂停';
    autoTimer = setInterval(() => {
      if (busy) return;
      const r2 = localSearch ? gaPackNextMemetic(pop, ga) : gaPackNext(pop, ga);
      pop = r2.next; gen++;
      const evBest = r2.evals[r2.stats.bestIdx];
      snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean, ev: evBest, bestPerm: pop[r2.stats.bestIdx] });
      what = `<span class="big">第 ${gen} 代（连跑中）</span>最高适应度 <b>${r2.stats.best.toFixed(1)}</b>，平均 <b>${r2.stats.mean.toFixed(1)}</b>`;
      drawBoard(pop[r2.stats.bestIdx], { ev: evBest });
      renderGens(); refresh();
      if (r2.stats.best >= 99.5) {
        clearInterval(autoTimer); autoTimer = null; $('packAuto').textContent = '连跑多代';
      }
    }, 300);
  });

  $('packMut').addEventListener('input', (e) => {
    $('packMutO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.mutRate = +e.target.value;
  });

  // 局部搜索精修（混合算法）开关
  if ($('packLS')) {
    $('packLS').addEventListener('change', (e) => {
      localSearch = e.target.checked;
      if (localSearch) {
        what = '<b>已打开局部搜索</b>：现在每代挑完孩子，还会「对调两个位子、变好就留下」——这就是 GA + 局部搜索的混合（Memetic）。看它几代就到 100。';
      } else {
        what = '<b>已关闭局部搜索</b>：回到纯遗传算法，只靠交叉 + 变异碰运气。';
      }
      refresh();
    });
  }

  // 位板数切换：7 / 8
  if (segN) {
    segN.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const n = +btn.dataset.n;
        if (n === nSlots) return;
        nSlots = n;
        segN.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.n === n));
        if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('packAuto').textContent = '连跑多代'; }
        reset();
      });
    });
  }

  window.addEventListener('resize', () => { const bb = bestOf(pop); drawBoard(pop[bb.i], { ev: bb.ev }); drawChart(); });

  /* ---------- 公式令牌联动 ---------- */
  document.addEventListener('rl-fx-token', (e) => {
    const role = String(e.detail || '');
    if (!role.startsWith('pack-')) return;
    pulse = { kind: role.slice(5), at: performance.now() };
    const tick = () => {
      if (!pulse) return;
      const t = (performance.now() - pulse.at) / 900;
      const b = bestOf(pop);
      drawBoard(pop[b.i], { ev: b.ev, hotSlots: t < 0.5 ? [0, 1, 2, 3, 4, 5, 6, 7] : [] });
      if (t < 1) requestAnimationFrame(tick);
      else { pulse = null; drawBoard(pop[b.i], { ev: b.ev }); }
    };
    requestAnimationFrame(tick);
  });

  reset();
  return {};
})();
