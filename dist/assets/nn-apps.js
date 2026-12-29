import { $, COL } from './rl-core.js';
import { makeSpam, makeDigits, makeSales, makeAutoenc, makeRecommender, makeDrive } from './nn-math.js';

/* ================================================================ 神经网络应用 21–26 ==
   21 垃圾邮件过滤 · 22 手写数字识别 · 23 销量预测 · 24 图片压缩
   25 电影推荐 · 26 小车自动驾驶（模仿学习）
   全部是「普通神经网络」：MLP / 自编码器 / Embedding — 不依赖强化学习、不联网。
   ================================================================================== */

const DPR = () => Math.min(2, window.devicePixelRatio || 1);
function sizeCanvas(c) {
  const dpr = DPR();
  const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  return [w, h];
}
const easeOutC = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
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
function countTo(el, from, to, ms, decimals) {
  if (!el) return;
  const dec = decimals == null ? 0 : decimals;
  const t0 = performance.now();
  const tick = () => {
    const t = Math.min(1, (performance.now() - t0) / ms);
    const e = easeOutC(t);
    el.textContent = (from + (to - from) * e).toFixed(dec);
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
// 达标徽章（画布内）
function badge(ctx, w, h, text, t) {
  const a = Math.min(1, t * 2.2);
  const s = 0.7 + 0.3 * easeOutC(Math.min(1, t * 2));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(w / 2, h / 2);
  ctx.scale(s, s);
  ctx.fillStyle = 'rgba(10,11,14,.78)';
  const tw = ctx.measureText(text).width;
  ctx.fillStyle = COL.ok;
  ctx.font = '700 15px ui-monospace,Menlo,monospace';
  const W = 190, H = 40;
  ctx.fillStyle = 'rgba(10,11,14,.85)'; ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(-W / 2, -H / 2, W, H, 10); ctx.fill(); ctx.stroke();
  ctx.fillStyle = COL.ok; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '700 13px ui-monospace,Menlo,monospace';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}
function spark(ctx, cx, cy, r, t, color, n) {
  // 小粒子爆开
  ctx.save();
  ctx.globalAlpha = 1 - t;
  ctx.strokeStyle = color || COL.ok; ctx.lineWidth = 1.4;
  for (let i = 0; i < (n || 8); i++) {
    const a = i / (n || 8) * Math.PI * 2 + 0.3;
    const r1 = r * (0.4 + 0.6 * easeOutC(t)), r2 = r1 + 5;
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); ctx.stroke();
  }
  ctx.restore();
}
// 通用「步表」渲染：renderSteps(box, n, current, onPick)
function renderSteps(box, n, current, onPick) {
  if (!box) return;
  box.innerHTML = Array.from({ length: n }, (_, i) => `<button type="button" class="st${current === i ? ' on' : ''}" data-i="${i}">${i + 1}</button>`).join('');
  box.querySelectorAll('button[data-i]').forEach((el) => el.addEventListener('click', () => onPick(+el.dataset.i)));
}

/* ================================================================ 21 垃圾邮件过滤 == */
(() => {
  const board = $('nn21Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const sp = makeSpam();
  const feats = sp.features;
  let sample = null;             // 当前检查的邮件 {x, y, p}
  let sampleIdx = -1;
  let epoch = 0, bestAcc = 0;
  let btnState = {};
  let pulses = [];               // 正在飞向输出的小点 {from, t}
  let ripple = null;             // 最后一层落点 {ok, t}
  let badgeT = 0, showBadge = false;
  let flyT = 0;                  // 0..1 训练时格子亮起的进度
  const hist = [];               // 每步准确率
  // 特征格子位置（左列）
  const G = (i) => {
    const [w, h] = sizeCanvas(board);
    const top = 58, btn = h - 56;
    const gap = Math.min(9, (btn - top) / feats.length - 20);
    const narrow = w < 430;
    return { x: narrow ? 18 : 44, y: top + i * (20 + gap), w: narrow ? Math.min(120, w * 0.33) : 150, h: 20 };
  };

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    const narrow = w < 430;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    // 输入特征
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(narrow ? '邮件里的词（1=出现）' : '邮件里出现的词（1 = 出现了）', narrow ? 16 : 22, 26);
    const x = sample ? sample.x : new Array(feats.length).fill(0);
    feats.forEach((name, i) => {
      const g = G(i);
      const on = x[i] === 1;
      const lit = flyT > 0 && i / feats.length <= flyT ? 1 : 0;
      ctx.fillStyle = on ? (lit ? 'rgba(255,90,60,.30)' : 'rgba(255,90,60,.16)') : 'rgba(255,255,255,.02)';
      ctx.strokeStyle = on ? COL.acc : COL.line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(g.x, g.y, g.w, g.h, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = on ? COL.text : COL.text3; ctx.font = '12px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(name, g.x + 10, g.y + g.h / 2 + 1);
      // 开/关指示灯
      ctx.beginPath(); ctx.arc(g.x + g.w - 12, g.y + g.h / 2, 4, 0, Math.PI * 2);
      ctx.fillStyle = on ? COL.acc : 'rgba(255,255,255,.10)'; ctx.fill();
    });
    // 隐藏层 4 个神经元（窄屏放在中间偏右，标题省略）
    const hx = narrow ? w * 0.60 : 300, hy = h * 0.48;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
    if (!narrow) ctx.fillText('隐藏层 4 个神经元', hx, 34);
    const hid = sample ? sp.net.forward(sample.x).h : [0, 0, 0, 0];
    hid.forEach((v, j) => {
      const cy = hy + (j - 1.5) * 52;
      const act = Math.abs(v);
      // 连线（从每个开着特征的格子过来）
      feats.forEach((_, i) => {
        if (x[i] !== 1) return;
        const g = G(i);
        ctx.strokeStyle = `rgba(255,90,60,${0.05 + 0.18 * (flyT > 0 ? Math.min(1, flyT * 2) : 0.4)})`;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(g.x + g.w, g.y + g.h / 2); ctx.quadraticCurveTo((g.x + g.w + hx) / 2, cy, hx - 16, cy); ctx.stroke();
      });
      ctx.beginPath(); ctx.arc(hx, cy, 15, 0, Math.PI * 2);
      ctx.fillStyle = v >= 0 ? `rgba(53,208,127,${0.15 + 0.6 * act})` : `rgba(255,90,60,${0.15 + 0.6 * act})`;
      ctx.fill();
      ctx.strokeStyle = v >= 0 ? COL.ok : COL.acc; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = COL.text; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(v.toFixed(1), hx, cy + 1);
    });
    // 输出
    const ox = narrow ? w - 44 : w - 96, oy = h * 0.48;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    if (!narrow) ctx.fillText('是垃圾邮件？', ox, 34);
    const p = sample ? sample.p : 0.5;
    const isSpam = p >= 0.5;
    ctx.beginPath(); ctx.arc(ox, oy, 30, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,.03)'; ctx.fill();
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 6; ctx.stroke();
    // 进度弧（0..1）
    ctx.beginPath(); ctx.arc(ox, oy, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
    ctx.strokeStyle = isSpam ? COL.acc : COL.ok; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt';
    ctx.fillStyle = COL.text; ctx.font = '700 17px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText((p * 100).toFixed(0) + '%', ox, oy);
    // 结论条
    if (sample) {
      ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textBaseline = 'alphabetic';
      const res = isSpam ? '判为垃圾邮件' : '判为正常邮件';
      const ok = (isSpam ? 1 : 0) === sample.y;
      ctx.fillStyle = ok ? COL.ok : COL.acc; ctx.textAlign = 'right';
      ctx.fillText(res + (ok ? ' ✓' : ' ✗'), w - 18, 60);
      ctx.fillStyle = COL.text3; ctx.textAlign = 'left';
      ctx.fillText('标准答案：' + (sample.y === 1 ? '垃圾邮件' : '正常邮件'), 22, h - 30);
    }
    // 飞行小点
    for (const pl of pulses) {
      const g = G(pl.from);
      const t = easeInOut(pl.t);
      const px = (g.x + g.w) * (1 - t) + (ox - 16) * t;
      const py = (g.y + g.h / 2) * (1 - t) + (oy - 10) * t;
      ctx.beginPath(); ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = pl.ok ? COL.ok : COL.acc; ctx.globalAlpha = 0.9; ctx.fill(); ctx.globalAlpha = 1;
    }
    // 落点 ripple
    if (ripple) {
      const r = 30 + ripple.t * 30;
      ctx.strokeStyle = ripple.ok ? COL.ok : COL.acc; ctx.globalAlpha = 1 - ripple.t; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(ox, oy, r, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (showBadge && badgeT > 0 && badgeT < 0.98) {
      badge(ctx, w, h, '准确率 ≥ 90% · 学会了', badgeT);
      if (badgeT > 0.1) { spark(ctx, w / 2 - 70, h / 2, 22, badgeT, COL.ok, 10); spark(ctx, w / 2 + 70, h / 2, 22, badgeT, COL.ok, 10); }
    } else if (showBadge) {
      ctx.fillStyle = COL.ok; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('✓ 准确率 ≥ 90%', w - 18, h - 30);
    }
    // 曲线底条（准确率）
    const ch = 18, cw = w - 44, cx0 = 22, cy0 = h - 18;
    ctx.fillStyle = 'rgba(255,255,255,.03)'; ctx.fillRect(cx0, cy0, cw, ch);
    if (hist.length > 1) {
      ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.6; ctx.beginPath();
      const n = hist.length, st = Math.max(1, Math.floor(n / 120));
      for (let i = 0; i < n; i += st) {
        const px = cx0 + (i / Math.max(1, n - 1)) * cw, py = cy0 + ch - hist[i] * ch;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }

  function refresh() {
    const acc = sp.net.accuracy(sp.data);
    const loss = sp.net.loss(sp.data);
    $('nn21Epoch').textContent = String(epoch);
    $('nn21Acc').textContent = (acc * 100).toFixed(0) + '%';
    $('nn21Loss').textContent = loss.toFixed(3);
    if (sample) {
      const f = sp.net.forward(sample.x);
      sample.p = f.y[0];
    }
    drawBoard();
    const fml = $('nn21Fml');
    if (fml) fml.textContent = `p = σ( ${sp.net.b2[0].toFixed(2)} + Σ w·h )　每步全量梯度下降 (lr=0.5)`;
  }

  function fillFeatures(idx) {
    const s = sp.data[idx];
    sample = { x: s.x, y: s.y, p: sp.net.forward(s.x).y[0] };
    sampleIdx = idx;
    // 按钮状态
    feats.forEach((_, i) => { const b = $(`nn21F${i}`); if (b) b.classList.toggle('on', s.x[i] === 1); });
  }
  // 绑定特征按钮（由页面里的按钮 onclick 调）
  window.__nn21Pulse = (from, ok) => {
    pulses.push({ from, t: 0, ok });
    drawBoard();
    raf(420, (t) => { pulses[0] && (pulses[0].t = easeOutC(t)); drawBoard(); }).then(() => { pulses = []; ripple = { ok, t: 0 }; return raf(380, (t) => { ripple.t = t; drawBoard(); }); }).then(() => { ripple = null; drawBoard(); });
  };

  async function step(k) {
    if (btnState.busy) return;
    btnState.busy = true;
    const accBefore = sp.net.accuracy(sp.data);
    sp.net.trainMany(sp.data, k);
    epoch += k;
    hist.push(sp.net.accuracy(sp.data));
    // 逐格亮起（flyT 0→1）
    await raf(520, (t) => { flyT = t; drawBoard(); });
    flyT = 0;
    // 飞线：当前样本里开着的词，各飞一颗小点去输出
    if (sample) {
      const onIdx = feats.map((_, i) => sample.x[i] === 1 ? i : -1).filter((i) => i >= 0);
      const flights = onIdx.map((i) => ({ from: i, t: 0, ok: sample.p >= 0.5 }));
      for (let j = 0; j < 2; j++) {
        await raf(260, (t) => { pulses = flights.map((f) => ({ ...f, t: Math.min(1, (j + t) / 2) })); drawBoard(); });
      }
      pulses = [];
    }
    const acc = sp.net.accuracy(sp.data);
    if (acc > bestAcc) bestAcc = acc;
    refresh();
    if (sample) fillFeatures(sampleIdx);
    const crossed = accBefore < 0.9 && acc >= 0.9;
    if (crossed && !showBadge) {
      showBadge = true; badgeT = 0;
      await raf(700, (t) => { badgeT = easeOutC(t) * 0.99; if (t >= 1) badgeT = 1; drawBoard(); });
      if (!btnState.textSet) {
        $('nn21What').innerHTML = `<b>准确率 ${(acc * 100).toFixed(0)}% ≥ 90%</b>：模型已经分对了 8 成以上的邮件。<br>` + whyText();
        btnState.textSet = true;
      }
    } else if (sample) {
      $('nn21What').innerHTML = whyText();
    }
    renderSteps($('nn21Gens'), hist.length, hist.length - 1, (i) => {});
    btnState.busy = false;
  }
  function whyText() {
    if (!sample) return '';
    const parts = feats.map((f, i) => sample.x[i] ? `${f}` : '').filter(Boolean).join('、') || '没有命中任何词';
    const res = sample.p >= 0.5 ? '垃圾邮件' : '正常邮件';
    const ok = (sample.p >= 0.5 ? 1 : 0) === sample.y;
    return `这封邮件里出现了：<b>${parts}</b>。网络输出 <b>${(sample.p * 100).toFixed(0)}%</b> → 判为「${res}」${ok ? ' ✓' : ' ✗（答错了）'}。` +
      `<br><span class="mini">它只认这 8 个词出现没出现——不是真懂语言。这叫「词袋 + 小神经网络」。</span>`;
  }
  async function sampleNext() {
    // 训练没开始时，点这个 = 换一封邮件；训练后也换。
    fillFeatures((sampleIdx + 1) % sp.data.length);
    if (!btnState.firstDone) { $('nn21What').innerHTML = '<span class="big">先看一封</span>' + whyText(); btnState.firstDone = true; }
    refresh();
  }
  function reset() {
    sp.net.reset(); epoch = 0; bestAcc = 0; hist.length = 0; showBadge = false; badgeT = 0; pulses = []; ripple = null; flyT = 0; btnState = {};
    fillFeatures(0);
    $('nn21What').innerHTML = '<span class="big">初始</span>权重是随机的——点「看一封邮件」看它现在怎么猜，再点「训练 1 步」看它学会。';
    $('nn21Gens').innerHTML = '';
    refresh();
  }
  $('nn21Step').addEventListener('click', async () => { fillFeatures(sampleIdx < 0 ? 0 : sampleIdx); refresh(); await step(1); });
  $('nn21Run').addEventListener('click', async () => { fillFeatures(sampleIdx < 0 ? 0 : sampleIdx); refresh(); await step(8); });
  $('nn21Next').addEventListener('click', sampleNext);
  $('nn21Reset').addEventListener('click', reset);
  // 特征开关按钮
  feats.forEach((f, i) => {
    const b = $(`nn21F${i}`);
    if (b) b.addEventListener('click', () => {
      if (!sample) return;
      sample.x[i] = sample.x[i] ? 0 : 1;
      b.classList.toggle('on', sample.x[i] === 1);
      if (sampleIdx >= 0) sp.data[sampleIdx].x = sample.x;
      refresh();
      $('nn21What').innerHTML = whyText();
      window.__nn21Pulse(i, sample.p >= 0.5);
    });
  });
  reset();
})();

/* ================================================================ 22 手写数字识别 == */
(() => {
  const board = $('nn22Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const dg = makeDigits();
  let epoch = 0, busy = false;
  let curTest = 0;
  let seen = 0;                     // 动画进度：已扫描的像素数
  let scanT = 0;
  let confidence = 0;               // 0..1
  let flash = 0, flashOk = false;
  let showBadge = false, badgeT = 0;
  let mode = 'test';                // test | train
  let guess = -1;
  let samples = [];                 // 最近看到的 test 样本

  function cellPos(i, ox, oy, cell) { return [ox + (i % 4) * cell, oy + Math.floor(i / 4) * cell]; }
  function drawGrid(g, ox, oy, cell, opts) {
    opts = opts || {};
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
      const v = g[r][c];
      const idx = r * 4 + c;
      const lit = opts.scan != null && idx <= opts.scan;
      if (opts.scan != null && !lit) { ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1; ctx.strokeRect(ox + c * cell, oy + r * cell, cell - 2, cell - 2); continue; }
      const a = 0.08 + v * 0.92;
      ctx.fillStyle = `rgba(238,241,246,${lit ? a : 0.08 + v * 0.25})`;
      ctx.fillRect(ox + c * cell, oy + r * cell, cell - 2, cell - 2);
      if (lit && v > 0.5 && opts.flash) {
        ctx.fillStyle = opts.flashOk ? 'rgba(53,208,127,.35)' : 'rgba(255,90,60,.35)';
        ctx.fillRect(ox + c * cell, oy + r * cell, cell - 2, cell - 2);
      }
    }
    // 外框
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    ctx.strokeRect(ox - 2, oy - 2, cell * 4 + 2, cell * 4 + 2);
  }
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const cell = Math.min(44, (h - 130) / 4);
    const ox = 44, oy = 52;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(mode === 'train' ? '训练样本（它正在学）' : '这张图长这样 · 4×4 像素', ox - 22, 34);
    void 0;
    const cur = mode === 'train' ? dg.train[curTest % dg.train.length] : dg.test[curTest % dg.test.length];
    drawGrid(cur.px, ox, oy, cell, { scan: seen > 0 ? seen : 0, flash: flash > 0 ? flash : 0, flashOk: flashOk });
    // 像素扫描线（当前扫到哪一格）
    if (seen > 0 && seen < 16) {
      const [sx, sy] = cellPos(seen, ox, oy, cell);
      ctx.fillStyle = COL.acc; ctx.fillRect(sx, sy + cell - 4, cell - 2, 2);
    }
    // 输出：两个分数条
    const f = dg.net.forward(cur.x);
    const pr = f.y;
    const bx = ox + cell * 4 + 60, by = oy + 6;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
    ctx.fillText('它认成了', bx, 34);
    ['0', '1'].forEach((lab, k) => {
      const yy = by + k * 58;
      ctx.fillStyle = COL.text2; ctx.font = '700 20px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(lab, bx, yy + 18);
      const bw = Math.min(170, w - bx - 64);
      ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(bx + 26, yy + 8, bw, 18, 5); ctx.fill();
      const fill = pr[k];
      const isGuess = k === guess;
      ctx.fillStyle = isGuess ? (flashOk ? COL.ok : COL.acc) : 'rgba(154,164,180,.45)';
      ctx.beginPath(); ctx.roundRect(bx + 26, yy + 8, Math.max(2, bw * fill), 18, 5); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = '12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText((fill * 100).toFixed(0) + '%', bx + 26 + bw + 8, yy + 18);
    });
    // 结论
    if (guess >= 0) {
      const ok = guess === cur.y;
      ctx.fillStyle = ok ? COL.ok : COL.acc; ctx.font = '700 13px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillText((ok ? '✓ ' : '✗ ') + `它说是 ${guess}，其实是 ${cur.y}`, w - 20, 34);
    }
    if (flash > 0) {
      ctx.strokeStyle = flashOk ? COL.ok : COL.acc; ctx.globalAlpha = flash; ctx.lineWidth = 2.5;
      ctx.strokeRect(ox - 5, oy - 5, cell * 4 + 8, cell * 4 + 8); ctx.globalAlpha = 1;
    }
    // 下方：训练集/测试集 这两排小图（最近看过的样本）
    const ty = oy + cell * 4 + 30;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`测试集准确率 ${(dg.net.accuracy(dg.test) * 100).toFixed(0)}% · 训练集 ${(dg.net.accuracy(dg.train) * 100).toFixed(0)}%`, ox - 22, ty + 6);
    // 最近 6 个测试样本小图
    const mini = 13;
    const list = samples.length ? samples.slice(-6) : [];
    list.forEach((s, i) => {
      const mx2 = ox + i * (mini + 8), my2 = ty + 16;
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
        ctx.fillStyle = `rgba(238,241,246,${0.06 + s.px[r][c] * 0.7})`;
        ctx.fillRect(mx2 + c * mini / 4, my2 + r * mini / 4, mini / 4 - 0.6, mini / 4 - 0.6);
      }
      ctx.fillStyle = s.ok ? COL.ok : COL.acc; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText(s.ok ? '✓' : '✗', mx2 + mini + 2, my2 + 11);
    });
    if (showBadge && badgeT < 0.98) {
      badge(ctx, w, h, '测试集 ≥ 85% · 认熟了', badgeT);
      if (badgeT > 0.1) { spark(ctx, w / 2 - 70, h / 2, 22, badgeT, COL.ok, 10); spark(ctx, w / 2 + 70, h / 2, 22, badgeT, COL.ok, 10); }
    }
    if (showBadge && badgeT >= 0.98) { ctx.fillStyle = COL.ok; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText('✓ 测试集 ≥ 85% · 认熟了', 22, 20); }
  }
  function refresh() {
    $('nn22Epoch').textContent = String(epoch);
    $('nn22TrainAcc').textContent = (dg.net.accuracy(dg.train) * 100).toFixed(0) + '%';
    $('nn22TestAcc').textContent = (dg.net.accuracy(dg.test) * 100).toFixed(0) + '%';
    drawBoard();
  }
  async function recognize(i, opts) {
    opts = opts || {};
    busy = true;
    curTest = i; mode = 'train'; // 先不改模式，用同一条路径扫 train/test
    const sample = opts.sample || dg.test[i % dg.test.length];
    mode = opts.sample ? 'train' : 'test';
    guess = -1; flash = 0; seen = 0;
    // 锯齿扫描：像素一格一格亮
    await raf(560, (t) => {
      seen = Math.min(16, Math.floor(t * 17));
      drawBoard();
    });
    // 等一帧，让概率条的数字有点「落定」的感觉
    await raf(160, (t) => { drawBoard(); });
    const f = dg.net.forward(sample.x);
    guess = f.y[1] > f.y[0] ? 1 : 0;
    const ok = guess === sample.y;
    flashOk = ok; flash = 1;
    samples.push({ px: sample.px, ok, y: sample.y });
    await raf(520, (t) => { flash = Math.sin((1 - t) * Math.PI) * 0.9 + 0.1 * (1 - t); drawBoard(); });
    flash = 0;
    busy = false;
    const acc = dg.net.accuracy(dg.test);
    if (acc >= 0.85 && !showBadge) {
      showBadge = true;
      await raf(700, (t) => { badgeT = easeOutC(t); drawBoard(); });
    }
    drawBoard();
  }
  async function learn(k) {
    if (busy) return;
    busy = true;
    const before = dg.net.accuracy(dg.test);
    // 逐个训练样本：亮一下「它在学」
    const n = Math.min(k, 8);
    for (let j = 0; j < n; j++) {
      const s = dg.train[(epoch + j) % dg.train.length];
      curTest = (epoch + j) % dg.train.length;
      mode = 'train'; seen = 16; guess = -1; flash = 0;
      drawBoard();
      dg.net.trainOne(dg.train);
      epoch++;
      await raf(170, (t) => {
        flash = Math.sin(t * Math.PI) * 0.8; flashOk = true; guess = s.y;
        // 同时让该样本在画布上「吸」进网络
        drawBoard();
      });
      flash = 0; guess = -1;
    }
    mode = 'test';
    refresh();
    const acc = dg.net.accuracy(dg.test);
    $('nn22What').innerHTML = `训练了 <b>${epoch}</b> 步：训练集 ${(dg.net.accuracy(dg.train) * 100).toFixed(0)}%，测试集 <b>${(acc * 100).toFixed(0)}%</b>。` +
      `<br><span class="mini">每步把 40 张图过一遍、算梯度、调一点权重——就像人看过几百遍「0 和 1 长得不一样」。</span>`;
    if (acc >= 0.85 && !showBadge) {
      showBadge = true;
      await raf(700, (t) => { badgeT = easeOutC(t); drawBoard(); });
    }
    busy = false;
  }
  $('nn22Learn').addEventListener('click', () => learn(8));
  $('nn22Try').addEventListener('click', () => { if (!busy) recognize(Math.floor(Math.random() * dg.test.length)); });
  $('nn22Reset').addEventListener('click', () => {
    dg.net.reset(); epoch = 0; guess = -1; flash = 0; seen = 0; showBadge = false; samples = []; mode = 'test';
    $('nn22What').innerHTML = '<span class="big">初始</span>一个没训练过的网络，看它认图基本靠猜（准确率 ~50%）。先点「训练 8 步」看它记住图形。';
    refresh();
  });
  refresh();
})();

/* ================================================================ 23 销量预测 == */
(() => {
  const board = $('nn23Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const sa = makeSales();
  let epoch = 0, busy = false;
  let predOverlay = 0;          // 0..1 预测点的出现进度
  let bestTest = 9, showBadge = false, badgeT = 0;
  const hist = [];
  const D = sa.test.map((d, i) => ({ pred: sa.denorm(sa.forward(d.x).y), true: sa.denorm(d.y), x: 30 + i }));

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = { l: 44, r: 14, t: 34, b: 44 };
    const X = (t) => pad.l + (t / (sa.raw.length - 1)) * (w - pad.l - pad.r);
    const vmin = 8, vmax = Math.max(...sa.raw) + 8;
    const Y = (v) => h - pad.b - ((v - vmin) / (vmax - vmin)) * (h - pad.t - pad.b);
    // 网格
    ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1;
    for (let v = 10; v <= vmax; v += 10) { ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke(); ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(v, pad.l - 6, Y(v)); }
    // 训练区 / 测试区分隔
    const xSep = X(30);
    ctx.setLineDash([3, 4]); ctx.strokeStyle = COL.line2; ctx.beginPath(); ctx.moveTo(xSep, pad.t); ctx.lineTo(xSep, h - pad.b); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('训练区（前 30 周，用来学）', pad.l + 4, pad.t - 8);
    ctx.fillStyle = COL.warn; ctx.fillText('测试区（后 10 周，用来考）', xSep + 8, pad.t - 8);
    // 真实销量
    ctx.strokeStyle = COL.text2; ctx.lineWidth = 1.6; ctx.beginPath();
    sa.raw.forEach((v, i) => { const px = X(i), py = Y(v); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
    ctx.stroke();
    sa.raw.forEach((v, i) => {
      ctx.beginPath(); ctx.arc(X(i), Y(v), i < 30 ? 2.2 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = i < 30 ? COL.text2 : COL.warn; ctx.fill();
    });
    // 预测点（测试区）
    const f = sa.forward(sa.test[0].x);
    const pred = sa.denorm(f.y);
    if (predOverlay > 0) {
      ctx.strokeStyle = COL.ok; ctx.lineWidth = 2; ctx.beginPath();
      let started = false;
      for (let i = 0; i < sa.test.length; i++) {
        const pt = sa.test[i];
        const px = X(30 + i), py = Y(D[i].pred);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      for (let i = 0; i < sa.test.length; i++) {
        ctx.beginPath(); ctx.arc(X(30 + i), Y(D[i].pred), 3.4 + 1.4 * Math.sin(Math.sin(i * 1.7) * 0.5 + 1), 0, Math.PI * 2);
        ctx.fillStyle = COL.ok; ctx.fill();
        // 误差竖线（预测 vs 真实）
        ctx.strokeStyle = 'rgba(53,208,127,.28)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(X(30 + i), Y(D[i].pred)); ctx.lineTo(X(30 + i), Y(D[i].true)); ctx.stroke();
      }
    }
    // 当前要预测的那一周：高亮框
    const curX = X(30), curY = Y(D[0].pred);
    ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(curX, curY, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = COL.ok; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(`预测 ${D[0].pred.toFixed(1)}`, curX + 10, curY - 10);
    ctx.fillStyle = COL.text3; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`第 31 周：网络给 ${pred.toFixed(1)}，真实是 ${sa.raw[30].toFixed(1)}（误差 ${Math.abs(pred - sa.raw[30]).toFixed(1)}）`, pad.l, h - 12);
    if (showBadge) {
      badge(ctx, w, h, '测试误差 < 0.15 · 学到了规律', badgeT);
      if (badgeT > 0.1) { spark(ctx, w / 2 - 70, h / 2, 22, badgeT, COL.ok, 10); spark(ctx, w / 2 + 70, h / 2, 22, badgeT, COL.ok, 10); }
    }
  }
  function refresh() {
    const tr = sa.mse(sa.train), te = sa.mse(sa.test);
    $('nn23Epoch').textContent = String(epoch);
    $('nn23TrainMse').textContent = tr.toFixed(3);
    $('nn23TestMse').textContent = te.toFixed(3);
    $('nn23Pred').textContent = sa.denorm(sa.forward(sa.test[0].x).y).toFixed(1);
    drawBoard();
    $('nn23What').innerHTML = `第 <b>${epoch}</b> 步：训练误差 ${tr.toFixed(3)}，测试误差 <b>${te.toFixed(3)}</b>。` +
      `<br><span class="mini">每个误差都是「标准化后的平方差」，越小越准。继续训练到一定步数，测试误差反而开始上升（过拟合）。</span>`;
  }
  async function train(k) {
    if (busy) return;
    busy = true;
    const steps = Math.min(k, 6);
    for (let j = 0; j < steps; j++) {
      sa.trainOne(sa.train); epoch++;
      hist.push(sa.mse(sa.test));
      predOverlay = Math.min(1, predOverlay + 0.22);
      drawBoard();
      await raf(60, () => {});
    }
    // D 数组（预测位置）在 train 后更新
    sa.test.forEach((d, i) => { D[i].pred = sa.denorm(sa.forward(d.x).y); });
    const te = sa.mse(sa.test);
    if (te < bestTest) bestTest = te;
    refresh();
    if (te < 0.15 && !showBadge) {
      showBadge = true;
      await raf(700, (t) => { badgeT = easeOutC(t); drawBoard(); });
    }
    busy = false;
  }
  $('nn23Train').addEventListener('click', () => train(1));
  $('nn23Train2').addEventListener('click', () => train(10));
  $('nn23Reset').addEventListener('click', () => {
    sa.reset(); epoch = 0; predOverlay = 0; bestTest = 9; showBadge = false; hist.length = 0;
    sa.test.forEach((d, i) => { D[i].pred = sa.denorm(sa.forward(d.x).y); });
    $('nn23What').innerHTML = '<span class="big">初始</span>网络还什么都不会：预测线几乎是一条水平线（全猜成平均值）。';
    refresh();
  });
  refresh();
})();

/* ================================================================ 24 图片压缩 == */
(() => {
  const board = $('nn24Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const ae = makeAutoenc();
  let epoch = 0, busy = false;
  let codeX = 0, codeY = 0;         // 中间 2 个数的显示位置（动画中变化）
  let morph = 0;                     // 0..1 重构图与原图的「扫描对比」进度
  let showBadge = false, badgeT = 0;
  let codePulse = 0;

  function drawImg(px, ox, oy, size, reveal) {
    const cs = size / 8;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      if (reveal != null && (r * 8 + c) / 64 > reveal) { continue; }
      const v = px[r * 8 + c];
      const g = Math.round(20 + v * 225);
      ctx.fillStyle = `rgb(${g},${g},${g})`;
      ctx.fillRect(ox + c * cs, oy + r * cs, cs - 0.6, cs - 0.6);
    }
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1; ctx.strokeRect(ox - 2, oy - 2, size + 2, size + 2);
  }
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const size = Math.min(150, (h - 100) / 1.0);
    const ox = 46, oy = 44;
    const f = ae.forward();
    const xh = f.xh;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('原图 8×8', ox - 22, 30);
    ctx.fillText('解码回来', ox - 22 + size + 110, 30);
    // 原图
    drawImg(ae.img, ox, oy, size, null);
    // 解码图
    const ox2 = ox + size + 110;
    drawImg(xh, ox2, oy, size, morph < 1 ? morph : null);
    if (morph < 1 && morph > 0) {
      ctx.strokeStyle = COL.acc; ctx.lineWidth = 2;
      const rr = Math.floor(morph * 8);
      ctx.strokeRect(ox2 - 3, oy + rr * (size / 8) - 1, size + 4, size / 8 + 2);
    }
    // 中间：2 个压缩数字
    const mx = ox + size + 52, my = oy + size / 2;
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(ox + size + 8, my); ctx.lineTo(mx - 26, my); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(mx + 26, my); ctx.lineTo(ox2 - 6, my); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,.04)'; ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.roundRect(mx - 26, my - 24, 52, 48, 9); ctx.fill(); ctx.stroke();
    ctx.fillStyle = COL.acc; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(codeX.toFixed(2), mx, my - 8);
    ctx.fillText(codeY.toFixed(2), mx, my + 9);
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.fillText('z', mx, my + 30);
    // 压缩条
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('原始 64 个数 → 中间只剩 2 个数 → 解码还原', 24, h - 30);
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.fillText(`重构误差 MSE ${ae.mse().toFixed(4)}（越小越像）`, 24, h - 12);
    if (codePulse > 0) { spark(ctx, mx, my, 34, 1 - codePulse, COL.acc, 8); }
    if (showBadge) {
      badge(ctx, w, h, 'MSE < 0.01 · 压到位了', badgeT);
      if (badgeT > 0.1) { spark(ctx, w / 2 - 70, h / 2, 22, badgeT, COL.ok, 10); spark(ctx, w / 2 + 70, h / 2, 22, badgeT, COL.ok, 10); }
    }
  }
  function refresh() {
    const f = ae.forward();
    codeX = f.z[0]; codeY = f.z[1];
    $('nn24Epoch').textContent = String(epoch);
    $('nn24Mse').textContent = ae.mse().toFixed(4);
    drawBoard();
    $('nn24What').innerHTML = `第 <b>${epoch}</b> 步：中间 2 个数变成了 <b>(${f.z[0].toFixed(2)}, ${f.z[1].toFixed(2)})</b>，还原误差 ${ae.mse().toFixed(4)}。` +
      `<br><span class="mini">这条通路叫「自编码器」：压缩那半段学「抓重点」，解码那半段学「照着重点画回来」。它没有标签，自己跟自己学。</span>`;
  }
  async function train(k) {
    if (busy) return;
    busy = true;
    const steps = Math.min(k, 4);
    for (let j = 0; j < steps; j++) {
      ae.trainOne(); epoch++;
      const f = ae.forward();
      codeX += (f.z[0] - codeX) * 0.6; codeY += (f.z[1] - codeY) * 0.6;
      codePulse = 1;
      drawBoard();
      await raf(90, (t) => { codePulse = 1 - t; drawBoard(); });
    }
    const f = ae.forward(); codeX = f.z[0]; codeY = f.z[1];
    $('nn24Epoch').textContent = String(epoch);
    $('nn24Mse').textContent = ae.mse().toFixed(4);
    $('nn24What').innerHTML = `第 <b>${epoch}</b> 步：中间 2 个数变成了 <b>(${f.z[0].toFixed(2)}, ${f.z[1].toFixed(2)})</b>，还原误差 ${ae.mse().toFixed(4)}。` +
      `<br><span class="mini">它没有标签：只是在学「怎么用 2 个数，把这张图尽量画回来」。</span>`;
    if (ae.mse() < 0.01 && !showBadge) {
      showBadge = true; badgeT = 0;
      await raf(700, (t) => { badgeT = easeOutC(t); drawBoard(); });
    }
    busy = false;
  }
  $('nn24Train').addEventListener('click', () => train(1));
  $('nn24Train2').addEventListener('click', () => train(10));
  $('nn24Reset').addEventListener('click', () => {
    ae.reset(); epoch = 0; showBadge = false; morph = 0;
    const f = ae.forward(); codeX = f.z[0]; codeY = f.z[1];
    $('nn24What').innerHTML = '<span class="big">初始</span>网络还没训练：右边的「解码回来」是一团模糊。点「训练 1 步」看它慢慢学。';
    refresh();
  });
  // 点「看还原过程」：一层层扫出重构图
  $('nn24Scan').addEventListener('click', async () => {
    if (busy) return; busy = true;
    morph = 0;
    await raf(1100, (t) => { morph = easeOutC(t); drawBoard(); });
    morph = 1; drawBoard(); busy = false;
  });
  refresh();
})();

/* ================================================================ 25 电影推荐 == */
(() => {
  const board = $('nn25Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const rc = makeRecommender();
  let epoch = 0, busy = false;
  let userSel = 0;
  let showBadge = false, badgeT = 0;
  let posAnim = 1;                  // 每步训练后让点「飞」到新位置 0..1
  let prev = null;                  // 上一步的位置，用于插值
  let bestLoss = 9;

  function lerp(a, b, t) { return a + (b - a) * t; }
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2 + 8, R = Math.min(w, h) * 0.36;
    const S = R / 2.9;            // 向量长度 → 像素（训练后向量大概落在 ±2.5）
    const P = (v) => [cx + v[0] * S, cy - v[1] * S];
    // 十字轴
    ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(20, cy); ctx.lineTo(w - 20, cy); ctx.moveTo(cx, 26); ctx.lineTo(cx, h - 34); ctx.stroke();
    const t = easeOutC(posAnim);
    const uv = rc.Uv.map((p, i) => prev ? [lerp(prev.U[i][0], p[0], t), lerp(prev.U[i][1], p[1], t)] : p);
    const mv = rc.Mv.map((p, i) => prev ? [lerp(prev.M[i][0], p[0], t), lerp(prev.M[i][1], p[1], t)] : p);
    const rec = rc.recommend(userSel, 3);
    // 用户点（圆）
    uv.forEach((p, i) => {
      const [x, y] = P(p);
      const sel = i === userSel;
      ctx.beginPath(); ctx.arc(x, y, sel ? 13 : 10, 0, Math.PI * 2);
      ctx.fillStyle = sel ? COL.acc : 'rgba(255,90,60,.55)'; ctx.fill();
      if (sel) { ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 18 + 2 * Math.sin(performance.now() / 300), 0, Math.PI * 2); ctx.stroke(); }
      ctx.fillStyle = COL.text; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(rc.users[i].name, x, y - (sel ? 20 : 14));
    });
    // 电影点（菱形）——只对上「用户喜欢的」连亮线
    mv.forEach((p, i) => {
      const [x, y] = P(p);
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = 'rgba(53,208,127,.75)'; ctx.fillRect(-5, -5, 10, 10);
      ctx.restore();
      ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const inRec = rec.some((r) => r.m === i);
      if (inRec || epoch < 6) ctx.fillText(rc.movies[i], x + 9, y + 4);
    });
    // 选中的用户 → 推荐前 3 的电影高亮连线
    const up = P(uv[userSel]);
    rec.forEach((r) => {
      const [mx2, my2] = P(mv[r.m]);
      const strong = r.liked;
      ctx.strokeStyle = strong ? COL.acc : 'rgba(255,90,60,.35)'; ctx.lineWidth = strong ? 2 : 1.2;
      ctx.beginPath(); ctx.moveTo(up[0], up[1]); ctx.lineTo(mx2, my2); ctx.stroke();
      if (strong) { ctx.fillStyle = COL.acc; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(r.p.toFixed(2), (up[0] + mx2) / 2, (up[1] + my2) / 2 - 8); }
    });
    // 图例 + 推荐
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('● 用户　◆ 电影　每个点 = 2 个学出来的数（Embedding）', 20, 22);
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    const names = rec.map((r) => r.name).join(' · ');
    ctx.fillText(`${rc.users[userSel].name}：推荐 ${names}`, 20, h - 14);
    // 训练损失小条
    if (showBadge) {
      badge(ctx, w, h, '损失 < 0.15 · 推荐靠谱了', badgeT);
      if (badgeT > 0.1) { spark(ctx, w / 2 - 70, h / 2, 22, badgeT, COL.ok, 10); spark(ctx, w / 2 + 70, h / 2, 22, badgeT, COL.ok, 10); }
    }
  }
  function refresh() {
    $('nn25Epoch').textContent = String(epoch);
    $('nn25Loss').textContent = rc.loss().toFixed(3);
    drawBoard();
    const rec = rc.recommend(userSel, 3);
    $('nn25Rec').innerHTML = rec.map((r) => `<span class="fx-i${r.liked ? ' hot' : ''}"><b>${r.name}</b><i>${r.p.toFixed(2)}</i></span>`).join('');
    $('nn25What').innerHTML = `第 <b>${epoch}</b> 步：${rc.users[userSel].name} → 推荐 <b>${rec.map((r) => r.name).join('、')}</b>。` +
      `<br><span class="mini">打分 = 用户向量 · 电影向量。训练后「爱科幻的」会挤到一边，「爱爱情片的」挤到另一边——点数就是 Embedding。</span>`;
  }
  async function train(k) {
    if (busy) return;
    busy = true;
    prev = { U: rc.Uv.map((p) => p.slice()), M: rc.Mv.map((p) => p.slice()) };
    const steps = Math.min(k, 4);
    for (let j = 0; j < steps; j++) { rc.trainOne(); epoch++; }
    posAnim = 0;
    await raf(520, (t) => { posAnim = t; drawBoard(); });
    posAnim = 1; prev = null;
    const l = rc.loss();
    if (l < bestLoss) bestLoss = l;
    refresh();
    if (l < 0.15 && !showBadge) {
      showBadge = true; badgeT = 0;
      await raf(700, (t) => { badgeT = easeOutC(t); drawBoard(); });
    }
    busy = false;
  }
  const binds = () => {
    rc.users.forEach((u, i) => { const b = $(`nn25U${i}`); if (b) b.addEventListener('click', () => { userSel = i; document.querySelectorAll('[id^="nn25U"]').forEach((e) => e.classList.remove('on')); b.classList.add('on'); refresh(); }); });
  };
  $('nn25Train').addEventListener('click', () => train(1));
  $('nn25Train2').addEventListener('click', () => train(10));
  $('nn25Reset').addEventListener('click', () => { rc.reset(); epoch = 0; prev = null; showBadge = false; $('nn25U0').classList.add('on'); $('nn25What').innerHTML = '<span class="big">初始</span>还没训练：所有点挤在中线附近，推荐全是瞎猜。'; refresh(); });
  binds(); if ($('nn25U0')) $('nn25U0').classList.add('on');
  refresh();
})();

/* ================================================================ 26 小车自动驾驶（模仿学习） == */
(() => {
  const board = $('nn26Board'); if (!board) return;
  const ctx = board.getContext('2d');
  const dr = makeDrive();
  let epoch = 0, busy = false;
  let showBadge = false, badgeT = 0;
  let traj = [];               // 当前闭环轨迹
  let carT = 0;                // 轨迹进度 0..traj.length-1
  let carAnim = null;          // running flag
  let sim = null;              // {ok, dist}
  let lapSeg = 0;              // 1 圈后继续画的位移

  // 把世界坐标 (x,y) 画到以 k 段为原点的画布上；每段 210 格，x 折回 0..210
  const SEG = 210;
  function segOf(x) { return Math.floor(x / SEG); }
  function localX(x) { return x - segOf(x) * SEG; }
  function laneSeg(k, x) { return dr.laneY(SEG * k + x); }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const sx = (w - 30) / SEG;
    const sy = Math.max((h - 150) / 430, 0.34);   // 固定纵向比例：路只占上半，留出状态区
    const Xw = (x) => 10 + x * sx;
    const Yw2 = (y) => 62 + (y + 175) * sy;
    const curSeg = traj.length ? segOf(traj[Math.max(0, Math.min(traj.length - 1, Math.floor(carT)))].x) : 0;
    const drawLane = (k, alpha) => {
      const pts = [];
      for (let x = 0; x <= SEG; x += 3) pts.push([Xw(x), Yw2(laneSeg(k, x))]);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = 'rgba(58,67,83,.95)'; ctx.lineWidth = dr.HALF * 2 * sy; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke();
      ctx.strokeStyle = 'rgba(16,19,24,.97)'; ctx.lineWidth = (dr.HALF * 2 - 10) * sy;
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke();
      ctx.setLineDash([9, 9]); ctx.strokeStyle = 'rgba(238,241,246,.20)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    };
    drawLane(curSeg, 1);
    // 标签
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('俯视：车沿弯道开（网络只看两个数：朝向差 + 偏移）', 14, 20);
    if (sim) {
      ctx.fillStyle = sim.ok ? COL.ok : COL.acc; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
      ctx.fillText(sim.ok ? `✓ 开了 ${sim.dist.toFixed(0)} 格没出界` : `✗ 开了 ${sim.dist.toFixed(0)} 格冲出路面`, w - 14, 20);
    }
    // 轨迹（当前段）
    if (traj.length > 1) {
      const upto = Math.max(1, Math.min(traj.length, Math.ceil(carT) + 1));
      ctx.strokeStyle = 'rgba(53,208,127,.6)'; ctx.lineWidth = 2; ctx.beginPath();
      let started = false;
      for (let i = 0; i < upto; i++) {
        const p = traj[i];
        if (segOf(p.x) !== curSeg) continue;
        const px = Xw(localX(p.x)), py = Yw2(p.y);
        if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    // 车：在哪个段就画在哪个段
    const idx = traj.length ? Math.max(0, Math.min(traj.length - 1, Math.floor(carT))) : 0;
    const car = traj.length ? traj[idx] : null;
    // 段界线（卷轴边界）小刻度
    if (traj.length) {
      ctx.fillStyle = 'rgba(238,241,246,.25)'; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(`第 ${curSeg + 1} 段`, Xw(SEG / 2), h - 40);
    }
    if (car) {
      const px = Xw(localX(car.x)), py = Yw2(car.y) - 4 * sy;
      // 当前所在路段的朝向差
      const rel = car.st[0];
      const ang = rel * 1.4 + Math.atan2(dr.laneDY(SEG * curSeg + localX(car.x)), 1) * 0 + car.steer * 0.5;
      ctx.save(); ctx.translate(px, py); ctx.rotate(Math.max(-0.9, Math.min(0.9, ang)));
      ctx.fillStyle = COL.acc; ctx.beginPath(); ctx.roundRect(-9, -5.5, 18, 11, 3); ctx.fill();
      ctx.fillStyle = COL.acc2; ctx.beginPath(); ctx.moveTo(9, -4); ctx.lineTo(15, 0); ctx.lineTo(9, 4); ctx.closePath(); ctx.fill();
      ctx.restore();
      if (Math.abs(car.steer) > 0.45) {
        ctx.fillStyle = COL.ok; ctx.globalAlpha = Math.min(1, Math.abs(car.steer) - 0.35); ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
        ctx.fillText(car.steer < 0 ? '← 往左打' : '往右打 →', px, py - 14); ctx.globalAlpha = 1;
      }
    }
    // 学到的那条规则：两张小仪表——「偏右 d=+0.6 时它打多少」「偏左 d=-0.6 时它打多少」
    {
      const bw = [['偏右 +0.6', 0.6, -0.2], ['偏左 −0.6', -0.6, -0.2]];
      const y0 = h - 72;
      bw.forEach(([lab, d, a0], i) => {
        // 左右各一块：输入是偏移 d（朝向左/右），输出是方向
        const steerAt = Math.max(-1, Math.min(1, dr.forward([a0, d]).y));
        const x0 = 14 + i * 118;
        ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(lab + ' → ' + (steerAt < 0 ? '←' : '→') + ' ' + steerAt.toFixed(2), x0, y0 - 4);
        // 条：中线向左右
        const mid = x0 + 45;
        ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(x0, y0, 90, 6);
        ctx.fillStyle = steerAt < 0 ? COL.ok : COL.acc;
        ctx.fillRect(steerAt < 0 ? mid + steerAt * 45 : mid, y0, Math.abs(steerAt) * 45, 6);
        ctx.fillStyle = 'rgba(238,241,246,.35)'; ctx.fillRect(mid - 0.5, y0 - 2, 1, 10);
      });
      ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('它学到的规则', w - 14, y0 - 16);
    }
    // 状态读数 + 方向盘
    if (car) {
      ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(`朝向差 ${car.st[0].toFixed(2)}　偏移 ${car.st[1].toFixed(2)}　打方向 ${car.steer.toFixed(2)}`, 14, h - 22);
      const sx0 = w - 46, sy0 = h - 48, r = 15;
      ctx.strokeStyle = COL.line2; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(sx0, sy0, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = COL.acc; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(sx0, sy0, r, -Math.PI / 2, -Math.PI / 2 + car.steer * Math.PI * 0.85); ctx.stroke();
      const a2 = -Math.PI / 2 + car.steer * Math.PI * 0.85;
      ctx.fillStyle = COL.acc; ctx.beginPath(); ctx.arc(sx0 + Math.cos(a2) * r, sy0 + Math.sin(a2) * r, 3.4, 0, Math.PI * 2); ctx.fill();
    }
    if (showBadge && badgeT < 0.98) {
      badge(ctx, w, h, '自己开完全程 · 学会了', badgeT);
      if (badgeT > 0.1) { spark(ctx, w / 2 - 70, h / 2, 22, badgeT, COL.ok, 10); spark(ctx, w / 2 + 70, h / 2, 22, badgeT, COL.ok, 10); }
    }
  }
  function refresh() {
    $('nn26Epoch').textContent = String(epoch);
    $('nn26Mse').textContent = dr.mse().toFixed(3);
    drawBoard();
  }
  async function train(k) {
    if (busy) return;
    busy = true;
    const steps = Math.min(k, 6);
    for (let j = 0; j < steps; j++) { dr.trainOne(); epoch++; }
    const m = dr.mse();
    $('nn26Mse').textContent = m.toFixed(3);
    $('nn26Epoch').textContent = String(epoch);
    // 找误差最大的几个状态，告诉用户「网络哪里还没学会」
    const errs = dr.data.map((d) => ({ st: d.x, e: Math.abs(dr.forward(d.x).y - d.y), want: d.y, got: dr.forward(d.x).y }));
    errs.sort((a, b) => b.e - a.e);
    const worst = errs[0];
    const ready = m < 0.10;
    $('nn26What').innerHTML = `训练了 <b>${epoch}</b> 步：在 320 条「人怎么打方向」的记录上 MSE = ${m.toFixed(3)}。` +
      (ready
        ? `<br><span class="mini" style="color:var(--ok)">误差已经很小了——它背下了「状态 → 方向」这条规则。点「让它自己开」看开得怎样。</span>`
        : `<br><span class="mini">最大误差在「朝向差 ${worst.st[0].toFixed(2)}、偏移 ${worst.st[1].toFixed(2)}」处：人打 ${worst.want.toFixed(2)}，它打 ${worst.got.toFixed(2)}。接着训（MSE 到 0.10 以下就能开稳）。</span>`);
    $('nn26Train2').textContent = ready ? '训练 10 步 ✓' : '训练 10 步';
    drawBoard();
    busy = false;
  }
  async function drive() {
    if (busy) return;
    busy = true;
    const r = dr.rollout();
    traj = r.traj; sim = r; carT = 0;
    const total = traj.length;
    const frame = () => {
      // 路径前面一段叠加「车头朝向」的颜色点，后面淡淡画痕迹：每 4 步留一个点
      drawBoard();
    };
    await raf(Math.min(5200, Math.max(700, total * 16)), (t) => { carT = easeInOut(t) * (total - 1); frame(); });
    carT = total - 1;
    drawBoard();
    $('nn26What').innerHTML = (r.ok
      ? `<b style="color:var(--ok)">它自己开完了全程</b>（${r.dist.toFixed(0)} 格没出界）。`
      : `<b style="color:var(--acc)">它开 ${r.dist.toFixed(0)} 格就冲出路面了</b>——训练还不够，或者没见过这种偏法。`) +
      `<br><span class="mini">车打方向完全靠网络：输入两个数 → 输出方向。没有奖励，也没有试错。</span>`;
    if (r.ok && !showBadge) {
      showBadge = true; badgeT = 0;
      await raf(700, (t) => { badgeT = easeOutC(t); drawBoard(); });
    }
    busy = false;
  }
  $('nn26Train').addEventListener('click', () => train(1));
  $('nn26Train2').addEventListener('click', () => train(10));
  $('nn26Drive').addEventListener('click', drive);
  $('nn26Reset').addEventListener('click', () => {
    dr.reset(); epoch = 0; traj = []; sim = null; showBadge = false; $('nn26Train2').textContent = '训练 10 步';
    $('nn26What').innerHTML = '<span class="big">初始</span>网络还没训练：让它自己开会立刻冲出路面。先点「训练 10 步」，再让它开。';
    refresh();
  });
  refresh();
})();
