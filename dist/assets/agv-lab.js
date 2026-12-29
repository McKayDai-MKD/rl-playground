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
  let history = [];     // 每步快照：{s1, s2, done1, done2, steps, total, delivered, msg}
  let viewNo = null;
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
  // o.move = {t, f1, f2}：两车从旧格 f1/f2 插值到当前 s1/s2（缓动）；o.shake 撞车抖动；o.trail 拖尾
  function drawBoard(o) {
    o = o || {};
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

    // 两台 AGV 的去向连线：从车到它的口画一条虚线，让人一眼看出「谁要去哪」
    const drawGoalLine = (fromPos, toPos, color, done) => {
      if (done) return;   // 已送达就不画了
      const fr = Math.floor(fromPos / N), fc = fromPos % N;
      const tr = Math.floor(toPos / N), tc = toPos % N;
      const fx = ox + fc * cell + cell / 2, fy = oy + fr * cell + cell / 2;
      const tx = ox + tc * cell + cell / 2, ty = oy + tr * cell + cell / 2;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = color; ctx.globalAlpha = 0.45; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.restore();
    };
    drawGoalLine(s1, g1, COL.acc, done1);
    drawGoalLine(s2, g2, COL.blue, done2);

    // 两台 AGV（支持缓动：从旧格插值到当前格；撞车时抖动）
    const drawAgv = (pos, color, label, done, fromPos) => {
      const r = Math.floor(pos / N), c = pos % N;
      let x = ox + c * cell + cell / 2, y = oy + r * cell + cell / 2;
      if (o.move && fromPos != null) {
        const fr = Math.floor(fromPos / N), fc = fromPos % N;
        const fx = ox + fc * cell + cell / 2, fy = oy + fr * cell + cell / 2;
        const e = 1 - Math.pow(1 - (o.move.t != null ? o.move.t : 1), 3);
        x = fx + (x - fx) * e;
        y = fy + (y - fy) * e;
        // 拖尾：在身后画一串渐淡的圆点（从旧格到当前）
        if (o.move.t != null && o.move.t < 1) {
          for (let k = 1; k <= 3; k++) {
            const tk = Math.max(0, e - k * 0.12);
            const tx = fx + (ox + c * cell + cell / 2 - fx) * tk;
            const ty = fy + (oy + r * cell + cell / 2 - fy) * tk;
            ctx.fillStyle = color; ctx.globalAlpha = 0.12 * (1 - k / 4);
            ctx.beginPath(); ctx.arc(tx, ty, cell * 0.16, 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
      }
      // 撞车抖动：整体偏移一点
      if (o.shake) {
        x += Math.sin(o.shake.t * 40) * 3 * (1 - o.shake.t);
        y += Math.cos(o.shake.t * 33) * 2 * (1 - o.shake.t);
      }
      ctx.fillStyle = color;
      ctx.globalAlpha = done ? 0.4 : 1;
      ctx.beginPath(); ctx.arc(x, y, cell * 0.28, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y);
      // 车下面小字：去哪个口
      ctx.fillStyle = color; ctx.globalAlpha = 0.85; ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.fillText(done ? '到了' : ('→' + (label === 'A' ? '口1' : '口2')), x, y + cell * 0.42);
      ctx.globalAlpha = 1;
      // 行驶方向小箭头：从上一格指向这一格（移动中或刚移动完时）
      if (o.move && fromPos != null && fromPos !== pos) {
        const fr = Math.floor(fromPos / N), fc = fromPos % N;
        const fx = ox + fc * cell + cell / 2, fy = oy + fr * cell + cell / 2;
        const dx = (ox + c * cell + cell / 2) - fx, dy = (oy + r * cell + cell / 2) - fy;
        const len = Math.hypot(dx, dy);
        if (len > 0.5) {
          const ux = dx / len, uy = dy / len;
          const ax = x + ux * cell * 0.40, ay = y + uy * cell * 0.40;
          const aw = 7;
          ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.globalAlpha = 0.95;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - ux * aw - uy * aw * 0.7, ay - uy * aw + ux * aw * 0.7);
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - ux * aw + uy * aw * 0.7, ay - uy * aw - ux * aw * 0.7);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
    };
    drawAgv(s1, COL.acc, 'A', done1, o.move ? o.move.f1 : null);
    drawAgv(s2, COL.blue, 'B', done2, o.move ? o.move.f2 : null);

    // 达标徽章：两台都送到
    if (o.done) {
      const bw = 100, bh = 24, bx4 = w / 2 - bw / 2, by4 = h - 28;
      ctx.fillStyle = `rgba(53,208,127,${0.92 * o.done})`;
      ctx.beginPath(); ctx.roundRect(bx4, by4, bw, bh, 12); ctx.fill();
      ctx.fillStyle = '#06210f'; ctx.font = 'bold 11px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('✓ 两台都送到', w / 2, by4 + bh / 2 + 1);
    }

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

  function renderHistory() {
    const box = $('agvGens');
    if (!box) return;
    box.innerHTML = history.map((h, i) => `<button type="button" class="st${viewNo === i ? ' on' : ''}" data-step="${i}">${i + 1}</button>`).join('');
    box.querySelectorAll('button[data-step]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.step;
        viewNo = i;
        const snap = history[i];
        s1 = snap.s1; s2 = snap.s2; done1 = snap.done1; done2 = snap.done2;
        steps = snap.steps; total = snap.total; delivered = snap.delivered;
        $('agvWhat').innerHTML = `<span class="big">回看第 ${i + 1} 步</span>` + snap.msg + '<br><span class="mini">点「走一步」回到最新一步继续。</span>';
        drawBoard(); refresh(); renderHistory();
      });
    });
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

  /* ---------- 走一步（缓动移动 + 拖尾 + 撞车抖动） ---------- */
  async function step() {
    if (busy) return;
    busy = true;
    if (viewNo != null) {
      const last = history[history.length - 1];
      s1 = last.s1; s2 = last.s2; done1 = last.done1; done2 = last.done2;
      steps = last.steps; total = last.total; delivered = last.delivered;
      viewNo = null;
    }
    if (done1 && done2) initPositions();
    const f1 = s1, f2 = s2;            // 旧位置
    const sCur = s1 * ag.N + s2;
    const a = ag.choose(sCur);
    const res = ag.step(sCur, a);
    ag.update(sCur, a, res.r, res.s2);
    const was1 = done1, was2 = done2;
    s1 = res.p1; s2 = res.p2;
    total += res.r; steps++;
    if (!was1 && s1 === g1) { done1 = true; delivered++; }
    if (!was2 && s2 === g2) { done2 = true; delivered++; }
    const msg = `第 <b>${steps}</b> 步：A 到 (${Math.floor(s1 / N)},${s1 % N})，B 到 (${Math.floor(s2 / N)},${s2 % N})` +
      `，这步奖励 <b>${res.r.toFixed(2)}</b>${res.r > 0.5 ? '（到口了！）' : res.r < -0.4 ? '（撞车 −0.5）' : ''}` +
      `<br><span class="mini">每走一步，就按这一步的奖励更新一格 Q 表。</span>`;
    $('agvWhat').innerHTML = msg;
    history.push({ s1, s2, done1, done2, steps, total, delivered, msg });
    const crashed = res.r < -0.4;
    // 移动动画（缓出）
    await raf(260, (t) => drawBoard({ move: { t: easeOut(t), f1, f2 } }));
    if (crashed) await raf(260, (t) => drawBoard({ shake: { t } }));   // 撞车抖动
    if (done1 && done2) await raf(500, (t) => drawBoard({ done: Math.sin(t * Math.PI) }));
    drawBoard(done1 && done2 ? { done: 1 } : {});
    refresh(); renderHistory();
    busy = false;
  }

  /* ---------- 连放：一直走到都送达 ---------- */
  async function autoRun() {
    if (busy) return;
    busy = true;
    let guard = 0;
    while (guard++ < 400 && !(done1 && done2)) {
      const f1 = s1, f2 = s2;
      const sCur = s1 * ag.N + s2;
      const a = ag.choose(sCur);
      const res = ag.step(sCur, a);
      ag.update(sCur, a, res.r, res.s2);
      const was1 = done1, was2 = done2;
      s1 = res.p1; s2 = res.p2;
      total += res.r; steps++;
      if (!was1 && s1 === g1) { done1 = true; delivered++; }
      if (!was2 && s2 === g2) { done2 = true; delivered++; }
      history.push({ s1, s2, done1, done2, steps, total, delivered,
        msg: `第 ${steps} 步：A 到 (${Math.floor(s1 / N)},${s1 % N})，B 到 (${Math.floor(s2 / N)},${s2 % N})，奖励 ${res.r.toFixed(2)}` });
      refresh(); renderHistory();
      // 每步：缓动移动 + （撞车时）抖动
      await raf(150, (t) => drawBoard({ move: { t: easeOut(t), f1, f2 } }));
      if (res.r < -0.4) await raf(150, (t) => drawBoard({ shake: { t } }));
      drawBoard();
    }
    if (done1 && done2) $('agvWhat').innerHTML = `<span class="big">都送到了</span>用了 <b>${steps}</b> 步，总奖励 <b>${total.toFixed(2)}</b>。`;
    busy = false;
  }

  function reset() {
    ag = makeAgv();
    history = []; viewNo = null;
    initPositions();
    pretrain(300);
    $('agvWhat').innerHTML = '<span class="big">初始</span>两台 AGV，A 去口1、B 去口2。点「走一步」看它们一格一格挪，<b>互相别撞上</b>。';
    drawBoard(); refresh(); renderHistory();
  }

  $('agvStepBtn').addEventListener('click', step);
  $('agvAuto').addEventListener('click', autoRun);
  $('agvReset').addEventListener('click', reset);
  window.addEventListener('resize', drawBoard);

  ag = makeAgv();
  history = []; viewNo = null;
  initPositions();
  pretrain(300);
  $('agvWhat').innerHTML = '<span class="big">初始</span>两台 AGV，A 去口1、B 去口2。点「走一步」看它们一格一格挪，<b>互相别撞上</b>。';
  drawBoard(); refresh(); renderHistory();
  return {};
})();
