import { $, COL, FONT, FX } from './rl-core.js';

/* ================================================================ OR-Tools 独立页：ort-lab.js ==
   ORT0 线性规划（单纯形法走角）· ORT1 报童问题（最优订货量）· ORT2 配板 CP-SAT（复用 ortools-lab.js 的写法）
   ——直接内联实现，避免跨文件依赖；画布逻辑与 /logistics/#ortools 一致。
   ================================================================ */

function sizeCanvas(c) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  return [w, h];
}
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function raf(ms, fn) {
  return new Promise((res) => {
    const t0 = performance.now();
    const tick = () => { const t = Math.min(1, (performance.now() - t0) / ms); fn(t); if (t < 1) requestAnimationFrame(tick); else res(); };
    requestAnimationFrame(tick);
  });
}
function fillBg(ctx, w, h) {
  ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w * 0.5, h * 0.12, 10, w * 0.5, h * 0.12, w * 0.9);
  g.addColorStop(0, 'rgba(255,90,60,.05)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}
function badge(ctx, w, h, text, t) {
  ctx.save();
  ctx.globalAlpha = Math.min(1, t * 2.2);
  const W = 220, H = 40;
  ctx.fillStyle = 'rgba(10,11,14,.86)'; ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(w / 2 - W / 2, h / 2 - H / 2, W, H, 10); ctx.fill(); ctx.stroke();
  ctx.fillStyle = COL.ok; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '700 13px ui-monospace,Menlo,monospace';
  ctx.fillText(text, w / 2, h / 2);
  ctx.restore();
}

/* ================================================================ ORT0 线性规划 == */
(() => {
  const board = $('ort0Board'); if (!board) return;
  const ctx = board.getContext('2d');
  // max 30x + 20y; 2x + y <= 18; x + 2y <= 16; x,y >= 0
  const C = [30, 20], A = [[2, 1, 18], [1, 2, 16]];
  const corners = [];
  // 找所有顶点：两两直线交点 + 轴交点
  const lines = [[2, 1, 18], [1, 2, 16], [1, 0, 0], [0, 1, 0]];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const [a1, b1, c1] = lines[i], [a2, b2, c2] = lines[j];
    const det = a1 * b2 - a2 * b1;
    if (Math.abs(det) < 1e-9) continue;
    const x = (c1 * b2 - c2 * b1) / det, y = (a1 * c2 - a2 * c1) / det;
    if (x < -1e-9 || y < -1e-9) continue;
    if (2 * x + y > 18 + 1e-9 || x + 2 * y > 16 + 1e-9) continue;
    if (!corners.some((q) => Math.abs(q[0] - x) < 1e-6 && Math.abs(q[1] - y) < 1e-6)) corners.push([x, y]);
  }
  corners.sort((p, q) => (p[0] + p[1]) - (q[0] + q[1]));   // (0,0) 一定是第一个
  const profit = (p) => C[0] * p[0] + C[1] * p[1];
  let cur = 0;                 // 当前顶点的索引
  let t = 1;                   // 平滑移动进度
  let from = corners[0];
  let showLine = 0;            // 利润线出现的比例
  let auto = false;
  let showBadge = false, badgeT = 0;
  let lastStep = '';
  let pathIdx = [0];           // 走过的顶点（步表）
  let hover = -1;

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    const pad = { l: 46, r: 22, t: 30, b: 40 };
    const X = (x) => pad.l + (x / 18) * (w - pad.l - pad.r);
    const Y = (y) => h - pad.b - (y / 18) * (h - pad.t - pad.b);
    // 网格
    ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1;
    for (let v = 0; v <= 18; v += 3) {
      ctx.beginPath(); ctx.moveTo(X(v), pad.t); ctx.lineTo(X(v), h - pad.b); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke();
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(String(v), X(v), h - pad.b + 6);
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(String(v), pad.l - 6, Y(v));
    }
    // 可行域（多边形填充）
    const pts = corners.map((p) => [X(p[0]), Y(p[1])]);
    ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
    ctx.fillStyle = 'rgba(53,208,127,.10)'; ctx.fill();
    ctx.strokeStyle = 'rgba(53,208,127,.6)'; ctx.lineWidth = 1.6; ctx.stroke();
    // 约束线
    const drawLine = (a, b, c, col, dash) => {
      // a x + b y = c 与坐标轴截距
      const x1 = c / a, y1 = 0, x2 = 0, y2 = c / b;
      ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.setLineDash(dash || []);
      ctx.beginPath(); ctx.moveTo(X(Math.min(18, x1)), Y(y1)); ctx.lineTo(X(x2), Y(Math.min(18, y2))); ctx.stroke(); ctx.setLineDash([]);
    };
    drawLine(2, 1, 18, COL.blue);
    drawLine(1, 2, 16, COL.warn);
    // 标签
    ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COL.blue; ctx.fillText('2x + y = 18（木料）', X(2.5), Y(13.2));
    ctx.fillStyle = COL.warn; ctx.fillText('x + 2y = 16（工时）', X(8.2), Y(4.2));
    // 可行域角
    corners.forEach((p, i) => {
      const gx = X(p[0]), gy = Y(p[1]);
      const isCur = i === cur;
      ctx.beginPath(); ctx.arc(gx, gy, isCur ? 7 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = isCur ? COL.acc : (hover === i ? COL.acc2 : 'rgba(238,241,246,.5)'); ctx.fill();
      if (isCur) { ctx.strokeStyle = COL.acc; ctx.globalAlpha = 0.35; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(gx, gy, 12, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1; }
      ctx.fillStyle = isCur ? COL.text : COL.text2; ctx.font = (isCur ? '700 ' : '') + '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText(`(${p[0].toFixed(1)}, ${p[1].toFixed(1)})`, gx + 7, gy - 6);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(`利润 ${profit(p).toFixed(1)}`, gx + 7, gy + 14);
    });
    // 单纯形路径（拐角连线）
    if (pathIdx.length > 1) {
      ctx.strokeStyle = 'rgba(255,90,60,.55)'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
      ctx.beginPath();
      pathIdx.forEach((k, i) => { const p = corners[k]; const gx = X(p[0]), gy = Y(p[1]); if (i === 0) ctx.moveTo(gx, gy); else ctx.lineTo(gx, gy); });
      ctx.stroke(); ctx.setLineDash([]);
    }
    // 当前移动的刀（利润线）：移动中跟着「当前点」走
    if (showLine > 0) {
      const moving = t < 1;
      const curP = moving ? [from[0] + (corners[cur][0] - from[0]) * easeInOut(t), from[1] + (corners[cur][1] - from[1]) * easeInOut(t)] : corners[cur];
      const P = profit(curP);
      const coef = C[0] / C[1];
      // 30x + 20y = P → y = (P - 30x)/20
      ctx.strokeStyle = COL.acc; ctx.lineWidth = 2 * showLine; ctx.globalAlpha = showLine;
      ctx.beginPath();
      const xEnd = P / C[0];
      ctx.moveTo(X(0), Y(P / C[1])); ctx.lineTo(X(xEnd), Y(0)); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillStyle = COL.acc; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(`利润线 30x+20y = ${P.toFixed(1)}`, X(0) + 6, Y(P / C[1]) - 4);
    }
    // 当前点在移动中
    if (t < 1) {
      const e = easeInOut(t);
      const p = [from[0] + (corners[cur][0] - from[0]) * e, from[1] + (corners[cur][1] - from[1]) * e];
      const gx = X(p[0]), gy = Y(p[1]);
      ctx.save();
      ctx.globalAlpha = 0.35; ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.5;
      for (let k = 1; k <= 3; k++) { ctx.beginPath(); ctx.arc(gx, gy, 8 + k * 5, 0, Math.PI * 2); ctx.stroke(); }
      ctx.restore();
      ctx.beginPath(); ctx.arc(gx, gy, 8, 0, Math.PI * 2); ctx.fillStyle = COL.acc; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    // 读图例
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('绿=可行域（约束都满足）　蓝/黄=两条约束　红=利润线　白点=每个角', pad.l, pad.t - 12);
    if (showBadge && badgeT > 0 && badgeT < 0.99) badge(ctx, w, h, '单纯形走到了最优角', badgeT);
  }
  function refresh() {
    const p = corners[cur];
    $('ort0Corner').textContent = `(${p[0].toFixed(2)}, ${p[1].toFixed(2)})`;
    $('ort0Profit').textContent = profit(p).toFixed(1);
    $('ort0Steps').textContent = String(pathIdx.length - 1);
    if ($('ort0Fml')) $('ort0Fml').textContent = `max 30x+20y　s.t. 2x+y≤18, x+2y≤16, x,y≥0　→ 最优：x=${p[0].toFixed(2)}, y=${p[1].toFixed(2)}, 利润 ${profit(p).toFixed(1)}`;
    drawBoard();
  }
  function renderSteps() {
    const box = $('ort0List'); if (!box) return;
    box.innerHTML = pathIdx.map((k, i) => `<button type="button" class="st${i === pathIdx.length - 1 ? ' on' : ''}" data-i="${i}">${i + 1}</button>`).join('');
    box.querySelectorAll('button[data-i]').forEach((el) => el.addEventListener('click', () => {
      pathIdx = pathIdx.slice(0, +el.dataset.i + 1);
      cur = pathIdx[pathIdx.length - 1]; from = corners[cur]; t = 1; showLine = 1;
      refresh(); renderSteps();
      $('ort0What').innerHTML = `<span class="big">回看第 ${+el.dataset.i + 1} 个角</span>(${corners[cur][0].toFixed(1)}, ${corners[cur][1].toFixed(1)})，利润 ${profit(corners[cur]).toFixed(1)}。`;
    }));
  }
  // 单纯形的下一步：从当前角出发，沿可行方向找利润增量最大的邻角
  function neighbors(k) {
    const out = [];
    corners.forEach((q, j) => {
      if (j === k) return;
      // 同一约束线的两个角是相邻
      const same = [[2, 1, 18], [1, 2, 16], [1, 0, 0], [0, 1, 0]].some(([a, b, c]) => Math.abs(a * corners[k][0] + b * corners[k][1] - c) < 1e-6 && Math.abs(a * q[0] + b * q[1] - c) < 1e-6);
      if (same) out.push(j);
    });
    return out;
  }
  async function step() {
    if (auto) return;
    const nb = neighbors(cur);
    if (!nb.length) { $('ort0What').innerHTML = `<span class="big">到顶了</span>这里没有更好的邻角了——(${corners[cur][0].toFixed(2)}, ${corners[cur][1].toFixed(2)}) 就是<b>最优解</b>，利润 <b>${profit(corners[cur]).toFixed(1)}</b>。单纯形法停机条件：所有邻角的利润都不比它高。`; return; }
    // 选利润增量最大的邻角
    let best = nb[0];
    for (const j of nb) if (profit(corners[j]) > profit(corners[best])) best = j;
    if (profit(corners[best]) <= profit(corners[cur]) + 1e-9) {
      $('ort0What').innerHTML = `<span class="big">到顶了</span>(${corners[cur][0].toFixed(2)}, ${corners[cur][1].toFixed(2)}) 的邻居没有更高的——<b>这就是最优</b>，利润 ${profit(corners[cur]).toFixed(1)}。`;
      return;
    }
    from = corners[cur]; cur = best;
    await raf(700, (tt) => { t = tt; showLine = 1; drawBoard(); });
    t = 1;
    pathIdx.push(cur);
    refresh(); renderSteps();
    const p = corners[cur];
    $('ort0What').innerHTML = `<b>走到 (${p[0].toFixed(1)}, ${p[1].toFixed(1)})</b>：利润 <b>${profit(p).toFixed(1)}</b>。` +
      `<br><span class="mini">它是两条约束线的交点（两条线正好同时吃满），所以是最优角的候选。再看邻角有没有更高的。</span>`;
  }
  async function walkAll() {
    if (auto) return;
    auto = true;
    for (let i = 0; i < 6; i++) {
      const nb = neighbors(cur);
      let best = -1;
      for (const j of nb) if (profit(corners[j]) > profit(best < 0 ? corners[cur] : corners[best])) best = j;
      if (best < 0 || profit(corners[best]) <= profit(corners[cur]) + 1e-9) break;
      from = corners[cur]; cur = best;
      await raf(650, (tt) => { t = tt; showLine = 1; drawBoard(); });
      t = 1; pathIdx.push(cur); refresh(); renderSteps();
    }
    auto = false;
    const p = corners[cur];
    $('ort0What').innerHTML = `<span class="big">最优解</span>(${p[0].toFixed(2)}, ${p[1].toFixed(2)})，利润 <b>${profit(p).toFixed(1)}</b>。<br><span class="mini">它满足 2x+y=18 和 x+2y=16（两条约束都吃满）——从 (0,0) 出发，单纯形只挪了两步就到了。</span>`;
    if (!showBadge) { showBadge = true; await raf(700, (tt) => { badgeT = easeOut(tt); if (tt >= 1) badgeT = 1.02; drawBoard(); }); }
  }
  function reset() {
    cur = 0; pathIdx = [0]; from = corners[0]; t = 1; showLine = 0; showBadge = false; auto = false;
    $('ort0What').innerHTML = '<span class="big">初始</span>从原点 (0,0) 开始，利润 0。点「走一步」：单纯形法每步挪到一个<b>利润更高的相邻角</b>——绿框里都是可行解，但它只会走角。';
    refresh(); renderSteps();
  }
  $('ort0Walk').addEventListener('click', step);
  $('ort0Auto').addEventListener('click', walkAll);
  $('ort0Reset').addEventListener('click', reset);
  board.addEventListener('mousemove', (e) => {
    const r = board.getBoundingClientRect();
    const [w, h] = sizeCanvas(board);
    const pad = { l: 46, r: 22, t: 30, b: 40 };
    const X = (x) => pad.l + (x / 18) * (w - pad.l - pad.r);
    const Y = (y) => h - pad.b - (y / 18) * (h - pad.t - pad.b);
    const mx = (e.clientX - r.left), my = (e.clientY - r.top);
    hover = corners.findIndex((p) => Math.hypot(X(p[0]) - mx, Y(p[1]) - my) < 10);
    drawBoard();
  });
  board.addEventListener('mouseleave', () => { hover = -1; drawBoard(); });
  reset();
})();

/* ================================================================ ORT1 报童问题 == */
(() => {
  const board = $('ort1Board'); if (!board) return;
  const ctx = board.getContext('2d');
  // 需求 0..30 均匀；成本 2/份、售价 5/份 → 卖 1 份赚 3；没卖完 1 份亏 2（处理价 0，原本 2 元进的）
  const MAXQ = 30, SELL = 3, LOSS = 2;
  const E = (Q) => { let s = 0; for (let d = 0; d <= MAXQ; d++) s += (SELL * Math.min(Q, d) - LOSS * Math.max(0, Q - d)) / (MAXQ + 1); return s; };
  const bestQ = (() => { let bq = 0, be = -1e9; for (let q = 0; q <= MAXQ; q++) { const e = E(q); if (e > be) { be = e; bq = q; } } return bq; })();
  let Q = 10;
  let wave = null;          // {q, t}
  let showBest = false;

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    const pad = { l: 48, r: 22, t: 34, b: 44 };
    const X = (q) => pad.l + (q / MAXQ) * (w - pad.l - pad.r);
    const vals = Array.from({ length: MAXQ + 1 }, (_, q) => E(q));
    const mn = Math.min(...vals), mx = Math.max(...vals);
    const Y = (v) => h - pad.b - ((v - mn) / (mx - mn || 1)) * (h - pad.t - pad.b);
    // 网格
    ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1;
    for (let q = 0; q <= MAXQ; q += 5) {
      ctx.beginPath(); ctx.moveTo(X(q), pad.t); ctx.lineTo(X(q), h - pad.b); ctx.stroke();
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(String(q), X(q), h - pad.b + 6);
    }
    // 期望曲线
    ctx.strokeStyle = COL.ok; ctx.lineWidth = 2.2; ctx.beginPath();
    vals.forEach((v, q) => (q ? ctx.lineTo(X(q), Y(v)) : ctx.moveTo(X(q), Y(v)))); ctx.stroke();
    // 点
    vals.forEach((v, q) => {
      const isQ = q === Q, isB = q === bestQ && showBest;
      ctx.beginPath(); ctx.arc(X(q), Y(v), isQ ? 6 : (isB ? 5 : 2.5), 0, Math.PI * 2);
      ctx.fillStyle = isQ ? COL.acc : (isB ? COL.warn : 'rgba(53,208,127,.55)'); ctx.fill();
      if (isQ) { ctx.strokeStyle = 'rgba(255,90,60,.4)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(q), Y(v), 11, 0, Math.PI * 2); ctx.stroke(); }
    });
    // 竖线到当前 Q
    ctx.strokeStyle = 'rgba(255,90,60,.35)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(X(Q), Y(E(Q))); ctx.lineTo(X(Q), h - pad.b); ctx.stroke(); ctx.setLineDash([]);
    // 标注
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('期望收益曲线：订 0 份 = 0，订 30 份、30 份里只卖得掉一半 → 期望反而低', pad.l, pad.t - 12);
    ctx.textAlign = 'right'; ctx.fillText(`最优 Q = ${bestQ}`, w - pad.r, pad.t - 12);
    // 当前值标签
    ctx.fillStyle = COL.acc; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(`Q=${Q} → E=${E(Q).toFixed(1)}`, X(Q) + 10, Y(E(Q)) - 12);
    // 图例
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('每份成本 2 · 售价 5 · 卖不掉的亏 2（处理价 0）· 需求 0~30 均匀', pad.l, h - 8);
  }
  function refresh() {
    $('ort1Q').textContent = Q + ' 份';
    $('ort1E').textContent = E(Q).toFixed(1);
    $('ort1Best').textContent = `Q=${bestQ} → ${E(bestQ).toFixed(1)}`;
    drawBoard();
    const msg = Q < bestQ - 2 ? '订少了：多订一份能多卖一份，期望还能涨。' : Q > bestQ + 2 ? '订多了：多订的那份大概率卖不掉，每份亏 2 元。' : '就在最优附近——再偏一点，上下就差零点几。';
    $('ort1What').innerHTML = `订 <b>${Q}</b> 份，期望收益 <b>${E(Q).toFixed(1)}</b> 元。${msg}` +
      `<br><span class="mini">期望收益 = 所有可能需求（0~30）的平均。临界比 = 3/(3+2) = 0.6，即累积概率 60% 的需求量 = ${bestQ}——这就是「订多少最划算」。</span>`;
  }
  $('ort1QSlider').addEventListener('input', (e) => { Q = +e.target.value; $('ort1QO').textContent = String(Q); refresh(); });
  $('ort1Wave').addEventListener('click', async () => {
    if (wave) return;
    wave = true;
    for (let i = 0; i < 6; i++) {
      Q = [17, 18, 19, 17, 18, 19][i];
      $('ort1QSlider').value = Q; $('ort1QO').textContent = String(Q); refresh();
      await raf(260, () => {});
    }
    wave = false;
  });
  $('ort1Reset').addEventListener('click', () => { Q = 10; $('ort1QSlider').value = 10; $('ort1QO').textContent = '10'; showBest = false; refresh(); });
  showBest = true;
  refresh();
})();

/* ================================================================ ORT2 配板 CP-SAT（复用物流页逻辑） == */
(() => {
  const board = $('ortBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  // 与 /logistics/#ortools 完全相同的 8 位板数据模型
  function mkRnd(seed) { let s = seed >>> 0; return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const SLOTS = [
    { side: 'L', x: 0.12, zone: 4 }, { side: 'R', x: 0.12, zone: 4 },
    { side: 'L', x: 0.37, zone: 3 }, { side: 'R', x: 0.37, zone: 3 },
    { side: 'L', x: 0.62, zone: 2 }, { side: 'R', x: 0.62, zone: 2 },
    { side: 'L', x: 0.87, zone: 1 }, { side: 'R', x: 0.87, zone: 1 },
  ];
  const PALLETS = [
    { kg: 800, stop: 4, tier: 0 }, { kg: 200, stop: 4, tier: 0 },
    { kg: 650, stop: 3, tier: 0 }, { kg: 150, stop: 3, tier: 1 },
    { kg: 450, stop: 2, tier: 0 }, { kg: 120, stop: 2, tier: 1 },
    { kg: 300, stop: 1, tier: 0 }, { kg: 100, stop: 1, tier: 1 },
  ];
  const N = 8, FACT = 40320;
  function evaluate(perm) {
    let heavyUp = 0, orderBad = 0, left = 0, right = 0;
    for (let s = 0; s < N; s++) {
      const p = PALLETS[perm[s]], sl = SLOTS[s];
      if (p.tier === 1 && p.kg > 250) heavyUp++;
      if (p.stop > sl.zone) orderBad++;
      if (sl.side === 'L') left += p.kg; else right += p.kg;
    }
    const diff = Math.abs(left - right);
    const penalty = diff / 1000 + heavyUp * 0.8 + orderBad * 0.8;
    return { fit: Math.max(0, 100 - penalty * 10), diff, heavyUp, orderBad, left, right };
  }
  // GA 操作（和 sims.js 同款）
  const rnd = mkRnd(9);
  function randPerm() { const a = Array.from({ length: N }, (_, i) => i); for (let i = N - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function gaNext(pop) {
    const scored = pop.map((v) => ({ v, f: evaluate(v).fit })).sort((a, b) => b.f - a.f);
    const next = scored.slice(0, 2).map((x) => x.v.slice());
    while (next.length < pop.length) {
      const pick = () => { const a = scored[Math.floor(rnd() * scored.length)], b = scored[Math.floor(rnd() * scored.length)]; return (a.f > b.f ? a : b).v; };
      const p1 = pick(), p2 = pick();
      const child = p1.slice();
      if (rnd() < 0.85) for (let s = 0; s < N; s++) if (rnd() < 0.5 && p1[s] !== p2[s]) { const at = child.indexOf(p2[s]); [child[s], child[at]] = [child[at], child[s]]; }
      if (rnd() < 0.25) { const i = Math.floor(rnd() * N), j = Math.floor(rnd() * N); [child[i], child[j]] = [child[j], child[i]]; }
      next.push(child);
    }
    return next;
  }
  // 全排列枚举
  function nextPerm(a) { let i = N - 2; while (i >= 0 && a[i] >= a[i + 1]) i--; if (i < 0) return false; let j = N - 1; while (a[j] <= a[i]) j--; [a[i], a[j]] = [a[j], a[i]]; for (let l = i + 1, r = N - 1; l < r; l++, r--) [a[l], a[r]] = [a[r], a[l]]; return true; }
  function enumAll() { const a = Array.from({ length: N }, (_, i) => i); let best = -1, bp = null, cnt = 0; do { cnt++; const f = evaluate(a).fit; if (f > best) { best = f; bp = a.slice(); } } while (nextPerm(a)); return { best, bp, cnt }; }
  // 分支定界（上界剪枝）
  let bb = { nodes: 0, eval: 0, best: -1, bestPerm: null, done: false, cuts: 0 };
  function ubAt(depth, cur) {
    let left = 0, right = 0;
    for (let s = 0; s < depth; s++) { const p = PALLETS[cur[s]]; if (SLOTS[s].side === 'L') left += p.kg; else right += p.kg; }
    const diff = Math.abs(left - right);
    const used = new Set(cur); let remKg = 0;
    for (let i = 0; i < N; i++) if (!used.has(i)) remKg += PALLETS[i].kg;
    const remSlots = SLOTS.slice(depth);
    let minBad = 0;
    for (let i = 0; i < N; i++) {
      if (used.has(i)) continue;
      const p = PALLETS[i]; let mn = 9;
      for (const sl of remSlots) { let v = 0; if (p.stop > sl.zone) v++; if (p.tier === 1 && p.kg > 250) v++; if (v < mn) mn = v; }
      minBad += mn;
    }
    const lower = Math.max(0, diff - remKg) / 1000 * 10 + minBad * 0.8 * 10;
    return 100 - lower;
  }
  function bbSearch() {
    bb = { nodes: 0, eval: 0, best: -1, bestPerm: null, done: false, cuts: 0 };
    const used = new Array(N).fill(false), cur = [];
    const dfs = (d) => {
      bb.nodes++;
      if (d === N) { bb.eval++; const f = evaluate(cur).fit; if (f > bb.best) { bb.best = f; bb.bestPerm = cur.slice(); } return; }
      if (ubAt(d, cur) <= bb.best) { bb.cuts++; return; }
      for (let i = 0; i < N; i++) { if (used[i]) continue; used[i] = true; cur.push(i); dfs(d + 1); cur.pop(); used[i] = false; }
    };
    dfs(0); bb.done = true;
  }

  let gaPop = Array.from({ length: 12 }, () => randPerm());
  let gaGen = 0, gaBest = -1;
  for (const c of gaPop) gaBest = Math.max(gaBest, evaluate(c).fit);
  let gaInitBest = gaBest;
  let enumBest = null, enumMs = 0, bbMs = 0;
  let optPerm = null, optFrom = null, optT = 1, showDone = false, running = false;
  const PAL = ['#ff5a3c', '#ffb02e', '#5aa2ff', '#35d07f', '#b78bff', '#ff8368', '#4dd0e1', '#c0ca33'];

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('8 位板 · 8 张托盘（颜色=卸货点）', 16, 22);
    ctx.textAlign = 'right'; ctx.fillText(`共 ${FACT.toLocaleString()} 种摆法`, w - 16, 22);
    const padX = 18, top = 44, boxW = w - padX * 2, boxH = h - 130;
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.roundRect(padX, top, boxW, boxH, 10); ctx.stroke();
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('车头', padX + 4, top - 10);
    ctx.textAlign = 'right'; ctx.fillText('车门', padX + boxW - 4, top - 10);
    const sw = boxW / N;
    for (let s = 0; s < N; s++) {
      const x = padX + s * sw;
      ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(x + 3, top + 6, sw - 6, boxH - 12, 6); ctx.stroke();
      ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(`位${s + 1} ${SLOTS[s].side}`, x + sw / 2, top + boxH + 16);
    }
    if (optPerm) {
      const pos = new Array(N).fill(0);
      for (let s = 0; s < N; s++) { const p = optPerm[s]; const fromS = optFrom ? optFrom.indexOf(p) : s; pos[p] = optT >= 1 ? s : fromS + (s - fromS) * easeOut(optT); }
      for (let p = 0; p < N; p++) {
        const pa = PALLETS[p], col = PAL[p % PAL.length];
        const x = padX + pos[p] * sw + 3, y = top + 10, pw = sw - 6, ph = boxH - 20;
        ctx.fillStyle = col + '30'; ctx.strokeStyle = col; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.roundRect(x, y, pw, ph, 5); ctx.fill(); ctx.stroke();
        ctx.fillStyle = COL.text; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(`P${p + 1}`, x + pw / 2, y + ph / 2 - 10);
        ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.fillStyle = COL.text2;
        ctx.fillText(`${pa.kg}kg`, x + pw / 2, y + ph / 2 + 6);
        ctx.fillStyle = pa.tier === 1 && pa.kg > 250 ? COL.acc : COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
        ctx.fillText(pa.tier === 1 && pa.kg > 250 ? '轻·上层' : `卸${pa.stop}`, x + pw / 2, y + ph / 2 + 20);
      }
    }
    // 底部三栏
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
      const txt = `✓ 三家对上：${bb.best.toFixed(1)}`;
      ctx.font = '700 10px ui-monospace,Menlo,monospace';
      const tw = ctx.measureText(txt).width + 16, bx = padX + boxW - tw - 6, by = top + 8;
      ctx.fillStyle = 'rgba(10,11,14,.86)'; ctx.strokeStyle = COL.ok; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(bx, by, tw, 20, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = COL.ok; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, bx + tw / 2, by + 11);
    }
  }
  function setStats() {
    if ($('ortVars')) $('ortVars').textContent = `${N} 个位子 · ${FACT.toLocaleString()} 种摆法`;
    if ($('ortGa')) $('ortGa').textContent = gaBest.toFixed(1);
    if ($('ortEnum')) $('ortEnum').textContent = enumBest ? enumBest.best.toFixed(1) : '—';
    if ($('ortBb')) $('ortBb').textContent = bb.done ? `${bb.nodes.toLocaleString()} 节点` : '—';
    if ($('ortGaNote')) $('ortGaNote').textContent = `第 ${gaGen} 代`;
    if ($('ortEnumNote')) $('ortEnumNote').textContent = enumBest ? `${enumBest.cnt.toLocaleString()} 种全部摆了一遍（${enumMs.toFixed(1)}ms）` : '';
    if ($('ortBbNote')) $('ortBbNote').textContent = bb.done ? `剪掉 ${bb.cuts.toLocaleString()} 支，只算了 ${bb.eval} 个完整排列（${bbMs.toFixed(1)}ms，省了 ${(100 * (1 - bb.eval / FACT)).toFixed(2)}%）` : '';
  }
  function reset() {
    gaPop = Array.from({ length: 12 }, () => randPerm());
    gaGen = 0; gaBest = -1; for (const c of gaPop) gaBest = Math.max(gaBest, evaluate(c).fit);
    gaInitBest = gaBest; enumBest = null;
    bb = { nodes: 0, eval: 0, best: -1, bestPerm: null, done: false, cuts: 0 };
    optPerm = null; optFrom = null; optT = 1; showDone = false;
    $('ortWhat').innerHTML = '<span class="big">三种做法的对照</span>同一道 8 位板配板题：<b>遗传算法</b>（碰运气）、<b>全排列穷举</b>（40320 种全试）、<b>分支定界</b>（剪枝版穷举）。点「求解」看三家是不是同一个数。';
    setStats(); drawBoard();
  }
  $('ortSolve').addEventListener('click', async () => {
    if (running) return;
    running = true;
    try {
      showDone = false; optPerm = null; optFrom = null;
      // 1) GA 20 代
      const g0 = gaGen;
      await raf(1800, (t) => {
        if (t >= 1) return;
        const target = g0 + Math.round(t * 20);
        while (gaGen < target) { gaPop = gaNext(gaPop); gaGen++; gaBest = Math.max(...gaPop.map((c) => evaluate(c).fit)); }
        setStats(); drawBoard();
      });
      const gaBestPerm = gaPop.slice().sort((a, b) => evaluate(b).fit - evaluate(a).fit)[0];
      optFrom = optPerm || gaPop[0]; optPerm = gaBestPerm; optT = 0;
      await raf(700, (t) => { optT = t; drawBoard(); });
      optT = 1; drawBoard();
      $('ortWhat').innerHTML = `<b>① 遗传算法</b>跑了 20 代，最好适应度 <b>${gaBest.toFixed(1)}</b>（靠交叉/变异碰运气，不保证最优）。`;
      // 2) 全排列穷举
      await raf(350, () => drawBoard());
      const t0 = performance.now(); enumBest = enumAll(); enumMs = performance.now() - t0;
      optFrom = optPerm; optPerm = enumBest.bp; optT = 0;
      await raf(700, (t) => { optT = t; drawBoard(); });
      optT = 1; setStats(); drawBoard();
      $('ortWhat').innerHTML = `<b>② 全排列穷举</b>：${enumBest.cnt.toLocaleString()} 种摆法全试一遍，<b>${enumMs.toFixed(1)}ms</b>，最优 <b>${enumBest.best.toFixed(1)}</b>——这下是数学上的「最优」。`;
      // 3) 分支定界
      await raf(350, () => drawBoard());
      const t1 = performance.now(); bbSearch(); bbMs = performance.now() - t1;
      if (bb.bestPerm) { optFrom = optPerm; optPerm = bb.bestPerm; optT = 0; await raf(700, (t) => { optT = t; drawBoard(); }); optT = 1; }
      showDone = Math.abs(bb.best - enumBest.best) < 1e-6;
      setStats(); drawBoard();
      $('ortWhat').innerHTML = `<b>③ 分支定界（CP-SAT 干的事）</b>：一边放托盘一边算「上界」——这条分支最好也只能到 86 分，而你已经见过 100 分，<b>整枝剪掉不看</b>。只算了 <b>${bb.eval}</b> 个完整排列（${bbMs.toFixed(1)}ms）就拿到同样的 <b>${bb.best.toFixed(1)}</b>。<br>` +
        `<span class="mini">${showDone ? '三家的数对上了 ✓' : '数没对上（不该发生）'}。OR-Tools 和启发式算法的区别：求解器给「最优性」一个证明，GA 只能给「够好的解」。</span>`;
    } finally { running = false; }
  });
  $('ortReset').addEventListener('click', reset);
  reset();
})();

/* ================================================================ ORT3 车辆路径（Routing） == */
(() => {
  const board = $('ort3Board'); if (!board) return;
  const ctx = board.getContext('2d');
  // 仓库 + 6 个客户（坐标 0..1）
  const DEPOT = [0.5, 0.16];
  const CUST = [[0.08, 0.42], [0.92, 0.46], [0.86, 0.86], [0.5, 0.30], [0.12, 0.86], [0.56, 0.62]];
  const N = CUST.length;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const routeKm = (perm) => {
    let s = dist(DEPOT, CUST[perm[0]]);
    for (let i = 0; i < N - 1; i++) s += dist(CUST[perm[i]], CUST[perm[i + 1]]);
    return s + dist(CUST[perm[N - 1]], DEPOT);
  };
  // 贪心：每次去最近的没去过客户
  const greedyPerm = (() => {
    const left = new Set(Array.from({ length: N }, (_, i) => i));
    const out = []; let cur = DEPOT;
    while (left.size) {
      let best = -1, bd = 9;
      for (const i of left) { const d = dist(cur, CUST[i]); if (d < bd) { bd = d; best = i; } }
      out.push(best); left.delete(best); cur = CUST[best];
    }
    return out;
  })();
  // 全枚举 720 条
  let bestPerm = null, bestKm = 0;
  (function enumAll() {
    const a = Array.from({ length: N }, (_, i) => i);
    const next = (p) => { let i = N - 2; while (i >= 0 && p[i] >= p[i + 1]) i--; if (i < 0) return false; let j = N - 1; while (p[j] <= p[i]) j--; [p[i], p[j]] = [p[j], p[i]]; for (let l = i + 1, r = N - 1; l < r; l++, r--) [p[l], p[r]] = [p[r], p[l]]; return true; };
    do { const k = routeKm(a); if (!bestPerm || k < bestKm) { bestKm = k; bestPerm = a.slice(); } } while (next(a));
  })();
  const greedyKm = routeKm(greedyPerm);
  let showOpt = 0, drawT = 1, showDone = false;
  const S = (v) => v; // 占位

  function pt(p, w, h) { const pad = 36, top = 46; return [pad + p[0] * (w - pad * 2), top + p[1] * (h - top - 44)]; }
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    const pad = 30, top = 40;
    // 路网底
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('仓库 + 6 个客户（俯视示意）', pad, 22);
    // 客户点
    CUST.forEach((c, i) => {
      const [x, y] = pt(c, w, h);
      ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fill();
      ctx.strokeStyle = COL.text2; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = COL.text; ctx.font = 'bold 9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String.fromCharCode(65 + i), x, y + 0.5);
    });
    // 仓库
    {
      const [x, y] = pt(DEPOT, w, h);
      ctx.fillStyle = COL.warn; ctx.beginPath(); ctx.roundRect(x - 9, y - 8, 18, 16, 4); ctx.fill();
      ctx.fillStyle = '#1a1206'; ctx.font = 'bold 9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('库', x, y + 1);
    }
    // 贪心路线（虚线，灰）
    const drawRoute = (perm, col, lw, dash, alpha) => {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.setLineDash(dash || []); ctx.globalAlpha = alpha == null ? 1 : alpha;
      const seq = [DEPOT, ...perm.map((i) => CUST[i]), DEPOT];
      ctx.beginPath();
      seq.forEach((p, i) => { const [x, y] = pt(p, w, h); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    };
    drawRoute(greedyPerm, 'rgba(154,164,180,.55)', 1.6, [5, 5]);
    // 最优路线（绿，带描线动画）
    if (showOpt > 0) {
      ctx.save();
      ctx.beginPath();
      const seq = [DEPOT, ...bestPerm.map((i) => CUST[i]), DEPOT];
      // 按进度画
      let total = 0; const segs = [];
      for (let i = 0; i < seq.length - 1; i++) { const d = dist(seq[i], seq[i + 1]); segs.push(d); total += d; }
      let need = drawT * total, acc = 0;
      let pen = false;
      ctx.strokeStyle = COL.ok; ctx.lineWidth = 2.2; ctx.beginPath();
      for (let i = 0; i < segs.length; i++) {
        if (need <= acc) break;
        const f = Math.min(1, (need - acc) / segs[i]);
        const [x1, y1] = pt(seq[i], w, h), [x2, y2] = pt(seq[i + 1], w, h);
        ctx.moveTo(x1, y1); ctx.lineTo(x1 + (x2 - x1) * f, y1 + (y2 - y1) * f);
        acc += segs[i];
      }
      ctx.stroke();
      ctx.restore();
      // 顺序号
      bestPerm.forEach((ci, k) => {
        const [x, y] = pt(CUST[ci], w, h);
        ctx.fillStyle = COL.ok; ctx.font = 'bold 8px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText(String(k + 1), x + 8, y - 6);
      });
    } else {
      // 贪心顺序号（橙）
      greedyPerm.forEach((ci, k) => {
        const [x, y] = pt(CUST[ci], w, h);
        ctx.fillStyle = COL.acc2; ctx.font = 'bold 8px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText(String(k + 1), x + 8, y - 6);
      });
    }
    // 图例
    ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COL.text3;
    ctx.fillText('灰虚线 = 贪心　绿实线 = 最优（720 条全比）', pad, h - 12);
    if (showDone) { ctx.fillStyle = COL.ok; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic'; ctx.fillText('✓ 最优路线找到了', w - pad, 22); }
  }
  function refresh() {
    $('ort3Greedy').textContent = greedyKm.toFixed(2);
    $('ort3Best').textContent = bestKm.toFixed(2);
    $('ort3Save').textContent = ((greedyKm - bestKm) / greedyKm * 100).toFixed(1) + '%';
    drawBoard();
  }
  function reset() {
    showOpt = 0; drawT = 1; showDone = false;
    $('ort3What').innerHTML = '<span class="big">先看贪心</span>灰虚线是把 6 个客户按「每次去最近的」串起来的结果。它经常绕远——点「比较」看最优的那条（绿线）。';
    refresh();
  }
  $('ort3Run').addEventListener('click', async () => {
    if (showOpt > 0) return;
    showOpt = 1; drawT = 0; showDone = false;
    await raf(1200, (t) => { drawT = easeInOut(t); drawBoard(); });
    drawT = 1; showDone = true; drawBoard();
    $('ort3What').innerHTML = `<b>全比完 720 条</b>：贪心 <b>${greedyKm.toFixed(2)}</b> → 最优 <b>${bestKm.toFixed(2)}</b>（省 ${((greedyKm - bestKm) / greedyKm * 100).toFixed(1)}%）。` +
      `<br><span class="mini">顺序：仓库 → ${bestPerm.map((i) => String.fromCharCode(65 + i)).join(' → ')} → 仓库。真实 Routing 要管几十上百个点，用局部搜索找近似最优，但思路一样：<b>把没必要的回头路剪掉</b>。</span>`;
  });
  $('ort3Reset').addEventListener('click', reset);
  reset();
})();

/* ================================================================ ORT4 0-1 背包（整数规划） == */
(() => {
  const board = $('ort4Board'); if (!board) return;
  const ctx = board.getContext('2d');
  // 5 件：重量 kg、价值
  const ITEMS = [
    { name: 'A', w: 2, v: 3 },
    { name: 'B', w: 3, v: 5 },
    { name: 'C', w: 4, v: 7 },
    { name: 'D', w: 5, v: 6 },
    { name: 'E', w: 6, v: 9 },
  ];
  const CAP = 10;
  // 贪心：按 v/w 从高到低塞
  const greedy = (() => {
    const order = ITEMS.map((it, i) => ({ i, r: it.v / it.w })).sort((a, b) => b.r - a.r);
    let used = 0, val = 0; const take = [];
    for (const { i } of order) { if (used + ITEMS[i].w <= CAP) { used += ITEMS[i].w; val += ITEMS[i].v; take.push(i); } }
    return { take, val, used };
  })();
  // 全枚举
  let best = { take: [], val: 0, used: 0 };
  for (let mask = 0; mask < 32; mask++) {
    let w = 0, v = 0; const take = [];
    for (let i = 0; i < 5; i++) if (mask & (1 << i)) { w += ITEMS[i].w; v += ITEMS[i].v; take.push(i); }
    if (w <= CAP && v > best.val) best = { take, val: v, used: w };
  }
  // LP 上界（分数背包）：按单位价值塞，最后一件切一刀
  const lp = (() => {
    const order = ITEMS.map((it, i) => ({ i, r: it.v / it.w })).sort((a, b) => b.r - a.r);
    let left = CAP, val = 0; const take = [];
    for (const { i } of order) {
      if (left <= 0) break;
      const f = Math.min(1, left / ITEMS[i].w);
      val += ITEMS[i].v * f; left -= ITEMS[i].w * f;
      take.push({ i, f });
    }
    return { val, take };
  })();
  let showOpt = false, drawT = 1;

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    const pad = 20;
    // 背包容量条
    const barW = w - pad * 2, barY = 48, barH = 20;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`背包容量 ${CAP} kg`, pad, 34);
    ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.roundRect(pad, barY, barW, barH, 6); ctx.fill();
    const pick = showOpt ? best : greedy;
    let acc = 0;
    pick.take.forEach((i, k) => {
      const it = ITEMS[i];
      const segW = it.w / CAP * barW;
      const col = ['#ff5a3c', '#ffb02e', '#5aa2ff', '#35d07f', '#b78bff'][k % 5];
      ctx.fillStyle = col + 'cc';
      ctx.beginPath(); ctx.roundRect(pad + acc + 1, barY + 2, segW - 2, barH - 4, 4); ctx.fill();
      ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(it.name, pad + acc + segW / 2, barY + barH / 2 + 0.5);
      acc += segW;
    });
    // 物品卡
    const cw = (w - pad * 2 - 4 * 10) / 5, cy = 100, ch = 120;
    ITEMS.forEach((it, i) => {
      const x = pad + i * (cw + 10), y = cy;
      const inPick = pick.take.includes(i);
      const isNew = showOpt && best.take.includes(i) && !greedy.take.includes(i);
      const col = isNew ? COL.ok : (inPick ? COL.acc2 : 'rgba(255,255,255,.4)');
      ctx.fillStyle = inPick ? 'rgba(255,90,60,.10)' : 'rgba(255,255,255,.02)';
      ctx.strokeStyle = col; ctx.lineWidth = inPick ? 2 : 1;
      ctx.beginPath(); ctx.roundRect(x, y, cw, ch, 8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = COL.text; ctx.font = '700 13px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(it.name, x + cw / 2, y + 24);
      ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.fillText(`${it.w}kg`, x + cw / 2, y + 44);
      ctx.fillStyle = COL.warn; ctx.font = '700 12px ui-monospace,Menlo,monospace';
      ctx.fillText(`¥${it.v}`, x + cw / 2, y + 64);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText((it.v / it.w).toFixed(2) + '/kg', x + cw / 2, y + 82);
      ctx.fillStyle = inPick ? col : COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(inPick ? '✓ 拿' : '不拿', x + cw / 2, y + 104);
    });
    // 结果
    const y = 250;
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`当前方案：${pick.take.map((i) => ITEMS[i].name).join(' ') || '空'}　用 ${pick.used}kg　价值 ¥${pick.val}`, pad, y);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText(`贪心 ¥${greedy.val}　最优 ¥${best.val}（${best.take.map((i) => ITEMS[i].name).join(' ')}）　LP 上界 ¥${lp.val.toFixed(2)}（可拿半件）`, pad, y + 20);
    // 条形对比
    const bx = pad, by = y + 40, bw = w - pad * 2;
    const maxV = Math.max(best.val, lp.val);
    [['贪心', greedy.val, COL.acc2], ['最优', best.val, COL.ok], ['LP 上界', lp.val, COL.blue]].forEach(([lab, v, col], k) => {
      const yy = by + k * 30;
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(lab, bx, yy + 8);
      ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(bx + 56, yy, bw - 56, 14);
      ctx.fillStyle = col; ctx.fillRect(bx + 56, yy, (bw - 56) * Math.min(1, v / maxV) * (showOpt ? drawT : 1), 14);
      ctx.fillStyle = COL.text; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText(v.toFixed(2), bx + 62 + (bw - 56) * Math.min(1, v / maxV) * (showOpt ? drawT : 1), yy + 8);
    });
    if (showOpt && drawT < 1) badge(ctx, w, h, '最优整数解找到了', drawT);
  }
  function refresh() {
    $('ort4Greedy').textContent = greedy.val.toFixed(0);
    $('ort4Best').textContent = best.val.toFixed(0);
    $('ort4Lp').textContent = lp.val.toFixed(2);
    drawBoard();
  }
  function reset() {
    showOpt = false; drawT = 1;
    $('ort4What').innerHTML = '<span class="big">先看贪心</span>按「每 kg 最值钱」先装 A、B、C…… 装到一半会发现 5kg 的 D 装不进去了。点「比较」看最优组合。';
    refresh();
  }
  $('ort4Run').addEventListener('click', async () => {
    if (showOpt) return;
    showOpt = true; drawT = 0;
    await raf(1100, (t) => { drawT = easeInOut(t); drawBoard(); });
    drawT = 1; drawBoard();
    $('ort4What').innerHTML = `<b>32 种组合全比完</b>：贪心 ¥${greedy.val}，最优 <b>¥${best.val}</b>（${best.take.map((i) => ITEMS[i].name).join(' + ')}，用 ${best.used}kg）。` +
      `<br><span class="mini">LP 上界 ¥${lp.val.toFixed(2)} 是「允许拿半件」的理论上限——整数解只能到 ¥${best.val}，差值就是「整数约束的代价」。OR-Tools 的 CP-SAT 就是在剪这些分支。</span>`;
  });
  $('ort4Reset').addEventListener('click', reset);
  reset();
})();
