import { $, COL } from './rl-core.js';

/* ================================================================= 板车 · 凑板 ==
   一板车 8–10 位，凑齐整板才发车。
   当前订单 < 一板：等（凑板时间）还是先发（空驶）？
   拖「当前订单」和「每天新来」看：要等几天、空驶成本 vs 等的时间成本。
   ================================================================= */

const MERGE = (() => {
  const board = $('mergeBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  let orders = 5;        // 当前订单
  let daily = 2;         // 每天新来
  let cap = 8;           // 一板几位（8/9/10，行业常见）

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  // 凑板：要等几天（ceil((CAP-orders)/daily)）；空驶成本 vs 等待成本
  function calc() {
    const need = Math.max(0, cap - orders);
    const days = need > 0 ? Math.ceil(need / Math.max(1, daily)) : 0;
    // 成本（教学）：空驶一天 = 800 元；等一天 = 600 元（客户等待/仓储）
    const waitCost = days * 600;
    const goNowCost = 800;               // 不满就发 = 空驶亏 800
    return { need, days, waitCost, goNowCost, cheapest: waitCost <= goNowCost ? '等' : '先发' };
  }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 20;
    const c = calc();

    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`凑板：一板 ${cap} 位`, pad, 20);

    // 一板 8 个位：已占（订单）+ 空位
    const slotW = (w - pad * 2) / cap;
    for (let i = 0; i < cap; i++) {
      const x = pad + i * slotW + 3, y = 40, ww = slotW - 6, hh = 46;
      const filled = i < orders;
      ctx.fillStyle = filled ? 'rgba(90,162,255,.5)' : 'rgba(255,255,255,.05)';
      ctx.strokeStyle = filled ? COL.blue : COL.line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(x, y, ww, hh, 5); ctx.fill(); ctx.stroke();
      if (filled) {
        ctx.fillStyle = COL.text; ctx.font = 'bold 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), x + ww / 2, y + hh / 2);
      }
    }
    // 剩余空位
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(`已凑 ${orders} / ${cap}（还差 ${c.need} 台）`, pad, 110);

    // 等几天
    ctx.fillStyle = c.days > 0 ? COL.warn : COL.ok; ctx.font = '700 13px ui-monospace,Menlo,monospace';
    ctx.fillText(c.days > 0 ? `要等 ${c.days} 天才能凑满` : '已经凑满，可以发车', pad, 140);

    // 两条成本条：等 vs 先发
    const rows = [
      { k: '等（凑满再发）', v: c.waitCost, col: COL.warn },
      { k: '先发（空驶亏）', v: c.goNowCost, col: COL.acc },
    ];
    const mx = Math.max(rows[0].v, rows[1].v, 1);
    const y0 = 170, barH = 24, gap = 20, x0 = pad + 110, x1 = w - pad - 70;
    rows.forEach((r, i) => {
      const y = y0 + i * (barH + gap);
      ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(r.k, x0 - 8, y + barH / 2);
      ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.roundRect(x0, y, x1 - x0, barH, 5); ctx.fill();
      ctx.fillStyle = r.col; ctx.beginPath(); ctx.roundRect(x0, y, Math.max(2, (r.v / mx) * (x1 - x0)), barH, 5); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText(Math.round(r.v).toLocaleString() + ' 元', x0 + (r.v / mx) * (x1 - x0) + 8, y + barH / 2);
    });

    ctx.fillStyle = COL.ok; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`更划算：${c.cheapest === '等' ? '等' : '先发'}`, pad, h - 14);
  }

  function refresh() {
    const c = calc();
    $('mergeNow').textContent = orders + ' / ' + cap;
    $('mergeWait').textContent = c.days > 0 ? c.days + ' 天' : '0（可发）';
    if ($('mergeOrdersO')) $('mergeOrdersO').textContent = orders;
    if ($('mergeDailyO')) $('mergeDailyO').textContent = daily;
    if ($('mergeOrders')) $('mergeOrders').value = orders;
    if ($('mergeDaily')) $('mergeDaily').value = daily;
    $('mergeWhat').innerHTML = `<b>一板 ${cap} 位，当前 ${orders} 单</b>：还差 <b>${c.need}</b> 台。每天新来 <b>${daily}</b> 台 → 要等 <b>${c.days}</b> 天凑满。` +
      `<br><span class="mini">等：${c.waitCost} 元（客户等待/仓储）；先发：空驶亏 ${c.goNowCost} 元。<b>更划算：${c.cheapest}</b>。</span>`;
    const cmp = $('mergeCompare');
    if (cmp) cmp.innerHTML = `等 <b>${c.waitCost}</b> 元 vs 先发 <b>${c.goNowCost}</b> 元 → <span style="color:${c.cheapest === '等' ? 'var(--ok)' : 'var(--acc)'}">${c.cheapest}</span>`;
    drawBoard();
  }

  const capSeg = $('mergeCapSeg');
  if (capSeg) capSeg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cap]');
    if (!b) return;
    cap = +b.dataset.cap;
    if (orders > cap) orders = cap;
    capSeg.querySelectorAll('[data-cap]').forEach((x) => x.classList.toggle('on', x === b));
    refresh();
  });
  const oSl = $('mergeOrders'); if (oSl) oSl.addEventListener('input', (e) => { orders = +e.target.value; refresh(); });
  const dSl = $('mergeDaily'); if (dSl) dSl.addEventListener('input', (e) => { daily = +e.target.value; refresh(); });
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('mergeCalc', refresh);

  refresh();
  return { refresh };
})();

export default MERGE;
