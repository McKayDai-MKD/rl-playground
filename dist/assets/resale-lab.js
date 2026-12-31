import { $, COL } from './rl-core.js';

/* ================================================================= 电动化车队 · 退役残值与分级处置 ==
   一条会贬值的资产：SOH 到 60–70% 是退役还是再撑一年？
   残值 = 每 kWh 价（按 SOH 分档）× 可用容量。
   拖「SOH / 电池容量」看：当前残值、三条路（厂家回购 / 二手商 / 拆解）、
   「再跑一年」的残值损失 vs 多赚一趟的净收益。
   ================================================================= */

const RESALE = (() => {
  const board = $('resaleBoard'); if (!board) return;
  const ctx = board.getContext('2d');

  /* 2026 磷酸铁锂包行情（教学口径，元/kWh）：
     SOH ≥80: 220–300 → 中值 260；60–80: 130–200 → 165；<60: 80–120 → 100 */
  const TIER = [
    { min: 80, lo: 220, hi: 300, mid: 260, name: '≥80% 正常' },
    { min: 60, lo: 130, hi: 200, mid: 165, name: '60–80% 退役' },
    { min: 0,  lo: 80,  hi: 120, mid: 100, name: '<60% 再生' },
  ];
  // 三条路系数（教学）：厂家回购 1.0 / 二手商 0.85 / 拆解 0.6
  const ROUTE = [
    { key: 'oem',  name: '厂家回购', k: 1.0,  note: '价最高，但要质保期内、无事故' },
    { key: 'used', name: '二手商',   k: 0.85, note: '价格居中，出手快' },
    { key: 'scrap', name: '拆解',    k: 0.6,  note: '价最低，不用找买家' },
  ];

  let soh = 70;      // %
  let cap = 120;     // kWh

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function tierOf(s) { return TIER.find((t) => s >= t.min) || TIER[2]; }

  function calc() {
    const t = tierOf(soh);
    const per = t.mid;                                  // 元/kWh（中值）
    const usable = cap * (soh / 100);                   // 可用容量 kWh
    const val = per * usable;                           // 当前残值
    // 三条路
    const routes = ROUTE.map((r) => ({ ...r, price: val * r.k }));
    // 再跑一年：SOH 再掉 6 个点（教学），残值按新年 SOH 算；多赚一趟净收益 6000 元（教学）
    const nextSoh = Math.max(40, soh - 6);
    const nextVal = tierOf(nextSoh).mid * cap * (nextSoh / 100);
    const gain = 6000;                                  // 再跑一年的净收益（教学）
    const keepNet = gain - (val - nextVal);             // 再跑一年 vs 现在卖：净赚（正）/ 亏（负）
    return { t, per, usable, val, routes, nextSoh, nextVal, keepNet, gain };
  }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 20;
    const r = calc();

    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`退役残值：SOH ${soh}% · ${cap} kWh`, pad, 20);

    // ① SOH 阶梯条（横向）：50 → 90
    const barX = pad, barW = w - pad * 2, barY = 46, barH = 18;
    // 分段画底
    const segs = [
      { a: 50, b: 60, c: 'rgba(255,90,60,.35)' },
      { a: 60, b: 80, c: 'rgba(255,176,46,.35)' },
      { a: 80, b: 90, c: 'rgba(53,208,127,.35)' },
    ];
    const xOf = (v) => barX + barW * ((v - 50) / 40);
    segs.forEach((s) => {
      ctx.fillStyle = s.c;
      ctx.fillRect(xOf(s.a), barY, xOf(s.b) - xOf(s.a), barH);
    });
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barW, barH);
    // 刻度
    [50, 60, 80, 90].forEach((v) => {
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(v + '%', xOf(v), barY + barH + 4);
    });
    // 当前 SOH 指针
    const px = xOf(soh);
    ctx.fillStyle = COL.acc; ctx.beginPath(); ctx.moveTo(px, barY - 6); ctx.lineTo(px - 5, barY); ctx.lineTo(px + 5, barY); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = COL.acc; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(px, barY); ctx.lineTo(px, barY + barH); ctx.stroke();

    // ② 三条路价格条
    const rowY0 = barY + barH + 34, rowH = 22;
    const maxP = Math.max(...r.routes.map((x) => x.price));
    ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textBaseline = 'middle';
    r.routes.forEach((x, i) => {
      const yy = rowY0 + i * (rowH + 6);
      ctx.fillStyle = COL.text2; ctx.textAlign = 'left';
      ctx.fillText(x.name, pad, yy + rowH / 2);
      const bx = pad + 64, bw = (w - pad - 90) - bx;
      ctx.fillStyle = 'rgba(255,255,255,.05)';
      ctx.beginPath(); ctx.roundRect(bx, yy, bw, rowH, 4); ctx.fill();
      const fw = bw * (x.price / Math.max(1, maxP));
      ctx.fillStyle = i === 0 ? 'rgba(53,208,127,.55)' : i === 1 ? 'rgba(90,162,255,.5)' : 'rgba(255,255,255,.18)';
      ctx.beginPath(); ctx.roundRect(bx, yy, Math.max(2, fw), rowH, 4); ctx.fill();
      ctx.fillStyle = COL.text; ctx.textAlign = 'right';
      ctx.fillText('¥' + Math.round(x.price).toLocaleString('zh-CN'), w - pad, yy + rowH / 2);
    });

    // ③ 现在卖 vs 再跑一年（对比条）：现在卖 = 残值；再跑一年 = 残值·下一年 + 多赚
    const cmpY = rowY0 + 3 * (rowH + 6) + 12;
    const items = [
      { n: '现在卖', v: r.val, c: 'rgba(53,208,127,.55)' },
      { n: '再跑一年', v: r.nextVal + r.gain, c: 'rgba(90,162,255,.5)' },
    ];
    const maxV = Math.max(...items.map((z) => z.v));
    ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textBaseline = 'middle';
    items.forEach((z, i) => {
      const yy = cmpY + i * (rowH + 6);
      ctx.fillStyle = COL.text2; ctx.textAlign = 'left';
      ctx.fillText(z.n, pad, yy + rowH / 2);
      const bx = pad + 64, bw = (w - pad - 90) - bx;
      ctx.fillStyle = 'rgba(255,255,255,.05)';
      ctx.beginPath(); ctx.roundRect(bx, yy, bw, rowH, 4); ctx.fill();
      const fw = bw * (z.v / Math.max(1, maxV));
      ctx.fillStyle = z.c;
      ctx.beginPath(); ctx.roundRect(bx, yy, Math.max(2, fw), rowH, 4); ctx.fill();
      ctx.fillStyle = COL.text; ctx.textAlign = 'right';
      ctx.fillText('¥' + Math.round(z.v).toLocaleString('zh-CN'), w - pad, yy + rowH / 2);
    });
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('再跑一年 = 新年份残值 + 多跑一趟净收益', pad, cmpY + 2 * (rowH + 6) + 6);

    // ④ 底部结论
    const keepOk = r.keepNet > 0;
    ctx.fillStyle = keepOk ? COL.ok : COL.acc; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(keepOk ? `✓ 再跑一年更划算（净赚 ¥${Math.round(r.keepNet).toLocaleString('zh-CN')}）` : `✗ 现在卖更划算（再跑一年净亏 ¥${Math.round(-r.keepNet).toLocaleString('zh-CN')}）`, pad, h - 10);
  }

  function refresh() {
    const r = calc();
    $('resaleVal').textContent = '¥' + Math.round(r.val).toLocaleString('zh-CN');
    $('resalePer').textContent = '¥' + r.per + '/kWh';
    $('resaleKeep').textContent = r.keepNet > 0 ? '净赚 ¥' + Math.round(r.keepNet).toLocaleString('zh-CN') : '净亏 ¥' + Math.round(-r.keepNet).toLocaleString('zh-CN');
    if ($('resaleSohO')) $('resaleSohO').textContent = soh + '%';
    if ($('resaleCapO')) $('resaleCapO').textContent = cap + ' kWh';
    $('resaleWhat').innerHTML =
      `<b>SOH ${soh}% → ${r.t.name}</b>：每 kWh <b>¥${r.per}</b>，可用 ${r.usable.toFixed(0)} kWh → 残值 <b>¥${Math.round(r.val).toLocaleString('zh-CN')}</b>` +
      `<br><span class="mini">再跑一年（SOH 掉到 ${r.nextSoh}%）：残值降到 ¥${Math.round(r.nextVal).toLocaleString('zh-CN')}，多赚 ¥${r.gain.toLocaleString('zh-CN')} → 净${r.keepNet > 0 ? '赚' : '亏'} ¥${Math.abs(Math.round(r.keepNet)).toLocaleString('zh-CN')}</span>`;
    const cmp = $('resaleCompare');
    if (cmp) cmp.innerHTML =
      `三条路：厂家回购 <b>¥${Math.round(r.routes[0].price).toLocaleString('zh-CN')}</b> · 二手商 <b>¥${Math.round(r.routes[1].price).toLocaleString('zh-CN')}</b> · 拆解 <b>¥${Math.round(r.routes[2].price).toLocaleString('zh-CN')}</b>`;
    drawBoard();
  }

  const sSl = $('resaleSoh'); if (sSl) sSl.addEventListener('input', (e) => { soh = +e.target.value; refresh(); });
  const cSl = $('resaleCap'); if (cSl) cSl.addEventListener('input', (e) => { cap = +e.target.value; refresh(); });
  const rst = $('resaleReset'); if (rst) rst.addEventListener('click', () => {
    soh = 70; cap = 120;
    if (sSl) sSl.value = 70; if (cSl) cSl.value = 120;
    refresh();
  });
  const sell = $('resaleSell'); if (sell) sell.addEventListener('click', () => {
    // 演示：直接把 SOH 拉到 61（刚过退役线）
    soh = 61; if (sSl) sSl.value = 61; refresh();
  });

  refresh();
  return { refresh, calc };
})();

export default RESALE;
