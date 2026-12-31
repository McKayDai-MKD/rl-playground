import { makeFleetCap } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 31 · 运力供给 ==
   一天 30 单，8 台车：够不够？缺几台？加班划不划算？
   模型：每车每天 8 小时、最多 4 单；超时 → 加班/迟到；接不完 → 拒单损失。
   主工具：穷举「够用 + 最便宜」的车数；对照：硬跑 8 车（拒单/加班）。
   ================================================================= */

const FC = (() => {
  const board = $('fcBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const fc = makeFleetCap();

  let orders = fc.cfg.orders;      // 今天单量（滑块可改）
  let best = null;                 // 穷举最优（够用 + 最便宜的车数）

  function fcNow() { return makeFleetCap({ orders }); }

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
    const f = fcNow();
    const ow = f.overwork();
    const bt = best || f.bestTrucks();
    const pad = 22;

    ctx.fillStyle = COL.text; ctx.font = '700 13px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`今天 ${orders} 单 · 现有 ${f.cfg.trucks} 台车`, pad, 26);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText(`每车每天 ${f.cfg.hoursPerTruck} 小时、最多 ${f.cfg.maxOrdersPerTruck} 单 · 每单 ${f.cfg.hoursPerOrder} 小时`, pad, 44);

    // 两行柱：现在的 8 车硬跑 vs 最优车数（成本）
    const rows = [
      { k: '硬跑 8 车', v: ow.total, sub: ow.rejected > 0 ? `拒单 ${ow.rejected}` : '刚好', col: COL.warn, extra: ow.rejected > 0 ? `拒 ${ow.rejected} 单` : '无拒单' },
      { k: `最优 ${bt.trucks} 车`, v: bt.total, sub: bt.extra > 0 ? `租 ${bt.extra} 台` : '不用租', col: COL.ok, extra: bt.extra > 0 ? `租 ${bt.extra} 台` : '不租车' },
    ];
    const mxx = Math.max(rows[0].v, rows[1].v, 1);
    const y0 = 78, barH = 30, gap = 26, x0 = pad + 96, x1 = w - pad - 84;
    rows.forEach((r, i) => {
      const y = y0 + i * (barH + gap);
      ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(r.k, x0 - 10, y + barH / 2);
      ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.roundRect(x0, y, x1 - x0, barH, 6); ctx.fill();
      const bw = Math.max(3, (r.v / mxx) * (x1 - x0));
      ctx.fillStyle = r.col; ctx.beginPath(); ctx.roundRect(x0, y, bw, barH, 6); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText(Math.round(r.v).toLocaleString() + ' 元', x0 + bw + 8, y + barH / 2 - 5);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(r.extra, x0 + bw + 8, y + barH / 2 + 9);
    });

    // 底部结论
    const by = h - 26;
    ctx.fillStyle = COL.ok; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const diff = Math.round(ow.total - bt.total);
    ctx.fillText(diff > 0 ? `换成「${bt.trucks} 车」省 ${diff.toLocaleString()} 元（硬跑要多付拒单/加班）` : `现在的 ${f.cfg.trucks} 台车够用（成本 ${Math.round(bt.total).toLocaleString()} 元）`, pad, by);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
    ctx.fillText(`${f.cfg.trucks} 车容量 ${f.cfg.trucks * f.cfg.maxOrdersPerTruck} 单`, w - pad, by);
  }

  function refresh() {
    const f = fcNow();
    const bt = f.bestTrucks() || f.minTrucks();
    const ow = f.overwork();
    best = bt;
    if ($('fcOrdersO')) $('fcOrdersO').textContent = orders;
    if ($('fcOrders')) $('fcOrders').value = orders;
    $('fcCost').textContent = Math.round(bt.total).toLocaleString() + ' 元';
    $('fcTrucks').textContent = `${bt.trucks} 台` + (bt.extra > 0 ? `（租 ${bt.extra}）` : '（不租）');
    $('fcRej').textContent = bt.rejected + ' 单';
    const cmp = $('fcCompare');
    if (cmp) {
      const d = ow.total - bt.total;
      cmp.innerHTML = `最优车数 <b>${bt.trucks}</b> 台（成本 ${Math.round(bt.total).toLocaleString()} 元）　硬跑 8 车（拒单 ${ow.rejected} / 成本 ${Math.round(ow.total).toLocaleString()} 元）` +
        (d > 0 ? `　<span style="color:var(--acc)">硬跑多 ${Math.round(d).toLocaleString()} 元</span>` : d < 0 ? `　<span style="color:var(--ok)">硬跑省 ${Math.round(-d).toLocaleString()} 元</span>` : '　<span style="color:var(--ok)">一样</span>') +
        `<br><span class="mini">因为：容量 = 车数 × 每车最多 ${f.cfg.maxOrdersPerTruck} 单；工时 = 每车单数 × ${f.cfg.hoursPerOrder} 小时，超 ${f.cfg.hoursPerTruck} 小时就加班。够用 ≠ 够便宜。</span>`;
    }
    $('fcWhat').innerHTML = `<b>${orders} 单 / ${f.cfg.trucks} 台车</b>：现有车容量 <b>${f.cfg.trucks * f.cfg.maxOrdersPerTruck}</b> 单，${orders > f.cfg.trucks * f.cfg.maxOrdersPerTruck ? '装不下 → 要拒单或加车' : '装得下'}。` +
      `<br><span class="mini">拖上面的「今日单量」滑块：单量涨上去，先撑不住的是<b>容量</b>（每车最多 ${f.cfg.maxOrdersPerTruck} 单），再是<b>工时</b>（超 ${f.cfg.hoursPerTruck} 小时加班）。把这两个数当成约束看，就知道该加车还是该加班。</span>`;
    drawBoard();
  }

  const oSl = $('fcOrders');
  if (oSl) oSl.addEventListener('input', (e) => { orders = +e.target.value; refresh(); });
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('fcReset', () => { orders = fc.cfg.orders; refresh(); });

  refresh();
  return { fc, refresh };
})();

export default FC;
