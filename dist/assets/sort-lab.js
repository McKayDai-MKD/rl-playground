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
  function drawBoard() {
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
      const fill = Math.min(1, load[b] / Math.max(1, cap));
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
    }

    // 顶部状态
    const peak = so.lastPeak;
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
        drawBoard(); refresh(); renderHistory();
      });
    });
  }

  function oneStep() {
    if (viewNo != null) {
      const last = history[history.length - 1];
      so.restore(last.load, last.n);
      totalReward = last.total;
      $('sortReward').textContent = String(last.total);
      viewNo = null;
    }
    const res = so.step();
    if (res.r > 0) totalReward += 1; else { totalReward -= 1; badCount++; }
    $('sortReward').textContent = String(totalReward);
    $('sortWhat').innerHTML = `第 <b>${so.n}</b> 个包裹 → 格口 <b>${res.a + 1}</b>：${res.r > 0 ? '<span style="color:var(--ok)">装得下 +1</span>' : '<span style="color:var(--acc)">塞满了 −1</span>（这格清空重来）'}` +
      `<br><span class="mini">${so.isPeak() ? '⚡ 现在是高峰期：格口容量变小，策略得跟着变。' : '平峰：按现在的容量装。'}</span>`;
    history.push({ load: so.load().slice(), n: so.n, total: totalReward, bad: badCount });
    drawBoard();
    refresh();
    renderHistory();
  }

  function autoRun() {
    if (busy) return;
    busy = true;
    let guard = 0;
    const tick = () => {
      if (guard++ > 200) { busy = false; return; }
      oneStep();
      if (so.n < 60) setTimeout(tick, 200);
      else busy = false;
    };
    tick();
  }

  function reset() {
    so = makeSort();
    totalReward = 0; badCount = 0; history = []; viewNo = null;
    $('sortReward').textContent = '0';
    $('sortWhat').innerHTML = '<span class="big">初始</span>3 个格口，每个能装 3 个包裹。高峰期容量会变小——点「分一个」开始。';
    drawBoard(); refresh(); renderHistory();
  }

  $('sortStepBtn').addEventListener('click', () => { if (!busy) oneStep(); });
  $('sortAuto').addEventListener('click', autoRun);
  $('sortReset').addEventListener('click', reset);
  window.addEventListener('resize', drawBoard);

  reset();
  return {};
})();
