import { $, COL } from './rl-core.js';
import { makeNeuron2D, makeXOR, makeBackprop, makeConv, makeOverfit } from './nn-math.js';

/* ================================================================ 神经网络实验 16–20 ==
   16 一个神经元（2D 逻辑回归）· 17 XOR（隐藏层）· 18 反向传播 · 19 卷积核 · 20 过拟合
   每个实验：画布渲染 + 按钮/滑块 + 步表回看（可选）。
   ================================================================ */

function sizeCanvas(c) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  }
  c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  return [w, h];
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

/* ================================================================ 16 一个神经元 == */
(() => {
  const board = $('nn16Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const nr = makeNeuron2D();
  let busy = false;

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 26;
    // 坐标：x,y ∈ [-1.2,1.2] → 画布
    const X = (v) => pad + (v + 1.2) / 2.4 * (w - pad * 2);
    const Y = (v) => h - pad - (v + 1.2) / 2.4 * (h - pad * 2);
    // 坐标轴
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(-1.2), Y(0)); ctx.lineTo(X(1.2), Y(0)); ctx.moveTo(X(0), Y(-1.2)); ctx.lineTo(X(0), Y(1.2)); ctx.stroke();
    // 决策边界：w1*x + w2*y + b = 0 → y = -(w1*x+b)/w2
    if (Math.abs(nr.w2) > 1e-6) {
      const x1 = -1.2, x2 = 1.2;
      const y1 = -(nr.w1 * x1 + nr.b) / nr.w2;
      const y2 = -(nr.w1 * x2 + nr.b) / nr.w2;
      // 把超出的部分裁剪到 [-1.2,1.2]
      ctx.strokeStyle = COL.acc2; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(X(x1), Y(Math.max(-1.2, Math.min(1.2, y1))));
      ctx.lineTo(X(x2), Y(Math.max(-1.2, Math.min(1.2, y2))));
      ctx.stroke();
    }
    // 散点
    for (const p of nr.pts) {
      ctx.fillStyle = p.label === 0 ? COL.blue : COL.acc;
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 4, 0, Math.PI * 2); ctx.fill();
    }
    // 读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`w1=${nr.w1.toFixed(2)}  w2=${nr.w2.toFixed(2)}  b=${nr.b.toFixed(2)}`, 14, 18);
    ctx.textAlign = 'right';
    ctx.fillText(`loss ${nr.loss().toFixed(2)}  准确率 ${(nr.accuracy() * 100).toFixed(0)}%`, w - 14, 18);
  }
  function refresh() {
    $('nn16Loss').textContent = nr.loss().toFixed(3);
    $('nn16Acc').textContent = (nr.accuracy() * 100).toFixed(0) + '%';
    $('nn16Epoch').textContent = String(nr.epoch);
    drawBoard();
  }
  function step(n) {
    if (busy) return;
    busy = true;
    nr.trainMany(n || 1);
    refresh();
    $('nn16What').innerHTML = `第 <b>${nr.epoch}</b> 轮：loss <b>${nr.loss().toFixed(3)}</b>，准确率 <b>${(nr.accuracy() * 100).toFixed(0)}%</b>。` +
      `<br><span class="mini">梯度下降：每个点算一下「它被分错多少」，把线往「错得少」的方向挪一点点。</span>`;
    busy = false;
  }
  function reset() {
    nr.reset();
    $('nn16What').innerHTML = '<span class="big">初始</span>一条「分反了」的线：橙色点是 1 类、蓝色是 0 类，线现在把它们分错了。点「训练一步」看线挪。';
    refresh();
  }
  $('nn16Train').addEventListener('click', () => step(1));
  $('nn16Run').addEventListener('click', () => step(20));
  $('nn16Reset').addEventListener('click', reset);
  reset();
})();

/* ================================================================ 17 XOR == */
(() => {
  const board = $('nn17Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const xo = makeXOR();
  let busy = false;

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 30;
    const cs = Math.min(w, h) - pad * 2;
    const ox = (w - cs) / 2, oy = (h - cs) / 2;
    // 4 个点：00→(0,0) 01→(1,0) 10→(0,1) 11→(1,1)，放大到格子
    const P = (x, y) => ({ x: ox + cs * (0.25 + 0.5 * x), y: oy + cs * (0.25 + 0.5 * y) });
    // 网格：画决策区域（按 8×8 采样）
    for (let gy = 0; gy < 8; gy++) for (let gx = 0; gx < 8; gx++) {
      const x = (gx + 0.5) / 8, y = (gy + 0.5) / 8;
      const out = xo.forward([x, y]).y;
      ctx.fillStyle = out > 0.5 ? 'rgba(53,208,127,.18)' : 'rgba(255,90,60,.18)';
      ctx.fillRect(ox + cs * (gx / 8), oy + cs * (gy / 8), cs / 8, cs / 8);
    }
    // 4 个点
    xo.X.forEach((p, i) => {
      const q = P(p[0], p[1]);
      ctx.fillStyle = xo.Y[i] === 1 ? COL.ok : COL.acc;
      ctx.beginPath(); ctx.arc(q.x, q.y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 9px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(xo.Y[i]), q.x, q.y);
    });
    // 读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`loss ${xo.loss().toFixed(3)}　准确率 ${(xo.accuracy() * 100).toFixed(0)}%`, 14, 18);
  }
  function refresh() {
    $('nn17Loss').textContent = xo.loss().toFixed(3);
    $('nn17Acc').textContent = (xo.accuracy() * 100).toFixed(0) + '%';
    $('nn17Epoch').textContent = String(xo.epoch);
    drawBoard();
  }
  function step(n) {
    if (busy) return;
    busy = true;
    xo.trainMany(n || 1);
    refresh();
    $('nn17What').innerHTML = `第 <b>${xo.epoch}</b> 轮：4 个点里对了 <b>${xo.accuracy() * 4}/4</b>。<br>` +
      `<span class="mini">1 条直线分不开 XOR（0 和 1 在对角线）；加了 1 层隐藏神经元后，能画出「弯曲」的边界。</span>`;
    busy = false;
  }
  function reset() {
    xo.reset();
    $('nn17What').innerHTML = '<span class="big">初始</span>XOR：两个 0 在左下/右上，两个 1 在左上/右下——<b>一条直线永远分不开</b>。点「训练」看隐藏层怎么学出弯曲的边界。';
    refresh();
  }
  $('nn17Train').addEventListener('click', () => step(1));
  $('nn17Run').addEventListener('click', () => step(200));
  $('nn17Reset').addEventListener('click', reset);
  reset();
})();

/* ================================================================ 18 反向传播 == */
(() => {
  const board = $('nn18Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const bp = makeBackprop();
  let last = null;

  function drawNode(x, y, label, val, color) {
    ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 9px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y - 5);
    ctx.font = '8px ui-monospace,Menlo,monospace';
    ctx.fillText(val != null ? val.toFixed(2) : '', x, y + 6);
  }
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    // 三层节点：2-2-1
    const inX = 70, hidX = w / 2, outX = w - 70;
    const inY = [h / 2 - 40, h / 2 + 40];
    const hidY = [h / 2 - 40, h / 2 + 40];
    const outY = h / 2;
    // 连线
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(inX + 16, inY[a]); ctx.lineTo(hidX - 16, hidY[b]); ctx.stroke();
    }
    for (let b = 0; b < 2; b++) {
      ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(hidX + 16, hidY[b]); ctx.lineTo(outX - 16, outY); ctx.stroke();
    }
    const f = bp.forward();
    drawNode(inX, inY[0], 'x1', bp.x[0], COL.blue);
    drawNode(inX, inY[1], 'x2', bp.x[1], COL.blue);
    drawNode(hidX, hidY[0], 'h1', f.h[0], COL.warn);
    drawNode(hidX, hidY[1], 'h2', f.h[1], COL.warn);
    drawNode(outX, outY, 'y', f.y, COL.ok);
    // 读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const loss = last ? last.loss : null;
    ctx.fillText(`目标 ${bp.target}　预测 y=${f.y.toFixed(3)}` + (loss != null ? `　loss ${loss.toFixed(3)}` : ''), 14, 18);
    ctx.textAlign = 'right';
    ctx.fillText(`第 ${bp.epoch} 步`, w - 14, 18);
  }
  function refresh() {
    const f = bp.forward();
    $('nn18Pred').textContent = f.y.toFixed(3);
    $('nn18Loss').textContent = (last ? last.loss : 0).toFixed(3);
    $('nn18Epoch').textContent = String(bp.epoch);
    drawBoard();
  }
  function step() {
    last = bp.step();
    refresh();
    const l = last;
    $('nn18What').innerHTML = `<b>前向</b>：h1=${l.f.h[0].toFixed(2)}，h2=${l.f.h[1].toFixed(2)} → 输出 y=${l.f.y.toFixed(3)}，loss=${l.loss.toFixed(3)}。` +
      `<br><b>反向</b>：输出层误差 dOut=${l.dOut.toFixed(3)} → 隐藏层梯度 dH=[${l.dH[0].toFixed(2)}, ${l.dH[1].toFixed(2)}] → 权重按梯度反方向更新。`;
  }
  function reset() { bp.reset(); last = null; $('nn18What').innerHTML = '<span class="big">初始</span>2 个输入 → 2 个隐藏 → 1 个输出。点「走一步」看一次前向 + 反向传播。'; refresh(); }
  $('nn18Train').addEventListener('click', step);
  $('nn18Reset').addEventListener('click', reset);
  reset();
})();

/* ================================================================ 19 卷积核 == */
(() => {
  const board = $('nn19Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const cv = makeConv();
  let sel = 'sobelX';
  let slide = 0;   // 0..1 卷积核滑动进度

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const cell = 32;
    const imgW = cell * 7, outW = cell * 5;
    const gap = 30;
    const ox = (w - (imgW + gap + outW)) / 2, oy = (h - Math.max(imgW, outW)) / 2;
    // 左：输入 7×7
    for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
      const v = cv.img[r][c];
      ctx.fillStyle = v ? 'rgba(255,90,60,.8)' : 'rgba(255,255,255,.04)';
      ctx.fillRect(ox + c * cell, oy + r * cell, cell - 2, cell - 2);
    }
    // 卷积核滑动框（3×3 覆盖）
    const maxStep = 5;   // 5×5 输出位置
    const stepIdx = Math.floor(slide * (maxStep * maxStep - 1));
    const kr = Math.floor(stepIdx / maxStep), kc = stepIdx % maxStep;
    ctx.strokeStyle = COL.ok; ctx.lineWidth = 2;
    ctx.strokeRect(ox + kc * cell - 1, oy + kr * cell - 1, cell * 3 + 2, cell * 3 + 2);
    // 右：输出 5×5
    const out = cv.conv(cv.img, cv.kernels[sel]);
    const mx = Math.max(...out.flat().map((v) => Math.abs(v))) || 1;
    const ox2 = ox + imgW + gap;
    for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
      const v = out[r][c] / mx;
      ctx.fillStyle = v >= 0 ? `rgba(53,208,127,${Math.abs(v) * 0.8})` : `rgba(255,90,60,${Math.abs(v) * 0.8})`;
      ctx.fillRect(ox2 + c * cell, oy + r * cell, cell - 2, cell - 2);
    }
    // 标签
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('输入 7×7', ox, 18);
    ctx.fillText('特征图 5×5', ox2, 18);
  }
  function refresh() { drawBoard(); $('nn19Kernel').textContent = sel; }
  function setK(k) { sel = k; refresh(); }
  $('nn19Run').addEventListener('click', async () => {
    for (let i = 0; i < 1; i++) { await raf(1200, (t) => { slide = easeOut(t); drawBoard(); }); }
    slide = 0; drawBoard();
  });
  $('nn19Prev').addEventListener('click', () => setK('sobelX'));
  $('nn19Blur').addEventListener('click', () => setK('blur'));
  $('nn19Edge').addEventListener('click', () => setK('edge'));
  refresh();
})();

/* ================================================================ 20 过拟合 == */
(() => {
  const board = $('nn20Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const of = makeOverfit();
  let deg = 1;

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 26;
    const X = (x) => pad + (x + 1) / 2 * (w - pad * 2);
    const Y = (y) => h - pad - (y + 1.4) / 2.8 * (h - pad * 2);
    const coef = of.curve[deg - 1].coef;
    // 画拟合曲线
    ctx.strokeStyle = COL.acc2; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i <= 100; i++) { const x = -1 + i * 2 / 100; const y = of.evalPoly(coef, x); ctx[i ? 'lineTo' : 'moveTo'](X(x), Y(Math.max(-1.4, Math.min(1.4, y)))); }
    ctx.stroke();
    // 真实曲线（虚线）
    ctx.strokeStyle = COL.text3; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.beginPath();
    for (let i = 0; i <= 100; i++) { const x = -1 + i * 2 / 100; ctx[i ? 'lineTo' : 'moveTo'](X(x), Y(of.trueFn(x))); }
    ctx.stroke(); ctx.setLineDash([]);
    // 训练点
    for (const p of of.train) { ctx.fillStyle = COL.blue; ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 3, 0, Math.PI * 2); ctx.fill(); }
    // 测试点
    for (const p of of.test) { ctx.strokeStyle = COL.ok; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 3, 0, Math.PI * 2); ctx.stroke(); }
    // 读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`多项式次数 ${deg}　训练 ${of.curve[deg - 1].train.toFixed(3)}　测试 ${of.curve[deg - 1].test.toFixed(3)}`, 14, 18);
  }
  function refresh() {
    const c = of.curve[deg - 1];
    $('nn20Deg').textContent = String(deg);
    $('nn20Train').textContent = c.train.toFixed(3);
    $('nn20Test').textContent = c.test.toFixed(3);
    drawBoard();
    const over = c.test > c.train * 1.5;
    $('nn20What').innerHTML = `次数 <b>${deg}</b>：训练 ${c.train.toFixed(3)}，测试 ${c.test.toFixed(3)}。` +
      (over ? '<br><span class="mini" style="color:var(--acc)">测试误差明显高于训练——过拟合了：它把噪声也背下来了。</span>' : '<br><span class="mini">测试还不错。</span>');
  }
  $('nn20DegSlider').addEventListener('input', (e) => { deg = +e.target.value; $('nn20DegO').textContent = deg; refresh(); });
  $('nn20Reset').addEventListener('click', () => { deg = 1; $('nn20DegSlider').value = 1; $('nn20DegO').textContent = '1'; refresh(); });
  refresh();
})();
