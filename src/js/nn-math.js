/* ================================================================ 神经网络引擎 ==
   全部在浏览器本地算：神经元（逻辑回归）、MLP + 反向传播、卷积、过拟合数据，
   以及 21–26 的六个「普通神经网络」应用引擎：
   21 垃圾邮件过滤 · 22 手写数字识别 · 23 销量/股价预测 · 24 图片压缩(Autoencoder)
   25 电影推荐(Embedding) · 26 小车自动驾驶(模仿学习, 不依赖强化学习)
   零依赖、纯 JS。每个函数返回普通对象，可在 node 里单测。
   ================================================================ */

function mkRnd(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function sigmoid(z) { return 1 / (1 + Math.exp(-z)); }
export function tanh(z) { return Math.tanh(z); }

/* ---------------- 通用单隐层 MLP（21 / 23） ----------------
   in → hidden(tanh) → out(sigmoid)
   样本 {x:[...], y: 0|1 | number[]}；训练一次 = 全量梯度下降一步。
   weights: W1[H][I], b1[H], W2[O][H], b2[O]
--------------------------------------------------------------------------- */
export function makeMLP(cfg) {
  const rnd = mkRnd(cfg.seed || 1);
  const I = cfg.inSize, H = cfg.hidden || 4, O = cfg.outSize || 1;
  const lr = cfg.lr || 0.5;
  const W1 = Array.from({ length: H }, () => Array.from({ length: I }, () => (rnd() - 0.5) * 0.8));
  const b1 = Array.from({ length: H }, () => 0);
  const W2 = Array.from({ length: O }, () => Array.from({ length: H }, () => (rnd() - 0.5) * 0.8));
  const b2 = Array.from({ length: O }, () => 0);
  let epoch = 0;
  let lossHist = [];
  function forward(x) {
    const h = b1.map((b, k) => Math.tanh(b + W1[k].reduce((s, w, i) => s + w * x[i], 0)));
    const z = b2.map((b, k) => b + W2[k].reduce((s, w, j) => s + w * h[j], 0));
    return { h, z, y: z.map((v) => sigmoid(v)) };
  }
  function sampleLoss(s) {
    const f = forward(s.x); let l = 0;
    for (let k = 0; k < O; k++) {
      const t = Array.isArray(s.y) ? s.y[k] : (O === 1 ? s.y : (s.y === k ? 1 : 0));
      const p = Math.max(1e-9, Math.min(1 - 1e-9, f.y[k]));
      l -= t * Math.log(p) + (1 - t) * Math.log(1 - p);
    }
    return l / O;
  }
  function loss(data) { return data.reduce((s, d) => s + sampleLoss(d), 0) / data.length; }
  function accuracy(data) {
    let ok = 0;
    for (const s of data) {
      const f = forward(s.x);
      if (Array.isArray(s.y)) {
        const pred = f.y.indexOf(Math.max(...f.y));
        if (pred === s.y.indexOf(Math.max(...s.y))) ok++;
      } else {
        const p = O === 1 ? (f.y[0] >= 0.5 ? 1 : 0) : f.y.indexOf(Math.max(...f.y));
        if (p === s.y) ok++;
      }
    }
    return ok / data.length;
  }
  function trainOne(data, lrOverride) {
    const gW1 = W1.map((r) => r.map(() => 0)), gb1 = b1.map(() => 0);
    const gW2 = W2.map((r) => r.map(() => 0)), gb2 = b2.map(() => 0);
    for (const s of data) {
      const f = forward(s.x);
      const dOut = f.y.map((p, k) => {
        const t = Array.isArray(s.y) ? s.y[k] : (O === 1 ? s.y : (s.y === k ? 1 : 0));
        return p - t;
      });
      const dH = f.h.map((hv, j) => (1 - hv * hv) * dOut.reduce((acc, do2, k) => acc + do2 * W2[k][j], 0));
      for (let k = 0; k < O; k++) {
        gb2[k] += dOut[k];
        for (let j = 0; j < H; j++) gW2[k][j] += dOut[k] * f.h[j];
      }
      for (let j = 0; j < H; j++) {
        gb1[j] += dH[j];
        for (let i = 0; i < I; i++) gW1[j][i] += dH[j] * s.x[i];
      }
    }
    const n = data.length, L = lrOverride != null ? lrOverride : lr;
    for (let k = 0; k < O; k++) {
      b2[k] -= L * gb2[k] / n;
      for (let j = 0; j < H; j++) W2[k][j] -= L * gW2[k][j] / n;
    }
    for (let j = 0; j < H; j++) {
      b1[j] -= L * gb1[j] / n;
      for (let i = 0; i < I; i++) W1[j][i] -= L * gW1[j][i] / n;
    }
    epoch++;
    return loss(data);
  }
  function trainMany(data, k) { let l = loss(data); for (let i = 0; i < k; i++) l = trainOne(data); return l; }
  function reset() {
    const r2 = mkRnd(cfg.seed || 1);
    for (let j = 0; j < H; j++) { b1[j] = 0; for (let i = 0; i < I; i++) W1[j][i] = (r2() - 0.5) * 0.8; }
    for (let k = 0; k < O; k++) { b2[k] = 0; for (let j = 0; j < H; j++) W2[k][j] = (r2() - 0.5) * 0.8; }
    epoch = 0; lossHist.length = 0;
  }
  return {
    cfg, W1, b1, W2, b2, forward, loss, accuracy, trainOne, trainMany, reset,
    get epoch() { return epoch; }, get lossHist() { return lossHist; },
  };
}

/* ---------------- 16 · 一个神经元（逻辑回归的 2D 版） ----------------
   输入两个数 (x, y)，输出 0/1。w1·x + w2·y + b 过 sigmoid → 概率。
   损失 = 逻辑损失；梯度下降每步按 lr 更新 w1、w2、b。
--------------------------------------------------------------------------- */
export function makeNeuron2D(overrides) {
  const cfg = Object.assign({ lr: 0.3, points: 60, seed: 7 }, overrides || {});
  const rnd = mkRnd(cfg.seed);
  // 生成两类点：A 在左上方，B 在右下方（线性可分，边缘留一点噪声）
  const pts = [];
  for (let i = 0; i < cfg.points; i++) {
    const label = i < cfg.points / 2 ? 0 : 1;
    let x, y;
    if (label === 0) { x = -1 + rnd() * 1.1; y = 0.1 + rnd() * 1.1; }
    else { x = 0.1 + rnd() * 1.1; y = -1 + rnd() * 1.1; }
    pts.push({ x, y, label });
  }
  let w1 = -1.0, w2 = 1.0, b = 0.0;   // 初始「没学好」的权重：完全分反了
  let epoch = 0;
  const lossHist = [];
  function forward(p) { return sigmoid(w1 * p.x + w2 * p.y + b); }
  function loss() {
    let s = 0;
    for (const p of pts) { const yh = Math.max(1e-9, Math.min(1 - 1e-9, forward(p))); s -= p.label * Math.log(yh) + (1 - p.label) * Math.log(1 - yh); }
    return s / pts.length;
  }
  function accuracy() {
    let ok = 0;
    for (const p of pts) if ((forward(p) >= 0.5 ? 1 : 0) === p.label) ok++;
    return ok / pts.length;
  }
  function gradStep() {
    let g1 = 0, g2 = 0, gb = 0;
    for (const p of pts) { const e = forward(p) - p.label; g1 += e * p.x; g2 += e * p.y; gb += e; }
    const n = pts.length;
    w1 -= cfg.lr * g1 / n; w2 -= cfg.lr * g2 / n; b -= cfg.lr * gb / n;
  }
  function trainOne() { gradStep(); epoch++; lossHist.push(loss()); }
  function trainMany(k) { for (let i = 0; i < k; i++) trainOne(); }
  function reset() { w1 = -1.0; w2 = 1.0; b = 0.0; epoch = 0; lossHist.length = 0; }
  return { cfg, pts, forward, loss, accuracy, gradStep, trainOne, trainMany, reset,
    get w1() { return w1; }, get w2() { return w2; }, get b() { return b; }, get epoch() { return epoch; },
    get lossHist() { return lossHist; },
    setW1(v) { w1 = v; }, setW2(v) { w2 = v; }, setB(v) { b = v; } };
}

/* ---------------- 17 · XOR：为什么要隐藏层 ----------------
   输入 2 个 bit，输出 XOR。一条直线分不开。
   加 1 个隐藏层（2 个神经元，tanh）+ 输出层（sigmoid）。
--------------------------------------------------------------------------- */
export function makeXOR(cfg) {
  cfg = cfg || {};
  const X = [[0, 0], [0, 1], [1, 0], [1, 1]];
  const Y = [0, 1, 1, 0];
  const hidden = cfg.hidden !== false;   // false → 单层线性模型（对照，永远只能 75%）
  let W1 = [[1.5, -1.0], [-1.0, 1.5]];
  let b1 = [0.0, 0.0];
  let W2 = [1.0, 1.0];
  let b2 = -0.5;
  const lr = 0.6;
  let epoch = 0;
  let lossHist = [];
  function forward(x) {
    if (!hidden) {
      const z = W2[0] * x[0] + W2[1] * x[1] + b2;
      return { h: [0, 0], z, y: sigmoid(z) };
    }
    const h0 = tanh(W1[0][0] * x[0] + W1[0][1] * x[1] + b1[0]);
    const h1 = tanh(W1[1][0] * x[0] + W1[1][1] * x[1] + b1[1]);
    const z = W2[0] * h0 + W2[1] * h1 + b2;
    return { h: [h0, h1], z, y: sigmoid(z) };
  }
  function loss() {
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const yh = Math.max(1e-9, Math.min(1 - 1e-9, forward(X[i]).y));
      s -= Y[i] * Math.log(yh) + (1 - Y[i]) * Math.log(1 - yh);
    }
    return s / 4;
  }
  function accuracy() {
    let ok = 0;
    for (let i = 0; i < 4; i++) if ((forward(X[i]).y >= 0.5 ? 1 : 0) === Y[i]) ok++;
    return ok / 4;
  }
  function trainOne() {
    let gW1 = [[0, 0], [0, 0]], gb1 = [0, 0], gW2 = [0, 0], gb2 = 0;
    for (let i = 0; i < 4; i++) {
      const f = forward(X[i]);
      const dOut = f.y - Y[i];
      if (!hidden) {
        gW2[0] += dOut * X[i][0]; gW2[1] += dOut * X[i][1]; gb2 += dOut;
        continue;
      }
      const dH0 = dOut * W2[0] * (1 - f.h[0] * f.h[0]);
      const dH1 = dOut * W2[1] * (1 - f.h[1] * f.h[1]);
      gW2[0] += dOut * f.h[0]; gW2[1] += dOut * f.h[1]; gb2 += dOut;
      gW1[0][0] += dH0 * X[i][0]; gW1[0][1] += dH0 * X[i][1]; gb1[0] += dH0;
      gW1[1][0] += dH1 * X[i][0]; gW1[1][1] += dH1 * X[i][1]; gb1[1] += dH1;
    }
    const n = 4;
    for (let a = 0; a < 2; a++) {
      if (hidden) for (let b = 0; b < 2; b++) W1[a][b] -= lr * gW1[a][b] / n;
      if (hidden) b1[a] -= lr * gb1[a] / n;
      W2[a] -= lr * gW2[a] / n;
    }
    b2 -= lr * gb2 / n;
    epoch++;
    lossHist.push(loss());
  }
  function trainMany(k) { for (let i = 0; i < k; i++) trainOne(); }
  function reset() { W1 = [[1.5, -1.0], [-1.0, 1.5]]; b1 = [0, 0]; W2 = [1, 1]; b2 = -0.5; epoch = 0; lossHist = []; }
  return { X, Y, hidden, forward, loss, accuracy, trainOne, trainMany, reset,
    get W1() { return W1; }, get b1() { return b1; }, get W2() { return W2; }, get b2() { return b2; },
    get epoch() { return epoch; }, get lossHist() { return lossHist; } };
}

/* ---------------- 18 · 反向传播：一张小网络，前向 + 反向一步 ----------------
   输入层 2 → 隐藏层 2（tanh）→ 输出层 1（sigmoid）。
   给定一个样本，做一次前向、算出每个权重上的梯度、更新权重。
--------------------------------------------------------------------------- */
export function makeBackprop() {
  const INIT = () => ({ w1: [[0.6, -0.3], [0.2, 0.5]], b1: [0.1, -0.1], w2: [0.7, -0.4], b2: 0.0 });
  let st = INIT();
  let x = [0.8, 0.3], target = 1;
  const lr = 0.5;
  let epoch = 0;
  function forward() {
    const w1 = st.w1, b1 = st.b1, w2 = st.w2, b2 = st.b2;
    const h = [
      tanh(w1[0][0] * x[0] + w1[0][1] * x[1] + b1[0]),
      tanh(w1[1][0] * x[0] + w1[1][1] * x[1] + b1[1]),
    ];
    const z = w2[0] * h[0] + w2[1] * h[1] + b2;
    const y = sigmoid(z);
    return { h, z, y };
  }
  function step() {
    const w1 = st.w1, b1 = st.b1, w2 = st.w2, b2 = st.b2;
    const f = forward();
    const loss = -(target * Math.log(Math.max(1e-9, f.y)) + (1 - target) * Math.log(Math.max(1e-9, 1 - f.y)));
    const dOut = f.y - target;
    const dH = [dOut * w2[0] * (1 - f.h[0] * f.h[0]), dOut * w2[1] * (1 - f.h[1] * f.h[1])];
    const gw2 = [dOut * f.h[0], dOut * f.h[1]];
    const gb2 = dOut;
    const gw1 = [[dH[0] * x[0], dH[0] * x[1]], [dH[1] * x[0], dH[1] * x[1]]];
    const gb1 = [dH[0], dH[1]];
    const before = { w1: w1.map((r) => r.slice()), w2: w2.slice(), b1: b1.slice(), b2 };
    w2[0] -= lr * gw2[0]; w2[1] -= lr * gw2[1]; st.b2 -= lr * gb2;
    for (let a = 0; a < 2; a++) { w1[a][0] -= lr * gw1[a][0]; w1[a][1] -= lr * gw1[a][1]; b1[a] -= lr * gb1[a]; }
    epoch++;
    return { f, loss, dOut, dH, gw2, gb2, gw1, gb1, epoch, before, after: { w1: st.w1.map((r) => r.slice()), w2: st.w2.slice() } };
  }
  function reset() { st = INIT(); epoch = 0; }
  return { get x() { return x; }, get target() { return target; }, setTarget(t) { target = t; },
    get w1() { return st.w1; }, get b1() { return st.b1; }, get w2() { return st.w2; }, get b2() { return st.b2; },
    get lr() { return lr; }, get epoch() { return epoch; }, forward, step, reset };
}

/* ---------------- 19 · 卷积核：3×3 滤镜扫描画布 ---------------- */
export function makeConv() {
  const img = [];
  for (let r = 0; r < 7; r++) { const row = []; for (let c = 0; c < 7; c++) row.push((r === c || r + c === 6) ? 1 : 0); img.push(row); }
  const kernels = {
    sobelX: [[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]],
    sobelY: [[-1, -2, -1], [0, 0, 0], [1, 2, 1]],
    blur: [[1, 1, 1], [1, 1, 1], [1, 1, 1]],
    edge: [[0, 1, 0], [1, -4, 1], [0, 1, 0]],
  };
  function conv(img2, k) {
    const H = img2.length, W = img2[0].length;
    const out = [];
    for (let r = 1; r < H - 1; r++) {
      const row = [];
      for (let c = 1; c < W - 1; c++) {
        let s = 0;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += img2[r - 1 + i][c - 1 + j] * k[i][j];
        row.push(s);
      }
      out.push(row);
    }
    return out;
  }
  return { img, kernels, conv };
}

/* ---------------- 20 · 过拟合：训练集 vs 测试集 ---------------- */
export function makeOverfit() {
  const rnd = mkRnd(12345);
  const trueFn = (x) => Math.sin(x * 2.2) * 0.8;
  const train = [], test = [];
  for (let i = 0; i < 10; i++) { const x = -1 + i * 2 / 9; train.push({ x, y: trueFn(x) + (rnd() - 0.5) * 0.9 }); }
  for (let i = 0; i < 24; i++) { const x = -1 + i * 2 / 23; test.push({ x, y: trueFn(x) + (rnd() - 0.5) * 0.9 }); }
  function fitPoly(points, deg) {
    const m = deg + 1;
    const A = Array.from({ length: m }, () => new Array(m).fill(0));
    const b = new Array(m).fill(0);
    for (const p of points) {
      const v = []; for (let k = 0; k < m; k++) v.push(Math.pow(p.x, k));
      for (let i = 0; i < m; i++) { for (let j = 0; j < m; j++) A[i][j] += v[i] * v[j]; b[i] += v[i] * p.y; }
    }
    for (let i = 0; i < m; i++) {
      let piv = i;
      for (let r2 = i + 1; r2 < m; r2++) if (Math.abs(A[r2][i]) > Math.abs(A[piv][i])) piv = r2;
      [A[i], A[piv]] = [A[piv], A[i]]; [b[i], b[piv]] = [b[piv], b[i]];
      const d = A[i][i] || 1e-9;
      for (let j = i; j < m; j++) A[i][j] /= d; b[i] /= d;
      for (let r2 = 0; r2 < m; r2++) if (r2 !== i) { const f = A[r2][i]; for (let j = i; j < m; j++) A[r2][j] -= f * A[i][j]; b[r2] -= f * b[i]; }
    }
    return b;
  }
  function evalPoly(coef, x) { let s = 0; for (let k = 0; k < coef.length; k++) s += coef[k] * Math.pow(x, k); return s; }
  function mse(coef, pts) { let s = 0; for (const p of pts) { const e = evalPoly(coef, p.x) - p.y; s += e * e; } return s / pts.length; }
  const curve = [];
  for (let deg = 1; deg <= 8; deg++) {
    const c = fitPoly(train, deg);
    curve.push({ deg, train: mse(c, train), test: mse(c, test), coef: c });
  }
  return { train, test, trueFn, fitPoly, evalPoly, mse, curve };
}

/* ================================================================ 21 垃圾邮件过滤（词袋 + 小 MLP） ==
   6 个「词」当特征（1=这封邮件里出现了这个词），输出 0..1 = 是垃圾邮件的概率。
   词：免费 / 中奖 / 点击 / 会议 / 附件 / 发票
   数据：一半正常邮件、一半垃圾邮件；垃圾邮件带 免费/中奖/点击/发票 并可能夹带正常词，
        正常邮件带 会议/附件，偶尔夹带一两个垃圾词（噪声）。
   ！这里没有 NLP，也没有分词——只是 6 个数的「特征工程」小演示。
   ========================================================================= */
export const SPAM_FEATURES = ['免费', '中奖', '点击', '会议', '附件', '发票', '退订', '您好'];
export const SPAM_WORDS = [
  { f: '免费', spam: 0.85, ham: 0.08 },
  { f: '中奖', spam: 0.80, ham: 0.03 },
  { f: '点击', spam: 0.70, ham: 0.10 },
  { f: '会议', spam: 0.12, ham: 0.55 },
  { f: '附件', spam: 0.20, ham: 0.65 },
  { f: '发票', spam: 0.72, ham: 0.25 },
  { f: '退订', spam: 0.62, ham: 0.10 },
  { f: '您好', spam: 0.25, ham: 0.70 },
];
export function makeSpam() {
  const rnd = mkRnd(42);
  const data = [];
  for (let i = 0; i < 80; i++) {
    const spam = i % 2 === 0;
    const x = SPAM_WORDS.map((w) => (rnd() < (spam ? w.spam : w.ham) ? 1 : 0));
    data.push({ x, y: spam ? 1 : 0 });
  }
  const net = makeMLP({ inSize: SPAM_WORDS.length, hidden: 4, outSize: 1, lr: 0.5, seed: 5 });
  return { data, net, features: SPAM_FEATURES };
}

/* ================================================================ 22 手写数字识别（0 vs 1） ==
   数据是程序画的 8×8 像素数字：0 是一个圈，1 是一根略斜的竖线，每张随机平移 ±1 像素、
   随机粗细。不联网、不是 MNIST 原图——但「像素数组 → 打分」的流程和它是同一回事。
   一个 64→16→2 的 MLP，softmax 输出两张分数。
   ---------------------------------------------------------------- */
function drawDigit(kind, rnd) {
  // 4×4 像素：太小，所以 0/1 也容易画歪——图像模糊时认错，训练后能认对。
  const g = Array.from({ length: 4 }, () => new Array(4).fill(0));
  const set = (r, c, v) => { if (r >= 0 && r < 4 && c >= 0 && c < 4) g[r][c] = Math.max(g[r][c], v); };
  const ox = Math.round((rnd() - 0.5) * 1.4), oy = Math.round((rnd() - 0.5) * 1.0);
  const thick = rnd() < 0.35 ? 2 : 1;               // 1/3 的样本线条粗一格
  if (kind === 0) {
    // 圈：2×2 的环（中心空）
    const r0 = 1 + ox, c0 = 1 + oy;
    for (let r = r0; r <= r0 + 1; r++) for (let c = c0; c <= c0 + 1; c++) if (r !== r0 || c !== c0) set(r, c, 0.7 + rnd() * 0.3);
    if (thick === 2) set(r0 + 1, c0, 0.55);
    // 偶尔多一个角上的像素，模拟手写歪
    if (rnd() < 0.4) set(r0 + (rnd() < 0.5 ? 0 : 2), c0 + (rnd() < 0.5 ? 0 : 2), 0.6);
  } else {
    // 竖线：3 格高，略歪
    const c0 = 1 + Math.round((rnd() - 0.5) * 1.6), r0 = Math.round((rnd() - 0.5) * 1.0);
    for (let k = 0; k < 3; k++) {
      set(r0 + k, c0 + Math.round((k - 1) * 0.7 + (rnd() - 0.5) * 0.6), 0.75 + rnd() * 0.25);
      if (thick === 2) set(r0 + k, c0 + 1, 0.6);
    }
    if (rnd() < 0.35) set(r0, c0 - 1, 0.55);       // 顶部小撇
  }
  return g.map((row) => row.map((v) => Math.min(1, Math.max(0, v))));
}
export function makeDigits() {
  const rnd = mkRnd(99);
  const mk = (n, seed) => {
    const r2 = mkRnd(seed);
    const out = [];
    for (let i = 0; i < n; i++) {
      const y = i % 2;
      const g = drawDigit(y, r2);
      out.push({ px: g, x: g.flat(), y });
    }
    return out;
  };
  const train = mk(40, 7);
  const test = mk(30, 21);
  const net = makeMLP({ inSize: 16, hidden: 8, outSize: 2, lr: 0.5, seed: 3 });
  return { train, test, net };
}

/* ================================================================ 23 销量预测（时间序列回归） ==
   用过去 4 周的销量预测下一周。数据 = 趋势 + 季节波动 + 噪声。
   网络：4 → 8 → 1（tanh 隐藏 + 线性输出），平方误差。
   ---------------------------------------------------------------- */
export function makeSales() {
  const rnd = mkRnd(2026);
  const N = 40;
  const raw = [];
  for (let t = 0; t < N; t++) {
    const trend = 20 + t * 0.55;
    const season = 5 * Math.sin(t / 2.2) + 2.2 * Math.cos(t / 1.1);
    const noise = (rnd() - 0.5) * 2.2;
    raw.push(Math.max(2, trend + season + noise));
  }
  // 归一化
  const mean = raw.reduce((a, b) => a + b, 0) / N;
  const sd = Math.sqrt(raw.reduce((a, b) => a + (b - mean) ** 2, 0) / N) || 1;
  const z = raw.map((v) => (v - mean) / sd);
  const mk = (from, to) => {
    const out = [];
    for (let t = from; t < to; t++) out.push({ x: [z[t - 4], z[t - 3], z[t - 2], z[t - 1]], y: z[t] });
    return out;
  };
  const train = mk(4, 30);
  const test = mk(30, N);
  // 线性输出 MLP（直接手写，便于画权重）
  const I = 4, H = 8;
  let W1 = Array.from({ length: H }, () => Array.from({ length: I }, () => (rnd() - 0.5) * 0.6));
  let b1 = new Array(H).fill(0);
  let W2 = Array.from({ length: H }, () => (rnd() - 0.5) * 0.6);
  let b2 = 0;
  let epoch = 0;
  const lr = 0.12;
  function forward(x) {
    const h = b1.map((b, j) => Math.tanh(b + W1[j].reduce((s, w, i) => s + w * x[i], 0)));
    const y = b2 + W2.reduce((s, w, j) => s + w * h[j], 0);
    return { h, y };
  }
  function mse(data) { return data.reduce((s, d) => s + (forward(d.x).y - d.y) ** 2, 0) / data.length; }
  function trainOne(data) {
    const gW1 = W1.map((r) => r.map(() => 0)), gb1 = b1.map(() => 0), gW2 = W2.map(() => 0);
    let gb2 = 0;
    for (const d of data) {
      const f = forward(d.x);
      const e = f.y - d.y;
      gb2 += e;
      for (let j = 0; j < H; j++) {
        gW2[j] += e * f.h[j];
        const dH = e * W2[j] * (1 - f.h[j] * f.h[j]);
        gb1[j] += dH;
        for (let i = 0; i < I; i++) gW1[j][i] += dH * d.x[i];
      }
    }
    const n = data.length;
    for (let j = 0; j < H; j++) { b1[j] -= lr * gb1[j] / n; W2[j] -= lr * gW2[j] / n; for (let i = 0; i < I; i++) W1[j][i] -= lr * gW1[j][i] / n; }
    b2 -= lr * gb2 / n;
    epoch++;
  }
  function trainMany(k) { for (let i = 0; i < k; i++) trainOne(train); }
  function reset() {
    const r2 = mkRnd(2026);
    W1 = Array.from({ length: H }, () => Array.from({ length: I }, () => (r2() - 0.5) * 0.6));
    b1 = new Array(H).fill(0); W2 = Array.from({ length: H }, () => (r2() - 0.5) * 0.6); b2 = 0; epoch = 0;
  }
  const denorm = (v) => v * sd + mean;
  return { raw, z, train, test, forward, mse, trainOne, trainMany, reset, denorm, mean, sd,
    get epoch() { return epoch; }, get W1() { return W1; }, get W2() { return W2; } };
}

/* ================================================================ 24 图片压缩（Autoencoder） ==
   8×8 灰度图（一个渐变+圆块），64 → 2 → 64。中间 2 个数就是「压缩后的文件」，
   解码回来和原图一对比，看丢了多少。训练：对同一张图做几百步梯度下降。
   ---------------------------------------------------------------- */
export function makeAutoenc() {
  const rnd = mkRnd(8);
  const img = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const g = 0.25 + 0.25 * Math.sin(r / 2.2) + 0.5 * Math.exp(-(((r - 3.2) ** 2 + (c - 4.1) ** 2) / 4.2));
    img.push(Math.max(0, Math.min(1, g)));
  }
  const I = 64, K = 2;
  let W1 = Array.from({ length: K }, () => Array.from({ length: I }, () => (rnd() - 0.5) * 0.4));
  let b1 = [0, 0];
  let W2 = Array.from({ length: I }, () => Array.from({ length: K }, () => (rnd() - 0.5) * 0.4));
  let b2 = Array.from({ length: I }, () => 0.5);
  let epoch = 0;
  const lr = 0.06;
  function encode(x) { return b1.map((b, k) => Math.tanh(b + W1[k].reduce((s, w, i) => s + w * x[i], 0))); }
  function decode(z) { return b2.map((b, i) => sigmoid(b + z[0] * W2[i][0] + z[1] * W2[i][1])); }
  function forward() { const z = encode(img); return { z, xh: decode(z) }; }
  function mse() { const { xh } = forward(); let s = 0; for (let i = 0; i < I; i++) s += (xh[i] - img[i]) ** 2; return s / I; }
  function trainOne() {
    const f = forward();
    const z = f.z, xh = f.xh;
    const dOut = xh.map((v, i) => (v - img[i]) * v * (1 - v));
    const gW2 = Array.from({ length: I }, (_, i) => [dOut[i] * z[0], dOut[i] * z[1]]);
    const gb2 = dOut;
    const dZ = [0, 1].map((k) => (1 - z[k] * z[k]) * dOut.reduce((s, d, i) => s + d * W2[i][k], 0));
    const gW1 = [0, 1].map((k) => img.map((v) => dZ[k] * v));
    const gb1 = dZ;
    for (let i = 0; i < I; i++) { b2[i] -= lr * gb2[i]; for (let k = 0; k < K; k++) W2[i][k] -= lr * gW2[i][k]; }
    for (let k = 0; k < K; k++) { b1[k] -= lr * gb1[k]; for (let i = 0; i < I; i++) W1[k][i] -= lr * gW1[k][i]; }
    epoch++;
  }
  function trainMany(k) { for (let i = 0; i < k; i++) trainOne(); }
  function reset() {
    const r2 = mkRnd(8);
    W1 = Array.from({ length: K }, () => Array.from({ length: I }, () => (r2() - 0.5) * 0.4));
    b1 = [0, 0];
    W2 = Array.from({ length: I }, () => Array.from({ length: K }, () => (r2() - 0.5) * 0.4));
    b2 = Array.from({ length: I }, () => 0.5);
    epoch = 0;
  }
  return { img, I, K, encode, decode, forward, mse, trainOne, trainMany, reset, get epoch() { return epoch; } };
}

/* ================================================================ 25 电影推荐（Embedding） ==
   太简单的协同过滤太无聊——这里用「用户向量 + 电影向量」做点积：
   打分 = sigmoid(用户向量 · 电影向量 + 偏差)。训练后，用户向量和电影向量成了 2D 坐标：
   爱看科幻的老周、爱看爱情片的小李……会自动被摆到图上的不同位置。
   ---------------------------------------------------------------- */
export const REC_USERS = [
  { name: '老周', 喜欢: ['星际', '黑客', '沙丘'] },
  { name: '小李', 喜欢: ['爱情', '海边', '初恋'] },
  { name: '阿强', 喜欢: ['黑客', '沙丘', '犯罪'] },
  { name: '小美', 喜欢: ['爱情', '初恋', '海边'] },
];
export const REC_MOVIES = ['星际', '黑客', '沙丘', '犯罪', '爱情', '海边', '初恋'];
export function makeRecommender() {
  const rnd = mkRnd(314);
  const U = REC_USERS.length, M = REC_MOVIES.length;
  const ratings = [];
  for (let u = 0; u < U; u++) for (let m = 0; m < M; m++) {
    const liked = REC_USERS[u].喜欢.includes(REC_MOVIES[m]);
    // 每个用户对没点名的电影随机 0/1，但更可能 0
    ratings.push({ u, m, y: liked ? 1 : (rnd() < 0.15 ? 1 : 0) });
  }
  let Uv = Array.from({ length: U }, () => [(rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5]);
  let Mv = Array.from({ length: M }, () => [(rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5]);
  let ub = new Array(U).fill(0), mb = new Array(M).fill(0);
  let epoch = 0;
  const lr = 0.45;
  function score(u, m) {
    const d = Uv[u][0] * Mv[m][0] + Uv[u][1] * Mv[m][1] + ub[u] + mb[m];
    return sigmoid(d);
  }
  function loss() {
    let s = 0;
    for (const r of ratings) { const p = Math.max(1e-9, Math.min(1 - 1e-9, score(r.u, r.m))); s -= r.y * Math.log(p) + (1 - r.y) * Math.log(1 - p); }
    return s / ratings.length;
  }
  function trainOne() {
    const gU = Uv.map(() => [0, 0]), gM = Mv.map(() => [0, 0]), gub = new Array(U).fill(0), gmb = new Array(M).fill(0);
    for (const r of ratings) {
      const e = score(r.u, r.m) - r.y;
      gU[r.u][0] += e * Mv[r.m][0]; gU[r.u][1] += e * Mv[r.m][1];
      gM[r.m][0] += e * Uv[r.u][0]; gM[r.m][1] += e * Uv[r.u][1];
      gub[r.u] += e; gmb[r.m] += e;
    }
    const n = ratings.length;
    for (let u = 0; u < U; u++) { Uv[u][0] -= lr * gU[u][0] / n; Uv[u][1] -= lr * gU[u][1] / n; ub[u] -= lr * gub[u] / n; }
    for (let m = 0; m < M; m++) { Mv[m][0] -= lr * gM[m][0] / n; Mv[m][1] -= lr * gM[m][1] / n; mb[m] -= lr * gmb[m] / n; }
    epoch++;
  }
  function trainMany(k) { for (let i = 0; i < k; i++) trainOne(); }
  function reset() {
    const r2 = mkRnd(314);
    Uv = Array.from({ length: U }, () => [(r2() - 0.5) * 0.6, (r2() - 0.5) * 0.6]);
    Mv = Array.from({ length: M }, () => [(r2() - 0.5) * 0.6, (r2() - 0.5) * 0.6]);
    ub = new Array(U).fill(0); mb = new Array(M).fill(0); epoch = 0;
  }
  function recommend(user, k) {
    const list = REC_MOVIES.map((name, m) => ({ m, name, p: score(user, m), liked: REC_USERS[user].喜欢.includes(name) }));
    return list.sort((a, b) => b.p - a.p).slice(0, k || 3);
  }
  return { users: REC_USERS, movies: REC_MOVIES, ratings, score, loss, trainOne, trainMany, reset, recommend,
    get Uv() { return Uv; }, get Mv() { return Mv; }, get epoch() { return epoch; } };
}

/* ================================================================ 26 小车自动驾驶（模仿学习） ==
   车在一条弯曲的双车道里开（俯视）：状态只有「车头朝向 - 路的方向」这个角度差
   （>-0.45 车头偏右下、<-0.45 偏右上）。师傅的做法：偏右就往左打，偏左就往右打。
   训练数据：人类司机随机开出来的 120 个状态 → 方向盘（-1 左满 .. +1 右满）。
   网络：1 → 6 → 1（tanh 隐藏 + 线性输出），训练 = 监督学习（不是 RL！）。
   训练后让车自己开：方向偏了 → 网络打方向 → 回正，看它能不能一直开在路里。
   -------------------------------------------------------------------------------- */
export function makeDrive() {
  function laneY(x) { return 170 * Math.sin(Math.PI * x / 210); } // 一个完整正弦波 = 一段 210 格，首尾无缝接下一段
  function laneDY(x) { return 170 * Math.PI / 210 * Math.cos(Math.PI * x / 210); }
  const HALF = 46;
  const rnd = mkRnd(55);
  // 状态（2 个数）：a = 车头朝向 - 路的方向（>0 偏右）
  //             d = 车相对路中线的偏移（>0 偏右）
  function stateOf(x, y, ang) { return [ang - Math.atan2(laneDY(x), 1), (y - laneY(x)) / HALF]; }
  // 师傅：偏右（a>0 或 d>0）就往左打（负），偏左就往右打（正）
  // 输入缩放：a 放大 2.0、d 放大 1.6——让网络对车身姿态和偏移一样敏感
  function teacher(st) { return Math.max(-0.95, Math.min(0.95, (-st[0] * 2.0 - st[1] * 1.6 * 1.0) * 1.6)); }
  // 数据：在 2D 状态空间里随机采 320 个点（模拟人类司机各种偏法），记下他打的方向
  const data = [];
  for (let i = 0; i < 320; i++) {
    const st = [-0.55 + rnd() * 1.1, -0.9 + rnd() * 1.8];
    data.push({ x: st, y: Math.max(-0.9, Math.min(0.9, teacher(st) + (rnd() - 0.5) * 0.08)) });
  }
  // 2 → 6 → 1 线性输出 MLP
  const I = 2, H = 8;
  let W1, b1, W2, b2, epoch = 0;
  function init() {
    const r2 = mkRnd(55);
    W1 = Array.from({ length: H }, () => Array.from({ length: I }, () => (r2() - 0.5) * 0.8));
    b1 = new Array(H).fill(0);
    W2 = Array.from({ length: H }, () => (r2() - 0.5) * 0.8);
    b2 = 0; epoch = 0;
  }
  init();
  const lr = 0.08;
  const Z = (x) => [x[0] * 2.0, x[1] * 1.6];
  function forward(x) {
    const z = Z(x);
    const h = b1.map((b, j) => Math.tanh(b + W1[j].reduce((s, w, i) => s + w * z[i], 0)));
    return { h, y: b2 + W2.reduce((s, w, j) => s + w * h[j], 0) };
  }
  function mse() { return data.reduce((s, d) => s + (forward(d.x).y - d.y) ** 2, 0) / data.length; }
  function trainOne() {
    const gW1 = W1.map((r) => r.map(() => 0)), gb1 = new Array(H).fill(0), gW2 = new Array(H).fill(0);
    let gb2 = 0;
    for (const d of data) {
      const f = forward(d.x);
      const e = f.y - d.y;
      const z = Z(d.x);
      gb2 += e;
      for (let j = 0; j < H; j++) {
        gW2[j] += e * f.h[j];
        const dH = e * W2[j] * (1 - f.h[j] * f.h[j]);
        gb1[j] += dH;
        for (let i = 0; i < I; i++) gW1[j][i] += dH * z[i];
      }
    }
    const n = data.length;
    for (let j = 0; j < H; j++) { b1[j] -= lr * gb1[j] / n; W2[j] -= lr * gW2[j] / n; for (let i = 0; i < I; i++) W1[j][i] -= lr * gW1[j][i] / n; }
    b2 -= lr * gb2 / n; epoch++;
  }
  function trainMany(k) { for (let i = 0; i < k; i++) trainOne(); }
  function reset() { init(); }
  function rollout(opts) {
    opts = opts || {};
    // 俯视二维地面（y 向下）：车沿自己朝向走了 step 后，再按「路中线在此的 y」对齐，
    // 这样车头朝向直接用世界坐标就能表达；d = y - laneY(x) 就是偏左/偏右。
    let cx = opts.x0 != null ? opts.x0 : 0;
    let cy = laneY(cx) + (opts.off != null ? opts.off : 6);
    let ang = Math.atan2(laneDY(cx), 1) + (opts.ang != null ? opts.ang : 0.06);
    const traj = [];
    for (let t = 0; t < 360; t++) {
      const st = stateOf(cx, cy, ang);
      const steer = Math.max(-1, Math.min(1, forward(st).y));
      traj.push({ x: cx, y: cy, st, steer });
      ang += steer * 0.08;                        // 方向盘 → 车头转角
      cx += 3.0 * Math.cos(ang); cy += 3.0 * Math.sin(ang);
      if (Math.abs(cy - laneY(cx)) > HALF) return { ok: false, dist: t * 3.0, traj };
    }
    return { ok: true, dist: 360 * 3.0, traj };
  }
  return { laneY, laneDY, HALF, rnd, stateOf, teacher, data, forward, mse, trainOne, trainMany, reset, rollout,
    get epoch() { return epoch; } };
}
