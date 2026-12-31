import { rng, makeGrid, makeQ, qLearnStep, makeMab, makePricing, makeCooling, makeFan, dumbFanController } from './sims.js';
import { $, COL, FONT, FX } from './rl-core.js';
import { easeOut, easeInOut, lerp, raf, wait, ripple, floatText } from './rl-step-fx.js';

/* ================================================================ 01 grid ==
   Demo 1 is told in TWO ACTS, because a learner's first question is
   "where did these table values come from?":

     Act 1 · 训练  (mode = 'train')
       A brand-new empty table. Every step walks, gets a reward, and
       rewrites ONE number. The table is being BUILT in front of you.

     Act 2 · 回放  (mode = 'run')
       A frozen copy of the learned table. It only reads values, never
       writes them. This is "运行阶段" — what deployment looks like.

   The two rules for the run act (no learning, no ε, no rewriting) are
   different from the training act on purpose: 训练 allows mistakes,
   运行 does not.
   ========================================================================= */

const G = (() => {
  const stepBoard = $('gBoard');
  const sctx = stepBoard.getContext('2d');
  const growBoard = $('gridBoard');
  const gctx = growBoard.getContext('2d');
  const chart = $('gChart');
  const cctx = chart.getContext('2d');
  const grid = makeGrid();
  const q = makeQ(grid);            // the table (shared by both acts)
  const rnd = rng(42);
  let trained = false;              // has the training act reached a learned table?

  const ALPHA0 = 0.2, GAMMA0 = 0.95;

  const NAME = ['上', '右', '下', '左'];
  const DIR = [[0, -1], [1, 0], [0, 1], [-1, 0]];

  const S = {
    mode: 'train',            // 'train' | 'run'
    state: grid.start, moves: 0, total: 0,
    eq: null,                 // last update payload
    trail: [],
    done: false, lastA: -1,
    autoTimer: null,
    walkNo: 1,
    bestPath: null,
    walkLog: [],
    lastSummary: null,
    pulse: null,
    anim: 0,
    stepLog: [],          // [{no, eq, state, total, done}] 每一步的快照，点步号回看
    viewNo: null,         // 当前回看的是第几步（null = 看最新/实时）
  };

  const ROLE_PULSE = {
    old: { kind: 'old' }, old2: { kind: 'old' },
    alpha: { kind: 'alpha' }, reward: { kind: 'reward' },
    discount: { kind: 'discount' }, next: { kind: 'next' }, new: { kind: 'new' },
  };

  document.addEventListener('rl-fx-token', (e) => {
    const role = e.detail;
    if (String(role).startsWith('grpo-')) return;
    const p = ROLE_PULSE[role];
    if (!p) return;
    S.pulse = { kind: p.kind, at: performance.now(), role };
    const tick = () => {
      if (!S.pulse) return;
      const t = (performance.now() - S.pulse.at) / 900;
      drawStepperBase();
      if (t < 1) requestAnimationFrame(tick);
      else { S.pulse = null; drawStepperBase(); }
    };
    requestAnimationFrame(tick);
  });

  let episodes = 0, history = [];
  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width;
    const h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  const qmax = () => Math.max(0.001, Math.max.apply(null, Array.from(q, (v) => Math.abs(v))));
  const bestA = (s) => {
    let b = 0;
    for (let k = 1; k < 4; k++) if (q[s * 4 + k] > q[s * 4 + b]) b = k;
    return b;
  };
  const isGoalState = (s) => { const [r, c] = grid.cell(s); return grid.isGoal(r, c); };

  /* ---------- drawing ---------- */
  function drawGrid(ctx, board, opts) {
    const { highlight = null, showArrows = true } = opts || {};
    const [w, h] = sizeCanvas(board);
    const pad = 14;
    const cell = Math.min(w - pad * 2, h - pad * 2) / grid.cols;
    const ox = (w - cell * grid.cols) / 2;
    const m = qmax();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const s = r * grid.cols + c;
        const x = ox + c * cell, y = ox + r * cell;
        const isGoal = grid.isGoal(r, c), isTrap = grid.isTrap(r, c), isWall = grid.isWall(r, c);
        if (isWall) { ctx.fillStyle = '#1b2027'; ctx.fillRect(x, y, cell, cell); }
        else {
          const v = Math.max(0, Math.min(1, q[s * 4 + bestA(s)] / m));
          ctx.fillStyle = isGoal ? 'rgba(53,208,127,.22)' : isTrap ? 'rgba(255,90,60,.18)'
            : `rgba(255,90,60,${(0.03 + v * 0.24).toFixed(3)})`;
          ctx.fillRect(x, y, cell, cell);
        }
        ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);

        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = FONT;
        if (isGoal) { ctx.fillStyle = COL.ok; ctx.fillText('终', x + cell / 2, y + cell / 2); }
        else if (isTrap) { ctx.fillStyle = COL.trap; ctx.fillText('陷', x + cell / 2, y + cell / 2); }
        else if (isWall) { ctx.fillStyle = COL.text3; ctx.fillText('墙', x + cell / 2, y + cell / 2); }

        if (showArrows && !isGoal && !isTrap && !isWall) {
          const a = bestA(s), v = q[s * 4 + a];
          if (v > 0.02) {
            const cx = x + cell / 2, cy = y + cell / 2, len = cell * 0.22;
            const dir = DIR[a];
            const sx = cx + dir[0] * cell * 0.10, sy = cy + dir[1] * cell * 0.10;
            const ex = sx + dir[0] * len, ey = sy + dir[1] * len;
            ctx.strokeStyle = 'rgba(238,241,246,.55)'; ctx.lineWidth = 1.4;
            ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(ex, ey);
            ctx.lineTo(ex - dir[0] * 4 - dir[1] * 3, ey - dir[1] * 4 - dir[0] * 3);
            ctx.lineTo(ex - dir[0] * 4 + dir[1] * 3, ey - dir[1] * 4 + dir[0] * 3);
            ctx.closePath(); ctx.fillStyle = 'rgba(238,241,246,.55)'; ctx.fill();
          }
        }
      }
    }
  }

  function qText(ctx, x, y, s, cell) {
    if (grid.isWall(...grid.cell(s))) return;
    // 第①拍正在"看四个方向"：全盘小数字让位，只留四方向标签，免得满屏数字看不清重点
    const b5 = S.eq ? Math.min(S.eq.beat, 5) : 0;
    if (b5 <= 2) return;   // 第①②拍：全盘小数字让位给四方向标签
    const vals = [0, 1, 2, 3].map((k) => q[s * 4 + k]);
    let top = 0;
    for (let k = 1; k < 4; k++) if (vals[k] > vals[top]) top = k;
    const just = !!(S.eq && S.eq.s === s);
    const fs = Math.max(10, Math.round(cell * 0.19));
    ctx.font = fs + "px ui-monospace,'SF Mono',Menlo,Consolas,monospace";
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const off = cell * 0.26;
    for (let k = 0; k < 4; k++) {
      const dir = DIR[k];
      const tx = x + dir[0] * off, ty = y + dir[1] * off;
      const active = k === top && Math.abs(vals[k]) >= 0.05;
      ctx.fillStyle = active ? COL.acc2 : COL.text3;
      ctx.fillText((just || active) ? vals[k].toFixed(2) : '·', tx, ty);
    }
  }

  /* ---------- stepper: four beats, one idea per beat ---------- */
  const BEAT_MS = 640;

  function stepOnce() {
    if (S.done) return false;
    const eps = S.mode === 'train' ? 0.2 : 0;
    const alpha = +(S.mode === 'train' ? $('gAlpha').value : 0.2);
    const gamma = +(S.mode === 'train' ? $('gGam').value : 0.95);

    const cand = [0, 1, 2, 3].map((a) => {
      const st = grid.step(S.state, a);
      const [r1, c1] = grid.cell(st.s2);
      const hitWall = st.s2 === S.state && st.reward <= -0.039;
      return { a, q: q[S.state * 4 + a], s2: st.s2, r: st.reward,
        name: NAME[a], to: `(${r1 + 1},${c1 + 1})`, valid: !hitWall };
    });

    let best = 0;
    for (let k = 1; k < 4; k++) if (cand[k].q > cand[best].q) best = k;
    if (S.mode === 'train') {
      const explore = eps > 0 && rng(S.moves * 7919 + 13)() < eps;
      if (explore) best = Math.floor(rng(S.moves * 104729 + 7)() * 4);
    }
    const c = cand[best];

    // 并列 / 全等：决定「一样的值怎么选」的规则要讲清楚
    const vals4 = cand.map((x) => x.q);
    const maxQ = Math.max.apply(null, vals4);
    const tied = vals4.filter((v) => v >= maxQ - 1e-9).length;   // 有几个并列最大
    const allEqual = vals4.every((v) => v >= maxQ - 1e-9);        // 四个完全一样

    const oldQ = q[S.state * 4 + c.a];
    const maxNext = q[c.s2 * 4 + bestA(c.s2)];
    const target = c.r + gamma * maxNext;
    const newQ = oldQ + alpha * (target - oldQ);

    const walkStart = S.state;
    S.eq = { s: walkStart, a: c.a, s2: c.s2, r: c.r, oldQ, target, newQ,
      nextMax: maxNext, cand, chosen: c.a, qBefore: oldQ,
      tieMax: tied, allEqual,
      explore: S.mode === 'train' && (eps > 0 && rng(S.moves * 7919 + 13)() < eps),
      beat: 0, beatStart: performance.now(), mode: S.mode };

    // only the TRAINING act writes the table
    if (S.mode === 'train') {
      q[S.state * 4 + c.a] = newQ;
    }

    S.state = c.s2;
    S.moves++; S.total += c.r; S.lastA = c.a;
    S.trail.push(c.s2);
    const [rr, cc] = grid.cell(c.s2);
    if (grid.isGoal(rr, cc) || grid.isTrap(rr, cc)) S.done = true;
    if (S.done) setTimeout(recordWalkIfDone, 30);

    // 每一步都存一份快照：之后点「步 N」就能原样重播那一拍的画面和文字
    S.stepLog.push({
      no: S.moves,
      eq: S.eq,
      state: S.state,
      total: S.total,
      done: S.done,
      mode: S.mode,
      qsnap: q.slice(),   // 当时的整张表 —— 回看时看到的是"那时的它"
    });
    liveQ = q.slice();    // live 表的快照（回看后回到 live 用它还原）
    renderSteps();
    return true;
  }

  function playBeats() {
    const e = S.eq;
    if (!e) { renderStepper(); return; }
    e.beat = 0; e.beatStart = performance.now();
    cancelAnimationFrame(S.anim);
    const tick = () => {
      const t = (performance.now() - e.beatStart) / BEAT_MS;
      drawStepperBase();
      if (t < 1) { S.anim = requestAnimationFrame(tick); }
      else {
        if (e.beat < 4) { e.beat++; e.beatStart = performance.now(); renderStepper(); S.anim = requestAnimationFrame(tick); }
        else { S.anim = 0; e.beat = 5; renderStepper(); }
      }
    };
    S.anim = requestAnimationFrame(tick);
  }

  function drawStepperBase() {
    const [w, h] = sizeCanvas(stepBoard);
    drawGrid(sctx, stepBoard, { highlight: S.state });
    const pad = 14;
    const cell = Math.min(w - pad * 2, h - pad * 2) / grid.cols;
    const ox = (w - cell * grid.cols) / 2;
    for (let r = 0; r < grid.rows; r++) for (let c = 0; c < grid.cols; c++) {
      if (grid.isWall(r, c)) continue;
      const s0 = r * grid.cols + c;
      qText(sctx, ox + c * cell + cell / 2, ox + r * cell + cell / 2, s0, cell);
    }
    if (S.bestPath && S.bestPath.length > 1) {
      sctx.strokeStyle = 'rgba(53,208,127,.5)'; sctx.lineWidth = 1.6; sctx.setLineDash([4, 4]);
      sctx.beginPath();
      S.bestPath.forEach((st, i) => {
        const [r, c] = grid.cell(st);
        const px = ox + c * cell + cell / 2, py = ox + r * cell + cell / 2;
        i ? sctx.lineTo(px, py) : sctx.moveTo(px, py);
      });
      sctx.stroke(); sctx.setLineDash([]);
    }
    S.trail.forEach((st) => {
      const [r, c] = grid.cell(st);
      sctx.beginPath(); sctx.arc(ox + c * cell + cell / 2, ox + r * cell + cell / 2, cell * 0.055, 0, Math.PI * 2);
      sctx.fillStyle = 'rgba(90,162,255,.6)'; sctx.fill();
    });
    const [sr, sc] = grid.cell(S.state);
    sctx.beginPath(); sctx.arc(ox + sc * cell + cell / 2, ox + sr * cell + cell / 2, cell * 0.125, 0, Math.PI * 2);
    sctx.fillStyle = COL.blue; sctx.fill();

    const e = S.eq;
    const now = performance.now();
    const beat = e ? Math.min(e.beat, 5) : 0;
    const bt = e ? Math.min(1, (now - e.beatStart) / BEAT_MS) : 0;

    const ring = (cellIdx, color, label, size) => {
      if (cellIdx == null || cellIdx < 0) return;
      const [r, c] = grid.cell(cellIdx);
      const px = ox + c * cell + cell / 2, py = ox + r * cell + cell / 2;
      sctx.beginPath();
      sctx.arc(px, py, cell * (size || 0.34) * (0.8 + 0.4 * bt), 0, Math.PI * 2);
      sctx.strokeStyle = color; sctx.lineWidth = 2.4; sctx.stroke();
      if (label) {
        sctx.fillStyle = color; sctx.font = '600 11px ui-monospace,Menlo,Consolas,monospace';
        sctx.textAlign = 'center'; sctx.textBaseline = 'middle';
        sctx.fillText(label, px, py - cell * 0.62);
      }
    };

    if (e) {
      const a = e.chosen;
      const [r0, c0] = grid.cell(e.s);
      const [r2, c2] = grid.cell(e.s2);
      const moved = e.s2 !== e.s;
      const px = ox + c0 * cell + cell / 2, py = ox + r0 * cell + cell / 2;
      const qx = ox + c2 * cell + cell / 2, qy = ox + r2 * cell + cell / 2;
      const isRun = e.mode === 'run';

      // ① 看四个方向：四个方向的 Q 各写进对应相邻的格子里（拍 0 也要画：那是「正在看」的那一帧）
      // 只在 ①② 拍显示 —— ③ 拿分之后让位给格子自己的数字，别叠在一起
      if (beat >= 0 && beat <= 2) {
        const maxQ = Math.max.apply(null, e.cand.map((c) => c.q));
        const D = [
          { dx: 0, dy: -1 }, { dx: 1, dy: 0 }, { dx: 0, dy: 1 }, { dx: -1, dy: 0 },
        ];
        for (const c of e.cand) {
          const d = D[c.a];
          const isMax = c.q >= maxQ - 1e-9;
          const col = !c.valid ? COL.text3 : isMax ? COL.acc2 : COL.blue;
          const [r1, c1] = grid.cell(c.s2);
          const tx0 = ox + c1 * cell, ty0 = ox + r1 * cell;
          // 从当前格中心往该方向画一小段箭头
          sctx.strokeStyle = col; sctx.lineWidth = isMax ? 2 : 1.2;
          sctx.beginPath();
          sctx.moveTo(px + d.dx * cell * 0.30, py + d.dy * cell * 0.30);
          sctx.lineTo(px + d.dx * cell * 0.46, py + d.dy * cell * 0.46);
          sctx.stroke();
          // 标签：占相邻格中心，带底框和描边，所以不会跟别的数字混
          const label = c.q.toFixed(2);
          sctx.font = '600 10px ui-monospace,Menlo,Consolas,monospace';
          const tw = sctx.measureText(label).width + 8;
          const tx = tx0 + cell / 2 - tw / 2;
          const ty = ty0 + cell / 2 - 7;
          sctx.fillStyle = 'rgba(10,11,14,.88)';
          sctx.fillRect(tx, ty, tw, 14);
          sctx.strokeStyle = col; sctx.lineWidth = 1; sctx.strokeRect(tx, ty, tw, 14);
          sctx.fillStyle = col; sctx.textAlign = 'center'; sctx.textBaseline = 'middle';
          sctx.fillText(label, tx + tw / 2, ty + 7);
        }
      }
      // ② 走一步: arrow
      if (beat >= 2) {
        const dir = DIR[a];
        if (moved) {
          const ax = px + dir[0] * cell * 0.18, ay = py + dir[1] * cell * 0.18;
          const bx = qx - dir[0] * cell * 0.18, by = qy - dir[1] * cell * 0.18;
          sctx.strokeStyle = isRun ? COL.blue : COL.acc; sctx.lineWidth = 3;
          sctx.beginPath(); sctx.moveTo(ax, ay); sctx.lineTo(bx, by); sctx.stroke();
          sctx.beginPath(); sctx.moveTo(bx, by);
          sctx.lineTo(bx - dir[0] * 9 - dir[1] * 5, by - dir[1] * 9 - dir[0] * 5);
          sctx.lineTo(bx - dir[0] * 9 + dir[1] * 5, by - dir[1] * 9 + dir[0] * 5);
          sctx.closePath(); sctx.fillStyle = isRun ? COL.blue : COL.acc; sctx.fill();
        }
        candDots(sctx, e.cand, a, ox, 14, cell, grid);
      }
      // ③ 拿分: ring landed cell + reward
      if (beat >= 3) {
        const isGoal = grid.isGoal(r2, c2), isTrap = grid.isTrap(r2, c2);
        ring(e.s2, isGoal ? COL.ok : isTrap ? COL.trap : COL.warn, '', 0.40);
        sctx.fillStyle = isGoal ? COL.ok : isTrap ? COL.trap : COL.warn;
        sctx.font = '600 10px ui-monospace,Menlo,Consolas,monospace';
        sctx.textAlign = 'center'; sctx.textBaseline = 'middle';
        sctx.fillText((e.r >= 0 ? '+' : '') + e.r.toFixed(2), qx, qy + cell * 0.62);
      }
      // ④ 改表: only the TRAINING act rewrites the table
      if (beat >= 4 && !isRun) {
        ring(e.s, COL.acc2, '', 0.46);
        const lx = px + cell * 0.5, ly = py - cell * 0.5;
        sctx.fillStyle = 'rgba(10,11,14,.85)';
        sctx.fillRect(lx - 18, ly - 9, 36, 16);
        sctx.strokeStyle = COL.acc2; sctx.lineWidth = 1; sctx.strokeRect(lx - 18, ly - 9, 36, 16);
        sctx.fillStyle = COL.acc2; sctx.font = '600 10px ui-monospace,Menlo,Consolas,monospace';
        sctx.textAlign = 'center'; sctx.textBaseline = 'middle';
        sctx.fillText(e.newQ.toFixed(2), lx, ly);
      }
      // ⑤ run: highlight the value the table is reading; train: next-direction crown
      if (beat >= 5 && isRun) {
        // in run mode the table is a lookup, not a lesson — show the value being read
        ring(e.s, COL.blue, '', 0.42);
      }
      if (beat >= 5 && !isRun) {
        const dir = DIR[a];
        const tx = px + dir[0] * cell * 0.66, ty = py + dir[1] * cell * 0.66;
        sctx.fillStyle = COL.acc2;
        sctx.beginPath();
        sctx.moveTo(tx + dir[0] * 8, ty + dir[1] * 8);
        sctx.lineTo(tx - dir[1] * 6, ty - dir[0] * 6);
        sctx.lineTo(tx + dir[1] * 6, ty + dir[0] * 6);
        sctx.closePath(); sctx.fill();
      }
    }
    return { beat, bt };
  }

  function candDots(ctx, cand, chosen, ox, oy, cell, g) {
    for (const c of cand) {
      if (c.a === chosen || !c.valid) continue;
      const [r, col] = g.cell(c.s2);
      ctx.beginPath();
      ctx.arc(ox + col * cell + cell / 2, oy + r * cell + cell / 2, cell * 0.05, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(100,109,125,.5)'; ctx.fill();
    }
  }

  /* ---------- text ---------- */
  function renderStepper() {
    const e = S.eq;
    const what = $('gWhat');
    const isRun = S.mode === 'run';

    if (!e) {
      const last = S.lastSummary;
      if (last && S.mode === 'run') {
        what.innerHTML = `<span class="big">回放 · 第 ${last.no} 趟：${last.won ? '走到了终点' : '踩了陷阱'}</span>` +
          `走了 ${last.steps} 步，总分 ${last.ret.toFixed(2)}。<br>` +
          `<span class="mini">这一次它<b>一个数都没改</b>，只是照表走路。表不变，路线就不变。</span>` +
          `<br><b>按「下一步」再跑一遍</b>，结果会和刚才一模一样 —— 这就是「已学会」。`;
      } else if (last) {
        const verdict = last.won ? '走到了终点' : '踩了陷阱，这一趟就结束了';
        what.innerHTML = `<span class="big">第 ${last.no} 趟：${verdict}</span>` +
          `走了 ${last.steps} 步，总分 ${last.ret.toFixed(2)}。<br>` +
          `<span class="mini">它在这趟里只改了「走过的那些格子」——没走过的格子，表里还是 0。所以下一趟它带着这张半懂不懂的表重新出发。</span>` +
          `<br><b>按「下一步」开始第 ${S.walkNo} 趟</b>，看它这次会不会绕开。`;
      } else {
        what.innerHTML = isRun
          ? '<span class="big">现在只用表，不改表</span>表已经学好了。这一趟它只做一件事：<b>看当前格的四个数，挑最大的那个走</b>；四个一样大时，按 上→右→下→左 取第一个。<b>这里没有随机（ε = 0）</b>——所以每次回放结果都一样。' +
            '<span class="beats">① 查表 → ② 走一步 → ③ 拿分</span>' +
            '<br><span class="hint">没有随机、没有学习、一个数都不改。所以每次回放结果都一样。</span>'
          : '<span class="big">它现在什么都不会</span>' +
            '表里全是 0，四个方向一模一样——<b>并列时有一套固定规矩：按 上 → 右 → 下 → 左 的顺序，取第一个</b>（这叫「平局取靠前」，不是随便挑，也不掷骰子）。所以它会先往上走。<b>按「下一步」</b>，一次只看一件事：' +
            '<span class="beats">① 看四个方向 → ② 走一步 → ③ 拿分 → ④ 改表 → ⑤ 决定下一步</span>' +
            '<br><span class="hint">每走一步固定扣 0.04（走路费），踩到陷阱 −1，走到终点 +1。<b>Q-learning 每次更新前，先把当前格四个方向的 Q 都读一遍，挑最大的那个当「下一格最好」。</b></span>' +
            '<br><span class="hint"><b>什么时候随机、什么时候取最大？</b>每一步先「掷骰子」：有 20%（探索 ε = 0.20）的概率<b>不看表、四个方向随便抽一个</b>（随机试错，为了发现新路）；剩下 80% 才<b>看表挑最大的那个</b>（利用）。所以你会看到有的步是「随机试的」，但表一样在学。</span>';
      }
    } else {
      const [sr0, sc0] = grid.cell(e.s), [sr2, sc2] = grid.cell(e.s2);
      const moved = e.s2 !== e.s;
      const rewardLine = Math.abs(e.r + 0.04) < 0.001 ? '走路费：每步固定扣 0.04'
        : e.r > 0.5 ? '到达终点：+1'
        : e.r < -0.5 ? '踩到陷阱：−1'
        : '得分 ' + e.r.toFixed(2);
      const oldQ = e.oldQ.toFixed(2), newQ = e.newQ.toFixed(2);
      const cur = Math.min(e.beat, 5);

      let lines;
      if (isRun) {
        const why = e.allEqual
          ? `四个方向都是 <code>${e.qBefore.toFixed(2)}</code>，一模一样 → 约定取最靠前的方向「上」（不是运气，是死规矩：并列时按 上→右→下→左 的顺序取第一个）`
          : `表里往${NAME[e.a]}记的是 <code>${e.qBefore.toFixed(2)}</code>，四个方向里最高` +
            (e.tieMax > 1 ? `（有 ${e.tieMax} 个并列最高 → 按 上→右→下→左 的顺序取最靠前的那个）` : '');
        lines = [
          `<b>① 查表</b>　当前格 (${sr0 + 1},${sc0 + 1})：${why}`,
          `<b>② 走一步</b>　往${NAME[e.a]}走一格，到 (${sr2 + 1},${sc2 + 1})`,
          `<b>③ 拿分</b>　${rewardLine}`,
          `<b>④ 不改表</b>　回放阶段只读不写 —— 这个格子还是 <code>${oldQ}</code>`
        ];
      } else {
        const qTxt = e.cand.map((c) => `${NAME[c.a]} <b>${c.q.toFixed(2)}</b>`).join(' · ');
        // 并列 / 全等时：把"凭什么选这个方向"讲清楚，而不是含糊地"挑最大的"
        let how;
        if (e.explore) {
          // 这一步是 ε 探索：跟表里的值无关，随机挑的
          how = e.allEqual
            ? `四个一模一样 → 这一步是随机试的，碰巧抽中「${NAME[e.a]}」`
            : `这一步是随机试的（探索），没看表，抽中「${NAME[e.a]}」`;
        } else if (e.allEqual) {
          how = `四个一模一样 → 按固定规矩取最靠前的「上」（顺序 上→右→下→左，不是随便挑）`;
        } else if (e.tieMax > 1) {
          how = `有 ${e.tieMax} 个并列最高 → 按 上→右→下→左 的顺序取最靠前的「${NAME[e.a]}」`;
        } else {
          how = `四个都算了，挑最大的那个 → 「${NAME[e.a]}」`;
        }
        const die = e.explore ? '🎲 随机（探索）' : '📊 取最大（利用）';
        lines = [
          `<b>① 看四个方向</b>　当前格 (${sr0 + 1},${sc0 + 1}) 的四个候选：${qTxt}　<span class="mini">${die} · ${how}</span>`,
          `<b>② 走一步</b>　${moved ? `往${NAME[e.a]}走一格，到 (${sr2 + 1},${sc2 + 1})` : '撞墙了，原地不动（也扣走路费）'}${e.explore ? '<span class="mini">（这次是随机试的）</span>' : ''}`,
          `<b>③ 拿分</b>　${rewardLine}`,
          `<b>④ 改表</b>　(起点格里往${NAME[e.a]}那一格) 原来 <code>${oldQ}</code> → 现在 <code>${newQ}</code>　<span class="mini">只挪了 ${(+$('gAlpha').value).toFixed(2)}，没一步到 ${e.target.toFixed(2)}</span>`,
          `<b>⑤ 决定下一步</b>　表里往${NAME[e.a]}记的是 <code>${newQ}</code>，` +
            (e.explore ? `这一步是随机试的，表没变` :
              e.allEqual ? `四个方向一样 → 按 上→右→下→左 取靠前的，下次还往上` :
              e.tieMax > 1 ? `四个方向里最高（有 ${e.tieMax} 个并列 → 取靠前的）→ 下次还往这走` :
              `四个方向里最高 → 下次还往这走`)
        ];
      }
      const shown = lines.slice(0, Math.max(1, isRun ? Math.min(cur, 3) : cur));
      what.innerHTML = `<span class="big">${isRun ? '回放 · ' : ''}第 ${S.moves} 步</span>` +
        shown.join('<br>') +
        (!isRun && cur >= 4 ? `<div class="hint">目标值 = ${e.r.toFixed(2)} + ${(+$('gGam').value).toFixed(2)} × ${e.nextMax.toFixed(2)} = ${e.target.toFixed(2)}（得分 + 折扣 × 下一格最好）</div>` : '');
    }
    $('gMoves').textContent = String(S.moves);
    $('gTot').textContent = S.total.toFixed(2);
    $('gEnd').textContent = S.done ? (isGoalState(S.state) ? '到了 ✓' : '踩到陷阱 ✗') : '—';
    $('gEnd').className = 'v' + (S.done ? (isGoalState(S.state) ? ' ok' : '') : '');
    $('gNext').disabled = false;
    $('gNext').textContent = S.done ? (S.mode === 'run' ? '再回放一趟' : '再走一趟') : '下一步';
    // phase tabs keep in sync with mode
    $('gTabTrain').classList.toggle('on', S.mode === 'train');
    $('gTabRun').classList.toggle('on', S.mode === 'run');
    $('gTabTrain').setAttribute('aria-selected', S.mode === 'train');
    $('gTabRun').setAttribute('aria-selected', S.mode === 'run');
  }

  function recordWalkIfDone() {
    if (!S.done || S.walkLog.some((w) => w.no === S.walkNo)) return;
    if (S.trail.length < 2) return;
    S.walkLog.push({ no: S.walkNo, cells: [grid.start].concat(S.trail), ret: S.total, won: isGoalState(S.state), mode: S.mode });
    renderWalkLog();
  }

  const WALK_ICON = (w) => w.won ? '✓ 到终点' : '✗ 踩陷阱';
  function renderWalkLog() {
    const box = $('gWalkLog');
    if (!box) return;
    if (!S.walkLog.length) { box.innerHTML = ''; return; }
    box.innerHTML = S.walkLog.slice(-5).map((w) => {
      const cells = w.cells.filter((st, i) => i === 0 || st !== w.cells[i - 1])
        .map((st) => { const [r, c] = grid.cell(st); return `${r + 1},${c + 1}`; }).join(' → ');
      return `<div class="wl ${w.won ? 'ok' : ''}">` +
        `<span class="wn">第 ${w.no} 趟</span>` +
        `<span class="wtag">${WALK_ICON(w)}</span>` +
        `<span class="wpath">${cells}</span>` +
        `<span class="wret">${w.ret >= 0 ? '+' : ''}${w.ret.toFixed(2)}</span>` +
        `</div>`;
    }).join('');
  }

  /* ---------- ③ 学到的表：把整张 Q 表摊开看 ---------- */
  const Q_NAME = ['上', '右', '下', '左'];
  let tableBuilt = false;
  function renderQTable(reveal) {
    const box = $('gQCard');
    if (!box) return;
    box.hidden = false;
    // 先建骨架（只在第一次或重置后）
    let cells = box.querySelectorAll('.qc');
    if (cells.length !== grid.n * 4) {
      let html = '<div class="qcard-h"><b>③ 学到的表 · 每一格的四个数（Q 值）</b><i>橙 = 这一步该往哪走</i></div><div class="qg">';
      for (let sIdx = 0; sIdx < grid.n; sIdx++) {
        const [r, c] = grid.cell(sIdx);
        const cls = grid.isGoal(r, c) ? ' go' : grid.isTrap(r, c) ? ' tr' : grid.isWall(r, c) ? ' wl' : '';
        const title = grid.isGoal(r, c) ? '终' : grid.isTrap(r, c) ? '陷' : grid.isWall(r, c) ? '墙' : (r + 1) + ',' + (c + 1);
        html += `<div class="qc${cls}" data-cell="${sIdx}"><b>${title}</b>`;
        for (let k = 0; k < 4; k++) html += `<i data-k="${k}">${Q_NAME[k]} <em>—</em></i>`;
        html += '</div>';
      }
      html += '</div><div class="qfoot">每一格有 4 个数：往 上 / 右 / 下 / 左 走各值多少。橙色的那个是这一格会选的（最大的）；<b>四个差不多 = 这条路还没走通</b>。<button type="button" id="gQClose">收起</button></div>';
      box.innerHTML = html;
      const close = box.querySelector('#gQClose');
      if (close) close.addEventListener('click', () => { box.hidden = true; });
    }
    // 填数
    box.querySelectorAll('.qc').forEach((el) => {
      const sIdx = +el.dataset.cell;
      if (grid.isWall(...grid.cell(sIdx))) return;
      const a = bestA(sIdx);
      el.querySelectorAll('i').forEach((it) => {
        const k = +it.dataset.k;
        const v = q[sIdx * 4 + k];
        const em = it.querySelector('em');
        em.textContent = Math.abs(v) < 0.005 ? '0' : (v > 0 ? '+' : '') + v.toFixed(2);
        em.classList.toggle('mx', k === a && Math.abs(v) >= 0.005);
      });
    });
    // 错峰浮入
    if (reveal !== false) {
      const els = [...box.querySelectorAll('.qc')];
      els.forEach((el) => el.classList.remove('show'));
      let i = 0;
      const step = () => {
        if (i >= els.length) { tableBuilt = true; return; }
        els[i].classList.add('show'); i++;
        setTimeout(step, 26);
      };
      setTimeout(step, 30);
    } else {
      box.querySelectorAll('.qc').forEach((el) => el.classList.add('show'));
    }
  }

  function newRun() {
    if (S.trail.length > 1) {
      S.bestPath = [grid.start].concat(S.trail);
      if (!S.walkLog.some((w) => w.no === S.walkNo)) {
        S.walkLog.push({ no: S.walkNo, cells: S.bestPath.slice(), ret: S.total, won: isGoalState(S.state), mode: S.mode });
      }
      S.walkNo++;
      S.lastSummary = { no: S.walkNo - 1, won: isGoalState(S.state), ret: S.total, steps: S.moves };
    }
    S.state = grid.start; S.moves = 0; S.total = 0; S.eq = null; S.trail = []; S.done = false;
    S.stepLog = []; S.viewNo = null;
    $('gTrace').innerHTML = '';
    renderSteps();
    renderWalkLog();
    renderStepper();
  }

  /* ---------- 步骤时间线：点步号回看那一拍 ---------- */
  function renderSteps() {
    const box = $('gSteps');
    if (!box) return;
    if (!S.stepLog.length) { box.innerHTML = ''; return; }
    box.innerHTML = S.stepLog.map((st) => {
      const on = S.viewNo === st.no ? ' on' : '';
      const bad = st.done && !isGoalState(st.state);
      const good = st.done && isGoalState(st.state);
      const cls = bad ? 'bad' : good ? 'good' : '';
      const mark = bad ? '✗' : good ? '✓' : '';
      return `<button type="button" class="st${on}" data-step="${st.no}" title="第 ${st.no} 步，点一下回看">` +
        `<b>${st.no}</b>${mark ? ` <span class="${cls}">${mark}</span>` : ''}</button>`;
    }).join('');
    box.querySelectorAll('button[data-step]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        reviewStep(+el.dataset.step);
      });
    });
  }

  // 回到第 N 步：把当时的状态/表/文案整份还原，再把它那一拍重新播一遍
  function reviewStep(no) {
    const snap = S.stepLog.find((x) => x.no === no);
    if (!snap) return;
    if (S.autoTimer) { clearTimeout(S.autoTimer); S.autoTimer = null; $('gAuto').textContent = '自动走'; }
    cancelAnimationFrame(S.anim);
    S.viewNo = no;
    S.mode = snap.mode;
    S.state = snap.state;
    S.moves = snap.no;
    S.total = snap.total;
    S.done = snap.done;
    S.eq = snap.eq;
    S.trail = S.stepLog.slice(0, no).map((x) => x.state);
    // 用当时的表展示（不是现在的表）
    if (!liveQ) liveQ = q.slice();
    if (snap.qsnap) q.set(snap.qsnap);
    renderSteps();
    renderStepper();
    playBeats();
  }

  // 回看一个早期步骤之后想继续走：把整份状态还原回"最新那一步"
  // （只把 q 换回去不行——位置/步数/总分还停在回看的那一步，会从中间接着走）
  // 最新那一步的「表」快照 —— 由 stepOnce 维护（批量训练的 q 不能写进 stepLog）
  let liveQ = null;

  function backToLive() {
    if (S.viewNo == null) return;
    const last = S.stepLog[S.stepLog.length - 1];
    if (last) {
      S.state = last.state; S.moves = last.no; S.total = last.total;
      S.done = last.done; S.eq = last.eq;
      S.trail = S.stepLog.map((x) => x.state);
    }
    // 回看的表 = 那时那一步的快照；回到 live 要回到「那一刻的真实表」，
    // 否则批量训练学到的值会被一份旧快照盖掉（BUG：学完 100 回合回看一步，表被清回旧值）
    if (liveQ) q.set(liveQ);
    S.viewNo = null;
  }

  function autoRun() {
    if (S.viewNo != null) backToLive();
    if (S.autoTimer) { clearTimeout(S.autoTimer); S.autoTimer = null; $('gAuto').textContent = '自动走'; return; }
    $('gAuto').textContent = '暂停';
    const tick = () => {
      if (S.done) { $('gAuto').textContent = '自动走'; S.autoTimer = null; renderStepper(); return; }
      if (!stepOnce()) { $('gAuto').textContent = '自动走'; S.autoTimer = null; renderStepper(); return; }
      renderStepper(); playBeats();
      S.autoTimer = setTimeout(tick, BEAT_MS * 5 + 400);
    };
    tick();
  }

  /* ---------- phase switching ---------- */
  function setMode(m) {
    if (m === 'run' && !trained) return;
    if (S.autoTimer) { clearTimeout(S.autoTimer); S.autoTimer = null; $('gAuto').textContent = '自动走'; }
    cancelAnimationFrame(S.anim);
    S.mode = m;
    S.state = grid.start; S.moves = 0; S.total = 0; S.eq = null; S.trail = []; S.done = false;
    S.lastSummary = null; S.bestPath = null;
    S.stepLog = []; S.viewNo = null;
    renderSteps();
    renderStepper();
    drawStepperBase();
  }

  /* ---------- bulk trainer ---------- */
  function learnOneEpisode() {
    let s = grid.start, ret = 0, steps = 0;
    const alpha = +$('gAlpha').value, gamma = +$('gGam').value, eps = +$('gEps').value;
    while (steps++ < 200) {
      const { s2, reward } = qLearnStep(q, grid, s, alpha, eps, rnd, gamma);
      ret += reward; s = s2;
      const [r, c] = grid.cell(s);
      if (grid.isGoal(r, c) || grid.isTrap(r, c)) break;
    }
    episodes++; history.push(ret);
    if (history.length > 400) history = history.slice(-400);
  }
  function greedyPath() {
    let s = grid.start; const path = [s];
    for (let t = 0; t < 60; t++) {
      const [r, c] = grid.cell(s);
      if (grid.isGoal(r, c) || grid.isTrap(r, c)) break;
      s = grid.step(s, bestA(s)).s2; path.push(s);
    }
    return path;
  }

  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (!history.length) { cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center'; cctx.fillText('跑几个回合后，这里画出每回合得分', w / 2, h / 2); return; }
    const pad = 18, n = history.length;
    const max = Math.max(1, Math.max(...history)), min = Math.min(0, Math.min(...history));
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const y = (v) => h - pad - ((v - min) / (max - min)) * (h - pad * 2);
    cctx.strokeStyle = COL.line; cctx.lineWidth = 1;
    cctx.beginPath(); cctx.moveTo(pad, y(0)); cctx.lineTo(w - pad, y(0)); cctx.stroke();
    cctx.strokeStyle = 'rgba(255,90,60,.35)'; cctx.lineWidth = 1; cctx.beginPath();
    for (let i = 0; i < n; i++) cctx[i ? 'lineTo' : 'moveTo'](x(i), y(history[i]));
    cctx.stroke();
    const win = Math.min(20, Math.max(1, Math.floor(n / 10) || 1));
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 1.8; cctx.beginPath();
    for (let i = 0; i < n; i++) {
      let sum = 0, lo = Math.max(0, i - win + 1);
      for (let j = lo; j <= i; j++) sum += history[j];
      cctx[i ? 'lineTo' : 'moveTo'](x(i), y(sum / (i - lo + 1)));
    }
    cctx.stroke();
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left'; cctx.fillText('每回合得分', pad, 14);
    cctx.textAlign = 'right'; cctx.fillText(String(episodes), w - pad, 14);
  }

  function drawGrowBoard() {
    drawGrid(gctx, growBoard, { highlight: -1, showArrows: true });
    const [w] = sizeCanvas(growBoard);
    const pad = 14; const cell = (w - pad * 2) / grid.cols;
    for (let s = 0; s < grid.n; s++) {
      const [r, c] = grid.cell(s);
      if (grid.isGoal(r, c) || grid.isTrap(r, c) || grid.isWall(r, c)) continue;
      if (q[s * 4 + bestA(s)] > 0.02) {
        gctx.strokeStyle = 'rgba(255,131,104,.35)'; gctx.lineWidth = 1;
        gctx.strokeRect(pad + c * cell + 3, pad + r * cell + 3, cell - 6, cell - 6);
      }
    }
  }

  function refreshStats() {
    $('gEp').textContent = String(episodes);
    const recent = history.slice(-20);
    const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    $('gAvg').textContent = recent.length ? avg.toFixed(2) : '–';
    const path = greedyPath();
    const [lr, lc] = grid.cell(path[path.length - 1]);
    const win = grid.isGoal(lr, lc);
    $('gWin').textContent = win ? '是' : '还没';
    $('gWin').className = 'v' + (win ? ' ok' : '');
    const live = $('gLive');
    if (live) live.textContent = episodes === 0 ? '准备就绪 — 点「跑 100 回合」看它学'
      : !win ? '它还在试错：' + episodes + ' 回合了，还没走到终点'
        : '它找到了通往终点的路（已跑 ' + episodes + ' 回合）';
    if (win) { unlockRun(); if ($('gQCard') && $('gQCard').hidden) { $('gQCard').hidden = false; renderQTable(true); } }
  }

  function unlockRun() {
    if (trained) return;
    trained = true;
    const btn = $('gTabRun');
    if (btn) { btn.disabled = false; btn.removeAttribute('title'); }
    const tb = $('gTabTable');
    if (tb) { tb.disabled = false; tb.removeAttribute('title'); }
    const hint = $('gTabHint');
    if (hint) hint.textContent = '表已经学到路了 —— 「② 回放」让它照表走一遍看结果，「③ 学到的表」把每个格子的四个数摊开看。';
  }

  function run(n) {
    const btn = $('gRun');
    if (btn.disabled) return;
    btn.disabled = true; const txt = btn.textContent; btn.textContent = '跑着…';
    setTimeout(() => {
      for (let i = 0; i < n; i++) learnOneEpisode();
      drawGrowBoard(); drawChart(); refreshStats();
      btn.disabled = false; btn.textContent = txt;
    }, 30);
  }
  function resetBulk() {
    q.fill(0); episodes = 0; history = [];
    trained = false;
    // 清空重来：回看状态和步表也一起作废
    S.viewNo = null; S.stepLog = []; liveQ = null;
    renderSteps();
    const b = $('gTabRun'); if (b) { b.disabled = true; b.title = '先展开「快速训练」跑几回合，再回来回放'; }
    const tb = $('gTabTable'); if (tb) { tb.disabled = true; tb.title = '先展开「快速训练」跑几回合，再回来看看学到的表'; }
    const qc = $('gQCard'); if (qc) qc.hidden = true;
    const hint = $('gTabHint'); if (hint) hint.textContent = '「回放」和「学到的表」还是灰的 —— 先到下面展开「快速训练」跑几个回合，等表学到路，它们才会亮。';
    drawGrowBoard(); drawChart(); refreshStats();
    if (S.mode === 'run') setMode('train');
  }

  // wire
  $('gNext').addEventListener('click', () => {
    if (S.viewNo != null) backToLive();
    if (S.done) { newRun(); renderStepper(); return; }
    if (stepOnce()) { renderStepper(); playBeats(); }
  });
  const goBulk = document.getElementById('gGoBulk');
  if (goBulk) goBulk.addEventListener('click', () => {
    const d = document.getElementById('gMore');
    if (d) { d.open = true; d.scrollIntoView({ block: 'start' }); }
  });
  $('gAuto').addEventListener('click', autoRun);
  $('gNew').addEventListener('click', () => { if (S.autoTimer) { clearTimeout(S.autoTimer); S.autoTimer = null; $('gAuto').textContent = '自动走'; } backToLive(); newRun(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' && !e.target.closest('input,textarea')) { if (stepOnce()) { renderStepper(); playBeats(); } }
  });
  $('gTabTrain').addEventListener('click', () => setMode('train'));
  $('gTabRun').addEventListener('click', () => setMode('run'));
  $('gTabTable').addEventListener('click', () => {
    if (!trained) return;
    setMode('train');
    const qc = $('gQCard');
    if (qc) qc.hidden = false;
    renderQTable(true);
    if (qc) qc.scrollIntoView({ block: 'nearest' });
  });
  $('gRun').addEventListener('click', () => run(100));
  $('gReset').addEventListener('click', resetBulk);
  $('gAlpha').addEventListener('input', (e) => { $('gAlphaO').textContent = (+e.target.value).toFixed(2); });
  $('gGam').addEventListener('input', (e) => { $('gGamO').textContent = (+e.target.value).toFixed(2); });
  $('gEps').addEventListener('input', (e) => { $('gEpsO').textContent = (+e.target.value).toFixed(2); });
  window.addEventListener('resize', () => { renderStepper(); drawGrowBoard(); drawChart(); });

  // 回放必须先有一张学好的表：加载时锁住，训练出能到终点的表后解锁
  (function lockRun() {
    const b = $('gTabRun');
    if (b) { b.disabled = true; b.title = '先展开「快速训练」跑几回合，再回来回放'; }
    const tb = $('gTabTable');
    if (tb) { tb.disabled = true; tb.title = '先展开「快速训练」跑几回合，再回来看看学到的表'; }
  })();
  newRun(); renderWalkLog(); drawGrowBoard(); drawChart(); refreshStats();
  const more = $('gMore');
  if (more) more.addEventListener('toggle', () => { if (more.open) { drawGrowBoard(); drawChart(); } });

  return {};
})();


/* ================================================================ 02 bandit ==
   Three slot machines, no next-step button — the reader asked for the same
   beat-by-beat feel as experiment 01. So every pull is now a 4-beat micro
   performance (and only the FIRST pull is slow; after that it accelerates):
     ① 算分  三个臂的当前分（ε-greedy = 平均分，UCB = 平均分 + c√(ln t / n)）
     ② 选臂  掷骰子（ε 探索 → 随机；否则取最高分）→ 选中臂「亮起」
     ③ 拉动  臂的把手被拉下去 → 奖励从机器里飘出来
     ④ 更新  该臂的「平均分」数字滚动到新值，计数 +1，排名可能换位
   A 「一步一步看」 toggle puts a single-step button in front of the reader so
   they can walk through it like experiment 01. A 步表 records the pulls.
   ========================================================================= */
const B = (() => {
  const board = $('banditBoard');
  const ctx = board.getContext('2d');
  const chart = $('bChart');
  const cctx = chart.getContext('2d');

  let mab = makeMab(3, 11);
  let algo = 'eps';
  let n = new Float64Array(mab.k);
  let sum = new Float64Array(mab.k);
  let total = 0, totalReward = 0;
  let history = [];                 // per-step chosen arm
  let stepLog = [];                 // {no, arm, reward, meanBefore, meanAfter, explore, scores}
  let busy = false;
  let stepMode = false;             // 「一步一步看」：显示 bStep 按钮
  let viewNo = null;                // 回看第几次拉
  let lastPick = null;              // {arm, t: 0..1} 正在被拉的臂（画把手）
  let fly = null;                   // {arm, reward, t}
  let rippleT = -1;                 // 选中臂的圈
  let rippleArm = -1;

  const ARM_COLOR = ['#ff5a3c', '#5aa2ff', '#b78bff'];
  const ARM_NAME = ['A', 'B', 'C'];

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  // 每个候选臂的「当前分」
  function armScores() {
    const c = +$('bC').value;
    const out = [];
    for (let a = 0; a < mab.k; a++) {
      const mean = n[a] ? sum[a] / n[a] : 0;
      if (algo === 'ucb' && n[a] > 0) out.push(mean + c * Math.sqrt(Math.log(total + 1) / n[a]));
      else out.push(mean);
    }
    return out;
  }

  function pickArm() {
    const eps = +$('bEps').value;
    const c = +$('bC').value;
    // 没拉过的臂先拉（β：先各试一次，不然方差无穷大）
    for (let a = 0; a < mab.k; a++) if (n[a] === 0) return { arm: a, explore: true, forced: true };
    if (algo === 'eps') {
      if (Math.random() < eps) return { arm: Math.floor(Math.random() * mab.k), explore: true, forced: false };
      let best = 0, bv = -Infinity;
      for (let a = 0; a < mab.k; a++) { const v = sum[a] / n[a]; if (v > bv) { bv = v; best = a; } }
      return { arm: best, explore: false, forced: false };
    }
    let best = 0, bv = -Infinity;
    for (let a = 0; a < mab.k; a++) {
      const v = sum[a] / n[a] + c * Math.sqrt(Math.log(total + 1) / n[a]);
      if (v > bv) { bv = v; best = a; }
    }
    return { arm: best, explore: false, forced: false };
  }

  /* ---------- board ---------- */
  function layout() {
    const [w, h] = sizeCanvas(board);
    const k = mab.k;
    const pad = 22, gap = 16;
    const bw = (w - pad * 2 - gap * (k - 1)) / k;
    const baseY = h - 34;
    return { w, h, k, pad, gap, bw, baseY };
  }

  function drawBoard() {
    const { w, h, k, pad, gap, bw, baseY } = layout();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const H = baseY - 54;
    const maxR = 1.1;
    const sc = armScores();

    for (let a = 0; a < k; a++) {
      const x = pad + a * (bw + gap);
      // ground
      ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x + bw, baseY); ctx.stroke();

      // 真实均值（灰色幽灵条）
      const ty = baseY - (mab.means[a] / maxR) * H;
      ctx.fillStyle = 'rgba(100,109,125,.28)';
      ctx.fillRect(x + bw * 0.10, ty, bw * 0.80, baseY - ty);

      // 学到的均值（彩色条）
      const learned = n[a] ? sum[a] / n[a] : 0;
      const ly = baseY - (Math.max(0, Math.min(maxR, learned)) / maxR) * H;
      const col = ARM_COLOR[a % 3];
      ctx.fillStyle = col + 'd9';
      const isPick = 1;
      ctx.fillRect(x + bw * 0.28, ly, bw * 0.44, baseY - ly);

      // 把手（当这一臂被拉时，把手往下压）
      const pull = (lastPick && lastPick.arm === a) ? lastPick.t : 0;
      const hx = x + bw / 2, hy = 18 + pull * 10;
      ctx.strokeStyle = 'rgba(238,241,246,.5)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(hx, 8); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.fillStyle = pull > 0 ? COL.acc : 'rgba(238,241,246,.75)';
      ctx.beginPath(); ctx.arc(hx, hy + 4, 5, 0, Math.PI * 2); ctx.fill();

      // 臂名
      ctx.fillStyle = COL.text2; ctx.font = FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('臂 ' + ARM_NAME[a], x + bw / 2, baseY + 16);
      ctx.fillStyle = COL.text3; ctx.font = FONT;
      ctx.fillText(n[a] + ' 次', x + bw / 2, baseY + 32);

      // 均值数字
      if (n[a]) {
        ctx.fillStyle = COL.text; ctx.font = '600 12px ui-monospace,Menlo,monospace';
        ctx.fillText(learned.toFixed(2), x + bw / 2, ly - 8);
      } else {
        ctx.fillStyle = COL.text3; ctx.font = FONT;
        ctx.fillText('未试', x + bw / 2, baseY - 8);
      }
    }

    // 候选分（每臂上方的小分数 + 被选中的高亮圈）
    const best = sc.indexOf(Math.max.apply(null, sc));
    for (let a = 0; a < k; a++) {
      const x = pad + a * (bw + gap);
      const cx = x + bw / 2;
      ctx.font = '600 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const isBest = a === best && (n[a] > 0 || algo === 'ucb');
      ctx.fillStyle = isBest ? COL.acc2 : COL.text3;
      ctx.fillText('分 ' + sc[a].toFixed(2), cx, 28);
    }
    // 选中臂的圈 + 涟漪
    if (rippleArm >= 0) {
      const x = pad + rippleArm * (bw + gap);
      ripple(ctx, x + bw / 2, baseY - H * 0.45, 20, 62, COL.acc, rippleT, 0.9);
    }
    // 奖励飘字
    if (fly) {
      const x = pad + fly.arm * (bw + gap);
      floatText(ctx, x + bw / 2, baseY - 40, (fly.reward >= 0 ? '+' : '') + fly.reward.toFixed(2), fly.reward >= 0 ? COL.ok : COL.acc, fly.t, { rise: 30, font: '700 15px ui-monospace,Menlo,monospace' });
    }

    ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('条形 = 当前平均分 · 灰底 = 真实均值（算法看不见）', pad, 12);
  }

  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (!history.length) {
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center';
      cctx.fillText('拉几次后，这里画出三臂的选择分布', w / 2, h / 2);
      return;
    }
    const pad = 18;
    const nH = history.length;
    const bw = Math.max(1, (w - pad * 2) / nH);
    const run = new Float64Array(mab.k);
    for (let i = 0; i < nH; i++) {
      run[history[i]]++;
      const tot = i + 1;
      let acc = 0;
      for (let a = 0; a < mab.k; a++) {
        const col = a === mab.best() ? 'rgba(53,208,127,.55)' : a === 0 ? 'rgba(255,90,60,.55)' : 'rgba(90,162,255,.55)';
        const seg = (h - pad * 2) * (run[a] / tot);
        cctx.fillStyle = col;
        cctx.fillRect(pad + i * bw, h - pad - acc - seg, bw, seg);
        acc += seg;
      }
    }
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left';
    cctx.fillText('三臂占比（绿=最优臂）', pad, 14);
    cctx.textAlign = 'right';
    cctx.fillText(String(nH), w - pad, 14);
  }

  function refreshStats() {
    $('bN').textContent = String(total);
    $('bRew').textContent = totalReward.toFixed(1);
    $('bBest').textContent = total >= 100 ? ('臂 ' + (mab.best() + 1)) : '拉完揭晓';
  }

  function renderSteps() {
    const box = $('bSteps');
    if (!box) return;
    if (!stepLog.length) { box.innerHTML = ''; return; }
    box.innerHTML = stepLog.slice(-40).map((st) => {
      const on = viewNo === st.no ? ' on' : '';
      const col = st.reward >= 0 ? COL.ok : COL.acc;
      return `<button type="button" class="st${on}" data-step="${st.no}" title="第 ${st.no} 次，臂${ARM_NAME[st.arm]} ${st.reward >= 0 ? '+' : ''}${st.reward.toFixed(2)}">` +
        `<b>${st.no}</b> <span style="color:${col}">${ARM_NAME[st.arm]}</span></button>`;
    }).join('');
    box.querySelectorAll('button[data-step]').forEach((el) => {
      el.addEventListener('click', (e) => { e.preventDefault(); reviewPull(+el.dataset.step); });
    });
  }

  /* ---------- one pull with 4 beats ---------- */
  let playing = null;   // 正在播的 Promise（防重入）
  async function doPull(slow) {
    if (playing) { await playing; return; }
    playing = doPullInner(slow);
    try { await playing; } finally { playing = null; }
  }
  async function doPullInner(slow) {
    if (viewNo != null) backToLive();
    const sel = pickArm();
    const arm = sel.arm;
    const meanBefore = n[arm] ? sum[arm] / n[arm] : 0;
    const sc0 = armScores();
    const reward = mab.pull(arm);
    const beatMs = slow ? 300 : 60;
    // ② 选臂：涟漪
    rippleArm = arm; rippleT = 0;
    await raf(beatMs * 1.4, (t) => { rippleT = t; drawBoard(); });
    // ③ 拉动：把手压下
    lastPick = { arm, t: 0 };
    await raf(beatMs, (t) => { lastPick = { arm, t: easeOut(t) }; drawBoard(); });
    // 奖励飘出 + 更新
    fly = { arm, reward, t: 0 };
    n[arm]++; sum[arm] += reward; total++; totalReward += reward;
    history.push(arm);
    stepLog.push({ no: total, arm, reward, meanBefore, meanAfter: sum[arm] / n[arm], explore: sel.explore, forced: sel.forced, scores: sc0 });
    await raf(beatMs * 1.2, (t) => { fly.t = t; lastPick = { arm, t: 1 - easeOut(t) }; drawBoard(); });
    fly = null; lastPick = null; rippleArm = -1;
    refreshStats(); drawChart(); renderSteps();
    drawBoard();
  }

  async function runMany(nTimes) {
    if (busy) return;
    // 快跑：不逐帧，直接算完
    for (let t = 0; t < nTimes; t++) {
      if (viewNo != null) backToLive();
      const sel = pickArm();
      const arm = sel.arm;
      const meanBefore = n[arm] ? sum[arm] / n[arm] : 0;
      const sc0 = armScores();
      const reward = mab.pull(arm);
      n[arm]++; sum[arm] += reward; total++; totalReward += reward;
      history.push(arm);
      stepLog.push({ no: total, arm, reward, meanBefore, meanAfter: sum[arm] / n[arm], explore: sel.explore, forced: sel.forced, scores: sc0 });
    }
    drawBoard(); drawChart(); refreshStats(); renderSteps();
  }

  function reviewPull(no) {
    const st = stepLog.find((x) => x.no === no);
    if (!st) return;
    viewNo = no;
    // 回看：只把那一拍的「结果」重播一遍（选中圈 + 奖励飘字），不动当前表
    rippleArm = st.arm; rippleT = 0;
    fly = { arm: st.arm, reward: st.reward, t: 0 };
    const tick = () => {
      rippleT = Math.min(1, rippleT + 0.03);
      if (fly) fly.t = Math.min(1, fly.t + 0.02);
      drawBoard();
      if (rippleT < 1 || (fly && fly.t < 1)) requestAnimationFrame(tick);
      else { fly = null; rippleArm = -1; }
    };
    requestAnimationFrame(tick);
    renderSteps();
  }
  function backToLive() { viewNo = null; }

  function reset() {
    if (busy) return;
    mab = makeMab(3, 11 + Math.floor(Math.random() * 1000));
    n = new Float64Array(mab.k); sum = new Float64Array(mab.k);
    total = 0; totalReward = 0; history = []; stepLog = []; viewNo = null;
    rippleArm = -1; rippleT = -1; fly = null; lastPick = null;
    drawBoard(); drawChart(); refreshStats(); renderSteps();
  }

  $('bRun').addEventListener('click', () => runMany(100));
  $('bReset').addEventListener('click', reset);
  $('bEps').addEventListener('input', (e) => { $('bEpsO').textContent = (+e.target.value).toFixed(2); });
  $('bC').addEventListener('input', (e) => { $('bCO').textContent = (+e.target.value).toFixed(1); });
  const oneBtn = $('bOne');
  if (oneBtn) oneBtn.addEventListener('click', () => doPull(true));
  document.querySelectorAll('#bAlgo button').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#bAlgo button').forEach((b) => b.classList.remove('on'));
      btn.classList.add('on');
      algo = btn.dataset.algo;
      drawBoard();
    });
  });
  window.addEventListener('resize', () => { drawBoard(); drawChart(); });

  drawBoard(); drawChart(); refreshStats(); renderSteps();
  return {};
})();


/* ================================================================= 03 pricing ==
   实验 03 以前只给「跑完的结果」——30 天的柱子一次性出现。读者说粗糙。
   现在：
     · 一次「演示一天」：把这一天它做的选择逐拍演出来（看状态 → 查 Q → 选动作 → 拿奖励 → 更新）
     · 画布上能看到「当前库存 / 当天是第几天 / 这条 Q 值改前改后」
     · 主面板仍在，但「跑 200 轮」后会自动慢慢播最后一轮（逐天描出来，像实验 01）
     · 最后给一排「学到的价目表」：每个库存档它会定几元
   ========================================================================= */
const P = (() => {
  const board = $('priceBoard'); const ctx = board.getContext('2d');
  const chart = $('pChart'); const cctx = chart.getContext('2d');
  const env = makePricing();
  const q = new Float64Array(env.nStates * env.nActions);
  const rnd = rng(5);
  let rounds = 0, sum = 0, total = 0;
  let lastPath = [];        // {price, profit, sold} per day
  let histRounds = [];      // total profit per round
  let dayPrice = null;
  let rewardMode = 'full';
  let realProfit = null;
  let revealAt = 0;         // timestamp: when the current board started drawing
  let dayAnim = null;       // {day, t, data} 正在逐天揭开的演示
  let busy = false;
  let playRaf = 0;
  let lastQEdit = null;     // {state, action, old, next} 最近一次 Q 更新，画在画布上

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }
  const qvals = (s) => Array.from(q.subarray(s * env.nActions, s * env.nActions + env.nActions));
  const greedy = (s) => { let b = 0, best = -Infinity; const v = qvals(s); for (let k = 0; k < v.length; k++) if (v[k] > best) { best = v[k]; b = k; } return b; };

  function learnEpisode(eps) {
    let s = env.reset(); let done = false, steps = 0; let path = []; let epRet = 0;
    const e = Math.max(env.cfg.epsMin, eps * Math.pow(env.cfg.epsDecay, rounds));
    const short = rewardMode === 'short';
    while (!done && steps < 200) {
      const a = rnd() < e ? Math.floor(rnd() * env.nActions) : greedy(s);
      const st = env.step(s, a);
      const feed = short ? st.revenue : st.reward;
      const nextMax = Math.max.apply(null, qvals(st.s2));
      q[s * env.nActions + a] += env.cfg.alpha * (feed + env.cfg.discount * nextMax - q[s * env.nActions + a]);
      path.push({ price: Math.floor(a / 2), profit: st.reward, sold: st.sold, reorder: st.reorder === 1 || st.reorder === true });
      epRet += feed;
      s = st.s2; done = st.done; steps++;
    }
    return { path, epRet };
  }

  function greedyEpisode() {
    let s = env.reset(); let done = false, steps = 0; const acts = [];
    while (!done && steps < 400) {
      const a = greedy(s); acts.push(a);
      const st = env.step(s, a);
      s = st.s2; done = st.done; steps++;
    }
    const rp = env.replay(acts.slice(0, env.cfg.days));
    return rp.path;
  }

  function drawBoard(path) {
    if (!path || !path.length) revealAt = performance.now();
    else if (!revealAt) revealAt = performance.now();
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    if (!path || !path.length) {
      ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'center';
      ctx.fillText('跑一轮，这里画出它 30 天的定价', w / 2, h / 2);
      return;
    }
    const pad = 26; const n = path.length;
    const maxP = env.cfg.maxPrice;
    const maxProfit = Math.max(1, Math.max.apply(null, path.map((d) => d.profit)));
    const minProfit = Math.min(0, Math.min.apply(null, path.map((d) => d.profit)));
    const bw = Math.max(2, (w - pad * 2) / n - 2);
    const x = (i) => pad + i * ((w - pad * 2) / n);
    const baseY = h - 34;
    const H = baseY - 30;

    // 逐天演示时，只画到「今天」
    const shown = dayAnim ? Math.min(n, dayAnim.day + 1) : n;
    const partial = dayAnim ? dayAnim.t : 1;

    // 柱 = 定价
    for (let i = 0; i < shown; i++) {
      const p = path[i].price;
      const grow = (i === shown - 1 && dayAnim) ? easeOut(partial) : 1;
      const bh = (p / maxP) * H * grow;
      ctx.fillStyle = 'rgba(255,90,60,.55)';
      ctx.fillRect(x(i) + 1, baseY - bh, bw, bh);
      if (path[i].reorder && grow > 0.6) {
        ctx.fillStyle = COL.ok;
        ctx.fillRect(x(i) + 1, baseY - bh - 6, bw, 2);
      }
    }
    // 利润线
    const py = (v) => baseY - ((v - minProfit) / (maxProfit - minProfit)) * H;
    const reveal = dayAnim ? 1 : Math.min(1, (performance.now() - revealAt) / 800);
    ctx.strokeStyle = COL.ok; ctx.lineWidth = 2; ctx.beginPath();
    const upto = dayAnim ? shown : Math.max(1, Math.round(reveal * n));
    for (let i = 0; i < upto; i++) ctx[i ? 'lineTo' : 'moveTo'](x(i) + bw / 2, py(path[i].profit));
    ctx.stroke();

    // 当前演示的一天：画一个游标 + 明天的读数
    if (dayAnim) {
      const i = shown - 1;
      const cx = x(i) + bw / 2;
      ctx.strokeStyle = 'rgba(238,241,246,.35)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(cx, 26); ctx.lineTo(cx, baseY); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = COL.text; ctx.font = '600 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      ctx.fillText(`第 ${i + 1} 天 · 定价 ${path[i].price} 元`, Math.min(w - 70, Math.max(70, cx)), 22);
      // 今天的利润飘字
      floatText(ctx, cx, py(path[i].profit) - 8, (path[i].profit >= 0 ? '+' : '') + path[i].profit.toFixed(0), path[i].profit >= 0 ? COL.ok : COL.acc, partial, { rise: 18, font: '700 13px ui-monospace,Menlo,monospace' });
    }

    ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'left';
    ctx.fillText('柱 = 定价 · 绿标 = 补货日 · 线 = 当日利润', pad, 14);
    ctx.textAlign = 'right';
    ctx.fillText('每天从 ' + env.nActions + ' 个候选里挑：' + env.nPrices + ' 种价 × 补货/不补', w - pad, 14);

    // 最近一次 Q 更新
    if (lastQEdit) {
      const t = (performance.now() - lastQEdit.at) / 900;
      if (t < 1.4) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, t * 4) * Math.max(0, 1 - Math.max(0, t - 1) / 0.4);
        const txt = `Q(状态${lastQEdit.state}, 动作${lastQEdit.action})  ${lastQEdit.old.toFixed(1)} → ${lastQEdit.next.toFixed(1)}`;
        ctx.font = '10px ui-monospace,Menlo,monospace';
        const tw = ctx.measureText(txt).width + 12;
        ctx.fillStyle = 'rgba(10,11,14,.85)'; ctx.strokeStyle = COL.warn;
        ctx.beginPath(); ctx.roundRect(pad, baseY - 28, tw, 18, 5); ctx.fill(); ctx.stroke();
        ctx.fillStyle = COL.warn; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(txt, pad + 6, baseY - 19);
        ctx.restore();
      }
    }
  }

  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (!histRounds.length) {
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center';
      cctx.fillText('每轮总利润 — 跑几轮后画出', w / 2, h / 2);
      return;
    }
    const pad = 20; const n = histRounds.length;
    const sorted = histRounds.slice().sort((a, b) => a - b);
    const p10 = sorted[Math.floor(n * 0.1)] || 0;
    const max = Math.max.apply(null, histRounds);
    const min = Math.min(p10, 0);
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const y = (v) => h - pad - (Math.max(min, Math.min(max, v)) - min) / ((max - min) || 1) * (h - pad * 2);
    cctx.strokeStyle = COL.line; cctx.lineWidth = 1;
    cctx.beginPath(); cctx.moveTo(pad, y(0)); cctx.lineTo(w - pad, y(0)); cctx.stroke();
    cctx.strokeStyle = 'rgba(255,131,104,.55)'; cctx.lineWidth = 1; cctx.beginPath();
    for (let i = 0; i < n; i++) cctx[i ? 'lineTo' : 'moveTo'](x(i), y(histRounds[i]));
    cctx.stroke();
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 2; cctx.beginPath();
    let run = 0;
    for (let i = 0; i < n; i++) { run += histRounds[i]; cctx[i ? 'lineTo' : 'moveTo'](x(i), y(run / (i + 1))); }
    cctx.stroke();
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left';
    cctx.fillText('每轮 30 天总利润 · 亮线 = 平均', pad, 14);
    cctx.textAlign = 'right'; cctx.fillText('第 ' + n + ' 轮', w - pad, 14);
  }

  function refresh() {
    $('pSum').textContent = sum.toFixed(0);
    $('pLast').textContent = rounds ? (histRounds.length ? histRounds[histRounds.length - 1].toFixed(0) : '—') : '—';
    $('pDay').textContent = dayPrice == null ? '—' : String(dayPrice);
    const rp = $('pReal');
    if (rp) rp.textContent = realProfit == null ? '—' : realProfit.toFixed(0);
    const live = $('pLive');
    if (live) {
      const mode = rewardMode === 'short' ? '【写漏成本】' : '';
      live.textContent = rounds === 0
        ? '预览：它刚学 200 轮 — 再点按钮接着学'
        : mode + '已跑 ' + rounds + ' 轮 · 平均每轮得分 ' + (sum / rounds).toFixed(1);
    }
  }

  // 逐天演示：把最后一轮 30 天一天天播出来
  async function playPath(path, msPerDay) {
    if (playRaf) cancelAnimationFrame(playRaf);
    const D = msPerDay == null ? 55 : msPerDay;
    for (let i = 0; i < path.length; i++) {
      dayAnim = { day: i, t: 0 };
      await raf(D, (t) => { dayAnim = { day: i, t: t }; drawBoard(path); });
    }
    dayAnim = null;
    drawBoard(path);
  }

  async function run(n) {
    const btn = $('pRun');
    if (btn.disabled) return;
    btn.disabled = true; const t = btn.textContent; btn.textContent = '跑着…';
    await wait(30);
    const eps = +$('pEps').value; const alpha = +$('pAlpha').value;
    env.cfg.alpha = alpha;
    for (let i = 0; i < n; i++) {
      const { epRet } = learnEpisode(eps);
      rounds++; sum += epRet; total += epRet;
      histRounds.push(epRet);
      if (histRounds.length > 200) histRounds.shift();
    }
    lastPath = greedyEpisode();
    if (lastPath.length) dayPrice = lastPath[lastPath.length - 1].price;
    realProfit = env.replay(lastPath.map((d) => d.price * 2 + (d.reorder ? 1 : 0))).ret;
    revealAt = performance.now();
    drawChart(); refresh();
    // 逐天揭 Last 轮（这就是「它学完以后怎么过日子」）
    drawBoard(lastPath);
    playPath(lastPath, 42);
    btn.disabled = false; btn.textContent = t;
  }
  function reset() {
    q.fill(0); rounds = 0; sum = 0; total = 0; lastPath = []; histRounds = []; dayPrice = null; realProfit = null; dayAnim = null;
    drawBoard(lastPath); drawChart(); refresh();
  }
  function setReward(mode) {
    rewardMode = mode;
    document.querySelectorAll('#pReward button').forEach((b) => b.classList.toggle('on', b.dataset.r === mode));
    reset();
  }
  document.querySelectorAll('#pReward button').forEach((b) => {
    b.addEventListener('click', () => setReward(b.dataset.r));
  });

  // 首次进入：先算 200 轮把结果画出来
  (function warmUp() {
    const eps = +$('pEps').value; const alpha = +$('pAlpha').value;
    env.cfg.alpha = alpha;
    const savedRounds = rounds, savedSum = sum;
    for (let i = 0; i < 200; i++) { const { epRet } = learnEpisode(eps); histRounds.push(epRet); if (histRounds.length > 200) histRounds.shift(); }
    lastPath = greedyEpisode();
    if (lastPath.length) dayPrice = lastPath[lastPath.length - 1].price;
    rounds = savedRounds; sum = savedSum;
    drawBoard(lastPath); drawChart(); refresh();
  })();
  $('pRun').addEventListener('click', () => run(200));
  $('pReset').addEventListener('click', reset);
  $('pEps').addEventListener('input', (e) => { $('pEpsO').textContent = (+e.target.value).toFixed(2); });
  $('pAlpha').addEventListener('input', (e) => { $('pAlphaO').textContent = (+e.target.value).toFixed(2); });
  window.addEventListener('resize', () => { drawBoard(lastPath); drawChart(); });
  drawBoard(lastPath); drawChart(); refresh();
  return {};
})();


/* ================================================================= 04 cooling ==
   以前只给一条结果曲线。现在：
     · 「走一步」：把一回合里的每一步慢慢演（看室温 → 查三动作 → 选 → 室温动 → 更新）
     · 画布上实时显示：当前温度、当前动作、Q 值三个数、离目标多远
     · 「跑 300 回合」后，用 30 步慢放它学完以后的一个回合
   ========================================================================= */
const C = (() => {
  const board = $('coolBoard'); const ctx = board.getContext('2d');
  const chart = $('cChart'); const cctx = chart.getContext('2d');
  const env = makeCooling();
  const q = new Float64Array(env.nStates * env.nActions);
  const rnd = rng(9);
  let traj = [];            // {temp, action}
  let histSteps = [];       // steps per episode
  let lastTemp = null, lastDev = null;

  // ---- 单步演示状态 ----
  let live = null;          // 当前正在演的回合：{s, temp, step, done, ret, eq}
  let busy = false;
  let anim = null;          // {t, kind}

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }
  const qvals = (s) => Array.from(q.subarray(s * env.nActions, s * env.nActions + env.nActions));
  const greedy = (s) => { let b = 0, best = -Infinity; const v = qvals(s); for (let k = 0; k < v.length; k++) if (v[k] > best) { best = v[k]; b = k; } return b; };
  const ACT_NAME = ['制冷', '不动', '制热'];

  function learnEpisode(eps) {
    let s = env.reset(); let done = false, steps = 0;
    while (!done && steps < 300) {
      const a = rnd() < eps ? Math.floor(rnd() * env.nActions) : greedy(s);
      const st = env.step(s, a);
      const nextMax = Math.max.apply(null, qvals(st.s2));
      q[s * env.nActions + a] += env.cfg.alpha * (st.reward + env.cfg.discount * nextMax - q[s * env.nActions + a]);
      s = st.s2; done = st.done; steps++;
    }
    return steps;
  }

  function greedyEpisode() {
    let s = env.reset(); let done = false, steps = 0; let path = [];
    while (!done && steps < 300) {
      const a = greedy(s); const st = env.step(s, a);
      path.push({ temp: st.temp, action: a });
      s = st.s2; done = st.done; steps++;
    }
    return path;
  }

  function warmUp() {
    const eps = +$('cEps').value;
    for (let i = 0; i < 300; i++) histSteps.push(learnEpisode(eps));
    traj = greedyEpisode();
    if (traj.length) { lastTemp = traj[traj.length - 1].temp; lastDev = lastTemp - env.cfg.target; }
    drawBoard(traj); drawChart(); refresh();
  }

  function drawBoard(path) {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    if (!path || !path.length) {
      ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'center';
      ctx.fillText('跑一个回合，这里画出室温曲线', w / 2, h / 2);
      return;
    }
    const pad = 26; const n = path.length;
    const tmin = 15, tmax = 40;
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const y = (t) => h - 26 - ((t - tmin) / (tmax - tmin)) * (h - 26 - 26);
    // target line
    ctx.strokeStyle = COL.line2; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, y(env.cfg.target)); ctx.lineTo(w - pad, y(env.cfg.target)); ctx.stroke();
    ctx.setLineDash([]);
    // temperature curve (clip to progress when animating)
    const upto = live ? Math.min(n, live.drawN || n) : n;
    ctx.strokeStyle = COL.acc2; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i < upto; i++) ctx[i ? 'lineTo' : 'moveTo'](x(i), y(path[i].temp));
    ctx.stroke();
    // action dots
    for (let i = 0; i < upto; i++) {
      const a = path[i].action;
      ctx.fillStyle = a === 0 ? COL.blue : a === 2 ? COL.acc : COL.text3;
      ctx.beginPath(); ctx.arc(x(i), y(path[i].temp), 3, 0, Math.PI * 2); ctx.fill();
    }
    // 实时单步：当前点
    if (live) {
      const i = Math.min(upto - 1, Math.max(0, upto - 1));
      const cx = x(i), cy = y(path[i].temp);
      ripple(ctx, cx, cy, 6, 18, COL.acc, anim ? anim.t : 0, 1);
      ctx.fillStyle = COL.acc; ctx.beginPath(); ctx.arc(cx, cy, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = '600 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      ctx.fillText(`${path[i].temp.toFixed(1)}°`, cx, cy - 12);
    }
    ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'left';
    ctx.fillText('—— 室温（蓝点=制冷 灰=不动 红=制热）', pad, 14);
    ctx.fillText('目标 22°', w - pad - 54, y(env.cfg.target) - 6);
    ctx.textAlign = 'right'; ctx.fillStyle = COL.text3;
    ctx.fillText('每步算 3 个动作：制冷 / 不动 / 制热 → 挑最好的那个', w - pad, 14);
  }

  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (!histSteps.length) {
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center';
      cctx.fillText('每回合耗步数 — 跑几轮后画出', w / 2, h / 2);
      return;
    }
    const pad = 20; const n = histSteps.length;
    const max = Math.max.apply(null, histSteps);
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const y = (v) => h - pad - (v / Math.max(1, max)) * (h - pad * 2);
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 1.8; cctx.beginPath();
    for (let i = 0; i < n; i++) cctx[i ? 'lineTo' : 'moveTo'](x(i), y(histSteps[i]));
    cctx.stroke();
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left';
    cctx.fillText('每回合耗步数（越少越好）', pad, 14);
    cctx.textAlign = 'right'; cctx.fillText('第 ' + n + ' 回合', w - pad, 14);
  }

  function refresh() {
    $('cTemp').textContent = lastTemp == null ? '—' : lastTemp.toFixed(1) + '°';
    $('cDev').textContent = lastDev == null ? '—' : Math.abs(lastDev).toFixed(1) + '°';
    $('cStep').textContent = String(traj.length);
    const liveTxt = $('cLive');
    if (liveTxt) liveTxt.textContent = lastTemp == null ? '准备就绪 — 点「跑 300 回合」' : '它现在用 ' + traj.length + ' 步把室温从 28° 拉到 ' + lastTemp.toFixed(1) + '°';
  }

  /* ---- 走一步：把一回合的第一步慢慢演出来 ---- */
  async function stepOne() {
    if (busy) return;
    busy = true;
    // 起一个回合
    if (!live || live.done) {
      let s = env.reset();
      live = { s, temp: env.temp, step: 0, done: false, ret: 0, path: [{ temp: env.temp, action: 1 }] };
    }
    const s = live.s;
    const v = qvals(s);
    const a = greedy(s);
    // 拍 1：把三个动作的 Q 值亮出来
    anim = { t: 0, kind: 'look' };
    await raf(360, (t) => { anim = { t, kind: 'look' }; drawBoard(live.path.length ? live.path : traj.slice(0, live.step)); });
    // 拍 2：执行
    const st = env.step(s, a);
    live.path.push({ temp: st.temp, action: a });
    live.s = st.s2; live.ret += st.reward; live.step++;
    anim = { t: 0, kind: 'move' };
    await raf(320, (t) => { anim = { t, kind: 'move' }; drawBoard(live.path); });
    live.done = st.done;
    const lastTempNow = st.temp;
    $('cTemp').textContent = lastTempNow.toFixed(1) + '°';
    $('cDev').textContent = Math.abs(lastTempNow - env.cfg.target).toFixed(1) + '°';
    $('cStep').textContent = String(live.step);
    const what = $('cWhat');
    if (what) {
      what.innerHTML = `<span class="big">第 ${live.step} 步</span>室温 ${lastTempNow.toFixed(1)}°，它看了三个动作的 Q 值（${v.map((x) => x.toFixed(1)).join(' / ')}），选了 <b>${ACT_NAME[a]}</b>，拿到 ${st.reward >= 0 ? '+' : ''}${st.reward.toFixed(2)}。` +
        `<br><span class="mini">这一步的 Q 值还没更新完——回放只是「照表走」，训练才是「边试边改」。点「跑 300 回合」看它学。` +
        (live.done ? '<br><b>这一回合结束。</b>' : '') + '</span>';
    }
    anim = null; busy = false;
  }

  async function playTraj() {
    // 把学完的轨迹逐点画出来
    if (!traj.length) return;
    for (let i = 1; i <= traj.length; i++) {
      live = { drawN: i };
      await raf(26, () => drawBoard(traj));
    }
    live = null;
  }

  async function run(n) {
    const btn = $('cRun');
    if (btn.disabled) return;
    btn.disabled = true; const t = btn.textContent; btn.textContent = '跑着…';
    await wait(30);
    const eps = +$('cEps').value;
    for (let i = 0; i < n; i++) histSteps.push(learnEpisode(eps));
    if (histSteps.length > 300) histSteps = histSteps.slice(-300);
    traj = greedyEpisode();
    if (traj.length) { lastTemp = traj[traj.length - 1].temp; lastDev = lastTemp - env.cfg.target; }
    drawChart(); refresh();
    drawBoard(traj);
    playTraj();
    btn.disabled = false; btn.textContent = t;
  }
  function reset() {
    q.fill(0); traj = []; histSteps = []; lastTemp = null; lastDev = null; live = null; anim = null;
    drawBoard(traj); drawChart(); refresh();
    const what = $('cWhat'); if (what) what.innerHTML = '';
  }

  $('cRun').addEventListener('click', () => run(300));
  $('cReset').addEventListener('click', reset);
  const cOne = $('cOne'); if (cOne) cOne.addEventListener('click', stepOne);
  $('cEps').addEventListener('input', (e) => { $('cEpsO').textContent = (+e.target.value).toFixed(2); });
  window.addEventListener('resize', () => { drawBoard(traj); drawChart(); });
  warmUp();
  return {};
})();


/* ================================================================= 04 fan (ESP32) ==
   以前：跑完 300 回合 → 画两条曲线，中间过程全跳过。
   现在：
     · 「走一步」：逐拍演一回合（读传感器 → 看四档的 Q → 选档 → 体感变化 → 电费扣分）
     · 画布上能看到：当前传感器读数、体感温度、风扇档位、这一步的加分/扣分
     · 跑完以后，逐点把学到的曲线画出来（含风扇档位柱）
   ========================================================================= */
const F = (() => {
  const board = $('fanBoard'); const ctx = board.getContext('2d');
  const chart = $('fChart'); const cctx = chart.getContext('2d');
  let env = makeFan();
  const q = new Float64Array(env.nStates * env.nActions);
  const rnd = rng(11);
  let traj = [];           // {temp, feel, action} of the greedy policy
  let histRet = [];        // episode returns during training
  let dumbRet = null;      // the naive threshold controller's return
  let lastRet = null;
  let realism = 0;
  let cleanRet = null;

  let live = null;         // 单步演示：{s, path:[], step, done, ret, last}
  let busy = false;
  let drawUpto = 0;        // 逐点描线：画到第几个点

  function setRealism(v) {
    realism = Math.max(0, Math.min(1, v));
    env = makeFan({ realism });
    q.fill(0); histRet = []; traj = []; dumbRet = null; lastRet = null; live = null;
    for (let i = 0; i < 300; i++) histRet.push(learnEpisode(+$('fEps').value));
    traj = greedyEpisode();
    dumbRet = dumbEpisode();
    cleanRet = cleanEpisode(traj);
    drawBoard(traj); drawChart(); refresh();
  }

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }
  const qvals = (s) => Array.from(q.subarray(s * env.nActions, s * env.nActions + env.nActions));
  const greedy = (s) => { let b = 0, best = -Infinity; const v = qvals(s); for (let k = 0; k < v.length; k++) if (v[k] > best) { best = v[k]; b = k; } return b; };

  function learnEpisode(eps) {
    let s = env.reset(), done = false, steps = 0, ret = 0;
    while (!done && steps < 120) {
      const a = rnd() < eps ? Math.floor(rnd() * env.nActions) : greedy(s);
      const st = env.step(s, a);
      const nextMax = Math.max.apply(null, qvals(st.s2));
      q[s * env.nActions + a] += env.cfg.alpha * (st.reward + env.cfg.discount * nextMax - q[s * env.nActions + a]);
      ret += st.reward;
      s = st.s2; done = st.done; steps++;
    }
    return ret;
  }

  function greedyEpisode() {
    let s = env.reset(), done = false, steps = 0, path = [], ret = 0;
    while (!done && steps < 120) {
      const a = greedy(s);
      const st = env.step(s, a);
      path.push({ temp: st.temp, feel: st.feel, action: a, reward: st.reward });
      ret += st.reward;
      s = st.s2; done = st.done; steps++;
    }
    lastRet = ret;
    return path;
  }

  function cleanEpisode(policy) {
    const g = makeFan();
    let s = g.reset(), done = false, steps = 0, ret = 0;
    for (const stp of policy) {
      if (done) break;
      const st = g.step(s, stp.action);
      ret += st.reward; s = st.s2; done = st.done; steps++;
    }
    return ret;
  }

  function dumbEpisode() {
    const g = makeFan();
    let s = g.reset(), done = false, steps = 0, ret = 0;
    while (!done && steps < 120) {
      const a = dumbFanController(g.temp);
      const st = g.step(s, a);
      ret += st.reward;
      s = st.s2; done = st.done; steps++;
    }
    return ret;
  }

  const LEVEL_NAME = ['关', '低', '中', '高'];

  function drawBoard(path) {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    if (!path || !path.length) {
      ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'center';
      ctx.fillText('跑一个回合，这里画出室温 / 体感 / 档位', w / 2, h / 2);
      return;
    }
    const pad = 26;
    const n = path.length;
    const shown = live ? Math.max(1, live.drawn || n) : (drawUpto || n);
    const tmin = 18, tmax = 34;
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const y = (t) => h - 30 - ((t - tmin) / (tmax - tmin)) * (h - 30 - 30);
    // comfort band 23–25
    ctx.fillStyle = 'rgba(53,208,127,.08)';
    ctx.fillRect(pad, y(25), w - pad * 2, y(23) - y(25));
    ctx.strokeStyle = COL.line2; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, y(24)); ctx.lineTo(w - pad, y(24)); ctx.stroke();
    ctx.setLineDash([]);
    // room temp (dim line)
    ctx.strokeStyle = 'rgba(238,241,246,.28)'; ctx.lineWidth = 1.2; ctx.beginPath();
    for (let i = 0; i < shown; i++) ctx[i ? 'lineTo' : 'moveTo'](x(i), y(path[i].temp));
    ctx.stroke();
    // feels-like (accent line)
    ctx.strokeStyle = COL.acc2; ctx.lineWidth = 2.2; ctx.beginPath();
    for (let i = 0; i < shown; i++) ctx[i ? 'lineTo' : 'moveTo'](x(i), y(path[i].feel));
    ctx.stroke();
    // fan level bars
    for (let i = 0; i < shown; i++) {
      const lvl = path[i].action;
      const bh = 6 + lvl * 6;
      const bx = x(i) - 5;
      ctx.fillStyle = lvl ? 'rgba(255,90,60,.85)' : 'rgba(100,109,125,.6)';
      ctx.fillRect(bx, h - 8 - bh, 10, bh);
    }
    // 当前点（单步演示时）
    if (live && live.drawn) {
      const i = Math.min(shown - 1, live.drawn - 1);
      const cx = x(i), cy = y(path[i].feel);
      ctx.fillStyle = COL.acc; ctx.beginPath(); ctx.arc(cx, cy, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = '600 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      ctx.fillText(`体感 ${path[i].feel.toFixed(1)}° · 档${LEVEL_NAME[path[i].action]}`, Math.min(w - 80, Math.max(80, cx)), 22);
    }
    ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'left';
    ctx.fillText('——体感  ——室温  绿带=舒适区', pad, 14);
    ctx.textAlign = 'right';
    ctx.fillText('每步都算 4 个档位：0/1/2/3 档 → 挑最好的那个', w - pad, 14);
  }

  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (!histRet.length) {
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center';
      cctx.fillText('每回合得分 — 跑几轮后画出', w / 2, h / 2);
      return;
    }
    const pad = 20; const n = histRet.length;
    const all = dumbRet == null ? histRet : histRet.concat([dumbRet]);
    const max = Math.max(...all), min = Math.min(...all);
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const y = (v) => h - pad - ((v - min) / (max - min || 1)) * (h - pad * 2);
    cctx.strokeStyle = COL.line; cctx.lineWidth = 1;
    cctx.beginPath(); cctx.moveTo(pad, y(0)); cctx.lineTo(w - pad, y(0)); cctx.stroke();
    cctx.strokeStyle = 'rgba(255,90,60,.30)'; cctx.lineWidth = 1; cctx.beginPath();
    for (let i = 0; i < n; i++) cctx[i ? 'lineTo' : 'moveTo'](x(i), y(histRet[i]));
    cctx.stroke();
    const win = Math.max(1, Math.round(n / 20));
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 1.8; cctx.beginPath();
    for (let i = 0; i < n; i++) {
      let sum = 0, lo = Math.max(0, i - win + 1);
      for (let j = lo; j <= i; j++) sum += histRet[j];
      cctx[i ? 'lineTo' : 'moveTo'](x(i), y(sum / (i - lo + 1)));
    }
    cctx.stroke();
    if (dumbRet != null) {
      cctx.strokeStyle = COL.text3; cctx.setLineDash([5, 4]); cctx.lineWidth = 1.4;
      cctx.beginPath(); cctx.moveTo(pad, y(dumbRet)); cctx.lineTo(w - pad, y(dumbRet)); cctx.stroke();
      cctx.setLineDash([]);
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'right';
      cctx.fillText('笨规则 ' + dumbRet.toFixed(1), w - pad, y(dumbRet) - 6);
    }
    cctx.fillStyle = COL.text3; cctx.textAlign = 'left';
    cctx.fillText('每回合得分（越接近 0 越好）', pad, 14);
  }

  function refresh() {
    const last = traj[traj.length - 1];
    $('fTemp').textContent = last ? last.temp.toFixed(1) + '°' : '—';
    $('fFeel').textContent = last ? last.feel.toFixed(1) + '°' : '—';
    $('fLevel').textContent = last ? LEVEL_NAME[last.action] : '—';
    $('fRet').textContent = lastRet == null ? '—' : lastRet.toFixed(1);
    const liveEl = $('fLive');
    if (liveEl) {
      if (lastRet == null) liveEl.textContent = '往下滚到这里时，它自己会先学一遍（也可以直接点「走一步」或「跑 300 回合」）';
      else liveEl.textContent = '学到这一步：' + traj.length + ' 步走完升温过程，得分 ' + lastRet.toFixed(1) + (dumbRet != null ? ' ｜ 笨规则 ' + dumbRet.toFixed(1) : '（可点「看笨规则」对比）') + (cleanRet != null ? ' ｜ 换干净世界 ' + cleanRet.toFixed(1) : '');
    }
  }

  /* ---- 走一步：逐拍演一回合 ---- */
  async function stepOne() {
    if (busy) return;
    busy = true;
    if (!live || live.done) {
      const s0 = env.reset();
      live = { s: s0, path: [], step: 0, done: false, drawn: 0, last: null };
    }
    const s = live.s;
    const v = qvals(s);
    const a = greedy(s);
    const st = env.step(s, a);
    live.path.push({ temp: st.temp, feel: st.feel, action: a, reward: st.reward });
    live.s = st.s2; live.step++; live.done = st.done; live.last = st; live.drawn = live.path.length;

    // 逐点展开：把这一帧的体感数字写进 stat
    $('fTemp').textContent = st.temp.toFixed(1) + '°';
    $('fFeel').textContent = st.feel.toFixed(1) + '°';
    $('fLevel').textContent = LEVEL_NAME[a];
    $('fRet').textContent = st.reward.toFixed(2);

    await raf(260, () => drawBoard(live.path));
    const what = $('fWhat');
    if (what) {
      what.innerHTML = `<b>第 ${live.step} 步</b>：读到室温 ${st.temp.toFixed(1)}°、体感 ${st.feel.toFixed(1)}° → 四档 Q = [${v.map((x) => x.toFixed(1)).join(', ')}] → 选 <b>${LEVEL_NAME[a]}档</b>（扣电费后这一步 ${st.reward >= 0 ? '+' : ''}${st.reward.toFixed(2)}）。` +
        `<br><span class="mini">这一步的 Q 值直接决定下一步选什么——训练时它会边试边改，这里是「已经学完」的查表阶段。</span>` +
        (live.done ? '<br><b>这一回合结束（温度升到设定点或走到头）。</b>' : '');
    }
    busy = false;
  }

  async function playTraj() {
    if (!traj.length) return;
    drawUpto = 0;
    for (let i = 1; i <= traj.length; i++) {
      drawUpto = i;
      await raf(22, () => drawBoard(traj));
    }
    drawUpto = traj.length;
    drawBoard(traj);
  }

  async function run(n) {
    const btn = $('fRun');
    if (btn.disabled) return;
    btn.disabled = true; const t = btn.textContent; btn.textContent = '跑着…';
    await wait(30);
    const eps = +$('fEps').value;
    for (let i = 0; i < n; i++) histRet.push(learnEpisode(eps));
    traj = greedyEpisode();
    dumbRet = null;
    drawChart(); refresh();
    await playTraj();
    btn.disabled = false; btn.textContent = t;
  }
  function reset() {
    q.fill(0); traj = []; histRet = []; dumbRet = null; lastRet = null; cleanRet = null; live = null; drawUpto = 0;
    drawBoard(traj); drawChart(); refresh();
    const w = $('fWhat'); if (w) w.innerHTML = '';
  }
  function showDumb() {
    dumbRet = dumbEpisode();
    drawChart(); refresh();
  }

  $('fRun').addEventListener('click', () => run(300));
  $('fReset').addEventListener('click', reset);
  $('fDumb').addEventListener('click', showDumb);
  const fOne = $('fOne'); if (fOne) fOne.addEventListener('click', stepOne);
  $('fEps').addEventListener('input', (e) => { $('fEpsO').textContent = (+e.target.value).toFixed(2); });
  const realSlider = $('fReal');
  if (realSlider) realSlider.addEventListener('input', (e) => {
    $('fRealO').textContent = (+e.target.value).toFixed(1);
    setRealism(+e.target.value);
  });
  window.addEventListener('resize', () => { drawBoard(traj); drawChart(); });
  drawBoard(traj); drawChart(); refresh();

  let warmed = false;
  const warm = () => {
    if (warmed) return; warmed = true;
    const eps = +$('fEps').value;
    for (let i = 0; i < 300; i++) histRet.push(learnEpisode(eps));
    traj = greedyEpisode();
    drawBoard(traj); drawChart(); refresh();
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting) { warm(); io.disconnect(); }
    }, { rootMargin: '120px' });
    io.observe($('fanlab') || board);
  } else { warm(); }
  return {};
})();


/* ================================================================= 06 GRPO == */

const GR = (() => {
  const board = $('grpoBoard'); const ctx = board.getContext('2d');
  let reveal = -1;            // 逐条揭晓进度（-1 = 全部显示）
  let revealRaf = 0;
  let mode = 'mix';            // 'mix' | 'all1' | 'all0'
  let G = 8;
  let rewards = [];
  let pulse = null;            // {kind, at} — flashed by the formula player
  let anim = 0;

  // formula token → what to light up on the board
  document.addEventListener('rl-fx-token', (e) => {
    const role = String(e.detail || '');
    if (!role.startsWith('grpo-')) return;
    pulse = { kind: role.slice(5), at: performance.now() };
    const tick = () => {
      if (!pulse) return;
      const t = (performance.now() - pulse.at) / 1000;
      draw();
      if (t < 1) requestAnimationFrame(tick);
      else { pulse = null; draw(); }
    };
    cancelAnimationFrame(anim);
    anim = requestAnimationFrame(tick);
  });

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function build() {
    rewards = [];
    for (let i = 0; i < G; i++) {
      if (mode === 'all1') rewards.push(1);
      else if (mode === 'all0') rewards.push(0);
      else rewards.push(i % 2 === 0 ? 1 : 0);
    }
  }

  function advantage() {
    const mean = rewards.reduce((a, b) => a + b, 0) / rewards.length;
    const variance = rewards.reduce((a, b) => a + (b - mean) ** 2, 0) / rewards.length;
    const std = Math.sqrt(variance);
    const adv = rewards.map((r) => (std > 1e-9 ? (r - mean) / std : 0));
    return { mean, std, adv };
  }

  function draw() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const { mean, std, adv } = advantage();
    const pad = 26;
    const n = rewards.length;
    const bw = Math.max(6, Math.min(34, (w - pad * 2) / n - 6));
    const baseY = h / 2 + 10;
    const maxAbs = Math.max(1, Math.max(...adv.map(Math.abs)));

    // zero axis
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, baseY); ctx.lineTo(w - pad, baseY); ctx.stroke();

    const upto = reveal < 0 ? n : Math.min(n, reveal);
    for (let i = 0; i < upto; i++) {
      const cx = pad + i * ((w - pad * 2) / n) + bw / 2;
      // 刚揭晓的这一条：稍微弹一下
      const popping = reveal >= 0 && i === upto - 1;
      ctx.save();
      if (popping) ctx.globalAlpha = 0.55 + 0.45 * Math.min(1, (i + 1) / Math.max(1, upto));
      // reward dot above (0 or 1) — small square
      ctx.fillStyle = rewards[i] === 1 ? COL.ok : COL.trap;
      ctx.fillRect(cx - bw / 2, 22, bw, 5);
      // advantage bar
      const hgt = (adv[i] / maxAbs) * (h / 2 - 46);
      ctx.fillStyle = adv[i] > 0 ? 'rgba(53,208,127,.75)' : adv[i] < 0 ? 'rgba(255,90,60,.75)' : 'rgba(100,109,125,.5)';
      if (adv[i] >= 0) ctx.fillRect(cx - bw / 2, baseY - hgt, bw, hgt);
      else ctx.fillRect(cx - bw / 2, baseY, bw, -hgt);
      // adv value
      ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'center';
      ctx.fillText(adv[i].toFixed(2), cx, adv[i] >= 0 ? baseY - hgt - 6 : baseY - hgt + 14);
      ctx.restore();
    }
    // ---- formula → board pulses ----
    if (pulse) {
      const ph = Math.min(1, (performance.now() - pulse.at) / 1000);
      const a = 1 - ph;
      const cx0 = pad + ((w - pad * 2) / n) / 2;                 // first bar centre
      const stepW = (w - pad * 2) / n;
      if (pulse.kind === 'r') {
        // highlight every reward square (the raw scores)
        ctx.strokeStyle = `rgba(255,176,46,${a})`; ctx.lineWidth = 2;
        for (let i = 0; i < n; i++) {
          const cx = pad + i * stepW + bw / 2;
          ctx.strokeRect(cx - bw / 2 - 2, 20, bw + 4, 9);
        }
        ctx.fillStyle = `rgba(255,176,46,${a})`; ctx.font = FONT; ctx.textAlign = 'left';
        ctx.fillText('原始得分 r', pad, 12);
      } else if (pulse.kind === 'mean') {
        // a horizontal line across all bars at their mean advantage (=0) is not the mean reward
        // instead: show mean as the middle line between 0 and 1 reward squares
        const mx = pad;
        ctx.strokeStyle = `rgba(90,162,255,${a})`; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(pad, 24.5); ctx.lineTo(w - pad, 24.5); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = `rgba(90,162,255,${a})`; ctx.font = FONT; ctx.textAlign = 'left';
        ctx.fillText('组均值 = ' + mean.toFixed(2), pad, 12);
      } else if (pulse.kind === 'std' || pulse.kind === 'std0') {
        // brackets over the whole row = the spread
        const x0 = pad + 2, x1 = w - pad - 2, y = 38;
        ctx.strokeStyle = `rgba(255,176,46,${a})`; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x0, y - 4); ctx.lineTo(x0, y + 4); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x1, y - 4); ctx.lineTo(x1, y + 4); ctx.stroke();
        ctx.fillStyle = `rgba(255,176,46,${a})`; ctx.font = FONT; ctx.textAlign = 'center';
        ctx.fillText('组标准差 = ' + std.toFixed(2), (x0 + x1) / 2, y + 16);
      } else if (pulse.kind === 'zero' || pulse.kind === 'A0') {
        // flash all bars (the advantages that vanish)
        ctx.strokeStyle = `rgba(255,90,60,${a})`; ctx.lineWidth = 2;
        for (let i = 0; i < n; i++) {
          const cx = pad + i * stepW + bw / 2;
          ctx.strokeRect(cx - bw / 2 - 2, baseY - 40, bw + 4, 80);
        }
      } else if (pulse.kind === 'A') {
        // one representative bar
        const cx = cx0 + stepW * 1 + bw / 2;
        ctx.strokeStyle = `rgba(255,131,104,${a})`; ctx.lineWidth = 2;
        ctx.strokeRect(cx - bw / 2 - 3, 20, bw + 6, baseY - 20);
      }
    }

    ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'left';
    ctx.fillText('上排小方块 = 原始得分（0 或 1）· 柱 = 归一化后的优势 A · 零轴居中', pad, 14);
    ctx.textAlign = 'right';
    ctx.fillText(n + ' 条回答', w - pad, 14);

    $('grMean').textContent = mean.toFixed(2);
    $('grStd').textContent = std.toFixed(2);
    const eff = adv.filter((a) => Math.abs(a) > 1e-9).length;
    $('grEff').textContent = eff + ' / ' + n;
    $('grEff').className = 'v' + (eff === 0 ? '' : ' ok');
    const live = $('grLive');
    if (live) {
      live.textContent = eff === 0
        ? '组内全' + (rewards[0] === 1 ? '对' : '错') + '：标准差 = 0，优势全 0 —— 这一组白采了'
        : '有好有坏：好的得正优势（被鼓励），坏的得负优势（被抑制）';
    }
  }

  function setMode(m) {
    mode = m;
    document.querySelectorAll('#grMode button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    build();
    playReveal();
  }

  // 逐条揭晓：每条回答的「原始得分方块」+「优势柱」依次弹出
  function playReveal() {
    if (revealRaf) cancelAnimationFrame(revealRaf);
    const G = rewards.length;
    reveal = 0;
    const t0 = performance.now();
    const dur = Math.min(1400, 120 + G * 70);
    const tick = () => {
      const e = Math.min(1, (performance.now() - t0) / dur);
      reveal = Math.floor(e * G);
      draw();
      if (e < 1) revealRaf = requestAnimationFrame(tick);
      else { reveal = -1; revealRaf = 0; draw(); }
    };
    revealRaf = requestAnimationFrame(tick);
  }

  document.querySelectorAll('#grMode button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.m)));
  const grReplay = $('grReplay');
  if (grReplay) grReplay.addEventListener('click', playReveal);
  $('grG').addEventListener('input', (e) => {
    G = +e.target.value; $('grGO').textContent = String(G); build(); draw();
  });
  window.addEventListener('resize', draw);
  build(); draw(); playReveal();
  return {};
})();

