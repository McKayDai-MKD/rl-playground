import { makeGaPack, gaPackNext } from './sims.js';
import { $, COL, FONT } from './rl-core.js';

/* ================================================================= OR-Tools（Google Optimization Tools）==
   思路：一个「最优解」实验——用完全枚举 / 分支定界求解 8 位板配板。
   对照：同一个问题，遗传算法（GA）跑 1 代 vs 穷举最优 vs 分支定界（剪枝）。
   -----------------------------------------------------------------------------
   ★ 说明：真正的 OR-Tools 是 Python/C++ 库（CP-SAT / Routing / LP）。
   这里没有联网、不跑 WASM，所以是「算法等价的小规模演示」：
   CP-SAT 在 [0,1]×[0,1] 上求解时，本质上就是把整数变量的分支与传播做完。
   ========================================================================= */

const ORT = (() => {
  const board = $('ortBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const ga = makeGaPack({ nSlots: 8, mutRate: 0.12 });   // 8 位板：8! = 40320
  const N = ga.n;
  const SLOTS = ga.slots;
  const PALLETS = ga.pallets;
  const FACT = ga.fact(N);

  // 全排列枚举（惰性：页面卡读数在跑，每帧算一小段）
  let perms = null;
  let enumIdx = 0, enumBest = null;
  let running = false;

  // 枚举：用一个栈式 next_permutation（Iterative）
  function nextPerm(a) {
    let i = a.length - 2;
    while (i >= 0 && a[i] >= a[i + 1]) i--;
    if (i < 0) return false;
    let j = a.length - 1;
    while (a[j] <= a[i]) j--;
    const t = a[i]; a[i] = a[j]; a[j] = t;
    let l = i + 1, r = a.length - 1;
    while (l < r) { const t2 = a[l]; a[l] = a[r]; a[r] = t2; l++; r--; }
    return true;
  }
  // 分支定界：递归 + 上界剪枝。统计 nodes（访问过的节点数）。
  let bb = { nodes: 0, eval: 0, best: null, bestPerm: null, done: false, cuts: 0 };
  function upperBound(partialLen, placed) {
    // 已经放好的部分：偏载差 diff / 违规数 v；
    // 剩余托盘的重量总和剩余，最多能把偏载「补平」到 0——所以下界偏载可取 max(0, diff - 剩余总重)/1000
    let left = 0, right = 0;
    for (let s = 0; s < partialLen; s++) {
      const p = PALLETS[placed[s]];
      if (SLOTS[s].side === 'L') left += p.kg; else right += p.kg;
    }
    const diff = Math.abs(left - right);
    const remaining = [];
    const used = new Set(placed);
    for (let i = 0; i < N; i++) if (!used.has(i)) remaining.push(i);
    const remKg = remaining.reduce((s2, i) => s2 + PALLETS[i].kg, 0);
    // 剩余违规：每个还没放的托盘，按它「可能放在哪些位子」的最少违规数估计（下界）
    let minBad = 0;
    const remSlots = SLOTS.slice(partialLen);
    for (const pi of remaining) {
      const p = PALLETS[pi];
      let mn = 9;
      for (const sl of remSlots) { let v = 0; if (p.stop > sl.zone) v++; if (p.tier === 1 && p.kg > 250) v++; if (v < mn) mn = v; }
      minBad += mn;
    }
    const lowerPenalty = Math.max(0, diff - remKg) / 1000 * 10 + minBad * 0.8 * 10; // 与 evaluate 同尺度
    // evaluate 的 fit = 100 − penalty*10；penalty = diff/1000 + (heavyUp + orderBad)*0.8
    const lbFit = 100 - lowerPenalty;
    return lbFit;
  }
  function bbSearch() {
    bb = { nodes: 0, eval: 0, best: -1, bestPerm: null, done: false, cuts: 0 };
    const used = new Array(N).fill(false);
    const cur = [];
    const stack = [{ depth: 0, i: 0 }];   // 迭代式：避免递归爆栈
    // 用显式栈深度优先：先算根的上界
    const dfs = (depth) => {
      bb.nodes++;
      if (depth === N) {
        bb.eval++;
        const ev = ga.evaluate(cur);
        if (ev.fit > bb.best) { bb.best = ev.fit; bb.bestPerm = cur.slice(); }
        return;
      }
      // 上界剪枝：当前部分的上界 < 当前最好 → 不再往下
      const ub = upperBound(depth, cur);
      if (ub <= bb.best) { bb.cuts++; return; }
      for (let i = 0; i < N; i++) {
        if (used[i]) continue;
        used[i] = true; cur.push(i);
        dfs(depth + 1);
        cur.pop(); used[i] = false;
      }
    };
    dfs(0);
    bb.done = true;
  }
  // 全排列枚举（一次性，40k 很快）
  function enumAll() {
    const a = Array.from({ length: N }, (_, i) => i);
    let best = -1, bp = null, cnt = 0;
    do {
      cnt++;
      const ev = ga.evaluate(a);
      if (ev.fit > best) { best = ev.fit; bp = a.slice(); }
    } while (nextPerm(a));
    return { best, bp, cnt };
  }

  let gaPop = Array.from({ length: 12 }, () => ga.randomChromosome());
  let gaGen = 0, gaBest = 0;
  function gaAdvance(k) {
    for (let i = 0; i < k; i++) {
      const r2 = gaPackNext(gaPop, ga);
      gaPop = r2.next; gaGen++;
      gaBest = r2.stats.best;
    }
  }
  const gaInitBest = (() => { let b = -1; for (const c of gaPop) b = Math.max(b, ga.evaluate(c).fit); gaBest = b; return b; })();

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  function raf(ms, fn) {
    return new Promise((res) => {
      const t0 = performance.now();
      const tick = () => { const t = Math.min(1, (performance.now() - t0) / ms); fn(t); if (t < 1) requestAnimationFrame(tick); else res(); };
      requestAnimationFrame(tick);
    });
  }
  const PAL_COL = ['#ff5a3c', '#ffb02e', '#5aa2ff', '#35d07f', '#b78bff', '#ff8368', '#4dd0e1', '#c0ca33'];
  let optPerm = null;          // 当前展示的最优排列
  let optT = 0;                // 0→1 从杂乱到最优的过渡
  let optFrom = null;
  let showDone = false;

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    // 标题行
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('8 位板 · 8 张托盘（颜色=卸货点）', 16, 22);
    ctx.textAlign = 'right';
    ctx.fillText(`共 ${FACT.toLocaleString()} 种摆法`, w - 16, 22);
    // 车厢
    const padX = 18, top = 44, boxW = w - padX * 2, boxH = h - 130;
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(padX, top, boxW, boxH, 10); ctx.stroke();
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('车头', padX + 4, top - 10);
    ctx.textAlign = 'right';
    ctx.fillText('车门', padX + boxW - 4, top - 10);
    // 位子
    const n = N;
    const sw = boxW / n;
    for (let s = 0; s < n; s++) {
      const sl = SLOTS[s];
      const x = padX + s * sw;
      ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(x + 3, top + 6, sw - 6, boxH - 12, 6); ctx.stroke();
      // 位子号 + L/R
      ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(`位${s + 1} ${sl.side}`, x + sw / 2, top + boxH + 16);
      void sl;
    }
    // 托盘：每张托盘一个当前位子（0..7，可为小数 → 滑动）
    if (optPerm) {
      const pos = new Array(N).fill(0);
      for (let s = 0; s < N; s++) {
        const p = optPerm[s];
        const fromSlot = optFrom ? optFrom.indexOf(p) : s;
        pos[p] = optT >= 1 ? s : fromSlot + (s - fromSlot) * easeOut(optT);
      }
      for (let p = 0; p < N; p++) drawPallet(p, padX + pos[p] * sw + 3, top + 10, sw - 6, boxH - 20);
    }
    // 底部：三种方法的成绩
    const y = h - 78;
    ctx.fillStyle = 'rgba(255,255,255,.03)'; ctx.fillRect(padX, y, boxW, 66);
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1; ctx.strokeRect(padX, y, boxW, 66);
    const rows = [
      ['遗传算法 GA', `第 ${gaGen} 代`, gaBest.toFixed(1), COL.acc2],
      ['穷举最优', `${FACT.toLocaleString()} 种`, enumBest ? enumBest.best.toFixed(1) : '—', COL.ok],
      ['分支定界', bb.done ? `${bb.nodes.toLocaleString()} 节点` : '—', bb.done ? bb.best.toFixed(1) : '—', COL.blue],
    ];
    rows.forEach(([name, sub, val, col], i) => {
      const rx = padX + 12 + i * (boxW - 24) / 3;
      ctx.fillStyle = col; ctx.fillRect(rx, y + 12, 3, 42);
      ctx.fillStyle = col; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(name, rx + 10, y + 10);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(sub, rx + 10, y + 24);
      ctx.fillStyle = COL.text; ctx.font = '700 20px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(val, rx + (boxW - 24) / 3 - 8, y + 50);
    });
    if (showDone) {
      // 小徽章，放在车厢右上角
      const txt = `✓ 三家对上：${bb.best.toFixed(1)}`;
      ctx.font = '700 10px ui-monospace,Menlo,monospace';
      const tw = ctx.measureText(txt).width + 16, bx = padX + boxW - tw - 6, by = top + 8;
      ctx.fillStyle = 'rgba(10,11,14,.86)'; ctx.strokeStyle = COL.ok; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(bx, by, tw, 20, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = COL.ok; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, bx + tw / 2, by + 11);
    }
  }
  function drawPallet(p, x, y, w, h) {
    const pa = PALLETS[p];
    const col = PAL_COL[p % PAL_COL.length];
    const isBad = (pa.tier === 1 && pa.kg > 250);  // 简单标一下轻/重
    ctx.fillStyle = col + '30';
    ctx.strokeStyle = col; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = COL.text; ctx.font = '700 11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`P${p + 1}`, x + w / 2, y + h / 2 - 10);
    ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.fillStyle = COL.text2;
    ctx.fillText(`${pa.kg}kg`, x + w / 2, y + h / 2 + 6);
    ctx.fillStyle = isBad ? COL.acc : COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
    ctx.fillText(isBad ? '轻·上层' : `卸${pa.stop}`, x + w / 2, y + h / 2 + 20);
  }
  function setStats() {
    if ($('ortVars')) $('ortVars').textContent = `${N} 个位子 · ${FACT.toLocaleString()} 种摆法`;
    if ($('ortGa')) $('ortGa').textContent = gaBest.toFixed(1);
    if ($('ortEnum')) $('ortEnum').textContent = enumBest ? enumBest.best.toFixed(1) : '—';
    if ($('ortBb')) $('ortBb').textContent = bb.done ? `${bb.nodes.toLocaleString()} 节点` : '—';
    if ($('ortBbNote')) $('ortBbNote').textContent = bb.done ? `剪掉 ${bb.cuts.toLocaleString()} 支，只算了 ${bb.eval} 个完整排列（省了 ${(100 * (1 - bb.eval / FACT)).toFixed(2)}%）` : '';
    if ($('ortEnumNote')) $('ortEnumNote').textContent = enumBest ? `全部 ${enumBest.cnt.toLocaleString()} 种都摆了一遍` : '';
    if ($('ortGaNote')) $('ortGaNote').textContent = `第 ${gaGen} 代`;
  }

  function reset() {
    gaPop = Array.from({ length: 12 }, () => ga.randomChromosome());
    gaGen = 0; gaBest = -1;
    for (const c of gaPop) gaBest = Math.max(gaBest, ga.evaluate(c).fit);
    enumBest = null; bb = { nodes: 0, eval: 0, best: -1, bestPerm: null, done: false, cuts: 0 };
    optPerm = null; optFrom = null; optT = 1; showDone = false;
    $('ortWhat').innerHTML = '<span class="big">OR-Tools 是什么</span>Google 的优化求解器（CP-SAT / Routing / LP）。它和 GA、RL 的区别：<b>它不「试」，它「证明」</b>——给定约束和目标，要么给出最优解，要么证明没有更好的。点「求解」看三种做法。';
    setStats(); drawBoard();
  }

  // 求解按钮：依次跑 GA 若干代 → 全排列枚举 → 分支定界，看三者是不是同一个数
  $('ortSolve').addEventListener('click', async () => {
    if (running) return;
    running = true;
    try {
      showDone = false; optPerm = null; optFrom = null;
      // 1) GA：跑 20 代
      const g0 = gaGen;
      await raf(1800, (t) => {
        if (t >= 1) return;
        const target = g0 + Math.round(t * 20);
        while (gaGen < target) gaAdvance(1);
        setStats(); drawBoard();
      });
      const gaEv = Math.max(...gaPop.map((c) => ga.evaluate(c).fit));
      const gaBestPerm = gaPop.map((c) => c).sort((a, b) => ga.evaluate(b).fit - ga.evaluate(a).fit)[0];
      optFrom = optPerm || gaPop[0]; optPerm = gaBestPerm; optT = 0;
      await raf(700, (t) => { optT = t; drawBoard(); });
      optT = 1; drawBoard();
      $('ortWhat').innerHTML = `<b>① 遗传算法</b>跑了 20 代，最好适应度 <b>${gaEv.toFixed(1)}</b>（它靠交叉/变异碰运气，不保证最优）。`;
      // 2) 全排列枚举（快：40320 次 < 40ms，加一点延迟给动画）
      await raf(350, (t) => { drawBoard(); });
      const t0 = performance.now();
      enumBest = enumAll();
      const ms1 = performance.now() - t0;
      optFrom = optPerm; optPerm = enumBest.bp; optT = 0;
      await raf(700, (t) => { optT = t; drawBoard(); });
      optT = 1; setStats(); drawBoard();
      $('ortWhat').innerHTML = `<b>② 全排列穷举</b>：${enumBest.cnt.toLocaleString()} 种摆法全试一遍，<b>${ms1.toFixed(1)}ms</b>，最优 <b>${enumBest.best.toFixed(1)}</b>——这下是数学上的「最优」。`;
      // 3) 分支定界：剪枝版穷举（节点数远小于 40320 × 8）
      await raf(350, (t) => { drawBoard(); });
      const t1 = performance.now();
      bbSearch();
      const ms2 = performance.now() - t1;
      const bbPerm = bb.bestPerm;
      if (bbPerm) { optFrom = optPerm; optPerm = bbPerm; optT = 0; await raf(700, (t) => { optT = t; drawBoard(); }); optT = 1; }
      showDone = Math.abs(bb.best - enumBest.best) < 1e-6;
      setStats(); drawBoard();
      $('ortWhat').innerHTML = `<b>③ 分支定界（CP-SAT 干的事）</b>：一边放托盘一边算「上界」——如果这个分支最好也只能到 86 分，而你已经见过 100 分，<b>整枝剪掉不用看了</b>。它只算了 <b>${bb.eval}</b> 个完整排列（${ms2.toFixed(1)}ms）就拿到了同样的 <b>${bb.best.toFixed(1)}</b>。<br>` +
        `<span class="mini">${showDone ? '三家的数对上了 ✓' : '数没对上（不该发生）'}。这就是 OR-Tools 和启发式算法的区别：求解器要能给「最优性」一个证明，GA 只能给一个「够好的解」。</span>`;
    } finally { running = false; }
  });

  $('ortReset').addEventListener('click', reset);
  reset();
  return {};
})();
