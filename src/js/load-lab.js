import { makeLoadRL } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 11 RL·装车序贯决策 ==
   一次放一个托盘：RL 走一步就得到一步奖励（是否合规），并立刻更新 Q 表。
   画布：车厢 + 3 个位子（被放满后显示托盘号与重量），底部读数「合规/违规」。
   按钮：走一步（逐步看），连放一车（放满一车，训练一次），重来（清空 Q 重新学）。
   ========================================================================= */

const LOAD = (() => {
  const board = $('loadBoard');
  const ctx = board.getContext('2d');
  let rl = makeLoadRL();
  let s = 0, d = 0;          // 当前状态：已摆位子位图、已放托盘位图
  let total = 0;
  let bad = 0;
  let done = 0;
  let stepSeq = [];         // 本车已放的记录 [{a, r, pi}]
  let lastReward = null;
  let busy = false;
  let steps = [];       // 每一步的快照：{s, d, total, bad, done, stepSeq, lastReward}
  let viewNo = null;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  /* ---------- 画布 ---------- */
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const n = rl.nSlots;
    const padX = 18, padTop = 46, padBottom = 86;
    const boxY = padTop, boxH = h - padTop - padBottom;
    const boxX = padX, boxW = w - padX * 2;

    // 车厢
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(boxX, boxY, boxW, boxH, 10); ctx.stroke();
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('车头', boxX + 4, boxY - 10);
    ctx.textAlign = 'right';
    ctx.fillText('车门', boxX + boxW - 4, boxY - 10);

    const sbw = 74, sbh = 56;
    for (let a = 0; a < n; a++) {
      const sl = rl.slots[a];
      const cx = boxX + 14 + sl.x * (boxW - 28);
      const cy = boxY + boxH / 2;
      const placed = (s & (1 << a)) !== 0;
      ctx.fillStyle = 'rgba(255,255,255,.03)';
      ctx.strokeStyle = placed ? COL.line2 : COL.line;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(cx - sbw / 2, cy - sbh / 2, sbw, sbh, 8);
      ctx.fill(); ctx.stroke();
      if (placed) {
        // 找到这个位子放的是第几张托盘
        const rec = stepSeq.find((r) => r.a === a);
        const pi = rec ? rec.pi : 0;
        const pa = rl.pallets[pi];
        ctx.fillStyle = 'rgba(90,162,255,.22)';
        ctx.beginPath(); ctx.roundRect(cx - sbw / 2 + 4, cy - sbh / 2 + 4, sbw - 8, sbh - 8, 6); ctx.fill();
        ctx.fillStyle = COL.text; ctx.font = 'bold 14px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('P' + (pi + 1), cx, cy - 8);
        ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.fillStyle = COL.text2;
        ctx.fillText(pa.kg + 'kg', cx, cy + 8);
        ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
        ctx.fillText('卸' + pa.stop, cx, cy + 20);
      } else {
        ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('空位', cx, cy);
      }
      // 位子编号
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText('位' + (a + 1), cx, cy + sbh / 2 + 4);
    }

    // 待装托盘清单（车厢下方）：让读者一开始就知道「要放的是什么」
    const listY = boxY + boxH + 30;
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('待装托盘：', boxX, listY + 9);
    const lx0 = boxX + 58;
    const lw = 96;
    for (let p = 0; p < rl.nPallets; p++) {
      const pa = rl.pallets[p];
      const used = (d & (1 << p)) !== 0;
      const x = lx0 + p * (lw + 8);
      ctx.fillStyle = used ? 'rgba(90,162,255,.10)' : 'rgba(255,255,255,.03)';
      ctx.strokeStyle = used ? 'rgba(90,162,255,.35)' : COL.line;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(x, listY - 6, lw, 26, 5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = used ? COL.text3 : COL.text;
      ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText('P' + (p + 1), x + 6, listY + 7);
      ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.fillStyle = used ? COL.text3 : COL.text2;
      ctx.fillText(pa.kg + 'kg 卸' + pa.stop, x + 26, listY + 7);
    }

    // 底部：剩余托盘 / 读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`累计奖励 ${total}　违规 ${bad}　已放 ${done}/${n}`, boxX, 24);
    if (lastReward != null) {
      ctx.fillStyle = lastReward > 0 ? COL.ok : COL.acc;
      ctx.textAlign = 'right';
      ctx.fillText(lastReward > 0 ? '这步 +1 合规' : '这步 −1 违规', w - boxX, 24);
    }
  }

  function refresh() {
    $('loadDone').textContent = done + ' / ' + rl.nSlots;
    $('loadReward').textContent = String(total);
    $('loadBad').textContent = String(bad);
  }

  function renderSteps() {
    const box = $('loadGens');
    if (!box) return;
    box.innerHTML = steps.map((st, i) => `<button type="button" class="st${viewNo === i ? ' on' : ''}" data-step="${i}">${i + 1}</button>`).join('');
    box.querySelectorAll('button[data-step]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.step;
        viewNo = i;
        const snap = steps[i];
        // 回看：把画布状态还原到这一步
        s = snap.s; d = snap.d; total = snap.total; bad = snap.bad; done = snap.done;
        stepSeq = snap.stepSeq.slice(); lastReward = snap.lastReward;
        $('loadWhat').innerHTML = `<span class="big">回看第 ${i + 1} 步</span>已放 ${done}/${rl.nSlots}，累计奖励 ${total}，违规 ${bad}。` +
          `<br><span class="mini">点「走一步」回到最新一步继续。</span>`;
        drawBoard(); refresh(); renderSteps();
      });
    });
  }

  /* ---------- 走一步 ---------- */
  function step() {
    if (busy) return;
    if (viewNo != null) {
      const last = steps[steps.length - 1];
      s = last.s; d = last.d; total = last.total; bad = last.bad; done = last.done;
      stepSeq = last.stepSeq.slice(); lastReward = last.lastReward; viewNo = null;
    }
    const NP = 1 << rl.nPallets;
    if (d === NP - 1) {
      // 已放满 → 重新来一车（清空当前状态，不清 Q 表，继续用学到的 Q）
      s = 0; d = 0; total = 0; bad = 0; done = 0; stepSeq = []; lastReward = null;
    }
    const a = rl.choose(s, d);
    const r2 = rl.reward(s, d, a);
    const pi = rl.nextPallet(s, d);
    const upd = rl.update(s, d, a, r2);   // {before, after, target}
    stepSeq.push({ a, r: r2, pi });
    s |= (1 << a);
    d |= (1 << pi);
    total += r2;
    if (r2 < 0) bad++;
    done++;
    lastReward = r2;
    $('loadWhat').innerHTML = `第 <b>${done}</b> 张托盘 <b>P${pi + 1}</b>（${rl.pallets[pi].kg}kg，卸${rl.pallets[pi].stop}）` +
      ` 放进 <b>位${a + 1}</b>：${r2 > 0 ? '<span style="color:var(--ok)">合规 +1</span>' : '<span style="color:var(--acc)">违规 −1</span>'}` +
      `<br><span class="mini">这一格的 Q：<b>${upd.before.toFixed(2)} → ${upd.after.toFixed(2)}</b>` +
      `（奖励 ${r2 > 0 ? '+1' : '−1'} 加上下一格的最好值 × 0.9，再挪 30%）</span>` +
      `<br><span class="mini">每走一步，就按这一格的奖励更新 Q 表——下次同一局面会更倾向好位子。</span>`;
    steps.push({ s, d, total, bad, done, stepSeq: stepSeq.slice(), lastReward });
    drawBoard();
    refresh();
    renderSteps();
  }

  /* ---------- 连放一车（放完到 满，训练完整一车）---------- */
  function rolloutFull() {
    if (busy) return;
    // 先看是否已经放满
    const NP = 1 << rl.nPallets;
    if (d === NP - 1) { s = 0; d = 0; total = 0; bad = 0; done = 0; stepSeq = []; lastReward = null; }
    busy = true;
    const res = rl.rollout();
    // rollout 是内部状态推演；为让画布也能看到结果，重放一次这些动作到画布状态
    s = 0; d = 0; total = 0; bad = 0; done = 0; stepSeq = []; lastReward = null;
    for (const rec of res.seq) {
      s |= (1 << rec.a);
      d |= (1 << rec.pi);
      total += rec.r;
      if (rec.r < 0) bad++;
      done++;
      stepSeq.push(rec);
    }
    lastReward = res.seq.length ? res.seq[res.seq.length - 1].r : null;
    $('loadWhat').innerHTML = `<span class="big">放完一车</span>这一车总奖励 <b>${total}</b>（合规 ${done - bad}，违规 ${bad}）。` +
      `<br><span class="mini">RL 在一车里走了 ${done} 步，每一步都更新了 Q 表；多来几车，好位子的分值会越来越稳。</span>`;
    drawBoard();
    refresh();
    busy = false;
  }

  let seedCounter = 1;
  function reset() {
    rl = makeLoadRL({ seed: seedCounter++ });
    s = 0; d = 0; total = 0; bad = 0; done = 0; stepSeq = []; lastReward = null; steps = []; viewNo = null;
    $('loadWhat').innerHTML = '<span class="big">初始</span>3 个位子、3 张托盘，还没放。点「走一步」放一张，或「连放一车」一次放完（顺便训练 Q 表）。';
    drawBoard();
    refresh();
    renderSteps();
  }

  $('loadStepBtn').addEventListener('click', step);
  $('loadAuto').addEventListener('click', rolloutFull);
  $('loadReset').addEventListener('click', reset);
  window.addEventListener('resize', drawBoard);

  reset();
  return {};
})();
