// 端到端总览 0：一张 4×4 手写数字，从「原始数据」走到「一个判断」的 8 拍。
// 用 makeDigits 的真数据 + makeMLP 的真网络；每一拍都有动画。
import { $, COL } from './rl-core.js';
import { makeDigits } from './nn-math.js';

(() => {
  const board = $('e2eBoard');
  if (!board) return;
  const ctx = board.getContext('2d');

  // 固定一条样本（0 或 1 都行，用 train[0]）
  const dg = makeDigits();
  // 先让网络真的学 30 步（这样「预测」那一拍能对）
  for (let i = 0; i < 30; i++) dg.net.trainOne(dg.train);
  const SAMPLE = dg.test[0];         // 用测试集样本做演示（没在训练里见过）
  const PX = SAMPLE.px;              // 4x4
  const X = SAMPLE.x;                // 16 维
  const Y = SAMPLE.y;                // 0 / 1
  const NET = dg.net;                // 16 → 8 → 2

  let cur = 0;                       // 当前步骤 0..7
  let done = false;                  // 这一步是否演完
  let busy = false;
  let drawT = 1;
  let beatT = 0;

  const STEPS = [
    { k: 'raw',  label: '原始数据' },
    { k: 'enc',  label: '编码成数字' },
    { k: 'fwd',  label: '前向传播' },
    { k: 'loss', label: '算误差' },
    { k: 'bwd',  label: '反向传播' },
    { k: 'upd',  label: '更新权重' },
    { k: 'frz',  label: '冻结' },
    { k: 'pred', label: '预测' },
  ];
  const HINT = [
    '① 先看原始数据长什么样——它还不是数字。',
    '② 把图片变成数字：16 个像素值（0=暗、1=亮），这就是网络的输入。',
    '③ 前向：输入 × 权重 + 偏置，过激活函数，一层层算到输出。',
    '④ 算误差：把网络给的分数和标准答案一比，就知道刚才猜得差多少。',
    '⑤ 反向传播：从误差倒推，算出每个权重「如果挪一点，误差会变多少」。',
    '⑥ 更新权重：沿梯度反方向挪一小步（学习率决定挪多远）。',
    '⑦ 冻结：训练结束，权重定住不再变——这就是上线后的模型。',
    '⑧ 预测：只做前向，拿到两个分数 → 谁大就是谁。',
  ];

  // 每步对应画布上的高亮
  const WHAT = [
    '<span class="big">原始数据</span>一张 4×4 的手写数字图。<b>它还不是数字</b>——只是一张图。<br><span class="mini">这是「原始数据」的样子：4 行 × 4 列的亮度。</span>',
    '<span class="big">编码成数字</span>把 16 个像素摊平，<b>亮度就是数</b>：0（暗）到 1（亮）。<br><span class="mini">这就是网络真正看到的输入：一个长度 16 的向量。</span>',
    '<span class="big">前向传播</span>输入 × 权重 + 偏置 → 过 tanh → 再乘一轮 → 输出 2 个分数，用 sigmoid 变成概率。<br><span class="mini">全程只是「乘加 + 查表式激活」，没有魔法。</span>',
    '<span class="big">算误差（loss）</span>把「网络给标准答案的概率」和 1 比——越接近 1 越好。<br><span class="mini">损失 = −log(网络给正确答案的概率)：猜得越不准，损失越大。</span>',
    '<span class="big">反向传播</span>从误差出发，沿每条连线<b>倒着</b>算：这个权重挪一点，误差会变大还是变小？<br><span class="mini">这就是链式法则——和 18 号实验里看到的「误差倒流」同一件事。</span>',
    '<span class="big">更新权重</span>按梯度反方向挪一小步（学习率 0.5）。<br><span class="mini">一次只挪一点点——这就是为什么训练要几百上千步。</span>',
    '<span class="big">冻结</span>训练结束。把每个权重的数字<b>定住</b>——之后只读不写。<br><span class="mini">上线后的模型都是冻结的：手机里、服务器上，只有前向、没有反向。</span>',
    '<span class="big">预测</span>拿一个新样本，只做前向：分数大的那个就是答案。<br><span class="mini">预测阶段不需要标准答案——这就是「用」。</span>',
  ];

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
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  function fillBg(c, w, h) {
    c.clearRect(0, 0, w, h);
    c.fillStyle = COL.surface; c.fillRect(0, 0, w, h);
  }

  function drawGrid(c, x, y, size, px, opts) {
    const o = opts || {};
    const cell = size / 4;
    for (let r = 0; r < 4; r++) for (let col = 0; col < 4; col++) {
      const v = px[r][col];
      const a = o.alpha == null ? 1 : o.alpha;
      c.fillStyle = `rgba(${Math.round(255 * v)},${Math.round(255 * v)},${Math.round(255 * v)},${(0.12 + 0.88 * v) * a})`;
      c.fillRect(x + col * cell, y + r * cell, cell - 1.5, cell - 1.5);
    }
    if (o.showVal) {
      c.font = '9px ui-monospace,Menlo,monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
      for (let r = 0; r < 4; r++) for (let col = 0; col < 4; col++) {
        const v = px[r][col];
        c.fillStyle = v > 0.5 ? '#0a0b0e' : 'rgba(238,241,246,.5)';
        c.fillText(v.toFixed(1), x + col * cell + cell / 2, y + r * cell + cell / 2);
      }
    }
  }

  function draw() {
    const [w, h] = sizeCanvas(board);
    fillBg(ctx, w, h);
    const step = STEPS[cur].k;
    const t = done ? 1 : beatT;

    // 顶部 8 个步骤的进度条
    const padTop = 28;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('端到端：原始数据 → 编码 → 前向 → 误差 → 反向 → 更新 → 冻结 → 预测', 14, 16);

    // ---- 左边：原始图（4×4） ----
    const gx = 26, gy = padTop + 26, gs = 92;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText('原始数据（4×4 像素）', gx, gy - 8);
    drawGrid(ctx, gx, gy, gs, PX, { alpha: step === 'raw' || step === 'enc' ? 1 : 0.5, showVal: step === 'enc' || step === 'fwd' });

    // ---- 中间：编码成数字（16 个值） ----
    const ex = gx + gs + 30;
    ctx.fillStyle = COL.text3; ctx.fillText('编码成数字（16 维）', ex, gy - 8);
    for (let i = 0; i < 16; i++) {
      const v = X[i];
      const cw = 15, ch = 15, cols = 8;
      const cx = ex + (i % cols) * (cw + 3), cy = gy + Math.floor(i / cols) * (ch + 4);
      const show = step === 'raw' || step === 'enc' || step === 'fwd' || step === 'loss' || step === 'bwd' || step === 'pred';
      if (!show) continue;
      const lit = step === 'enc' && i < Math.floor(t * 16);
      ctx.fillStyle = lit ? 'rgba(255,90,60,.20)' : 'rgba(255,255,255,.04)';
      ctx.fillRect(cx, cy, cw, ch);
      ctx.strokeStyle = lit ? COL.acc : COL.line; ctx.lineWidth = 1; ctx.strokeRect(cx + .5, cy + .5, cw - 1, ch - 1);
      if (v > 0.02) {
        ctx.fillStyle = lit ? COL.acc2 : COL.text2;
        ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(v.toFixed(1), cx + cw / 2, cy + ch / 2);
      }
    }

    // ---- 中间偏右：网络（16 → 8 → 2） ----
    const nx = ex + 8 * 18 + 18, ny = gy + 4;
    const layerX = [nx, nx + 62, nx + 124];
    const layerH = 190;
    // 连线（只有后几步才画）
    if (step === 'fwd' || step === 'loss' || step === 'bwd' || step === 'upd' || step === 'pred') {
      ctx.lineWidth = 1;
      for (let i = 0; i < 16; i++) {
        const y0 = ny + 6 + i * (layerH / 16);
        for (let j = 0; j < 8; j++) {
          const y1 = ny + 16 + j * ((layerH - 32) / 8);
          ctx.strokeStyle = 'rgba(90,162,255,.10)';
          ctx.beginPath(); ctx.moveTo(layerX[0], y0); ctx.lineTo(layerX[1], y1); ctx.stroke();
        }
      }
      for (let j = 0; j < 8; j++) {
        const y0 = ny + 16 + j * ((layerH - 32) / 8);
        for (let k = 0; k < 2; k++) {
          const y1 = ny + 70 + k * 60;
          ctx.strokeStyle = 'rgba(90,162,255,.14)';
          ctx.beginPath(); ctx.moveTo(layerX[1], y0); ctx.lineTo(layerX[2], y1); ctx.stroke();
        }
      }
    }
    // 节点
    const node = (x, y, r, col, label) => {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill();
      ctx.strokeStyle = 'rgba(238,241,246,.35)'; ctx.lineWidth = 1; ctx.stroke();
      if (label) { ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(label, x, y + r + 3); }
    };
    if (step !== 'raw' && step !== 'enc') {
      for (let i = 0; i < 16; i++) node(layerX[0], ny + 6 + i * (layerH / 16), 3.1, X[i] > 0.5 ? COL.acc2 : 'rgba(154,164,180,.5)');
      for (let j = 0; j < 8; j++) node(layerX[1], ny + 16 + j * ((layerH - 32) / 8), 5.2, 'rgba(90,162,255,.85)');
      for (let k = 0; k < 2; k++) node(layerX[2], ny + 70 + k * 60, 7.5, k === 0 ? 'rgba(255,90,60,.9)' : 'rgba(53,208,127,.9)');
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.fillText('输入', layerX[0], ny - 12); ctx.fillText('16', layerX[0], ny - 2);
      ctx.fillText('隐藏', layerX[1], ny - 12); ctx.fillText('8', layerX[1], ny - 2);
      ctx.fillText('输出', layerX[2], ny - 12); ctx.fillText('2', layerX[2], ny - 2);
    }

    // ---- 预测输出（前向/预测时显示） ----
    if (step === 'fwd' || step === 'loss' || step === 'pred' || step === 'frz') {
      const f = NET.forward(X);
      const p = f.y;
      const bx = 26, by = gy + 150;
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('输出概率（前向的结果）', bx, by - 6);
      const probV = p[1] ?? p[0];
      const bar = (yy, lab, v, col) => {
        ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
        ctx.fillText(lab, bx, yy + 10);
        ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(bx + 20, yy, 96, 12);
        ctx.fillStyle = col; ctx.fillRect(bx + 20, yy, 96 * Math.min(1, Math.max(0, v)), 12);
        ctx.fillStyle = COL.text2; ctx.fillText(v.toFixed(2), bx + 122, yy + 10);
      };
      bar(by + 4, '0', p[0], COL.acc);
      bar(by + 30, '1', p[1], COL.ok);

      // loss
      if (step === 'loss') {
        const trueP = Math.max(1e-6, p[Y] ?? p[0]);
        const loss = -Math.log(trueP);
        ctx.fillStyle = COL.warn; ctx.font = '600 11px ui-monospace,Menlo,monospace';
        ctx.fillText(`标准答案 = ${Y}　网络给它的概率 = ${trueP.toFixed(3)}`, bx, by + 66);
        ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
        ctx.fillText(`loss = −ln(${trueP.toFixed(3)}) = ${loss.toFixed(3)}`, bx, by + 84);
      }
      if (step === 'pred' || step === 'frz') {
        const pred = p[1] >= p[0] ? 1 : 0;
        ctx.fillStyle = pred === Y ? COL.ok : COL.acc;
        ctx.font = '700 12px ui-monospace,Menlo,monospace';
        ctx.fillText(pred === Y ? `✓ 预测 = ${pred}（对）` : `✗ 预测 = ${pred}（错）`, bx, by + 66);
      }
    }

    // ---- 底部：当前步骤的提示 ----
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const tips = {
      raw: '↑ 这是一张图，不是数字 —— 网络读不了它',
      enc: '↑ 摊平成 16 个数：0 暗 → 1 亮',
      fwd: '前向：一层层乘加 → 过激活 → 得到概率',
      loss: '误差 = 标准答案和预测差多少',
      bwd: '反向：从误差倒推每个权重的「影响力」',
      upd: '更新：权重 = 权重 − 学习率 × 梯度',
      frz: '冻结：权重定住，之后只读不写',
      pred: '预测：只做前向，分数大的胜出',
    };
    ctx.fillText(tips[step] || '', 14, h - 10);

    // 进展动画：前向时在连线上跑一颗亮点
    if (step === 'fwd' && t < 1) {
      const e = easeInOut(t);
      const px0 = layerX[0] + (layerX[1] - layerX[0]) * Math.min(1, e * 2);
      const yy = ny + 10 + (layerH - 20) * e;
      ctx.beginPath(); ctx.arc(px0, yy, 3.4, 0, Math.PI * 2); ctx.fillStyle = COL.acc; ctx.fill();
    }
    if (step === 'bwd' && t < 1) {
      const e = 1 - easeInOut(t);
      const px0 = layerX[2] + (layerX[1] - layerX[2]) * (1 - Math.min(1, e * 2));
      const yy = ny + 40 + (layerH - 60) * e;
      ctx.beginPath(); ctx.arc(px0, yy, 3.4, 0, Math.PI * 2); ctx.fillStyle = COL.warn; ctx.fill();
    }
    if (step === 'upd' && t < 1) {
      ctx.save(); ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * Math.PI * 3);
      ctx.fillStyle = COL.ok; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      ctx.fillText('权重在挪…', layerX[1], ny + layerH + 22);
      ctx.restore();
    }
  }

  let animId = 0;
  function animate(ms) {
    cancelAnimationFrame(animId);
    const t0 = performance.now();
    const tick = () => {
      const t = Math.min(1, (performance.now() - t0) / ms);
      beatT = t;
      draw();
      if (t < 1) animId = requestAnimationFrame(tick);
      else { done = true; beatT = 1; draw(); }
    };
    animId = requestAnimationFrame(tick);
  }

  function paint() {
    document.querySelectorAll('#e2eSteps .e2e-step').forEach((el) => {
      const k = +el.dataset.k;
      el.classList.toggle('on', k === cur);
      el.classList.toggle('done', k < cur);
    });
    $('e2eWhat').innerHTML = WHAT[cur];
    const hint = $('e2eHint');
    if (hint) hint.textContent = HINT[cur];
    draw();
  }

  function goto(k, animateIt) {
    cur = Math.max(0, Math.min(7, k));
    done = false; beatT = 0;
    paint();
    if (animateIt !== false) {
      const ms = [520, 620, 900, 500, 900, 700, 450, 600][cur];
      animate(ms);
    } else { done = true; beatT = 1; draw(); }
  }

  let playing = false;
  async function autoPlay() {
    if (playing) return;
    playing = true;
    for (let k = 0; k < 8; k++) {
      goto(k, true);
      await new Promise((r) => setTimeout(r, [620, 720, 1000, 600, 1000, 800, 550, 700][k] + 120));
    }
    playing = false;
  }

  $('e2eNext').addEventListener('click', () => { if (playing) return; if (cur >= 7) { goto(0, true); } else goto(cur + 1, true); });
  const autoBtn = $('e2eAuto');
  if (autoBtn) autoBtn.addEventListener('click', autoPlay);
  $('e2eReset').addEventListener('click', () => goto(0, true));
  document.querySelectorAll('#e2eSteps .e2e-step').forEach((el) => {
    el.addEventListener('click', () => { if (!playing) goto(+el.dataset.k, true); });
  });
  window.addEventListener('resize', () => { if (done) draw(); });

  goto(0, false);
})();
