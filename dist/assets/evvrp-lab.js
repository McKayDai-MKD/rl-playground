import { makeEvVrp } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 29 EV·带电量的路线 ==
   6 个客户：不能只看里程最短，还要「跑得完」。
   真答案：穷举 6! × 2（是否中途充电）= 1440 种；对照：最近邻贪心。
   画布：仓库 + 6 客户 + 充电站，地图上的路线连线，电量条按需要显示。
   ========================================================================= */

const VRP = (() => {
  const board = $('vrpBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const vrp = makeEvVrp();

  let best = null, greedy = null, bestKm = null;
  let viewing = null;
  let steps = [];
  let busy = false;
  let hoverIdx = -1;
  let soh = 100;               // 电池健康度（%）：SOH<85 → 有效续航线性打折（SOH 联动）
  const sohF = () => (soh < 85 ? 0.75 + 0.25 * Math.max(0, Math.min(1, (soh - 65) / 20)) : 1);
  const effRange = () => vrp.cfg.range * sohF();

  /* ---------- 地图坐标归一到画布 ---------- */
  function bbox() {
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    const all = [vrp.depot, vrp.station, ...vrp.customers];
    for (const p of all) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    return { minX, maxX, minY, maxY };
  }

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const cur = viewing != null ? steps[viewing] : null;
    const route = cur || (best ? { ...best, type: 'best' } : null);

    const pad = 30;
    const bb = bbox();
    const sx = (x) => pad + (x - bb.minX) / (bb.maxX - bb.minX || 1) * (w - pad * 2);
    const sy = (y) => h - pad - (y - bb.minY) / (bb.maxY - bb.minY || 1) * (h - pad * 2 - 24);
    const P = (p) => ({ x: sx(p.x), y: sy(p.y) });

    // 标题
    ctx.fillStyle = COL.text3; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(route ? `当前路线（${route.type === 'best' ? '穷举最优' : '贪心'}）：${route.order.filter(Boolean).map((o) => 'ABCDEF'[o - 1]).join(' → ')}` : '还没算过——点「穷举最优」', pad, 20);
    ctx.textAlign = 'right';
    ctx.fillStyle = route ? (route.feasible ? COL.ok : COL.acc) : COL.text3;
    ctx.fillText(route ? (route.feasible ? '✓ 可行' : '✗ 电量不够') : '', w - pad, 20);

    // 路线（点集顺序）
    if (route) {
      const order = route.order;
      const chain = [vrp.depot, ...order.map((id) => vrp.customers[id - 1]), vrp.depot];
      // 若 route 标记需要充电：在路线中间插入一次充电站（近似：路线上标一个「⚡」）
      ctx.strokeStyle = 'rgba(238,241,246,.35)'; ctx.lineWidth = 2; ctx.beginPath();
      chain.forEach((p, i) => { const q = P(p); if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y); });
      ctx.stroke();
      // 充电站标记（如果充电）
      if (route.charged) {
        const q = P(vrp.station);
        ctx.fillStyle = COL.blue; ctx.beginPath(); ctx.arc(q.x, q.y, 10, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#0a0b0e'; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('⚡', q.x, q.y + 1);
      }
      // ============ 车 + 每段电量（让「电量够不够」看得见） ============
      // 每段画一个「电量小条」：满格 = 本次可跑里程，走一段就掉一点。
      const effKm = effRange();
      // 小车图标画在出发点（仓库）
      const car = P(vrp.depot);
      ctx.fillStyle = COL.warn;
      ctx.beginPath(); ctx.roundRect(car.x - 16, car.y - 22, 16, 10, 3); ctx.fill();
      ctx.beginPath(); ctx.roundRect(car.x, car.y - 18, 8, 8, 2); ctx.fill();
      ctx.fillStyle = '#0a0b0e';
      ctx.beginPath(); ctx.arc(car.x - 12, car.y - 11, 2.4, 0, Math.PI * 2); ctx.arc(car.x + 4, car.y - 11, 2.4, 0, Math.PI * 2); ctx.fill();
      // 电量：从 100% 起，每段减 (段长 / eff) * 100；充电后回到 80%
      let soc = 100, px = vrp.depot.x, py = vrp.depot.y;
      const legs = [];
      for (const id of order) { const c = vrp.customers[id - 1]; legs.push({ from: { x: px, y: py }, to: c, km: Math.hypot(c.x - px, c.y - py) }); px = c.x; py = c.y; }
      legs.push({ from: { x: px, y: py }, to: vrp.depot, km: Math.hypot(vrp.depot.x - px, vrp.depot.y - py) });
      legs.forEach((lg, i) => {
        const qa = P(lg.from), qb = P(lg.to);
        // 段中点的小电池条（长度=本段消耗占满电的比例）
        const mx = (qa.x + qb.x) / 2, my = (qa.y + qb.y) / 2;
        const used = Math.min(1, lg.km / effKm);
        ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fillRect(mx - 12, my - 3, 24, 5);
        ctx.fillStyle = used > 0.5 ? COL.acc : used > 0.25 ? COL.warn : COL.ok;
        ctx.fillRect(mx - 12, my - 3, 24 * used, 5);
      });
      // 充电时在充电站旁标「+80%」
      if (route.charged) {
        const q = P(vrp.station);
        ctx.fillStyle = COL.blue; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText('充电 +80%', q.x + 12, q.y);
      }
    }   // ← 补 if (route) 的闭合
    // 仓库
    const dq = P(vrp.depot);
    ctx.fillStyle = COL.ok; ctx.beginPath(); ctx.arc(dq.x, dq.y, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0a0b0e'; ctx.font = '700 9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('仓', dq.x, dq.y + 1);

    // 客户
    vrp.customers.forEach((c, i) => {
      const q = P(c); const inRoute = route && route.order.includes(i + 1);
      ctx.beginPath(); ctx.arc(q.x, q.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = inRoute ? COL.acc : COL.text2; ctx.fill();
      ctx.fillStyle = '#0a0b0e'; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(c.id, q.x, q.y + 1);
    });

    // 底部：电量条（示意本次旅途满电可跑 range，充电后补齐）
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`满电续航 ${Math.round(effRange() * 10) / 10} km${soh < 85 ? `（SOH ${soh}% 打折）` : ''}　充电站只此一个`, pad, h - 8);
    ctx.textAlign = 'right';
    ctx.fillText(route ? `总成本 ${Math.round(route.total)}` : '点「穷举最优」看真答案', w - pad, h - 8);
  }

  /* ---------------- 读数 ---------------- */
  function refresh() {
    const cur = viewing != null ? steps[viewing] : null;
    const r = cur || best;
    if (r) {
      $('vrpCost').textContent = Math.round(r.total) + ' 元';
      $('vrpOrder').textContent = (cur ? cur.label : (r === greedy ? '贪心 ' : '最优 ')) + r.order.filter(Boolean).map((o) => 'ABCDEF'[o - 1]).join('→');
      $('vrpCharge').textContent = r.charged ? '是（中途 1 次）' : '否';
      if ($('vrpTime')) $('vrpTime').textContent = (r.timeMin != null ? r.timeMin + ' 分' : '—');
      if ($('vrpLate')) $('vrpLate').textContent = Math.round(r.late || 0) + ' 分';
      const st = $('vrpState');
      if (st) { st.textContent = r.feasible ? '✓ 可行' : '✗ 电量不够'; st.style.color = r.feasible ? 'var(--ok)' : 'var(--acc)'; }
    } else {
      $('vrpCost').textContent = '—'; $('vrpOrder').textContent = '—'; $('vrpCharge').textContent = '—';
    }
    const cmp = $('vrpCompare');
    const bt = vrp.bruteForceByTime ? vrp.bruteForceByTime({ fleetSoh: soh }) : null;
    const bd = best;
    if ($('vrpSohO')) $('vrpSohO').textContent = soh + '%';
    if ($('vrpSohNote')) {
      $('vrpSohNote').innerHTML = soh < 85
        ? `SOH <b>${soh}%</b>：有效续航从 ${vrp.cfg.range} km 折成 <b>${Math.round(effRange() * 10) / 10} km</b>——老电池满电跑不到标称里程，「最便宜的那条路」会换。`
        : `SOH 低于 85% → 有效续航线性打折（85% 时 100%，65% 时 75%）。当前 ${soh}%，续航 ${vrp.cfg.range} km。`;
    }
    if (bt && bd) {
      const bkm = bestKm;   // 按「最短里程」选出来的那条（bruteForce 的 bestKm 字段）
      const same = bd && bt && bd.order.join() === bt.order.join();
      const lateTxt = (x) => `晚到 ${Math.round(x.late || 0)} 分`;
      $('vrpTimeNote').innerHTML = same
        ? `<span class="mini">本图「成本最优」与「时间最优」是<b>同一条路线</b>（${bt.km.toFixed(1)} km · ${bt.timeMin} 分钟）——换个时间窗它们就会分叉。</span>`
        : `<span class="mini"><b>三个目标，三条路线</b>：<br>「最短里程」= ${bkm ? bkm.km.toFixed(1) : '—'} km（${bkm ? bkm.timeMin : '—'} 分钟，${bkm ? lateTxt(bkm) : ''}）　→　「最短时间」= ${bt.km.toFixed(1)} km（${bt.timeMin} 分钟，${lateTxt(bt)}）<br>「成本最优」= ${bd.km.toFixed(1)} km（${bd.timeMin} 分钟，${lateTxt(bd)}）——按「里程 + 充电罚 + 晚到分钟×0.8 元」选出来的。</span>`;
    }
    if (cmp) {
      if (best && greedy) {
        const diff = Math.round(greedy.total - best.total);
        cmp.innerHTML = `穷举最优 <b>${Math.round(best.total)}</b> 元　最近邻贪心 <b>${Math.round(greedy.total)}</b> 元 ` +
          (diff > 0 ? `<span style="color:var(--acc)">贪心多花 ${diff} 元</span>` : diff === 0 ? '<span style="color:var(--ok)">一样</span>' : `<span style="color:var(--ok)">贪心更便宜 ${-diff} 元</span>`) +
          `　<span class="mini">（穷举 1440 种排法要筛一遍才算得出最优，贪心只看眼前最近的一家）</span>`;
      } else cmp.innerHTML = '';
    }
    $('vrpWhat').innerHTML = r
      ? `<b>${cur ? '回看' : (r === best ? '穷举最优' : '当前路线')}</b>：顺序 <b>${r.order.filter(Boolean).map((o) => 'ABCDEF'[o - 1]).join(' → ')}</b>，总成本 <b>${Math.round(r.total)}</b> 元（里程 ${r.km.toFixed(1)} 元 + 充电罚 ${r.charged ? 12 : 0} 元 + 晚到 ${Math.round(r.late || 0)} 分钟 × 0.8 = ${Math.round(r.lateCost || 0)} 元）。` +
        `<br><span class="mini">${r.charged ? '中途在充电站补了一次电，所以跑得完。' : '全程没充电也跑得完——但换一条更短的路可能就不行了。'}</span>`
      : '<b>还没算过。</b>点「穷举最优」看真答案，点「最近邻贪心」看「只看眼前最近」怎么会多花钱。';
    drawBoard();
    paintSteplist();
  }

  function paintSteplist() {
    const box = $('vrpSteps'); if (!box) return;
    box.innerHTML = steps.map((st, i) => {
      const cls = 'st' + (viewing === i ? ' on' : '') + (st.feasible ? '' : ' bad');
      return `<button type="button" class="${cls}" data-step="${i}">${st.label || ''}${st.feasible ? '✓' : '✗'} ${Math.round(st.total)} 元</button>`;
    }).join('');
  }

  /* ---------------- 按钮 ---------------- */
  function runBrute() {
    if (busy) return; busy = true;
    const b = vrp.bruteForce({ fleetSoh: soh });
    best = b.best;
    bestKm = b.bestKm;
    if (best) { steps = [{ ...best, label: '穷举 ', i: 0 }]; viewing = null; }
    refresh(); busy = false;
  }
  function runGreedy() {
    if (busy) return; busy = true;
    const order = vrp.nearestGreedy();
    const r = vrp.evaluate(order, true, { fleetSoh: soh });
    greedy = { order, ...r };
    steps.push({ order, ...r, label: '贪心 ', i: steps.length });
    viewing = null; refresh(); busy = false;
  }
  function resetAll() {
    best = null; greedy = null; bestKm = null; viewing = null; steps = []; soh = 100;
    if ($('vrpSoh')) $('vrpSoh').value = '100';
    refresh();
  }

  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('vrpBrute', runBrute);
  bind('vrpGreedy', runGreedy);
  bind('vrpReset', resetAll);
  const sohSl = $('vrpSoh');
  if (sohSl) sohSl.addEventListener('input', (e) => { soh = +e.target.value; best = null; greedy = null; bestKm = null; viewing = null; refresh(); });
  const list = $('vrpSteps');
  if (list) list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]'); if (!b) return;
    const i = +b.dataset.step; viewing = viewing === i ? null : i; refresh();
  });

  refresh();
  return { vrp, refresh, drawBoard };
})();

export default VRP;
