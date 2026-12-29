import { makeAgv } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 12 RL·AGV 调度 ==
   6×6 仓库里两台 AGV 各自去一个格口。走一步 = 两车各动一格（或等），
   每步给一个奖励（到达 +1 / 撞车 −0.5 / 绕路 −0.01），并按 Q-learning 更新表。
   为让读者先看到「学」，这里的 Q 表初始就是学会的（预训练 300 轮），
   点「重来」会清表从头学。
   ========================================================================= */

const AGV = (() => {
  const board = $('agvBoard');
  const ctx = board.getContext('2d');
  let ag = makeAgv();
  let s1 = 0, s2 = 0;
  let g1 = 0, g2 = 0;
  let done1 = false, done2 = false;
  let steps = 0, total = 0, delivered = 0;
  let busy = false;
  const N = 6;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function initPositions() {
    s1 = ag.cfg.start[0][0] * N + ag.cfg.start[0][1];
    s2 = ag.cfg.start[1][0] * N + ag.cfg.start[1][1];
    g1 = ag.cfg.goals[0][0] * N + ag.cfg.goals[0][1];
    g2 = ag.cfg.goals[1][0] * N + ag.cfg.goals[1][1];
    done1 = false; done2 = false;
    steps = 0; total = 0; delivered = 0;
  }

  // 预训练：先让 Q 表学会「怎么走到口」，读者点「走一步」看到的就是学出来的策略
  function pretrain(episodes) {
    const keep = ag.eps;
    ag.eps = 0.3;
    for (let e = 0; e < episodes; e++) {
      let a1 = ag.cfg.start[0][0] * N + ag.cfg.start[0][1];
      let a2 = ag.cfg.start[1][0] * N + ag.cfg.start[1][1];
      for (let t = 0; t < 120; t++) {
        const sCur = a1 * ag.N + a2;
        const act = ag.choose(sCur);
        const res = ag.step(sCur, act);
        ag.update(sCur, act, res.r, res.s2);
        a1 = res.p1; a2 = res.p2;
        if (a1 === g1 && a2 === g2) break;
      }
    }
    ag.eps = keep;
  }

  /* ---------- 画布 ---------- */
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const pad = 26;
    const size = Math.min(w, h) - pad * 2;
    const cell = size / N;
    const ox = (w - size) / 2, oy = (h - size) / 2;

    // 格子
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const x = ox + c * cell, y = oy + r * cell;
      ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
      ctx.strokeRect(x, y, cell, cell);
    }
    // 格口（红/蓝圈）
    const drawGoal = (pos, color, label) => {
      const r = Math.floor(pos / N), c = pos % N;
      const x = ox + c * cell + cell / 2, y = oy + r * cell + cell / 2;
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, cell * 0.32, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = color; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + cell * 0.32 + 8);
    };
    drawGoal(g1, COL.acc, '口1');
    drawGoal(g2, COL.blue, '口2');

    // 两台 AGV
    const drawAgv = (pos, color, label, done) => {
      const r = Math.floor(pos / N), c = pos % N;
      const x = ox + c * cell + cell / 2, y = oy + r * cell + cell / 2;
      ctx.fillStyle = color;
      ctx.globalAlpha = done ? 0.4 : 1;
      ctx.beginPath(); ctx.arc(x, y, cell * 0.28, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y);
    };
    drawAgv(s1, COL.acc, 'A', done1);
    drawAgv(s2, COL.blue, 'B', done2);

    // 顶部读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`步数 ${steps}　送达 ${delivered}/2　奖励 ${total.toFixed(1)}`, pad, 16);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'right';
    ctx.fillText('A → 口1　B → 口2', w - pad, 16);
  }

  function refresh() {
    $('agvSteps').textContent = String(steps);
    $('agvDone').textContent = delivered + ' / 2';
    $('agvReward').textContent = total.toFixed(1);
  }

  /* ---------- 走一步 ---------- */
  function step() {
    if (busy) return;
    if (done1 && done2) {
      // 这轮已结束：重新开局，带着学到的 Q 表
      initPositions();
    }
    const sCur = s1 * ag.N + s2;
    const a = ag.choose(sCur);
    const res = ag.step(sCur, a);
    ag.update(sCur, a, res.r, res.s2);
    const was1 = done1, was2 = done2;
    s1 = res.p1; s2 = res.p2;
    total += res.r; steps++;
    if (!was1 && s1 === g1) { done1 = true; delivered++; }
    if (!was2 && s2 === g2) { done2 = true; delivered++; }
    $('agvWhat').innerHTML = `第 <b>${steps}</b> 步：A 到 (${Math.floor(s1 / N)},${s1 % N})，B 到 (${Math.floor(s2 / N)},${s2 % N})` +
      `，这步奖励 <b>${res.r.toFixed(2)}</b>${res.r > 0.5 ? '（到口了！）' : res.r < -0.4 ? '（撞车 −0.5）' : ''}` +
      `<br><span class="mini">每走一步，就按这一步的奖励更新一格 Q 表。</span>`;
    drawBoard(); refresh();
  }

  /* ---------- 连放：一直走到都送达 ---------- */
  function autoRun() {
    if (busy) return;
    busy = true;
    let guard = 0;
    const tick = () => {
      if (guard++ > 400) { busy = false; return; }
      if (done1 && done2) { busy = false; return; }
      const sCur = s1 * ag.N + s2;
      const a = ag.choose(sCur);
      const res = ag.step(sCur, a);
      ag.update(sCur, a, res.r, res.s2);
      const was1 = done1, was2 = done2;
      s1 = res.p1; s2 = res.p2;
      total += res.r; steps++;
      if (!was1 && s1 === g1) { done1 = true; delivered++; }
      if (!was2 && s2 === g2) { done2 = true; delivered++; }
      drawBoard(); refresh();
      if (!(done1 && done2)) setTimeout(tick, 160);
      else { $('agvWhat').innerHTML = `<span class="big">都送到了</span>用了 <b>${steps}</b> 步，总奖励 <b>${total.toFixed(2)}</b>。`; busy = false; }
    };
    tick();
  }

  function reset() {
    ag = makeAgv();
    initPositions();
    pretrain(300);
    $('agvWhat').innerHTML = '<span class="big">初始</span>两台 AGV，A 去口1、B 去口2。点「走一步」看它们一格一格挪，<b>互相别撞上</b>。';
    drawBoard(); refresh();
  }

  $('agvStepBtn').addEventListener('click', step);
  $('agvAuto').addEventListener('click', autoRun);
  $('agvReset').addEventListener('click', reset);
  window.addEventListener('resize', drawBoard);

  ag = makeAgv();
  initPositions();
  pretrain(300);
  $('agvWhat').innerHTML = '<span class="big">初始</span>两台 AGV，A 去口1、B 去口2。点「走一步」看它们一格一格挪，<b>互相别撞上</b>。';
  drawBoard(); refresh();
  return {};
})();
