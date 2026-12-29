import { makeSort } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 13 RL·分拣格口 ==
   包裹一条条来，每单要立刻选一个格口。格口有容量、满了清空重来；
   高峰期容量会变小（非平稳）→ 奖励一直变，所以它得一直重新试探。
   画布：3 个格子的装载条（绿=空位、黄=将满、红=满），每个包裹选一个格子。
   ========================================================================= */

const SORT = (() => {
  const board = $('sortBoard');
  const ctx = board.getContext('2d');
  let so = makeSort();
  let busy = false;
  let history = [];     // 每步快照：{load, n, total, bad}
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
  // o.drop = {b, t} 包裹落入格口 b；o.flash = {b, t} 满格闪清空；o.peakFlash = t 高峰黄闪
  function drawBoard(o) {
    o = o || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const K = so.K;
    const padX = 18, padTop = 52, padBottom = 42;
    const boxH = h - padTop - padBottom;
    const boxW = (w - padX * 2 - (K - 1) * 14) / K;
    const load = so.load();

    for (let b = 0; b < K; b++) {
      const x = padX + b * (boxW + 14);
      const y = padTop;
      const cap = so.capOf(b);
      let fill = Math.min(1, load[b] / Math.max(1, cap));
      // 装载条缓动：o.fillTween = {b, fill} 时，这一个格口用插值后的 fill
      if (o.fillTween && o.fillTween.b === b) fill = o.fillTween.fill;
      // 格子底
      ctx.fillStyle = 'rgba(255,255,255,.03)';
      ctx.strokeStyle = load[b] >= cap ? COL.acc : COL.line;
      ctx.lineWidth = load[b] >= cap ? 2 : 1;
      ctx.beginPath(); ctx.roundRect(x, y, boxW, boxH, 8);
      ctx.fill(); ctx.stroke();
      // 装载条（从下往上）
      const bh = Math.min(1, fill) * (boxH - 12);
      const col = load[b] >= cap ? 'rgba(255,90,60,.55)' : `rgba(53,208,127,${0.3 + 0.45 * fill})`;
      ctx.fillStyle = col;
      ctx.fillRect(x + 4, y + boxH - 4 - bh, boxW - 8, bh);
      // 格口名
      ctx.fillStyle = COL.text; ctx.font = 'bold 12px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('格口 ' + (b + 1), x + boxW / 2, y - 16);
      ctx.fillStyle = load[b] >= cap ? COL.acc : COL.text2;
      ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.fillText(load[b] + ' / ' + cap, x + boxW / 2, y + 16);

      // 满格闪清空：整格闪一下
      if (o.flash && o.flash.b === b) {
        const t = o.flash.t != null ? o.flash.t : 1;
        ctx.fillStyle = `rgba(255,90,60,${0.35 * (1 - t)})`;
        ctx.beginPath(); ctx.roundRect(x, y, boxW, boxH, 8); ctx.fill();
      }
      // 包裹落入：一个亮色小方块从上方掉进格口
      if (o.drop && o.drop.b === b) {
        const t = o.drop.t != null ? o.drop.t : 1;
        const e = 1 - Math.pow(1 - t, 3);
        const dx = x + boxW / 2;
        const dy = y - 20 + e * (boxH * 0.5);
        ctx.fillStyle = 'rgba(255,176,46,.95)';
        ctx.beginPath(); ctx.roundRect(dx - 7, dy - 7, 14, 14, 3); ctx.fill();
        ctx.strokeStyle = COL.warn; ctx.lineWidth = 1.4; ctx.stroke();
      }
    }

    // 传送带：在顶部状态行（y≈20）右侧画一排排队的小包裹
    if (o.queue != null) {
      const qx0 = padX + 140, qy = 20;
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('传送带', qx0, qy + 3);
      // 一排小方块（等待的包裹）
      const bw = 9, gap = 4;
      for (let q = 0; q < o.queue; q++) {
        const qx = qx0 + 38 + q * (bw + gap);
        ctx.fillStyle = q === 0 ? 'rgba(255,176,46,.9)' : 'rgba(255,176,46,.35)';
        ctx.beginPath(); ctx.roundRect(qx, qy - 5, bw, 9, 2); ctx.fill();
      }
    }

    // 顶部状态（高峰黄闪）
    const peak = so.lastPeak;
    if (o.peakFlash) {
      ctx.fillStyle = `rgba(255,176,46,${0.10 * (1 - o.peakFlash)})`;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.fillStyle = peak ? COL.warn : COL.text2;
    ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(peak ? '高峰期' : '平峰', padX, 20);
    ctx.fillStyle = COL.text3;
    ctx.fillText('已分拣 ' + so.n, padX + 70, 20);
    ctx.textAlign = 'right';
    ctx.fillText(peak ? '容量变小了' : '容量正常', w - padX, 20);

    // 老虎机类比：3 个格口 = 3 台老虎机，装满算中奖
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('3 个格口 = 3 台老虎机 · 装满算「中奖」', w / 2, h - 8);

    // 达标徽章：60 个分完
    if (o.done) {
      const bw = 100, bh = 24, bx5 = w / 2 - bw / 2, by5 = 18;
      ctx.fillStyle = `rgba(53,208,127,${0.92 * o.done})`;
      ctx.beginPath(); ctx.roundRect(bx5, by5, bw, bh, 12); ctx.fill();
      ctx.fillStyle = '#06210f'; ctx.font = 'bold 11px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('✓ 60 个分完', w / 2, by5 + bh / 2 + 1);
    }
  }

  function refresh() {
    $('sortCount').textContent = String(so.n);
    let bad = 0;
    const load = so.load();
    for (let b = 0; b < so.K; b++) if (load[b] >= so.capOf(b)) bad++;
    $('sortBad').textContent = String(bad);
  }

  let totalReward = 0, badCount = 0;

  function renderHistory() {
    const box = $('sortGens');
    if (!box) return;
    box.innerHTML = history.map((h, i) => `<button type="button" class="st${viewNo === i ? ' on' : ''}" data-step="${i}">${i + 1}</button>`).join('');
    box.querySelectorAll('button[data-step]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.step;
        viewNo = i;
        const snap = history[i];
        so.restore(snap.load, snap.n);
        totalReward = snap.total;
        $('sortReward').textContent = String(snap.total);
        $('sortWhat').innerHTML = `<span class="big">回看第 ${snap.n} 个包裹</span>格口装载：${snap.load.map((v, b) => (b + 1) + '号' + v).join('、')}。` +
          `<br><span class="mini">点「分一个」回到最新一步继续。</span>`;
        drawBoard({ queue: 5 }); refresh(); renderHistory();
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

  async function oneStep() {
    if (viewNo != null) {
      const last = history[history.length - 1];
      so.restore(last.load, last.n);
      totalReward = last.total;
      $('sortReward').textContent = String(last.total);
      viewNo = null;
    }
    const beforePeak = so.isPeak();
    const res = so.step();
    if (res.r > 0) totalReward += 1; else { totalReward -= 1; badCount++; }
    $('sortReward').textContent = String(totalReward);
    $('sortWhat').innerHTML = `第 <b>${so.n}</b> 个包裹 → 格口 <b>${res.a + 1}</b>：${res.r > 0 ? '<span style="color:var(--ok)">装得下 +1</span>' : '<span style="color:var(--acc)">塞满了 −1</span>（这格清空重来）'}` +
      `<br><span class="mini">${so.isPeak() ? '⚡ 现在是高峰期：格口容量变小，策略得跟着变。' : '平峰：按现在的容量装。'}</span>`;
    history.push({ load: so.load().slice(), n: so.n, total: totalReward, bad: badCount });
    // 动画：包裹落入（若塞满则闪一下清空）
    const wasFull = res.r < 0;
    const capB = so.capOf(res.a);
    const newFill = Math.min(1, so.load()[res.a] / Math.max(1, capB));
    const oldFill = wasFull ? 1 : Math.max(0, newFill - 1 / Math.max(1, capB));
    await raf(260, (t) => drawBoard({ drop: { b: res.a, t: easeOut(t) }, fillTween: { b: res.a, fill: oldFill + (newFill - oldFill) * easeOut(t) }, queue: 5 }));
    if (wasFull) await raf(320, (t) => drawBoard({ flash: { b: res.a, t }, queue: 5 }));
    // 高峰切换：黄闪
    if (beforePeak !== so.isPeak()) await raf(320, (t) => drawBoard({ peakFlash: t, queue: 5 }));
    // 60 个分完 → 达标徽章
    const allDone = so.n >= 60;
    if (allDone) await raf(500, (t) => drawBoard({ done: Math.sin(t * Math.PI), queue: 5 }));
    drawBoard(allDone ? { done: 1, queue: 5 } : { queue: 5 });
    refresh();
    renderHistory();
  }

  async function autoRun() {
    if (busy) return;
    busy = true;
    let guard = 0;
    while (guard++ < 200 && so.n < 60) {
      await oneStep();
    }
    busy = false;
  }

  function reset() {
    so = makeSort();
    totalReward = 0; badCount = 0; history = []; viewNo = null;
    $('sortReward').textContent = '0';
    $('sortWhat').innerHTML = '<span class="big">初始</span>3 个格口，每个能装 3 个包裹。高峰期容量会变小——点「分一个」开始。';
    drawBoard({ queue: 5 }); refresh(); renderHistory();
  }

  $('sortStepBtn').addEventListener('click', () => { if (!busy) oneStep(); });
  $('sortAuto').addEventListener('click', autoRun);
  $('sortReset').addEventListener('click', reset);
  window.addEventListener('resize', drawBoard);

  reset();
  return {};
})();
