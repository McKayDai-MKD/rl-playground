/* ================================================================ 神经网络引擎 ==
   全部在浏览器本地算：神经元（逻辑回归）、MLP + 反向传播、卷积、过拟合数据。
   零依赖、纯 JS。每个函数返回普通对象，可在 node 里单测。
   ================================================================ */

export function sigmoid(z) { return 1 / (1 + Math.exp(-z)); }
export function tanh(z) { return Math.tanh(z); }

/* ---------------- 16 · 一个神经元（逻辑回归的 2D 版） ----------------
   输入两个数 (x, y)，输出 0/1。w1·x + w2·y + b 过 sigmoid → 概率。
   损失 = 逻辑损失；梯度下降每步按 lr 更新 w1、w2、b。
   画布能画：散点（两类）、决策边界线、以及训练中的 loss 曲线。
--------------------------------------------------------------------------- */
export function makeNeuron2D(overrides) {
  const cfg = Object.assign({ lr: 0.3, points: 60, seed: 7 }, overrides || {});
  const rnd = (function () { let s = cfg.seed >>> 0; return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  // 生成两类点：A 在左上方，B 在右下方（线性可分）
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
    for (const p of pts) {
      const e = forward(p) - p.label;
      g1 += e * p.x; g2 += e * p.y; gb += e;
    }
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
   输入 2 个 bit，输出 XOR。一条直线分不开（0,0 和 1,1 是 0；0,1 和 1,0 是 1）。
   加 1 个隐藏层（2 个神经元，tanh）+ 输出层（sigmoid）。
--------------------------------------------------------------------------- */
export function makeXOR() {
  const X = [[0, 0], [0, 1], [1, 0], [1, 1]];
  const Y = [0, 1, 1, 0];
  let W1 = [[1.5, -1.0], [-1.0, 1.5]];   // 隐藏层 2×(2)
  let b1 = [0.0, 0.0];
  let W2 = [1.0, 1.0];
  let b2 = -0.5;
  const lr = 0.6;
  let epoch = 0;
  let lossHist = [];
  function forward(x) {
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
    // 反向传播（对 4 个样本累加）
    let gW1 = [[0, 0], [0, 0]], gb1 = [0, 0], gW2 = [0, 0], gb2 = 0;
    for (let i = 0; i < 4; i++) {
      const f = forward(X[i]);
      const dOut = f.y - Y[i];             // 输出层 delta
      const dH0 = dOut * W2[0] * (1 - f.h[0] * f.h[0]);
      const dH1 = dOut * W2[1] * (1 - f.h[1] * f.h[1]);
      gW2[0] += dOut * f.h[0]; gW2[1] += dOut * f.h[1]; gb2 += dOut;
      gW1[0][0] += dH0 * X[i][0]; gW1[0][1] += dH0 * X[i][1]; gb1[0] += dH0;
      gW1[1][0] += dH1 * X[i][0]; gW1[1][1] += dH1 * X[i][1]; gb1[1] += dH1;
    }
    const n = 4;
    for (let a = 0; a < 2; a++) {
      for (let b = 0; b < 2; b++) W1[a][b] -= lr * gW1[a][b] / n;
      b1[a] -= lr * gb1[a] / n;
      W2[a] -= lr * gW2[a] / n;
    }
    b2 -= lr * gb2 / n;
    epoch++;
    lossHist.push(loss());
  }
  function trainMany(k) { for (let i = 0; i < k; i++) trainOne(); }
  function reset() { W1 = [[1.5, -1.0], [-1.0, 1.5]]; b1 = [0, 0]; W2 = [1, 1]; b2 = -0.5; epoch = 0; lossHist = []; }
  return { X, Y, forward, loss, accuracy, trainOne, trainMany, reset,
    get W1() { return W1; }, get b1() { return b1; }, get W2() { return W2; }, get b2() { return b2; },
    get epoch() { return epoch; }, get lossHist() { return lossHist; } };
}

/* ---------------- 18 · 反向传播：一张小网络，前向 + 反向一步 ----------------
   输入层 2 → 隐藏层 2（tanh）→ 输出层 1（sigmoid）。
   给定一个样本，做一次前向、算出每个权重上的梯度、更新权重。
   返回每一步的「前向激活」「梯度」「更新前后」用于画布。
--------------------------------------------------------------------------- */
export function makeBackprop() {
  // 固定初始权重（小随机）
  let w1 = [[0.6, -0.3], [0.2, 0.5]];   // 隐藏层 [2][2]
  let b1 = [0.1, -0.1];
  let w2 = [0.7, -0.4];
  let b2 = 0.0;
  let x = [0.8, 0.3], target = 1;
  const lr = 0.5;
  let epoch = 0;
  function forward() {
    const h = [
      tanh(w1[0][0] * x[0] + w1[0][1] * x[1] + b1[0]),
      tanh(w1[1][0] * x[0] + w1[1][1] * x[1] + b1[1]),
    ];
    const z = w2[0] * h[0] + w2[1] * h[1] + b2;
    const y = sigmoid(z);
    return { h, z, y };
  }
  // 一次完整 step：返回 trace（前向值 → 损失 → 各层梯度 → 更新前后）
  function step() {
    const f = forward();
    const loss = -(target * Math.log(Math.max(1e-9, f.y)) + (1 - target) * Math.log(Math.max(1e-9, 1 - f.y)));
    const dOut = f.y - target;                               // 输出层 delta
    const dH = [dOut * w2[0] * (1 - f.h[0] * f.h[0]), dOut * w2[1] * (1 - f.h[1] * f.h[1])];
    const gw2 = [dOut * f.h[0], dOut * f.h[1]];
    const gb2 = dOut;
    const gw1 = [[dH[0] * x[0], dH[0] * x[1]], [dH[1] * x[0], dH[1] * x[1]]];
    const gb1 = [dH[0], dH[1]];
    // 更新
    w2[0] -= lr * gw2[0]; w2[1] -= lr * gw2[1]; b2 -= lr * gb2;
    for (let a = 0; a < 2; a++) { w1[a][0] -= lr * gw1[a][0]; w1[a][1] -= lr * gw1[a][1]; b1[a] -= lr * gb1[a]; }
    epoch++;
    return { f, loss, dOut, dH, gw2, gb2, gw1, gb1, epoch };
  }
  function reset() { w1 = [[0.6, -0.3], [0.2, 0.5]]; b1 = [0.1, -0.1]; w2 = [0.7, -0.4]; b2 = 0.0; epoch = 0; }
  return { get x() { return x; }, get target() { return target; }, setTarget(t) { target = t; },
    get w1() { return w1; }, get b1() { return b1; }, get w2() { return w2; }, get b2() { return b2; },
    get lr() { return lr; }, get epoch() { return epoch; }, forward, step, reset };
}

/* ---------------- 19 · 卷积核：3×3 滤镜扫描画布 ----------------
   给一个 7×7 的「图案」（0/1），3×3 卷积核在上面滑，算输出特征图。
--------------------------------------------------------------------------- */
export function makeConv() {
  // 7×7 图案：一个「X」形状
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

/* ---------------- 20 · 过拟合：训练集 vs 测试集 ----------------
   拟合一条真实曲线（sin 状）用多项式；次数越高越贴合训练点，但测试误差先降后升。
   返回：训练 loss、测试 loss 随「多项式次数」的曲线，以及当前模型的预测点。
--------------------------------------------------------------------------- */
export function makeOverfit() {
  const rnd = (function () { let s = 12345; return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const trueFn = (x) => Math.sin(x * 2.2) * 0.8;
  const train = [], test = [];
  for (let i = 0; i < 10; i++) { const x = -1 + i * 2 / 9; train.push({ x, y: trueFn(x) + (rnd() - 0.5) * 0.9 }); }
  for (let i = 0; i < 24; i++) { const x = -1 + i * 2 / 23; test.push({ x, y: trueFn(x) + (rnd() - 0.5) * 0.9 }); }

  // 最小二乘多项式拟合（正规方程 + 高斯消元）
  function fitPoly(points, deg) {
    const m = deg + 1;
    const A = Array.from({ length: m }, () => new Array(m).fill(0));
    const b = new Array(m).fill(0);
    for (const p of points) {
      const v = []; for (let k = 0; k < m; k++) v.push(Math.pow(p.x, k));
      for (let i = 0; i < m; i++) { for (let j = 0; j < m; j++) A[i][j] += v[i] * v[j]; b[i] += v[i] * p.y; }
    }
    // 高斯消元
    for (let i = 0; i < m; i++) {
      let piv = i;
      for (let r2 = i + 1; r2 < m; r2++) if (Math.abs(A[r2][i]) > Math.abs(A[piv][i])) piv = r2;
      [A[i], A[piv]] = [A[piv], A[i]]; [b[i], b[piv]] = [b[piv], b[i]];
      const d = A[i][i] || 1e-9;
      for (let j = i; j < m; j++) A[i][j] /= d; b[i] /= d;
      for (let r2 = 0; r2 < m; r2++) if (r2 !== i) { const f = A[r2][i]; for (let j = i; j < m; j++) A[r2][j] -= f * A[i][j]; b[r2] -= f * b[i]; }
    }
    return b;  // 系数
  }
  function evalPoly(coef, x) { let s = 0; for (let k = 0; k < coef.length; k++) s += coef[k] * Math.pow(x, k); return s; }
  function mse(coef, pts) { let s = 0; for (const p of pts) { const e = evalPoly(coef, p.x) - p.y; s += e * e; } return s / pts.length; }
  // 预先算好 1..8 次的 train/test loss
  const curve = [];
  for (let deg = 1; deg <= 8; deg++) {
    const c = fitPoly(train, deg);
    curve.push({ deg, train: mse(c, train), test: mse(c, test), coef: c });
  }
  return { train, test, trueFn, fitPoly, evalPoly, mse, curve };
}
