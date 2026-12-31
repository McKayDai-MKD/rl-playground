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
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('dstTabA', () => { active = 0; refresh(); });
  bind('dstTabB', () => { active = 1; refresh(); });
  bind('dstTabC', () => { active = 2; refresh(); });
  bind('dstTabD', () => { active = 3; refresh(); });
  bind('dstReset', () => { resA = null; resB = null; resC = null; seen = [false, false, false]; active = 0; refresh(); });
  bind('dstPlay', playAnim);

  refresh();
  return { d, refresh };
})();

export default DIST;
