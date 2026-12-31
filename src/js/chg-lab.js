import { makeChgSchedule } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 28 EV·充电排班 ==
   4 辆车抢 2 个充电桩：每辆要充 need 个时段、有最晚充完时刻；
   同一时刻一个桩只服务一辆车（硬约束）。
   穷举 = 真答案（6400 种排法，1320 种合法）；GA = 够好解对照（带惩罚）。
   画布：2 个桩 × 5 个时段的时间轴色块；点色块循环安排。
   ========================================================================= */

const CHG = (() => {
  const board = $('chgBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const chg = makeChgSchedule();

  let plan = chg.cfg.trucks.map((t, i) => ({ c: i % chg.nC, start: 0 }));
  let viewing = null;
  let steps = [];
  let best = null, ga = null;
  let busy = false;

  const COLORS = [COL.acc, COL.blue, COL.ok, COL.warn, '#a78bfa'];
  const SHORT = chg.cfg.trucks.map((t) => t.id.replace('T', '') + '车');

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  /* ---------------- 画布 ---------------- */
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const cur = viewing != null ? steps[viewing] : null;
    const p = cur ? cur.plan : plan;
    const r = chg.evaluate(p);

    const padX = 40, topY = 46;
    const leftLab = 34, colW = (w - padX * 2) / chg.nS;
    const rowH = (h - topY - 84) / chg.nC;

    // 顶部电价
    ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COL.text3; ctx.textAlign = 'left';
    ctx.fillText('电价（元/kWh）', 6, 22);
    for (let s = 0; s < chg.nS; s++) {
      const x = padX + leftLab + s * colW;
      ctx.fillStyle = chg.cfg.price[s] >= 0.45 ? COL.acc : COL.text3;
      ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      ctx.fillText(chg.cfg.price[s].toFixed(2), x + colW / 2, 22);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(chg.cfg.slots[s].label, x + colW / 2, 34);
    }

    // 桩行
    for (let c = 0; c < chg.nC; c++) {
      const y = topY + c * rowH;
      ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(chg.cfg.chargers[c], 6, y + rowH / 2);
      // 格子
      for (let s = 0; s < chg.nS; s++) {
        const x = padX + leftLab + s * colW;
        const tid = r.occ[c][s];
        ctx.fillStyle = 'rgba(255,255,255,.03)';
        ctx.fillRect(x + 2, y + 4, colW - 4, rowH - 8);
        ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
        ctx.strokeRect(x + 2, y + 4, colW - 4, rowH - 8);
        if (tid !== null) {
          const col = COLORS[tid % COLORS.length];
          ctx.fillStyle = col; ctx.globalAlpha = 0.85;
          ctx.beginPath(); ctx.roundRect(x + 4, y + 6, colW - 8, rowH - 12, 6); ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle = '#0a0b0e'; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(SHORT[tid], x + colW / 2, y + rowH / 2);
        } else {
          // 冲突标记：如果此时段有车但没排上？不做
        }
      }
    }

    // 底部：图例（紧接网格下方，一行一个，长度够用）
    let by = topY + chg.nC * rowH + 8;
    const rowH2 = 15;
    for (let i = 0; i < chg.nT; i++) {
      const t = chg.cfg.trucks[i];
      const start = p[i].start, end = start + t.need;
      const late = end > t.deadline;
      const col = COLORS[i % COLORS.length];
      const yy = by + i * rowH2;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(8, yy + 4, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL.text2; ctx.font = '9.5px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(`${SHORT[i]}${t.soh < chg.cfg.lowSohThreshold ? '（SOH ' + t.soh + '% 限功率）' : ''} 充${t.need}段 → 时段${end} 完（限${t.deadline}）`, 16, yy + 4);
      ctx.fillStyle = late ? COL.acc : COL.ok; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
      ctx.fillText(late ? `迟到 ${end - t.deadline} 段` : '合规', w - 10, yy + 4);
    }
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.fillText('点色块 → 换桩/换时段', w / 2, h - 3);
  }

  /* ---------------- 读数 ---------------- */
  function refresh() {
    const cur = viewing != null ? steps[viewing] : null;
    const r = cur ? chg.evaluate(cur.plan) : chg.evaluate(plan);
    $('chgCost').textContent = Math.round(r.totalCost) + ' 元';
    $('chgElec').textContent = Math.round(r.elec) + ' 元';
    $('chgLate').textContent = r.late + ' 元';
    const st = $('chgState');
    if (st) {
      st.textContent = r.feasible ? '✓ 可行' : `✗ 冲突 ${r.conflict} 处 · 越界 ${r.outOfRange}`;
      st.style.color = r.feasible ? 'var(--ok)' : 'var(--acc)';
    }
    const cmp = $('chgCompare');
    if (cmp) {
      if (best) {
        const diff = Math.round(r.totalCost - best.totalCost);
        cmp.innerHTML = `穷举最优 <b>${Math.round(best.totalCost)}</b> 元　你的方案 <b>${Math.round(r.totalCost)}</b> 元` +
          (r.feasible ? (diff > 0 ? `　<span style="color:var(--acc)">差 ${diff} 元</span>` : diff < 0 ? '　（找到更便宜的）' : '　<span style="color:var(--ok)">一样</span>') : '　<span style="color:var(--acc)">（不可行，先消冲突）</span>') +
          (ga ? `<br><span class="mini">GA 够好解：${Math.round(ga.res.totalCost)} 元 ${ga.res.feasible ? '✓ 合法' : '✗ 有冲突'}——只找「差不多」的，硬约束它管不住；差 ${Math.round(ga.res.totalCost - best.totalCost)} 元</span>` : '') + (best && best.lowSoh ? `<br><span class="mini">SOH 联动：${best.lowSoh} 个时段限功率（3 号车 SOH 72% 只充 8 折）</span>` : '');
      } else cmp.innerHTML = '';
    }
    $('chgWhat').innerHTML = `<b>${cur ? '回看第 ' + (cur.i + 1) + ' 套方案' : '当前排班'}</b>：总费用 <b>${Math.round(r.totalCost)}</b> 元（电费 ${Math.round(r.elec)} + 迟到罚 ${Math.round(r.late)}）` +
      (r.feasible ? '。' : `<span style="color:var(--acc)"> —— 桩冲突 ${r.conflict} 处，同一时刻一个桩只能一辆车。</span>`) +
      (r.lowSoh ? `　<span style="color:var(--warn)">其中 ${r.lowSoh} 个时段是低健康车限功率充电（SOH<85% 只充 8 折）</span>` : '') +
      `<br><span class="mini">「穷举最优」把 6400 种排法搜一遍；「用 GA 找」是同一题的另一条路（带惩罚项，可能不合法）——硬约束（桩冲突）靠穷举保证，不靠罚分碰运气。<br>健康度联动：SOH 低于 85% 的车（这里是 3 号车 72%）只充 8 折电量 → 电费按实充算，所以最优方案会把它往便宜的时段排。</span>`;
    drawBoard();
    paintSteplist();
  }

  function paintSteplist() {
    const box = $('chgSteps'); if (!box) return;
    box.innerHTML = steps.map((st, i) => {
      const cls = 'st' + (viewing === i ? ' on' : '') + (st.res.feasible ? '' : ' bad');
      return `<button type="button" class="${cls}" data-step="${i}">${st.res.feasible ? '✓' : '✗'} ${Math.round(st.res.totalCost)} 元</button>`;
    }).join('');
  }

  /* ---------------- 点色块：改这辆车的桩/时段 ---------------- */
  function onCanvasClick(e) {
    const rect = board.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const w = rect.width, h = rect.height;
    const padX = 40, topY = 46, leftLab = 34, colW = (w - padX * 2) / chg.nS, rowH = (h - topY - 46) / chg.nC;
    const c = Math.floor((y - topY) / rowH);
    const s = Math.floor((x - padX - leftLab) / colW);
    if (c < 0 || c >= chg.nC || s < 0 || s >= chg.nS) return;
    if (y < topY || y > topY + chg.nC * rowH) return;
    // 谁占着这个格子？改它的方案
    const r = chg.evaluate(plan);
    const tid = r.occ[c][s];
    if (tid === null || tid === undefined) return;
    viewing = null;
    const t = chg.cfg.trucks[tid];
    const maxStart = chg.nS - t.need;
    // 循环：换桩（c+1），换到桩数上限后再换起点
    let { c: nc, start } = plan[tid];
    nc = nc + 1;
    if (nc >= chg.nC) { nc = 0; start = start + 1; if (start > maxStart) start = 0; }
    plan[tid] = { c: nc, start };
    refresh();
  }
  board.addEventListener('click', onCanvasClick);

  /* ---------------- 按钮 ---------------- */
  function runBrute() {
    if (busy) return; busy = true;
    best = chg.bruteForce().best;
    if (best) { plan = best.plan.map((p) => ({ c: p.c, start: p.start })); viewing = null; steps.push({ plan: plan.map((p) => ({ ...p })), res: chg.evaluate(plan), i: steps.length }); }
    refresh(); busy = false;
  }
  function runGA() {
    if (busy) return; busy = true;
    ga = chg.gaRun(1200, 7);
    if (ga.res.feasible) { plan = ga.plan.map((p) => ({ c: p.c, start: p.start })); viewing = null; steps.push({ plan: plan.map((p) => ({ ...p })), res: chg.evaluate(plan), i: steps.length }); }
    refresh(); busy = false;
  }
  function resetAll() {
    plan = chg.cfg.trucks.map((t, i) => ({ c: i % chg.nC, start: 0 })); viewing = null; steps = []; best = null; ga = null;
    refresh();
  }

  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('chgBrute', runBrute);
  bind('chgGA', runGA);
  bind('chgReset', resetAll);
  const list = $('chgSteps');
  if (list) list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]'); if (!b) return;
    const i = +b.dataset.step; viewing = viewing === i ? null : i; refresh();
  });

  refresh();
  return { chg, refresh };
})();

export default CHG;
