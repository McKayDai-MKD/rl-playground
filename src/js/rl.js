// RL Playground — page wiring: canvas drawing + controls.
// Pure local computation: no network, no storage, no analytics.

import { rng, makeGrid, makeQ, qLearnStep, makeMab, makePricing, makeCooling, makeFan, dumbFanController, makeGa, gaNextGen } from './sims.js';

const $ = (id) => document.getElementById(id);
const COL = {
  bg: '#0a0b0e', surface: '#0d1014', line: '#262d3a', line2: '#3a4353',
  text: '#eef1f6', text2: '#9aa4b4', text3: '#646d7d',
  acc: '#ff5a3c', acc2: '#ff8368', ok: '#35d07f', warn: '#ffb02e',
  blue: '#5aa2ff', trap: '#ff5a3c',
};
const FONT = "12px ui-monospace,'SF Mono','JetBrains Mono',Menlo,Consolas,'PingFang SC','Microsoft YaHei',monospace";

/* ================================================================ fx ==
   The formula is not a block of text — it is performed. Each token lights
   up in order (so the eye follows: 旧值 → 目标 → 新值), then the result
   cards fly in one by one. Same animation every time the panel is opened,
   so the reader learns the rhythm. "播放" replays it.
   ========================================================================= */
const FX = (() => {
  const panels = Array.from(document.querySelectorAll('.fx-panel'));
  const timers = new WeakMap();

  // which piece of the grid does each formula token point to?
  // (only the Q-learning panel has roles; the others just light up)
  // 网格实验的 role（grpo-* 归 GR 模块处理）：一律派发，由各模块自己决定要不要响应
  const ROLE_PULSE = { old: 'old', old2: 'old', reward: 'reward', next: 'next', new: 'new', discount: 'discount', alpha: 'alpha' };

  function play(panel, onToken) {
    const toks = Array.from(panel.querySelectorAll('.fx-tok, .fx-op'));
    const cards = Array.from(panel.querySelectorAll('.fx-card'));
    // reset
    if (timers.get(panel)) { timers.get(panel).forEach(clearTimeout); }
    toks.forEach((el) => el.classList.remove('on'));
    cards.forEach((el) => el.classList.remove('on'));
    const ts = [];
    let delay = 140;
    // reveal tokens one-by-one; an operator lights up with the token before it
    // (a lone "←" hanging in space reads like a glitch)
    toks.forEach((el, i) => {
      ts.push(setTimeout(() => {
        el.classList.add('on');
        const prev = el.previousElementSibling;
        if (prev && prev.classList.contains('fx-op')) prev.classList.add('on');
        // tell the page which piece of the formula just lit — the grid uses
        // this to flash the matching cell (same beat as the formula)
        if (onToken) onToken(el, i, toks.length);
        else if (el.classList.contains('fx-tok')) {
          const role = el.getAttribute('data-role');
          if (role) document.dispatchEvent(new CustomEvent('rl-fx-token', { detail: role }));
        }
      }, delay + i * 70));
    });
    const tail = delay + toks.length * 70 + 90;
    cards.forEach((el, i) => {
      ts.push(setTimeout(() => el.classList.add('on'), tail + i * 180));
    });
    timers.set(panel, ts);
  }

  panels.forEach((panel) => {
    const btn = panel.querySelector('[data-play]');
    if (btn) btn.addEventListener('click', (e) => { e.preventDefault(); play(panel); });
    // opening the <details> plays it (the user asked to see the formula)
    const det = panel.closest('details');
    if (det) det.addEventListener('toggle', () => { if (det.open) play(panel); });
  });

  // if the page loads with panels already open (remembered math preference),
  // play them once after layout so they are not frozen at opacity 0
  requestAnimationFrame(() => {
    panels.forEach((panel) => { const d = panel.closest('details'); if (d && d.open) play(panel); });
  });

  return { play };
})();

/* ================================================================ mode ==
   "everyday words" is the default: no math symbols on screen. The button
   turns the math layer on (classes ending in `math`), and remembers the
   reader's choice — math people shouldn't have to re-enable it every visit,
   and math-averse people should never meet it by accident.
   ========================================================================= */
(() => {
  const btn = $('modeBtn');
  if (!btn) return;
  const KEY = 'rl-math-on';
  let on = false;
  try { on = localStorage.getItem(KEY) === '1'; } catch (e) {}
  function apply() {
    document.body.classList.toggle('show-math', on);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.textContent = on ? '数学符号：开' : '数学符号：关';
    // turning it on means "show me the formulas" — don't make the reader
    // click a second time on every collapsed details
    document.querySelectorAll('details.math').forEach((d) => { if (on) d.open = true; });
  }
  btn.addEventListener('click', () => {
    on = !on;
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {}
    apply();
  });
  apply();
})();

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
          ? '<span class="big">现在只用表，不改表</span>表已经学好了。这一趟它只做一件事：<b>看当前格的四个数，挑最大的那个走</b>；四个一样大时，按 上→右→下→左 取第一个。' +
            '<span class="beats">① 查表 → ② 走一步 → ③ 拿分</span>' +
            '<br><span class="hint">没有随机、没有学习、一个数都不改。所以每次回放结果都一样。</span>'
          : '<span class="big">它现在什么都不会</span>' +
            '表里全是 0，四个方向一模一样——<b>并列时有一套固定规矩：按 上 → 右 → 下 → 左 的顺序，取第一个</b>（这叫「平局取靠前」，不是随便挑，也不掷骰子）。所以它会先往上走。<b>按「下一步」</b>，一次只看一件事：' +
            '<span class="beats">① 看四个方向 → ② 走一步 → ③ 拿分 → ④ 改表 → ⑤ 决定下一步</span>' +
            '<br><span class="hint">每走一步固定扣 0.04（走路费），踩到陷阱 −1，走到终点 +1。<b>Q-learning 每次更新前，先把当前格四个方向的 Q 都读一遍，挑最大的那个当「下一格最好」。</b></span>';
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
        lines = [
          `<b>① 看四个方向</b>　当前格 (${sr0 + 1},${sc0 + 1}) 的四个候选：${qTxt}　<span class="mini">${how}</span>`,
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
    if (snap.qsnap) q.set(snap.qsnap);
    renderSteps();
    renderStepper();
    playBeats();
  }

  // 回看一个早期步骤之后想继续走：把整份状态还原回"最新那一步"
  // （只把 q 换回去不行——位置/步数/总分还停在回看的那一步，会从中间接着走）
  function backToLive() {
    if (S.viewNo == null) return;
    const last = S.stepLog[S.stepLog.length - 1];
    if (last) {
      S.state = last.state; S.moves = last.no; S.total = last.total;
      S.done = last.done; S.eq = last.eq;
      if (last.qsnap) q.set(last.qsnap);
      S.trail = S.stepLog.map((x) => x.state);
    }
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
    if (win) unlockRun();
  }

  function unlockRun() {
    if (trained) return;
    trained = true;
    const btn = $('gTabRun');
    if (btn) { btn.disabled = false; btn.removeAttribute('title'); }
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
    S.viewNo = null; S.stepLog = [];
    renderSteps();
    const b = $('gTabRun'); if (b) { b.disabled = true; b.title = '先训练出一张表，再回来回放'; }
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
  $('gRun').addEventListener('click', () => run(100));
  $('gReset').addEventListener('click', resetBulk);
  $('gAlpha').addEventListener('input', (e) => { $('gAlphaO').textContent = (+e.target.value).toFixed(2); });
  $('gGam').addEventListener('input', (e) => { $('gGamO').textContent = (+e.target.value).toFixed(2); });
  $('gEps').addEventListener('input', (e) => { $('gEpsO').textContent = (+e.target.value).toFixed(2); });
  window.addEventListener('resize', () => { renderStepper(); drawGrowBoard(); drawChart(); });

  // 回放必须先有一张学好的表：加载时锁住，训练出能到终点的表后解锁
  (function lockRun() {
    const b = $('gTabRun');
    if (b) { b.disabled = true; b.title = '先训练出一张表，再回来回放'; }
  })();
  newRun(); renderWalkLog(); drawGrowBoard(); drawChart(); refreshStats();
  const more = $('gMore');
  if (more) more.addEventListener('toggle', () => { if (more.open) { drawGrowBoard(); drawChart(); } });

  return {};
})();

/* ================================================================ 02 bandit = */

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
  let history = []; // per-step chosen arm
  let counts = Array.from({ length: mab.k }, () => new Int32Array(0));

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

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const k = mab.k;
    const pad = 22;
    const gap = 16;
    const bw = (w - pad * 2 - gap * (k - 1)) / k;
    const maxR = 1.2;
    for (let a = 0; a < k; a++) {
      const x = pad + a * (bw + gap);
      const baseY = h - 40;
      const top = 46;
      const H = baseY - top;
      // ground line
      ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x + bw, baseY); ctx.stroke();
      // true mean bar (goes up from baseline)
      const ty = baseY - (mab.means[a] / maxR) * H;
      ctx.fillStyle = 'rgba(100,109,125,.30)';
      ctx.fillRect(x, ty, bw, baseY - ty);
      // learned mean bar
      const learned = n[a] ? sum[a] / n[a] : 0;
      const ly = baseY - (Math.max(0, Math.min(maxR, learned)) / maxR) * H;
      ctx.fillStyle = a === mab.best() ? 'rgba(53,208,127,.85)' : 'rgba(255,90,60,.85)';
      ctx.fillRect(x + bw * 0.28, ly, bw * 0.44, baseY - ly);
      // label
      ctx.fillStyle = COL.text2; ctx.font = FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('臂 ' + (a + 1), x + bw / 2, baseY + 18);
      ctx.fillStyle = COL.text3; ctx.font = FONT;
      ctx.fillText(n[a] + ' 次', x + bw / 2, baseY + 34);
      // reward ticks
      if (n[a]) {
        ctx.fillStyle = COL.text; ctx.font = FONT;
        ctx.fillText(learned.toFixed(2), x + bw / 2, ly - 8);
      } else {
        // 还没拉过：写「未试」，因为它也会被算进候选
        ctx.fillStyle = COL.text3; ctx.font = FONT;
        ctx.fillText('未试', x + bw / 2, baseY - 8);
      }
    }
    ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('条形 = 当前平均收益 · 灰底 = 真实均值', pad, 14);
    // 每次选臂之前，三个臂的分数都算一遍（候选分并排显示）
    const sc = armScores();
    const parts = sc.map((v, i) => `臂${i + 1} ${v.toFixed(2)}`).join('  ·  ');
    ctx.fillStyle = COL.text2; ctx.textAlign = 'right';
    ctx.fillText('每次先算三臂：' + parts, w - pad, 14);
  }

  function drawChart() {
    chart.style.height = '200px';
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
    const x = (i) => pad + (i / Math.max(1, nH - 1)) * (w - pad * 2);
    // stacked proportion chart
    const totals = new Float64Array(nH);
    for (let i = 0; i < nH; i++) totals[i] = i + 1;
    // running counts per arm, one pass; stacked bottom-up
    const run = new Float64Array(mab.k);
    const bw = Math.max(1, (w - pad * 2) / nH);
    for (let i = 0; i < nH; i++) {
      run[history[i]]++;
      const tot = i + 1;
      let acc = 0;
      for (let a = 0; a < mab.k; a++) {
        const col = a === mab.best() ? 'rgba(53,208,127,.55)' : a === 0 ? 'rgba(255,90,60,.55)' : 'rgba(90,162,255,.55)';
        const seg = (h - pad * 2) * (run[a] / tot);
        cctx.fillStyle = col;
        cctx.fillRect(x(i), h - pad - acc - seg, bw, seg);
        acc += seg;
      }
    }
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left';
    cctx.fillText('三臂占比（绿=最优臂）', pad, 14);
    cctx.textAlign = 'right';
    cctx.fillText(String(nH), w - pad, 14);
  }

  // 每个候选臂的「当前分」：ε-greedy 用平均分，UCB 用平均分+不确定性加分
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

  function pick() {
    const eps = +$('bEps').value;
    const c = +$('bC').value;
    // untried arms first
    for (let a = 0; a < mab.k; a++) if (n[a] === 0) return a;
    if (algo === 'eps') {
      if (Math.random() < eps) return Math.floor(Math.random() * mab.k);
      let best = 0, bv = -Infinity;
      for (let a = 0; a < mab.k; a++) { const v = sum[a] / n[a]; if (v > bv) { bv = v; best = a; } }
      return best;
    }
    // UCB
    let best = 0, bv = -Infinity;
    for (let a = 0; a < mab.k; a++) {
      const v = sum[a] / n[a] + c * Math.sqrt(Math.log(total + 1) / n[a]);
      if (v > bv) { bv = v; best = a; }
    }
    return best;
  }

  function pull(nTimes) {
    for (let t = 0; t < nTimes; t++) {
      const a = pick();
      const reward = mab.pull(a);
      n[a]++; sum[a] += reward; total++; totalReward += reward;
      history.push(a);
    }
    drawBoard(); drawChart(); refreshStats();
  }

  function refreshStats() {
    $('bN').textContent = String(total);
    $('bRew').textContent = totalReward.toFixed(1);
    // 最优臂 is hidden until the run ends: revealing it during play would
    // give the answer away and quietly change how people explore.
    $('bBest').textContent = total >= 100 ? ('臂 ' + (mab.best() + 1)) : '拉完揭晓';
  }

  function reset() {
    mab = makeMab(3, 11 + Math.floor(Math.random() * 1000));
    n = new Float64Array(mab.k); sum = new Float64Array(mab.k);
    total = 0; totalReward = 0; history = [];
    drawBoard(); drawChart(); refreshStats();
  }

  $('bRun').addEventListener('click', () => pull(100));
  $('bReset').addEventListener('click', reset);
  $('bEps').addEventListener('input', (e) => { $('bEpsO').textContent = (+e.target.value).toFixed(2); });
  $('bC').addEventListener('input', (e) => { $('bCO').textContent = (+e.target.value).toFixed(1); });
  document.querySelectorAll('#bAlgo button').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#bAlgo button').forEach((b) => b.classList.remove('on'));
      btn.classList.add('on');
      algo = btn.dataset.algo;
    });
  });
  window.addEventListener('resize', () => { drawBoard(); drawChart(); });

  drawBoard(); drawChart(); refreshStats();
  return {};
})();


/* ================================================================= 03 pricing == */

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
  let rewardMode = 'full';  // 'full' = honest profit; 'short' = revenue only (a bug)
  let realProfit = null;    // the true profit of the learned policy's round
  let revealAt = 0;         // timestamp: when the current board started drawing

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
      // the reward the AGENT learns from. 'short' deliberately drops the
      // holding cost and the terminal write-off — the classic reward bug.
      const feed = short ? st.revenue : st.reward;
      const nextMax = Math.max.apply(null, qvals(st.s2));
      q[s * env.nActions + a] += env.cfg.alpha * (feed + env.cfg.discount * nextMax - q[s * env.nActions + a]);
      path.push({ price: Math.floor(a / 2), profit: st.reward, sold: st.sold, reorder: st.reorder });
      epRet += feed;
      s = st.s2; done = st.done; steps++;
    }
    return { path, epRet };
  }

  function greedyEpisode() {
    // deterministic: run the learned policy over the noise-free replay for
    // exactly one round (30 days), so what you see is the policy, not a lucky draw.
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
    // price bars (bottom-up)
    for (let i = 0; i < n; i++) {
      const p = path[i].price;
      const bh = (p / maxP) * H;
      ctx.fillStyle = 'rgba(255,90,60,.55)';
      ctx.fillRect(x(i) + 1, baseY - bh, bw, bh);
      if (path[i].reorder) {
        // reorder day: small green tick above the bar
        ctx.fillStyle = COL.ok;
        ctx.fillRect(x(i) + 1, baseY - bh - 6, bw, 2);
      }
    }
    // profit line — drawn left→right on every redraw, so a fresh run
    // literally "draws itself" and the eye can follow the story
    const py = (v) => baseY - ((v - minProfit) / (maxProfit - minProfit)) * H;
    const reveal = Math.min(1, (performance.now() - revealAt) / 800);
    ctx.strokeStyle = COL.ok; ctx.lineWidth = 2; ctx.beginPath();
    const upto = Math.max(1, Math.round(reveal * n));
    for (let i = 0; i < upto; i++) ctx[i ? 'lineTo' : 'moveTo'](x(i) + bw / 2, py(path[i].profit));
    ctx.stroke();
    // labels
    ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'left';
    ctx.fillText('柱 = 定价 · 绿标 = 补货日 · 线 = 当日利润', pad, 14);
    ctx.textAlign = 'center';
    ctx.fillText('30 天', w - pad - 16, h - 10);
    // 提醒：每一天它都在「价格 × 是否补货」的候选里挑一个（跟实验 01 的四方向同理）
    ctx.textAlign = 'right'; ctx.fillStyle = COL.text3; ctx.font = FONT;
    ctx.fillText('每天从 ' + env.nActions + ' 个候选里挑：' + env.nPrices + ' 种价 × 补货/不补', w - pad, 14);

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
    // a few lucky early rounds would squash the rest flat → plot on a
    // compressed scale (10th-percentile floor), and draw the mean as a line.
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
    // running mean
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
  function setReward(mode) {
    rewardMode = mode;
    document.querySelectorAll('#pReward button').forEach((b) => b.classList.toggle('on', b.dataset.r === mode));
    reset();
  }

  function run(n) {
    const btn = $('pRun');
    if (btn.disabled) return;
    btn.disabled = true; const t = btn.textContent; btn.textContent = '跑着…';
    setTimeout(() => {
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
      drawBoard(lastPath); drawChart(); refresh();
      const loop = () => {
        const t = (performance.now() - revealAt) / 800;
        drawBoard(lastPath);
        if (t < 1) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      btn.disabled = false; btn.textContent = t;
    }, 30);
  }
  function reset() {
    q.fill(0); rounds = 0; sum = 0; total = 0; lastPath = []; histRounds = []; dayPrice = null; realProfit = null;
    drawBoard(lastPath); drawChart(); refresh();
  }
  document.querySelectorAll('#pReward button').forEach((b) => {
    b.addEventListener('click', () => setReward(b.dataset.r));
  });

  // first paint: show what a freshly-learned policy does — 200 rounds is a
  // few ms on the main thread, and it means the reader sees the result before
  // pressing anything. The numbers (sum, rounds) are NOT accumulated for this
  // warm-up, so the "累计利润" stat starts from 0 and only reflects user runs.
  (function warmUp() {
    const eps = +$('pEps').value; const alpha = +$('pAlpha').value;
    env.cfg.alpha = alpha;
    const savedRounds = rounds, savedSum = sum;
    for (let i = 0; i < 200; i++) { const { epRet } = learnEpisode(eps); histRounds.push(epRet); if (histRounds.length > 200) histRounds.shift(); }
    lastPath = greedyEpisode();
    if (lastPath.length) dayPrice = lastPath[lastPath.length - 1].price;
    rounds = savedRounds; sum = savedSum;   // keep the user-facing stats at 0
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

/* ================================================================= 04 cooling == */

const C = (() => {
  const board = $('coolBoard'); const ctx = board.getContext('2d');
  const chart = $('cChart'); const cctx = chart.getContext('2d');
  const env = makeCooling();
  const q = new Float64Array(env.nStates * env.nActions);
  const rnd = rng(9);
  let traj = [];            // {temp, action}
  let histSteps = [];       // steps per episode
  let lastTemp = null, lastDev = null;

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
    // temperature curve
    ctx.strokeStyle = COL.acc2; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i < n; i++) ctx[i ? 'lineTo' : 'moveTo'](x(i), y(path[i].temp));
    ctx.stroke();
    // action dots: cool=blue, hold=gray, heat=red
    for (let i = 0; i < n; i++) {
      const a = path[i].action;
      ctx.fillStyle = a === 0 ? COL.blue : a === 2 ? COL.acc : COL.text3;
      ctx.beginPath(); ctx.arc(x(i), y(path[i].temp), 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = COL.text3; ctx.font = FONT; ctx.textAlign = 'left';
    ctx.fillText('—— 室温', pad, 14);
    ctx.fillText('目标 22°', w - pad - 54, y(env.cfg.target) - 6);
    ctx.textAlign = 'right'; ctx.fillStyle = COL.text3;
    ctx.fillText('每步都算 3 个动作：制冷 / 不动 / 制热 → 挑最好的那个', w - pad, 14);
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
    const live = $('cLive');
    if (live) live.textContent = lastTemp == null ? '准备就绪 — 点「跑 300 回合」' : '它现在用 ' + traj.length + ' 步把室温从 28° 拉到 ' + lastTemp.toFixed(1) + '°';
  }

  function run(n) {
    const btn = $('cRun');
    if (btn.disabled) return;
    btn.disabled = true; const t = btn.textContent; btn.textContent = '跑着…';
    setTimeout(() => {
      const eps = +$('cEps').value;
      for (let i = 0; i < n; i++) histSteps.push(learnEpisode(eps));
      if (histSteps.length > 300) histSteps = histSteps.slice(-300);
      traj = greedyEpisode();
      if (traj.length) { lastTemp = traj[traj.length - 1].temp; lastDev = lastTemp - env.cfg.target; }
      drawBoard(traj); drawChart(); refresh();
      btn.disabled = false; btn.textContent = t;
    }, 30);
  }
  function reset() {
    q.fill(0); traj = []; histSteps = []; lastTemp = null; lastDev = null;
    drawBoard(traj); drawChart(); refresh();
  }

  $('cRun').addEventListener('click', () => run(300));
  $('cReset').addEventListener('click', reset);
  $('cEps').addEventListener('input', (e) => { $('cEpsO').textContent = (+e.target.value).toFixed(2); });
  window.addEventListener('resize', () => { drawBoard(traj); drawChart(); });
  warmUp();
  return {};
})();

/* ================================================================= 04 fan (ESP32) == */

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
  let realism = 0;         // 0 = clean textbook sim, 1 = noisy / laggy / sunny
  let cleanRet = null;     // what the same policy scores in the clean world

  // changing the realism slider rebuilds the environment and retrains from
  // scratch: a policy learned in a clean world is not a policy for a noisy one.
  function setRealism(v) {
    realism = Math.max(0, Math.min(1, v));
    env = makeFan({ realism });
    q.fill(0); histRet = []; traj = []; dumbRet = null; lastRet = null;
    for (let i = 0; i < 300; i++) histRet.push(learnEpisode(+$('fEps').value));
    traj = greedyEpisode();
    // the dumb threshold controller on the SAME realistic world, so the two
    // numbers on screen are comparable (apples to apples)
    dumbRet = dumbEpisode();
    // the slider's promise is "see how the same policy changes", so also keep
    // the clean-world baseline visible for comparison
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
      path.push({ temp: st.temp, feel: st.feel, action: a });
      ret += st.reward;
      s = st.s2; done = st.done; steps++;
    }
    lastRet = ret;
    return path;
  }

  function cleanEpisode(policy) {
    // replay the learned policy's actions against the clean environment —
    // the gap to `lastRet` is exactly what sim2real costs you.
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
    // replay the trained policy's environment but with the dumb threshold controller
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
    const pad = 26; const n = path.length;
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
    for (let i = 0; i < n; i++) ctx[i ? 'lineTo' : 'moveTo'](x(i), y(path[i].temp));
    ctx.stroke();
    // feels-like (accent line)
    ctx.strokeStyle = COL.acc2; ctx.lineWidth = 2.2; ctx.beginPath();
    for (let i = 0; i < n; i++) ctx[i ? 'lineTo' : 'moveTo'](x(i), y(path[i].feel));
    ctx.stroke();
    // fan level as small bar chart along the bottom
    for (let i = 0; i < n; i++) {
      const lvl = path[i].action;
      const bh = 6 + lvl * 6;
      const bx = x(i) - 5;
      ctx.fillStyle = lvl ? 'rgba(255,90,60,.85)' : 'rgba(100,109,125,.6)';
      ctx.fillRect(bx, h - 8 - bh, 10, bh);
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
    // the y-range must include the dumb-rule baseline, otherwise the dashed
    // line would be drawn off-canvas (that was a bug: it "appeared nowhere").
    const all = dumbRet == null ? histRet : histRet.concat([dumbRet]);
    const max = Math.max(...all), min = Math.min(...all);
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const y = (v) => h - pad - ((v - min) / (max - min || 1)) * (h - pad * 2);
    cctx.strokeStyle = COL.line; cctx.lineWidth = 1;
    cctx.beginPath(); cctx.moveTo(pad, y(0)); cctx.lineTo(w - pad, y(0)); cctx.stroke();
    // every-episode return: light, noisy
    cctx.strokeStyle = 'rgba(255,90,60,.30)'; cctx.lineWidth = 1; cctx.beginPath();
    for (let i = 0; i < n; i++) cctx[i ? 'lineTo' : 'moveTo'](x(i), y(histRet[i]));
    cctx.stroke();
    // running average: what the reader should actually look at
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
    const live = $('fLive');
    if (live) {
      if (lastRet == null) live.textContent = '往下滚到这里时，它自己会先学一遍（也可以直接点「跑 300 回合」）';
      else live.textContent = '学到这一步：' + traj.length + ' 步走完升温过程，得分 ' + lastRet.toFixed(1) + (dumbRet != null ? ' ｜ 笨规则 ' + dumbRet.toFixed(1) : '（可点「看笨规则」对比）') + (cleanRet != null ? ' ｜ 换干净世界 ' + cleanRet.toFixed(1) : '');
    }
  }

  function run(n) {
    const btn = $('fRun');
    if (btn.disabled) return;
    btn.disabled = true; const t = btn.textContent; btn.textContent = '跑着…';
    setTimeout(() => {
      const eps = +$('fEps').value;
      for (let i = 0; i < n; i++) histRet.push(learnEpisode(eps));
      traj = greedyEpisode();
      dumbRet = null;               // comparison line only appears on "看笨规则"
      drawBoard(traj); drawChart(); refresh();
      btn.disabled = false; btn.textContent = t;
    }, 30);
  }
  function reset() {
    q.fill(0); traj = []; histRet = []; dumbRet = null; lastRet = null; cleanRet = null;
    drawBoard(traj); drawChart(); refresh();
  }
  function showDumb() {
    dumbRet = dumbEpisode();
    drawChart(); refresh();
  }

  $('fRun').addEventListener('click', () => run(300));
  $('fReset').addEventListener('click', reset);
  $('fDumb').addEventListener('click', showDumb);
  $('fEps').addEventListener('input', (e) => { $('fEpsO').textContent = (+e.target.value).toFixed(2); });
  const realSlider = $('fReal');
  if (realSlider) realSlider.addEventListener('input', (e) => {
    $('fRealO').textContent = (+e.target.value).toFixed(1);
    setRealism(+e.target.value);
  });
  window.addEventListener('resize', () => { drawBoard(traj); drawChart(); });
  drawBoard(traj); drawChart(); refresh();

  // 预跑放到视野里再发生：这一段 300 回合一口气算完会卡住主线程，
  // 放在滚动进入才跑，首屏就不会被它拖慢；prefers-reduced-motion 也照跑。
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

/* ================================================================= 07 GA ==
   遗传算法：一群 01 串，每代「选好的 → 配对 → 偶尔变异」。
   与 RL 对照：RL 走一步改一个数；GA 一次改一整群。
   ========================================================================= */

const GA = (() => {
  const board = $('gaBoard');
  const ctx = board.getContext('2d');
  const ga = makeGa();
  let pop = ga.randomPopulation();
  let gen = 0;
  let snapshots = [];     // 每代的种群快照 [{pop, best, mean}]，下标 = 代数
  let viewNo = null;      // 回看第几代（null = 看最新）
  let what = '';
  let busy = false;       // 正在放四拍时挡住重复点击

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function stats(p) {
    const fit = p.map((v) => ga.fitness(v));
    return { best: Math.max.apply(null, fit), mean: fit.reduce((a, b) => a + b, 0) / fit.length, fit };
  }

  function drawBoard(p, opts) {
    const { hi = null, crossover = null, mutate = null } = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const n = p.length;
    const pad = 12;
    const rowH = (h - pad * 2) / n;
    const geneW = Math.min(14, (w - 100) / ga.G);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('亮块=1 暗块=0 · 左数字=适应度（满 ' + ga.G + '）', pad, 10);

    for (let i = 0; i < n; i++) {
      const y = pad + 14 + i * rowH;
      if (i < 2) { // 精英/最优两条淡淡标出来
        ctx.fillStyle = 'rgba(53,208,127,.06)'; ctx.fillRect(0, y, w, rowH);
      }
      if (hi != null && hi.includes(i)) {
        ctx.fillStyle = 'rgba(255,90,60,.10)'; ctx.fillRect(0, y, w, rowH);
      }
      const bits = ga.bitsOf(p[i]);
      const f = ga.fitness(p[i]);
      const ratio = f / ga.G;
      for (let g = 0; g < ga.G; g++) {
        const x = pad + 70 + g * geneW;
        ctx.fillStyle = bits[g] ? 'rgba(255,131,104,.9)' : 'rgba(100,109,125,.35)';
        ctx.fillRect(x, y + rowH * 0.22, geneW - 2, rowH * 0.56);
      }
      ctx.fillStyle = ratio >= 1 ? COL.ok : COL.acc2;
      ctx.fillRect(4, y + rowH * 0.3, 56 * ratio, rowH * 0.4);
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(f), 62, y + rowH / 2);
    }
    // 交叉点 / 变异位：画竖线标出来
    if (crossover != null) {
      const x = pad + 70 + crossover * geneW;
      ctx.strokeStyle = COL.warn; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(x, pad + 14); ctx.lineTo(x, h - pad); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COL.warn; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText('交叉点', Math.min(x + 4, w - 44), pad + 24);
    }
    if (mutate != null) {
      // 变异位：整列淡黄，但把数字区空出来（不压住适应度数字）
      ctx.fillStyle = 'rgba(255,176,46,.14)';
      const x = pad + 70 + mutate * geneW;
      ctx.fillRect(x, pad + 14, geneW - 2, h - pad * 2 - 14);
    }
  }

  function refresh() {
    const st = stats(pop);
    $('gaGen').textContent = String(gen);
    $('gaBest').textContent = st.best + ' / ' + ga.G;
    $('gaMean').textContent = st.mean.toFixed(1);
    $('gaWhat').innerHTML = what;
  }

  function renderGens() {
    const box = $('gaGens');
    if (!box) return;
    box.innerHTML = snapshots.map((s2, i) => {
      const on = viewNo === i ? ' on' : '';
      return `<button type="button" class="st${on}" data-gen="${i}" title="第 ${i} 代，点一下回看">${i}</button>`;
    }).join('');
    box.querySelectorAll('button[data-gen]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.gen;
        viewNo = i; pop = snapshots[i].pop.slice(); gen = i;
        what = `<span class="big">第 ${i} 代（回看）</span>最好适应度 <b>${snapshots[i].best}</b> / ${ga.G}，平均 <b>${snapshots[i].mean.toFixed(1)}</b>。` +
          `<br><span class="mini">点「下一代」回到最新一代继续演化。</span>`;
        drawBoard(pop, null); renderGens(); refresh();
      });
    });
  }

  // 点「下一代」：真跑一代（选好的→配对交叉→变异），并四拍慢放把这一步说清楚
  async function nextGen() {
    if (busy) return;
    busy = true;
    // 回看某代后，想继续演化就先回到最新那一代
    if (viewNo != null) {
      const last = snapshots[snapshots.length - 1];
      pop = last.pop.slice(); gen = snapshots.length - 1; viewNo = null;
    }
    const before = pop.slice();
    const st0 = stats(before);
    const rank = before.map((v, i) => ({ i, f: ga.fitness(v) })).sort((a, b) => b.f - a.f);
    const hiIdx = rank.slice(0, Math.min(4, rank.length)).map((r) => r.i);

    // 第①拍：选择 —— 标出高分个体
    what = `<span class="big">第 ${gen + 1} 代</span><b>① 选择</b>：适应度高的更容易当父母（这一代最高 <b>${st0.best}</b> / ${ga.G}）`;
    drawBoard(before, { hi: hiIdx }); refresh();
    await sleep(900);

    // ② 交叉：画一条交叉线（随机切点），文本说明两父代各拿一半
    const cut = 1 + Math.floor(ga.rnd() * (ga.G - 1));
    what = `<b>② 交叉</b>：两个父母在「第 ${cut} 位」切开，各拿一段拼成孩子`;
    drawBoard(before, { hi: hiIdx, crossover: cut }); refresh();
    await sleep(900);

    // ③ 变异：标出会翻的那一位
    const flip = Math.floor(ga.rnd() * ga.G);
    what = `<b>③ 变异</b>：孩子的基因里偶尔有一位翻转（这次第 ${flip + 1} 位）`;
    drawBoard(before, { hi: hiIdx, crossover: cut, mutate: flip }); refresh();
    await sleep(900);

    // ④ 生成下一代
    const r2 = gaNextGen(before, ga, ga.rnd);
    pop = r2.next; gen++;
    snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean });
    what = `<b>④ 下一代</b>：新种群替换旧的。<br>` +
      `<span class="mini">最好适应度 ${st0.best} → <b>${r2.stats.best}</b>，平均 ${st0.mean.toFixed(1)} → <b>${r2.stats.mean.toFixed(1)}</b></span>`;
    drawBoard(pop, null);
    renderGens(); refresh();
    busy = false;
  }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function reset() {
    pop = ga.randomPopulation();
    gen = 0; snapshots = [{ pop: pop.slice(), best: stats(pop).best, mean: stats(pop).mean }];
    viewNo = null; busy = false;
    what = '<span class="big">初始种群</span>12 条随机的 01 串，谁都不懂。点「下一代」看选择 → 交叉 → 变异 → 下一代 四拍，一趟一代。';
    drawBoard(pop, null);
    renderGens();
    refresh();
  }

  $('gaNext').addEventListener('click', nextGen);
  $('gaReset').addEventListener('click', reset);

  // 三个旋钮：种群大小 / 变异率 / 交叉率
  $('gaPop').addEventListener('input', (e) => {
    $('gaPopO').textContent = e.target.value;
    ga.cfg.pop = +e.target.value;
    reset();
  });
  $('gaMut').addEventListener('input', (e) => {
    $('gaMutO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.mutRate = +e.target.value;
  });
  $('gaCr').addEventListener('input', (e) => {
    $('gaCrO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.crossRate = +e.target.value;
  });

  // 模式切换：① 一代一代看（默认手动） ② 连跑多代（一口气演化）
  let autoTimer = null;
  function setGaMode(mode) {
    $('gaTabStep').classList.toggle('on', mode === 'step');
    $('gaTabAuto').classList.toggle('on', mode === 'auto');
    $('gaTabStep').setAttribute('aria-selected', mode === 'step');
    $('gaTabAuto').setAttribute('aria-selected', mode === 'auto');
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (mode === 'auto') {
      autoTimer = setInterval(() => {
        if (!busy && snapshots.length < 40) {
          const r2 = gaNextGen(pop, ga, ga.rnd);
          pop = r2.next; gen++;
          snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean });
          what = `<span class="big">第 ${gen} 代（连跑中）</span>最好适应度 <b>${r2.stats.best}</b> / ${ga.G}，平均 <b>${r2.stats.mean.toFixed(1)}</b>`;
          drawBoard(pop, null); renderGens(); refresh();
        }
      }, 260);
    }
  }
  $('gaTabStep').addEventListener('click', () => setGaMode('step'));
  $('gaTabAuto').addEventListener('click', () => setGaMode('auto'));

  // 点「下一代」时如果在连跑模式，先切回单步
  $('gaNext').addEventListener('click', () => { if (autoTimer) setGaMode('step'); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' && !e.target.closest('input,textarea')) nextGen();
  });
  window.addEventListener('resize', () => drawBoard(pop, null));

  reset();
  return {};
})();

/* ================================================================= 06 GRPO == */

const GR = (() => {
  const board = $('grpoBoard'); const ctx = board.getContext('2d');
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

    for (let i = 0; i < n; i++) {
      const cx = pad + i * ((w - pad * 2) / n) + bw / 2;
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
    build(); draw();
  }

  document.querySelectorAll('#grMode button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.m)));
  $('grG').addEventListener('input', (e) => {
    G = +e.target.value; $('grGO').textContent = String(G); build(); draw();
  });
  window.addEventListener('resize', draw);
  build(); draw();
  return {};
})();

/* reveal on scroll */
(() => {
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }, { threshold: 0.08 }) : null;
  document.querySelectorAll('.sec').forEach((el) => {
    if (io) { el.classList.add('reveal'); io.observe(el); } else el.classList.add('in');
  });
})();

/* no-op reference so the module is not tree-shaken away in dev */
export const __ready = true;
