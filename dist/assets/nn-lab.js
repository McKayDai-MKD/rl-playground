import { $, COL } from './rl-core.js';
import { makeNeuron2D, makeXOR, makeBackprop, makeConv, makeOverfit } from './nn-math.js';

/* ================================================================ 神经网络实验 16–20 ==
   16 一个神经元 · 17 XOR（含「去掉隐藏层」对照）· 18 反向传播 · 19 卷积核 · 20 过拟合
   动效原则：每个数字变化都要有一个「看得见的动作」——线在转、点在飞、格子在亮。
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
function raf(ms, drawFn, cancel) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      if (cancel && cancel.d) { resolve(); return; }   // 动画被 reset 取消：立刻结束，不再画、不再排帧
      const t = Math.min(1, (performance.now() - t0) / ms);
      drawFn(t);
      if (t < 1) requestAnimationFrame(tick); else resolve();
    };
    requestAnimationFrame(tick);
  });
}
function countTo(el, from, to, ms, decimals) {
  if (!el) return;
  const dec = decimals == null ? 2 : decimals;
  const t0 = performance.now();
  const tick = () => {
    const t = Math.min(1, (performance.now() - t0) / ms);
    const e = easeOut(t);
    const v = from + (to - from) * e;
    el.textContent = dec === 0 ? Math.round(v).toString() : v.toFixed(dec);
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function badge(ctx, w, h, text, t) {
  const a = Math.min(1, t * 2.2), s = 0.7 + 0.3 * easeOut(Math.min(1, t * 2));
  ctx.save(); ctx.globalAlpha = a; ctx.translate(w / 2, h / 2); ctx.scale(s, s);
  const W = 210, H = 40;
  ctx.fillStyle = 'rgba(10,11,14,.86)'; ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(-W / 2, -H / 2, W, H, 10); ctx.fill(); ctx.stroke();
  ctx.fillStyle = COL.ok; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '700 13px ui-monospace,Menlo,monospace';
  ctx.fillText(text, 0, 0);
  ctx.restore();
  if (t > 0.15 && t < 0.95) {
    ctx.save(); ctx.globalAlpha = 1 - Math.min(1, (t - 0.15) / 0.8);
    ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.4;
    for (let i = 0; i < 12; i++) {
      const a2 = i / 12 * Math.PI * 2;
      const r1 = 120 + 40 * easeOut(Math.min(1, (t - 0.15) / 0.8)), r2 = r1 + 8;
      ctx.beginPath(); ctx.moveTo(w / 2 + Math.cos(a2) * r1 * 1.5, h / 2 + Math.sin(a2) * r1); ctx.lineTo(w / 2 + Math.cos(a2) * r2 * 1.5, h / 2 + Math.sin(a2) * r2); ctx.stroke();
    }
    ctx.restore();
  }
}
// 圆角矩形渐变底
function fillBg(ctx, w, h) {
  ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w * 0.5, h * 0.15, 10, w * 0.5, h * 0.15, w * 0.9);
  g.addColorStop(0, 'rgba(255,90,60,.045)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}

/* ================================================================ 16 一个神经元 == */
(() => {
  const board = $('nn16Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const nr = makeNeuron2D();
  let busy = false;
  const tok = { d: false };     // 取消令牌：reset 时置位，进行中的动画立刻结束
  let prevW = null;             // 上一次的权重（用于把「线挪动」演出来）
  let moveT = 1;
  let probGrid = null;          // 概率底图 {w1,w2,b,img}
  let haloA = 0;                // 新分对的点闪一下
  let showBadge = false, badgeT = 0;
  let miniBadge = false;
  const hist = [];
  // 画布的坐标映射（-1.35..1.35）
  const R = 1.35;
  const X = (v, w, pad) => pad + (v + R) / (2 * R) * (w - pad * 2);
  const Y = (v, h, pad) => h - pad - (v + R) / (2 * R) * (h - pad * 2);

  function buildProb(w1, w2, b, w, h, pad) {
    const n = 44;
    const off = document.createElement('canvas'); off.width = n; off.height = n;
    const c = off.getContext('2d'); const im = c.createImageData(n, n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = -R + (i + 0.5) / n * 2 * R, y = R - (j + 0.5) / n * 2 * R;
      const p = 1 / (1 + Math.exp(-(w1 * x + w2 * y + b)));
      const k = (j * n + i) * 4;
      // p>0.5 偏橙，p<0.5 偏蓝
      im.data[k] = p > 0.5 ? 255 : 90; im.data[k + 1] = p > 0.5 ? 90 : 162; im.data[k + 2] = p > 0.5 ? 60 : 255;
      im.data[k + 3] = Math.round(Math.abs(p - 0.5) * 2 * 46);
    }
    c.putImageData(im, 0, 0);
    return off;
  }
  function curW() {
    if (!prevW || moveT >= 1) return { w1: nr.w1, w2: nr.w2, b: nr.b };
    const t = easeInOut(moveT);
    return { w1: prevW.w1 + (nr.w1 - prevW.w1) * t, w2: prevW.w2 + (nr.w2 - prevW.w2) * t, b: prevW.b + (nr.b - prevW.b) * t };
  }
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    const pad = 30;
    const cw = curW();
    if (!probGrid || probGrid.key !== `${cw.w1.toFixed(3)}|${cw.w2.toFixed(3)}|${cw.b.toFixed(3)}`) {
      probGrid = { key: `${cw.w1.toFixed(3)}|${cw.w2.toFixed(3)}|${cw.b.toFixed(3)}`, img: buildProb(cw.w1, cw.w2, cw.b) };
    }
    ctx.save(); ctx.imageSmoothingEnabled = true;
    ctx.beginPath(); ctx.rect(pad, pad, w - pad * 2, h - pad * 2); ctx.clip();
    ctx.drawImage(probGrid.img, pad, pad, w - pad * 2, h - pad * 2);
    ctx.restore();
    // 坐标轴
    ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(-R, w, pad), Y(0, h, pad)); ctx.lineTo(X(R, w, pad), Y(0, h, pad)); ctx.moveTo(X(0, w, pad), Y(-R, h, pad)); ctx.lineTo(X(0, w, pad), Y(R, h, pad)); ctx.stroke();
    // 决策边界（裁剪到框内）：ax+by+c=0
    // 与四条边求交
    const a = cw.w1, b = cw.w2, c = cw.b;
    const pts = [];
    if (Math.abs(b) > 1e-9) { for (const xx of [-R, R]) { const yy = -(a * xx + c) / b; if (yy >= -R && yy <= R) pts.push([xx, yy]); } }
    if (Math.abs(a) > 1e-9) { for (const yy of [-R, R]) { const xx = -(b * yy + c) / a; if (xx >= -R && xx <= R) pts.push([xx, yy]); } }
    // 去重
    const uniq = []; for (const p of pts) if (!uniq.some((q) => Math.abs(q[0] - p[0]) < 1e-6 && Math.abs(q[1] - p[1]) < 1e-6)) uniq.push(p);
    if (uniq.length >= 2) {
      const [p1, p2] = [uniq[0], uniq[uniq.length - 1]];
      // 发光底线
      ctx.strokeStyle = 'rgba(255,90,60,.18)'; ctx.lineWidth = 10; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(X(p1[0], w, pad), Y(p1[1], h, pad)); ctx.lineTo(X(p2[0], w, pad), Y(p2[1], h, pad)); ctx.stroke();
      ctx.strokeStyle = COL.acc; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(X(p1[0], w, pad), Y(p1[1], h, pad)); ctx.lineTo(X(p2[0], w, pad), Y(p2[1], h, pad)); ctx.stroke(); ctx.lineCap = 'butt';
      // 法线小箭头（指向 1 类）
      const mx2 = (p1[0] + p2[0]) / 2, my2 = (p1[1] + p2[1]) / 2;
      const len = Math.hypot(a, b) || 1; const nx = a / len, ny = b / len;
      const ax = X(mx2 + nx * 0.18, w, pad), ay = Y(my2 + ny * 0.18, h, pad);
      ctx.fillStyle = COL.acc; ctx.beginPath(); ctx.arc(ax, ay, 3.2, 0, Math.PI * 2); ctx.fill();
    }
    // 散点：按「分对/分错」着色
    let correct = 0;
    for (const p of nr.pts) {
      const z = cw.w1 * p.x + cw.w2 * p.y + cw.b;
      const prob = 1 / (1 + Math.exp(-z));
      const pred = prob >= 0.5 ? 1 : 0;
      const ok = pred === p.label;
      if (ok) correct++;
      const px = X(p.x, w, pad), py = Y(p.y, h, pad);
      if (!ok) {
        // 分错的点：红环 + 抖动
        const jit = haloA > 0 ? Math.sin(haloA * 20) * 1.5 : 0;
        ctx.strokeStyle = 'rgba(255,90,60,.9)'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(px + jit, py, 6.5, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = p.label === 0 ? COL.blue : COL.acc;
      ctx.globalAlpha = ok ? 0.95 : 0.55;
      ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      if (haloA > 0 && ok && p._wasBad) {
        ctx.strokeStyle = COL.ok; ctx.globalAlpha = haloA * 0.8; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(px, py, 4 + (1 - haloA) * 12, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
      }
    }
    // 读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`w1=${cw.w1.toFixed(2)}  w2=${cw.w2.toFixed(2)}  b=${cw.b.toFixed(2)}`, 16, 20);
    ctx.textAlign = 'right';
    ctx.fillText(`loss ${nr.loss().toFixed(2)}  准确率 ${(nr.accuracy() * 100).toFixed(0)}%`, w - 16, 20);
    // 图例
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('● 蓝 = 0 类    ● 橙 = 1 类    ○ 红环 = 分错', 16, h - 10);
    // 小曲线：loss / 准确率
    const ch = 26, cx0 = w - 96, cy0 = 14;
    ctx.fillStyle = 'rgba(255,255,255,.035)'; ctx.fillRect(cx0, cy0, 80, ch);
    if (hist.length > 1) {
      ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.4; ctx.beginPath();
      const n = hist.length;
      hist.forEach((v, i) => { const px = cx0 + i / Math.max(1, n - 1) * 80, py = cy0 + ch - Math.min(1, v / 0.7) * (ch - 2) - 1; if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      ctx.stroke();
    }
    if (showBadge && badgeT > 0 && badgeT < 0.99) badge(ctx, w, h, '准确率 100% · 分开了', badgeT);
    else if (miniBadge) { ctx.fillStyle = COL.ok; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic'; ctx.fillText('✓ 100% · 分开了', w - 16, h - 30); }
  }
  function refresh() {
    const l = nr.loss(), a = nr.accuracy();
    $('nn16Loss').textContent = l.toFixed(3);
    $('nn16Acc').textContent = (a * 100).toFixed(0) + '%';
    $('nn16Epoch').textContent = String(nr.epoch);
    if ($('nn16W1')) { $('nn16W1').textContent = nr.w1.toFixed(2); $('nn16W2').textContent = nr.w2.toFixed(2); $('nn16B').textContent = nr.b.toFixed(2); $('nn16Bound').textContent = (Math.atan2(nr.w2, nr.w1) * 180 / Math.PI).toFixed(0) + '°'; }
    drawBoard();
  }
  async function step(n) {
    if (busy) return;
    busy = true; tok.d = false;
    try {
      // 记录「这一步之前」哪些点分错了
      for (const p of nr.pts) p._wasBad = (nr.forward(p) >= 0.5 ? 1 : 0) !== p.label;
      prevW = { w1: nr.w1, w2: nr.w2, b: nr.b };
      const before = { loss: nr.loss(), acc: nr.accuracy() };
      nr.trainMany(n || 1);
      hist.push(nr.loss());
      const after = { loss: nr.loss(), acc: nr.accuracy() };
      // 线旋转/平移的动画
      await raf(n > 1 ? 900 : 480, (t) => { moveT = t; haloA = 0; drawBoard(); }, tok);
      if (tok.d) return;
      moveT = 1; prevW = null;
      // 新分对的点闪一下
      await raf(420, (t) => { haloA = 1 - t; drawBoard(); }, tok);
      if (tok.d) return;
      haloA = 0;
      $('nn16What').innerHTML = `第 <b>${nr.epoch}</b> 轮：loss <b>${before.loss.toFixed(3)} → ${after.loss.toFixed(3)}</b>，准确率 <b>${(before.acc * 100).toFixed(0)}% → ${(after.acc * 100).toFixed(0)}%</b>。` +
        `<br><span class="mini">梯度下降：每个点算一下「它被分错多少」，把线往「错得少」的方向挪一点点。线转到「橙色在上、蓝色在下」就分开了。</span>`;
      refresh();
      if (after.acc >= 1 && !showBadge && n > 1) {
        showBadge = true; badgeT = 0;
        await raf(900, (t) => { badgeT = easeOut(t); if (t >= 1) badgeT = 1.02; drawBoard(); }, tok);
        if (tok.d) return;
        miniBadge = true; drawBoard();
      }
    } finally { busy = false; }
  }
  function reset() {
    tok.d = true;   // 取消进行中的动画
    nr.reset(); hist.length = 0; prevW = null; moveT = 1; probGrid = null; showBadge = false; miniBadge = false; haloA = 0;
    $('nn16What').innerHTML = '<span class="big">初始</span>一条「分反了」的线：橙色点是 1 类、蓝色是 0 类，线现在把它们分错了——注意那些红环标出的分错点。点「训练一步」看线转。';
    refresh();
  }
  // 端到端标签：让读者知道这一步在整条流水线的哪一环
  const e2eTag = () => {
    const tags = ['原始数据 → 输入', '前向', '误差', '反向', '更新'];
    const el = $('nn16E2E');
    if (el) el.textContent = '这条流水线：输入 → 前向 → 误差 → 反向 → 更新（本实验演示的是「前向 + 误差 + 反向 + 更新」，也就是训练的一步）';
  };
  e2eTag();
  $('nn16Train').addEventListener('click', () => step(1));
  $('nn16Run').addEventListener('click', () => step(20));
  $('nn16Reset').addEventListener('click', reset);
  reset();
})();

/* ================================================================ 17 XOR == */
(() => {
  const board = $('nn17Board'); if (!board) return;
  const ctx = board.getContext('2d');
  let xo = makeXOR();
  let busy = false;
  const tok = { d: false };     // 取消令牌：reset 时置位
  let grid = null;               // 概率底图
  let tween = 1;                 // 训练后边界过渡
  let gridPrev = null;
  let showBadge = false, badgeT = 0, miniBadge = false;
  const tmpC = document.createElement('canvas'); tmpC.width = 64; tmpC.height = 64;
  const tmpX = tmpC.getContext('2d');

  function buildGrid() {
    const n = 64; const im = tmpX.createImageData(n, n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = (i + 0.5) / n, y = (j + 0.5) / n;
      const p = xo.forward([x, y]).y;
      const k = (j * n + i) * 4;
      im.data[k] = p > 0.5 ? 53 : 255; im.data[k + 1] = p > 0.5 ? 208 : 90; im.data[k + 2] = p > 0.5 ? 127 : 60;
      im.data[k + 3] = Math.round(Math.min(1, Math.abs(p - 0.5) * 2.4) * 150);
    }
    tmpX.putImageData(im, 0, 0);
    const off = document.createElement('canvas'); off.width = n; off.height = n;
    off.getContext('2d').drawImage(tmpC, 0, 0);
    return off;
  }
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    const pad = 34;
    const cs = Math.min(w, h) - pad * 2;
    const ox = (w - cs) / 2, oy = (h - cs) / 2 + 6;
    ctx.save(); ctx.beginPath(); ctx.rect(ox, oy, cs, cs); ctx.clip();
    if (gridPrev && tween < 1) {
      ctx.globalAlpha = 1 - tween; ctx.imageSmoothingEnabled = true; ctx.drawImage(gridPrev, ox, oy, cs, cs);
      ctx.globalAlpha = tween; ctx.drawImage(grid, ox, oy, cs, cs); ctx.globalAlpha = 1;
    } else if (grid) { ctx.imageSmoothingEnabled = true; ctx.drawImage(grid, ox, oy, cs, cs); }
    // 网格线
    ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 2; i++) { const v = i / 2; ctx.beginPath(); ctx.moveTo(ox + cs * v, oy); ctx.lineTo(ox + cs * v, oy + cs); ctx.moveTo(ox, oy + cs * v); ctx.lineTo(ox + cs, oy + cs * v); ctx.stroke(); }
    ctx.restore();
    // 0.5 等值线：直接画决策边界
    ctx.strokeStyle = 'rgba(238,241,246,.55)'; ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let gy = 0; gy < 40; gy++) for (let gx = 0; gx < 40; gx++) {
      const x0 = gx / 40, x1 = (gx + 1) / 40, y0 = gy / 40, y1 = (gy + 1) / 40;
      const v00 = xo.forward([x0, y0]).y - 0.5, v10 = xo.forward([x1, y0]).y - 0.5, v11 = xo.forward([x1, y1]).y - 0.5, v01 = xo.forward([x0, y1]).y - 0.5;
      const seg = [];
      if ((v00 > 0) !== (v10 > 0)) { const t = v00 / (v00 - v10); seg.push([x0 + (x1 - x0) * t, y0]); }
      if ((v10 > 0) !== (v11 > 0)) { const t = v10 / (v10 - v11); seg.push([x1, y0 + (y1 - y0) * t]); }
      if ((v11 > 0) !== (v01 > 0)) { const t = v11 / (v11 - v01); seg.push([x1 - (x1 - x0) * t, y1]); }
      if ((v01 > 0) !== (v00 > 0)) { const t = v01 / (v01 - v00); seg.push([x0, y1 - (y1 - y0) * t]); }
      if (seg.length >= 2) { ctx.moveTo(ox + seg[0][0] * cs, oy + seg[0][1] * cs); ctx.lineTo(ox + seg[1][0] * cs, oy + seg[1][1] * cs); }
    }
    ctx.stroke();
    // 4 个点
    const P = (x, y) => ({ x: ox + cs * (0.18 + 0.64 * x), y: oy + cs * (0.18 + 0.64 * y) });
    xo.X.forEach((p, i) => {
      const q = P(p[0], p[1]);
      const yp = xo.forward(p).y;
      const ok = (yp >= 0.5 ? 1 : 0) === xo.Y[i];
      ctx.beginPath(); ctx.arc(q.x, q.y, 12, 0, Math.PI * 2);
      ctx.fillStyle = xo.Y[i] === 1 ? COL.ok : COL.acc; ctx.fill();
      ctx.strokeStyle = ok ? 'rgba(238,241,246,.85)' : '#ff2d2d'; ctx.lineWidth = ok ? 2 : 3; ctx.stroke();
      ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(xo.Y[i]), q.x, q.y);
      // 点的预测概率小字
      ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textBaseline = 'top';
      ctx.fillText(`p=${yp.toFixed(2)}`, q.x, q.y + 15);
    });
    // 标签
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('x₁→　↑x₂', ox, oy - 8);
    ctx.textAlign = 'right';
    ctx.fillText(xo.hidden ? '2 隐藏神经元（tanh）→ 弯曲边界' : '没有隐藏层 → 只能画一条直线', ox + cs, oy - 8);
    ctx.textAlign = 'left'; ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.fillText(`loss ${xo.loss().toFixed(3)}　准确率 ${(xo.accuracy() * 100).toFixed(0)}%`, 16, 20);
    ctx.textAlign = 'right';
    ctx.fillText(`第 ${xo.epoch} 轮`, w - 16, 20);
    if (showBadge && badgeT > 0 && badgeT < 0.99) badge(ctx, w, h, '4/4 全对 · 分开了', badgeT);
    else if (miniBadge) { ctx.fillStyle = COL.ok; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic'; ctx.fillText('✓ 4/4 全对', w - 16, h - 14); }
  }
  function refresh() {
    $('nn17Loss').textContent = xo.loss().toFixed(3);
    $('nn17Acc').textContent = (xo.accuracy() * 100).toFixed(0) + '%';
    $('nn17Epoch').textContent = String(xo.epoch);
    drawBoard();
  }
  async function step(n) {
    if (busy) return;
    busy = true; tok.d = false;
    try {
      gridPrev = grid; grid = null; const g0 = gridPrev;
      xo.trainMany(n || 1);
      grid = buildGrid();
      await raf(n > 1 ? 900 : 420, (t) => { tween = t; gridPrev = g0; drawBoard(); }, tok);
      if (tok.d) return;
      tween = 1; gridPrev = null; drawBoard();
      const all = xo.accuracy() === 1;
      $('nn17What').innerHTML = `第 <b>${xo.epoch}</b> 轮：4 个点里对了 <b>${xo.accuracy() * 4}/4</b>。` +
        (all
          ? '<br><span class="mini">看那条白线：它弯了。两个隐藏神经元各画一条直线，输出层把它们的投票组合成折线——这就是「多一层」的意义。</span>'
          : (xo.hidden
            ? '<br><span class="mini">继续训练，弯曲的边界还在成形。</span>'
            : '<br><span class="mini" style="color:var(--acc)">看见没：不管怎么训练，一条直线分不开对角——它在 25% 和 75% 之间来回卡住，永远到不了 100%。这就是 XOR 的死穴。</span>'));
      refresh();
      if (all && xo.hidden && !showBadge) {
        showBadge = true; badgeT = 0;
        await raf(900, (t) => { badgeT = easeOut(t); if (t >= 1) badgeT = 1.02; drawBoard(); }, tok);
        if (tok.d) return;
        miniBadge = true; drawBoard();
      }
    } finally { busy = false; }
  }
  function reset() {
    tok.d = true;   // 取消进行中的动画
    xo.reset(); grid = buildGrid(); gridPrev = null; tween = 1; showBadge = false; miniBadge = false;
    $('nn17What').innerHTML = '<span class="big">初始</span>XOR：两个 0 在左下/右上，两个 1 在左上/右下——<b>一条直线永远分不开</b>。点「训练」看隐藏层怎么学出弯曲的边界。';
    refresh();
  }
  function setHidden(on) {
    if (busy) return;
    xo = makeXOR({ hidden: on });
    $('nn17Hidden').classList.toggle('on', on);
    $('nn17NoHidden').classList.toggle('on', !on);
    if (!on) {
      $('nn17What').innerHTML = '<span class="big">没有隐藏层</span>只剩一条直线（w1·x1 + w2·x2 + b）。点「训练 200 步」，看它最多能对几个点——';
    } else {
      $('nn17What').innerHTML = '<span class="big">有隐藏层</span>两个 tanh 神经元先各画一条线，再投票。点「训练 200 步」看白线怎么弯。';
    }
    grid = buildGrid(); gridPrev = null; showBadge = false; refresh();
  }
  $('nn17Train').addEventListener('click', () => step(1));
  $('nn17Run').addEventListener('click', () => step(200));
  $('nn17Reset').addEventListener('click', reset);
  $('nn17Hidden').addEventListener('click', () => setHidden(true));
  $('nn17NoHidden').addEventListener('click', () => setHidden(false));
  reset();
})();

/* ================================================================ 18 反向传播 == */
(() => {
  const board = $('nn18Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const bp = makeBackprop();
  let last = null, busy = false;
  const tok = { d: false };    // 取消令牌：reset 时置位，进行中的动画立刻结束
  let phase = 0;               // 动画：0 前向从左到右 · 1 反向从右到左 · 2 权重更新
  let anim = null;             // {stage, t}
  let pulses = [];             // 当前运动的误差粒子
  let nodePulse = [0, 0, 0, 0, 0];

  function drawNode(x, y, label, val, color, r, glow) {
    ctx.beginPath(); ctx.arc(x, y, r || 19, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
    ctx.strokeStyle = 'rgba(10,11,14,.9)'; ctx.lineWidth = 1.5; ctx.stroke();
    if (glow > 0) {
      ctx.beginPath(); ctx.arc(x, y, (r || 19) + 5 + glow * 6, 0, Math.PI * 2);
      ctx.strokeStyle = color; ctx.globalAlpha = glow * 0.7; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y - 4);
    ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.fillText(val != null ? val.toFixed(2) : '', x, y + 7);
  }
  function geo(w, h) {
    const inX = 64, hidX = w / 2, outX = w - 64;
    const inY = [h / 2 - 56, h / 2 + 56], hidY = [h / 2 - 56, h / 2 + 56], outY = h / 2;
    return { inX, hidX, outX, inY, hidY, outY };
  }
  function layerWeights() {
    // 当前（或上一步前）权重，画在线上的粗细
    const wSrc = last && anim && anim.stage >= 2 ? last.before : (last ? last.before : bp);
    return { w1: wSrc.w1 || bp.w1, w2: wSrc.w2 || bp.w2 };
  }
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    const g = geo(w, h);
    const f = bp.forward();
    const lw = layerWeights();
    // 连线：粗细 = |权重|
    const link = (x1, y1, x2, y2, wv, grad) => {
      const base = 0.8 + Math.min(4, Math.abs(wv) * 3);
      ctx.strokeStyle = wv >= 0 ? 'rgba(238,241,246,.22)' : 'rgba(90,162,255,.28)';
      ctx.lineWidth = base; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      if (grad) {
        // 梯度小条：在线中点附近画一个十字箭头
        const mx2 = (x1 + x2) / 2, my2 = (y1 + y2) / 2;
        const d = Math.atan2(y2 - y1, x2 - x1);
        const gmag = Math.min(22, Math.abs(grad) * 30);
        ctx.strokeStyle = grad > 0 ? COL.acc : COL.ok; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(mx2, my2); ctx.lineTo(mx2 + Math.cos(d + Math.PI / 2) * (grad > 0 ? -gmag : gmag), my2 + Math.sin(d + Math.PI / 2) * (grad > 0 ? -gmag : gmag)); ctx.stroke();
      }
    };
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) link(g.inX + 19, g.inY[a], g.hidX - 19, g.hidY[b], lw.w1[a][b], last && anim && anim.stage >= 2 ? last.gw1[a][b] : 0);
    for (let b = 0; b < 2; b++) link(g.hidX + 19, g.hidY[b], g.outX - 19, g.outY, lw.w2[b], last && anim && anim.stage >= 2 ? last.gw2[b] : 0);
    // 前向流：当 anim.stage === 0 时，粒子从左到右
    if (anim && anim.stage === 0) {
      const t = anim.t;
      for (let b = 0; b < 2; b++) {
        const a = t; // 输入→隐藏
        for (let k = 0; k < 2; k++) {
          if (a > 0 && a < 1) { const px = (g.inX + 19) + ((g.hidX - 19) - (g.inX + 19)) * a; const py = g.inY[0] + (g.hidY[k] - g.inY[0]) * a; ctx.fillStyle = COL.warn; ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill(); }
          if (a > 0 && a < 1) { const px = (g.inX + 19) + ((g.hidX - 19) - (g.inX + 19)) * a; const py = g.inY[1] + (g.hidY[k] - g.inY[1]) * a; ctx.fillStyle = COL.warn; ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill(); }
        }
      }
    }
    // 节点
    drawNode(g.inX, g.inY[0], 'x1', bp.x[0], COL.blue, 19, nodePulse[0]);
    drawNode(g.inX, g.inY[1], 'x2', bp.x[1], COL.blue, 19, nodePulse[1]);
    drawNode(g.hidX, g.hidY[0], 'h1', f.h[0], COL.warn, 19, nodePulse[2]);
    drawNode(g.hidX, g.hidY[1], 'h2', f.h[1], COL.warn, 19, nodePulse[3]);
    drawNode(g.outX, g.outY, 'y', f.y, COL.ok, 21, nodePulse[4]);
    // 反向流：粒子从右往左 + 颜色红
    if (anim && anim.stage >= 1) {
      const t = anim.stage === 1 ? anim.t : 1;
      for (let k = 0; k < 2; k++) {
        const px = (g.outX - 19) + ((g.hidX + 19) - (g.outX - 19)) * t;
        const py = g.outY + (g.hidY[k] - g.outY) * t;
        ctx.fillStyle = COL.acc; ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(px, py, 3.6, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
        for (let a = 0; a < 2; a++) {
          const px2 = (g.hidX - 19) + ((g.inX + 19) - (g.hidX - 19)) * t;
          const py2 = g.hidY[k] + (g.inY[a] - g.hidY[k]) * t;
          ctx.fillStyle = COL.acc; ctx.globalAlpha = 0.75; ctx.beginPath(); ctx.arc(px2, py2, 3.2, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
        }
      }
    }
    // 目标标签
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const loss = last ? last.loss : null;
    let lossNow = null;
    if (loss != null) { const p = Math.min(1 - 1e-6, Math.max(1e-6, f.y)); lossNow = -(bp.target * Math.log(p) + (1 - bp.target) * Math.log(1 - p)); }
    ctx.fillText(`目标 ${bp.target}　预测 y=${f.y.toFixed(3)}` + (lossNow != null ? `　loss ${lossNow.toFixed(3)}` : ''), 16, 20);
    ctx.textAlign = 'right';
    ctx.fillText(`第 ${bp.epoch} 步`, w - 16, 20);
    // 阶段标签
    const stageTxt = anim ? (anim.stage === 0 ? '① 前向：从左到右算' : anim.stage === 1 ? '② 反向：误差从右往左传' : '③ 更新：权重沿梯度反方向挪') : '点「走一步」看前向 + 反向';
    ctx.textAlign = 'center'; ctx.fillStyle = anim ? COL.acc2 : COL.text3;
    ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.fillText(stageTxt, w / 2, h - 16);
    // 梯度读数
    if (last) {
      ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.fillStyle = COL.text3;
      ctx.fillText(`dOut=${last.dOut.toFixed(2)}  dH=[${last.dH[0].toFixed(2)}, ${last.dH[1].toFixed(2)}]`, 16, h - 34);
    }
  }
  function refresh() {
    const f = bp.forward();
    $('nn18Pred').textContent = f.y.toFixed(3);
    let lossNow = null;
    if (last) { const p = Math.min(1 - 1e-6, Math.max(1e-6, f.y)); lossNow = -(bp.target * Math.log(p) + (1 - bp.target) * Math.log(1 - p)); }
    $('nn18Loss').textContent = lossNow != null ? lossNow.toFixed(3) : '—';
    $('nn18Epoch').textContent = String(bp.epoch);
    if ($('nn18Grad')) {
      $('nn18Grad').innerHTML = last
        ? `w2 梯度 [${last.gw2[0].toFixed(2)}, ${last.gw2[1].toFixed(2)}]　` + `w1 梯度 [[${last.gw1[0][0].toFixed(2)}, ${last.gw1[0][1].toFixed(2)}], [${last.gw1[1][0].toFixed(2)}, ${last.gw1[1][1].toFixed(2)}]]` +
        `<br><span class="mini">w2: [${last.before.w2.map((v) => v.toFixed(2)).join(', ')}] → [${last.after.w2.map((v) => v.toFixed(2)).join(', ')}]　（更新 = 原值 − 0.5 × 梯度）</span>`
        : '<span class="mini">走一步后，这里会显示每个神经元的梯度，以及权重更新前后的值。</span>';
    }
    drawBoard();
  }
  async function step() {
    if (busy) return;
    busy = true; tok.d = false;
    try {
      last = bp.step();
      // 动画：前向 → 反向 → 更新（每阶段结束都检查是否已被 reset 取消）
      for (let s = 0; s < 3; s++) {
        if (tok.d) return;
        anim = { stage: s, t: 0 };
        nodePulse = [0, 0, 0, 0, 0];
        await raf(s === 0 ? 620 : s === 1 ? 700 : 520, (t) => {
          if (!anim) return;                       // 兜底：anim 已被 reset 置空
          anim.t = easeInOut(t);
          if (s === 0) { nodePulse[0] = nodePulse[1] = Math.max(0, 1 - t * 2); nodePulse[2] = nodePulse[3] = Math.max(0, Math.sin(t * Math.PI)); nodePulse[4] = Math.max(0, Math.sin(Math.max(0, (t - 0.5) * 2) * Math.PI / 2)); }
          if (s === 1) { nodePulse[4] = Math.max(0, 1 - t * 3); nodePulse[2] = nodePulse[3] = Math.sin(t * Math.PI); nodePulse[0] = nodePulse[1] = Math.sin(Math.max(0, t - 0.35) / 0.65 * Math.PI); }
          if (s === 2) { nodePulse = [0.3 * (1 - t), 0.3 * (1 - t), 0.3 * (1 - t), 0.3 * (1 - t), 0.3 * (1 - t)]; }
          drawBoard();
        }, tok);
      }
      if (tok.d) return;
      anim = null; nodePulse = [0, 0, 0, 0, 0];
      refresh();
      const l = last;
      $('nn18What').innerHTML = `<b>前向</b>：h1=${l.f.h[0].toFixed(2)}，h2=${l.f.h[1].toFixed(2)} → 输出 y=${l.f.y.toFixed(3)}，loss=${l.loss.toFixed(3)}。` +
        `<br><b>反向</b>：输出层误差 dOut=${l.dOut.toFixed(3)} → 隐藏层梯度 dH=[${l.dH[0].toFixed(2)}, ${l.dH[1].toFixed(2)}] → 权重按梯度反方向更新（线上的小横杠 = 梯度大小）。`;
    } finally { busy = false; anim = null; }
  }
  function reset() {
    tok.d = true;                 // 取消进行中的动画，step() 的 await 会立刻返回
    bp.reset(); last = null; anim = null; nodePulse = [0, 0, 0, 0, 0];
    $('nn18What').innerHTML = '<span class="big">初始</span>2 个输入 → 2 个隐藏 → 1 个输出。点「走一步」看一次前向 + 反向传播。';
    refresh();
  }
  $('nn18Train').addEventListener('click', step);
  $('nn18Reset').addEventListener('click', reset);
  if ($('nn18T1')) $('nn18T1').addEventListener('click', () => { tok.d = true; anim = null; bp.setTarget(1); $('nn18T1').classList.add('on'); $('nn18T0').classList.remove('on'); last = null; refresh(); });
  if ($('nn18T0')) $('nn18T0').addEventListener('click', () => { tok.d = true; anim = null; bp.setTarget(0); $('nn18T0').classList.add('on'); $('nn18T1').classList.remove('on'); last = null; refresh(); });
  reset();
})();

/* ================================================================ 19 卷积核 == */
(() => {
  const board = $('nn19Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const cv = makeConv();
  let sel = 'sobelX';
  let slide = 0;       // 0..1：已扫到哪一格（共 25 格）
  let busy = false;
  const tok = { d: false };     // 取消令牌：换卷积核 / 重来时置位
  let revealed = 0;    // 已揭示的特征图格子数
  let curCell = -1;

  const KNAME = { sobelX: 'Sobel-X（找竖直边缘）', sobelY: 'Sobel-Y（找水平边缘）', blur: '模糊（平均）', edge: '边缘（周围减中心）' };
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    const cell = Math.min(30, Math.floor((w - 70) / 12));
    const imgW = cell * 7, outW = cell * 5, gap = 34;
    const ox = (w - (imgW + gap + outW)) / 2, oy = 78;
    // 左：输入 7×7
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('输入 7×7（0/1 图案）', ox + imgW / 2, oy - 10);
    ctx.fillText('特征图 5×5', ox + imgW + gap + outW / 2, oy - 10);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const out = cv.conv(cv.img, cv.kernels[sel]);
    const mx = Math.max(...out.flat().map((v) => Math.abs(v))) || 1;
    // 核覆盖的 3×3：
    const total = 25;
    const stepIdx = Math.min(total - 1, Math.floor(slide * (total - 1) + 0.001));
    const curR = Math.floor(stepIdx / 5), curC = stepIdx % 5;
    // 输入格子
    for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
      const v = cv.img[r][c];
      const inK = slide > 0 || revealed > 0 ? (r >= curR && r < curR + 3 && c >= curC && c < curC + 3) : false;
      ctx.fillStyle = v ? (inK ? 'rgba(255,90,60,1)' : 'rgba(255,90,60,.78)') : (inK ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.035)');
      ctx.beginPath(); ctx.roundRect(ox + c * cell + 1, oy + r * cell + 1, cell - 3, cell - 3, 3); ctx.fill();
      if (v) { ctx.fillStyle = 'rgba(10,11,14,.75)'; ctx.font = 'bold 9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('1', ox + c * cell + cell / 2 - 0.5, oy + r * cell + cell / 2); }
    }
    // 卷积核窗口
    ctx.strokeStyle = COL.ok; ctx.lineWidth = 2.2;
    ctx.strokeRect(ox + curC * cell, oy + curR * cell, cell * 3, cell * 3);
    ctx.fillStyle = COL.ok; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`核 ${curR * 5 + curC + 1}/25`, ox + curC * cell + cell * 1.5, oy + curR * cell - 5);
    // 核小矩阵（底部）
    const ky = oy + imgW + 30;
    ctx.fillStyle = COL.text3; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('3×3 卷积核（权重）', ox, ky - 6);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const kv = cv.kernels[sel][i][j];
      const kx = ox + j * 30, kyy = ky + i * 24;
      ctx.fillStyle = kv > 0 ? `rgba(53,208,127,${0.15 + 0.5 * Math.min(1, kv / 2)})` : kv < 0 ? `rgba(255,90,60,${0.15 + 0.5 * Math.min(1, -kv / 2)})` : 'rgba(255,255,255,.04)';
      ctx.beginPath(); ctx.roundRect(kx, kyy, 26, 20, 4); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(kv), kx + 13, kyy + 11);
    }
    // 右：特征图 5×5
    const ox2 = ox + imgW + gap;
    for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
      const idx = r * 5 + c;
      const on = idx < revealed;
      const v = out[r][c] / mx;
      if (on) ctx.fillStyle = v >= 0 ? `rgba(53,208,127,${0.18 + Math.abs(v) * 0.75})` : `rgba(255,90,60,${0.18 + Math.abs(v) * 0.75})`;
      else ctx.fillStyle = 'rgba(255,255,255,.03)';
      ctx.beginPath(); ctx.roundRect(ox2 + c * cell + 1, oy + r * cell + 1, cell - 3, cell - 3, 3); ctx.fill();
      if (on && idx === revealed - 1) {
        ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.6;
        ctx.strokeRect(ox2 + c * cell, oy + r * cell, cell - 1, cell - 1);
      }
      if (on) { ctx.fillStyle = idx === revealed - 1 ? COL.text : COL.text2; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(out[r][c]), ox2 + c * cell + cell / 2 - 0.5, oy + r * cell + cell / 2); }
    }
    // 当前计算读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const cur = out[curR][curC];
    ctx.fillText(`当前格（第 ${curR + 1} 行 ${curC + 1} 列）：3×3 点乘求和 = ${cur}`, ox, h - 14);
    ctx.textAlign = 'right';
    ctx.fillText(KNAME[sel], w - 16, 20);
    if (revealed >= 25 && busy) {
      ctx.fillStyle = COL.ok; ctx.textAlign = 'left'; ctx.font = '700 11px ui-monospace,Menlo,monospace';
      ctx.fillText(`✓ 扫完 25 格：特征图里只留下「这种图案」`, ox, ky + 72);
    }
  }
  function refresh() { drawBoard(); $('nn19Kernel').textContent = sel; $('nn19Now').textContent = curCell >= 0 ? String(curCell) : '—'; }
  function setK(k) {
    tok.d = true;                 // 换卷积核：取消进行中的扫描
    sel = k; revealReset();
    ['Prev', 'Blur', 'Edge'].forEach((id) => { const b = $('nn19' + id); if (b) b.classList.remove('on'); });
    const map = { sobelX: 'nn19Prev', blur: 'nn19Blur', edge: 'nn19Edge' };
    if ($(map[k])) $(map[k]).classList.add('on');
    refresh();
    $('nn19What').innerHTML = `<span class="big">${KNAME[k]}</span>点「滑动扫描」：3×3 的框在 7×7 图上从左到右、从上到下滑，每盖住一块就做一次「逐位相乘再相加」，右边对应那一格就亮起来。`;
  }
  function revealReset() { revealed = 0; slide = 0; curCell = -1; }
  function reset19() {
    tok.d = true;                 // 重来：取消进行中的扫描
    revealReset(); refresh();
    $('nn19What').innerHTML = `<span class="big">${KNAME[sel]}</span>点「滑动扫描」：3×3 的框在 7×7 图上从左到右、从上到下滑，每盖住一块就做一次「逐位相乘再相加」，右边对应那一格就亮起来。`;
  }
  if ($('nn19Reset')) $('nn19Reset').addEventListener('click', reset19);
  $('nn19Run').addEventListener('click', async () => {
    if (busy) return;
    busy = true; tok.d = false; revealReset();
    try {
      const total = 25;
      await raf(2600, (t) => {
        const p = easeInOut(t) * total;
        const idx = Math.min(total - 1, Math.floor(p + 0.0001));
        slide = (idx + easeInOut(Math.min(1, (p - idx)))) / total;
        const newRev = Math.min(total, idx + 1);
        if (newRev > revealed) { revealed = newRev; curCell = null; }
        drawBoard();
      }, tok);
      if (tok.d) return;
      slide = 1; revealed = 25;
      $('nn19Now').textContent = String(cv.conv(cv.img, cv.kernels[sel])[4][4]);
      drawBoard();
      $('nn19What').innerHTML = `<span class="big">扫完了</span>同一个卷积核在整张图上「共用」——这就是卷积神经网络参数少、还能认出「边缘在哪」的原因。<br><span class="mini">换成「模糊」核：正数全变平均值，边缘就被抹平了；换成「边缘」核：周围亮中心暗的地方会被放大。</span>`;
    } finally { busy = false; }
  });
  $('nn19Prev').addEventListener('click', () => setK('sobelX'));
  $('nn19Blur').addEventListener('click', () => setK('blur'));
  $('nn19Edge').addEventListener('click', () => setK('edge'));
  setK('sobelX');
})();

/* ================================================================ 20 过拟合 == */
(() => {
  const board = $('nn20Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const of = makeOverfit();
  let deg = 1;
  let prevCoef = null;
  let morph = 1;               // 曲线切换动画
  let errAnim = 0;             // 误差曲线增长动画
  let showBadge = false, badgeT = 0;
  let animTok = { d: false };      // 取消令牌：拖动滑杆时换新令牌，旧的立即作废

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    fillBg(ctx, w, h);
    // 上半：曲线拟合区（约 62% 高）；下半：误差 bar
    const split = Math.round(h * 0.62);
    const pad = 28;
    const X = (x) => pad + (x + 1) / 2 * (w - pad * 2);
    const Y = (y) => split - 34 - (y + 1.4) / 2.8 * (split - 70);
    // 真实曲线（虚线）
    ctx.strokeStyle = 'rgba(238,241,246,.35)'; ctx.lineWidth = 1.4; ctx.setLineDash([4, 4]); ctx.beginPath();
    for (let i = 0; i <= 120; i++) { const x = -1 + i * 2 / 120; ctx[i ? 'lineTo' : 'moveTo'](X(x), Y(of.trueFn(x))); }
    ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('虚线 = 真实曲线  sin', w - pad, 18);
    // 拟合曲线（带切换动画）
    const cur = of.curve[deg - 1];
    const coefNow = cur.coef.map((v, i) => (prevCoef && morph < 1 ? prevCoef[i] + (v - prevCoef[i]) * easeOut(morph) : v));
    const coefLen = Math.max(cur.coef.length, prevCoef ? prevCoef.length : 0);
    ctx.strokeStyle = COL.acc; ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
      const x = -1 + i * 2 / 160;
      let y = 0, pw = 1; for (let k = 0; k < coefLen; k++) { const c = k < coefNow.length ? coefNow[k] : 0; y += c * pw; pw *= x; }
      ctx[i ? 'lineTo' : 'moveTo'](X(x), Y(Math.max(-1.45, Math.min(1.45, y))));
    }
    ctx.stroke();
    // 训练点（蓝实心）+ 测试点（绿空心）
    for (const p of of.train) { ctx.fillStyle = COL.blue; ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 4, 0, Math.PI * 2); ctx.fill(); }
    for (const p of of.test) { ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 3.4, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('● 训练点（10 个，有线）　○ 测试点（24 个，没参与）', pad, 18);
    // 分隔线
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, split); ctx.lineTo(w, split); ctx.stroke();
    // 下半：每种次数下训练/测试误差的柱
    const n = of.curve.length;
    const bw = (w - pad * 2) / n;
    const maxE = Math.max(...of.curve.map((c) => Math.max(c.train, c.test)));
    const baseY = h - 26;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
    ctx.fillText('次数↑ 时，训练误差（橙柱）越来越小，测试误差（绿柱）却先降后升', pad, split + 16);
    of.curve.forEach((c, i) => {
      const x = pad + i * bw + 3;
      const show = i < deg ? 1 : 0;   // 已经“走过”的次数才画
      if (!show) return;
      const hT = (c.train / maxE) * (baseY - split - 54);
      const hV = (c.test / maxE) * (baseY - split - 54);
      const e = i === deg - 1 ? easeOut(errAnim) : 1;
      const isCur = i === deg - 1;
      ctx.fillStyle = isCur ? COL.acc2 : 'rgba(255,90,60,.38)';
      ctx.fillRect(x + bw * 0.12, baseY - hT * e, bw * 0.3, hT * e);
      ctx.fillStyle = isCur ? COL.ok : 'rgba(53,208,127,.38)';
      ctx.fillRect(x + bw * 0.46, baseY - hV * e, bw * 0.3, hV * e);
      ctx.fillStyle = isCur ? COL.text : COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      ctx.fillText(String(i + 1), x + bw * 0.42, baseY + 14);
      if (isCur) {
        ctx.fillStyle = COL.acc2; ctx.textAlign = 'left'; ctx.fillText(c.train.toFixed(2), x + bw * 0.12, baseY - hT * e - 4);
        ctx.fillStyle = COL.ok; ctx.fillText(c.test.toFixed(2), x + bw * 0.46, baseY - hV * e - 4);
      }
    });
    // 曲线区数值
    const over = c_over(cur);
    ctx.textAlign = 'right'; ctx.font = '700 11px ui-monospace,Menlo,monospace';
    ctx.fillStyle = over ? COL.acc : COL.text2;
    ctx.fillText(`次数 ${deg} · 训练 ${cur.train.toFixed(3)} · 测试 ${cur.test.toFixed(3)}`, w - pad, split - 12);
    if (over) { ctx.fillStyle = COL.acc; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.fillText('测试误差明显高于训练 → 在背噪声', w - pad, split - 28); }
    if (showBadge && badgeT > 0 && badgeT < 0.99) badge(ctx, w, 96, '次数 3–5 最好 · 不欠也不过', Math.min(1, badgeT));
  }
  const c_over = (c) => c.test > c.train * 1.6;
  function refresh() {
    const c = of.curve[deg - 1];
    $('nn20Deg').textContent = String(deg);
    $('nn20Train').textContent = c.train.toFixed(3);
    $('nn20Test').textContent = c.test.toFixed(3);
    drawBoard();
    const over = c_over(c);
    let msg;
    if (deg <= 2) msg = `次数 <b>${deg}</b>：太简单了——曲线太「直」，训练和测试都还高（欠拟合）。`;
    else if (deg >= 6) msg = `次数 <b>${deg}</b>：训练 ${c.train.toFixed(3)} 已很低，但测试涨到 ${c.test.toFixed(3)}——<b>过拟合</b>：它把噪声也背下来了，换一批数据就不行。`;
    else msg = `次数 <b>${deg}</b>：训练 ${c.train.toFixed(3)}，测试 ${c.test.toFixed(3)}——刚刚好。`;
    $('nn20What').innerHTML = msg + `<br><span class="mini">训练误差一直降、测试误差先降后升；两条线开始「分叉」的那个点，就是过拟合的开始。</span>`;
    if (!showBadge && deg >= 3 && deg <= 5) { showBadge = true; badgeT = 0; raf(700, (t) => { badgeT = easeOut(t); if (t >= 1) badgeT = 1.02; drawBoard(); }, animTok); }
  }
  let lastDeg = 1;
  async function setDeg(d) {
    animTok.d = true;
    const tk = { d: false }; animTok = tk;
    prevCoef = of.curve[deg - 1].coef; lastDeg = deg; deg = d;
    $('nn20DegO').textContent = deg;
    morph = 0; errAnim = 0;
    refresh();
    await raf(520, (t) => { morph = t; errAnim = t; drawBoard(); }, tk);
    if (tk.d) return;
    morph = 1; errAnim = 1; prevCoef = null; refresh();
  }
  $('nn20DegSlider').addEventListener('input', (e) => { setDeg(+e.target.value); });
  $('nn20Reset').addEventListener('click', () => { animTok.d = true; $('nn20DegSlider').value = 1; prevCoef = null; morph = 1; errAnim = 1; deg = 1; $('nn20DegO').textContent = '1'; showBadge = false; refresh(); });
  refresh();
})();
