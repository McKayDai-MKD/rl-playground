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

    // ============ ① 一排小卡车 + 订单堆（运力的形象） ============
    // 上半区：画「现有车」和「推荐车」两排车，每车下面标这车装了几单
    const maxPerTruck = f.cfg.maxOrdersPerTruck;
    const truckW = 26, truckH = 20, truckGap = 5;
    const laneH = 46;
    const drawTruck = (x, y, col, fill) => {
      // 车厢
      ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(x, y, 20, 12, 2); ctx.fill();
      // 驾驶室
      ctx.beginPath(); ctx.roundRect(x + 20, y + 3, 8, 9, 2); ctx.fill();
      ctx.fillStyle = '#0a0b0e';
      ctx.beginPath(); ctx.arc(x + 6, y + 14, 2.6, 0, Math.PI * 2); ctx.arc(x + 24, y + 14, 2.6, 0, Math.PI * 2); ctx.fill();
      // 车厢里的「单」小格（装了几单画几个点）
      if (fill > 0) {
        ctx.fillStyle = 'rgba(255,255,255,.75)';
        for (let q = 0; q < Math.min(fill, 4); q++) ctx.fillRect(x + 3 + q * 4.4, y + 3, 3, 6);
      }
    };
    const lanes = (label, nTrucks, nOrders, col, extraNote) => {
      const y = 70 + (label === '最优' ? laneH : 0);
      ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(label, pad, y + 10);
      // 车
      const per = nTrucks > 0 ? Math.ceil(nOrders / nTrucks) : 0;
      const showN = Math.min(nTrucks, 10);
      let tx = pad + 44;
      for (let t = 0; t < showN; t++) {
        const fill = Math.min(maxPerTruck, per);
        drawTruck(tx, y, col, fill);
        tx += truckW + truckGap;
      }
      if (nTrucks > showN) {
        ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
        ctx.fillText(`+${nTrucks - showN}`, tx - 4, y + 10);
      }
      // 右侧：单量 / 容量
      ctx.fillStyle = col; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
      ctx.fillText(`${nTrucks} 台`, w - pad, y + 4);
      ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.fillText(extraNote, w - pad, y + 15);
    };
    lanes('硬跑', f.cfg.trucks, Math.min(orders, f.cfg.trucks * maxPerTruck), COL.warn, ow.rejected > 0 ? `拒单 ${ow.rejected}` : `${f.cfg.trucks} 台全上`);
    lanes('最优', bt.trucks, orders, COL.ok, bt.extra > 0 ? `租 ${bt.extra} 台` : '不租车');

    // 订单堆：没被装下的单（红点）——让人一眼看到「装不下」
    const overflow = Math.max(0, orders - f.cfg.trucks * maxPerTruck);
    if (overflow > 0) {
      ctx.fillStyle = COL.acc; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText(`⚠ 超出 ${overflow} 单`, pad, 70 + laneH * 2 + 6);
    }

    // ============ ② 成本条（保留条形对比，但挪到下半区） ============
    const rows = [
      { k: '硬跑 8 车', v: ow.total, col: COL.warn },
      { k: `最优 ${bt.trucks} 车`, v: bt.total, col: COL.ok },
    ];
    const mxx = Math.max(rows[0].v, rows[1].v, 1);
    const y0 = h - 118, barH = 22, gap = 18, x0 = pad + 78, x1 = w - pad - 84;
    rows.forEach((r, i) => {
      const y = y0 + i * (barH + gap);
      ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(r.k, x0 - 8, y + barH / 2);
      ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.beginPath(); ctx.roundRect(x0, y, x1 - x0, barH, 5); ctx.fill();
      const bw = Math.max(3, (r.v / mxx) * (x1 - x0));
      ctx.fillStyle = r.col; ctx.beginPath(); ctx.roundRect(x0, y, bw, barH, 5); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText(Math.round(r.v).toLocaleString() + ' 元', x0 + bw + 8, y + barH / 2);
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
