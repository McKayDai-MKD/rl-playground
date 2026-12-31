import { makeDisturb } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 扰动与协同层 ==
   滚动时域重优化：扰动来了，用同一个穷举求解器再解一次。
   三个环节：A 路线（客户搬家）、B 充电排班（桩被占）、C 路线插单（+1 客户）。
   画布：并排三栏，每栏画「原计划 vs 重规划」的成本对比条。
   ========================================================================= */

const DIST = (() => {
  const board = $('dstBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const d = makeDisturb();

  let active = 0;                  // 0=A 1=B 2=C
  let resA = null, resB = null, resC = null;
  let resT = null;
  let seen = [false, false, false];
  let animT = 1;                   // 0..1 条形生长进度（1=完整）
  let animRaf = 0;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function ensure(i) {
    if (i === 0 && !resA) { resA = d.disturbRoute(); seen[0] = true; }
    if (i === 1 && !resB) { resB = d.disturbCharge(); seen[1] = true; }
    if (i === 2 && !resC) { resC = d.disturbInsert(); seen[2] = true; }
    if (i === 3 && !resT) { resT = d.disturbTime(); seen[3] = true; }
  }

  function summary(i) {
    if (i === 3) {
      const t = resT; const rows = t.scenario.map((x) => [x.label, x.kwh.toFixed(1) + ' kWh']);
      return { title: 'D · 时间累积型扰动（冷链）', sub: '不产生里程，却持续耗电',
        rows: rows.length ? rows : [], extra: 0, saved: 0, unit: 'kWh', isTime: true,
        verdict: '堵车/等待/开门/高温 → 制冷按时间积分，重规划要提前预冷或改派' };
    }
    if (i === 0) {
      const r = resA;
      return {
        title: 'A · 路线配载', sub: '扰动：客户 B 搬家',
        rows: [
          ['原计划（扰动前）', r.before.km.toFixed(1) + ' km'],
          ['原计划直接套新地址', r.oldPlanKmAfter.toFixed(1) + ' km'],
          ['重规划后', r.newBest.km.toFixed(1) + ' km'],
        ],
        extra: r.extra, saved: r.saved, unit: 'km',
      };
    }
    if (i === 1) {
      const r = resB;
      return {
        title: 'B · 充电排班', sub: '扰动：桩 A 时段 0 被占',
        rows: [
          ['原计划（扰动前）', r.before.cost + ' 元'],
          ['原计划直接套新情况', r.oldAtBlocked.feasible ? r.oldAtBlocked.cost + ' 元' : '不合法（冲突）'],
          ['重规划后', r.after.cost + ' 元'],
        ],
        extra: r.extra, saved: r.before.cost - r.after.cost, unit: '元',   // 负数=重排后比原计划多花
        verdict: '原计划不合法',
      };
    }
    const r = resC;
    return {
      title: 'C · 路线 + 临时插单', sub: '扰动：新增客户 G',
      rows: [
        ['原计划（6 点）', r.before.km.toFixed(1) + ' km'],
        ['原计划直接把 G 接到尾', r.append.km.toFixed(1) + ' km'],
        ['重规划后（7 点重排）', r.best.km.toFixed(1) + ' km'],
      ],
      extra: r.extra, saved: r.saved, unit: 'km',
    };
  }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const sm = summary(active);
    const padX = 18;

    ctx.fillStyle = COL.text; ctx.font = '700 13px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(sm.title, padX, 30);
    ctx.fillStyle = COL.acc; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.fillText(sm.sub, padX, 50);

    // 三根横条：原计划 / 直接套 / 重规划
    const vals = sm.rows.map((r) => parseFloat(String(r[1]).replace(/[^\d.]/g, '')) || 0);
    const mx = Math.max(...vals, 1);
    const grow = Math.max(0, Math.min(1, animT));
    const labels = sm.isTime ? sm.rows.map((r) => r[0]) : ['原计划', '直接套', '重规划'];
    const colors = sm.isTime ? [COL.warn, COL.warn, COL.warn, COL.acc] : [COL.text2, COL.acc, COL.ok];
    const y0 = 76, barH = 26, gap = 18, x0 = padX + 70, x1 = w - padX - 60;
    sm.rows.forEach((r, i) => {
      const y = y0 + i * (barH + gap);
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(labels[i], x0 - 8, y + barH / 2);
      ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.roundRect(x0, y, x1 - x0, barH, 6); ctx.fill();
      const bw = Math.max(4, (vals[i] / mx) * (x1 - x0) * grow);
      ctx.fillStyle = colors[i]; ctx.beginPath(); ctx.roundRect(x0, y, bw, barH, 6); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText(String(r[1]), x0 + bw + 8, y + barH / 2);
    });
    // 底部结论
    const by = y0 + 3 * (barH + gap) + 16;
    ctx.fillStyle = COL.ok; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    if (sm.isTime) { ctx.fillStyle = COL.ok; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.fillText(sm.verdict, padX, by); }
    else if (sm.verdict) { ctx.fillStyle = COL.ok; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.fillText(`${sm.verdict} → 重规划多花 ${(-sm.saved).toFixed(1)} ${sm.unit}（但合法）`, padX, by); }
    else { ctx.fillStyle = COL.ok; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.fillText(`重规划省下 ${sm.saved.toFixed(1)} ${sm.unit}`, padX, by); }
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText('同一个求解器重解一次 —— 不是重新训练一个 agent', padX, by + 18);
  }

  function refresh() {
    const i = active;
    ensure(i);
    animT = 1;
    const sm = summary(i);
    $('dstWhat').innerHTML = `<b>${sm.title}</b>　${sm.sub}<br><span class="mini">` +
      (sm.isTime ? sm.rows.map((r) => `${r[0]}：+${r[1]}`).join('　') + '　——时间累积型扰动，制冷按 P_reefer × t 持续耗电，里程不变但成本涨。'
        : `原计划直接套新情况 = ${sm.rows[1][1]}；重规划 = ${sm.rows[2][1]}` + (sm.verdict ? `（${sm.verdict}，重规划多花 ${(-sm.saved).toFixed(1)} ${sm.unit}）` : `（省 ${sm.saved.toFixed(1)} ${sm.unit}）`)) +
      ' 点「扰动」按钮看别的环节。</span>';
    $('dstTabA') && $('dstTabA').classList.toggle('on', i === 0);
    $('dstTabB') && $('dstTabB').classList.toggle('on', i === 1);
    $('dstTabC') && $('dstTabC').classList.toggle('on', i === 2);
    $('dstTabD') && $('dstTabD').classList.toggle('on', i === 3);
    drawBoard();
  }

  function playAnim() {
    ensure(active);
    if (animRaf) cancelAnimationFrame(animRaf);
    animT = 0;
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / 900);
      animT = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      drawBoard();
      if (p < 1) animRaf = requestAnimationFrame(tick);
      else { animT = 1; drawBoard(); animRaf = 0; }
    };
    animRaf = requestAnimationFrame(tick);
  }
  /* ---------------- 连续扰动（30 天累计） ---------------- */
  let every = 1;
  function manyNow() { return d.disturbMany({ days: 30, reoptEvery: every, reoptCostKm: 0.2 }); }
  function drawMany() {
    const b = $('dstManyBoard'); if (!b) return;
    const c = b.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = b.clientWidth || b.width, H = b.clientHeight || b.height;
    if (b.width !== Math.round(W * dpr) || b.height !== Math.round(H * dpr)) { b.width = Math.round(W * dpr); b.height = Math.round(H * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H); c.fillStyle = COL.surface; c.fillRect(0, 0, W, H);
    const m = manyNow();
    const pad = 16;
    c.fillStyle = COL.text; c.font = '700 12px ui-monospace,Menlo,monospace'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.fillText(`30 天累计里程（每天一次路线扰动）`, pad, 20);
    const rows = [
      { k: '固定计划', v: m.fixedTotal, col: COL.acc },
      { k: `每 ${every} 天重解`, v: m.mixTotal, col: COL.ok },
    ];
    const mx = Math.max(rows[0].v, rows[1].v, 1);
    const x0 = pad + 86, x1 = W - pad - 62, bh = 20, gap = 22, y0 = 40;
    rows.forEach((r, i) => {
      const y = y0 + i * (bh + gap);
      c.fillStyle = COL.text2; c.font = '10px ui-monospace,Menlo,monospace'; c.textAlign = 'right'; c.textBaseline = 'middle';
      c.fillText(r.k, x0 - 8, y + bh / 2);
      c.fillStyle = 'rgba(255,255,255,.05)'; c.beginPath(); c.roundRect(x0, y, x1 - x0, bh, 5); c.fill();
      const bw = Math.max(3, (r.v / mx) * (x1 - x0));
      c.fillStyle = r.col; c.beginPath(); c.roundRect(x0, y, bw, bh, 5); c.fill();
      c.fillStyle = COL.text; c.font = '700 10px ui-monospace,Menlo,monospace'; c.textAlign = 'left';
      c.fillText(Math.round(r.v) + ' km', x0 + bw + 6, y + bh / 2);
    });
    c.fillStyle = COL.text3; c.font = '9px ui-monospace,Menlo,monospace'; c.textAlign = 'left';
    c.fillText(`重解 ${m.nReopt} 次 × ${m.reoptCostKm} km；每天扰动省 ${(m.fixedPerDay - m.reoptPerDay).toFixed(1)} km`, pad, H - 8);
  }
  function refreshMany() {
    const m = manyNow();
    if ($('dstEveryO')) $('dstEveryO').textContent = every;
    $('dstManyWhat').innerHTML = `<b>30 天累计</b>：固定计划 <b>${m.fixedTotal.toFixed(0)}</b> km（天天套当初的路线）　每 ${every} 天重解 <b>${m.mixTotal.toFixed(0)}</b> km（重解 ${m.nReopt} 次）` +
      `<br><span class="mini">每天扰动一次时，重解能省 ${(m.fixedPerDay - m.reoptPerDay).toFixed(1)} km/天；但重解本身要人重新排（按 ${m.reoptCostKm} km 等价计入）。天数越多，重解越划算；单次扰动越小、重解成本越高，越该「攒着一起解」。</span>`;
    const cmp = $('dstManyCmp');
    if (cmp) {
      const diff = m.fixedTotal - m.mixTotal;
      cmp.innerHTML = diff > 0
        ? `<span style="color:var(--ok)">每 ${every} 天重解，30 天省 ${diff.toFixed(0)} km</span>`
        : `<span style="color:var(--acc)">每 ${every} 天重解，30 天反而多 ${(-diff).toFixed(0)} km</span>（重解成本盖过了收益）`;
    }
    drawMany();
  }
  const everySl = $('dstEvery');
  if (everySl) everySl.addEventListener('input', (e) => { every = +e.target.value; refreshMany(); });


  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('dstTabA', () => { active = 0; refresh(); });
  bind('dstTabB', () => { active = 1; refresh(); });
  bind('dstTabC', () => { active = 2; refresh(); });
  bind('dstTabD', () => { active = 3; refresh(); });
  bind('dstReset', () => { resA = null; resB = null; resC = null; seen = [false, false, false]; active = 0; refresh(); });
  bind('dstPlay', playAnim);

  refresh();
  refreshMany();
  return { d, refresh };
})();

export default DIST;
