import { $, COL } from './rl-core.js';

/* ================================================================= 电动化车队 · 车桩比与场站配置 ==
   10 台车 / 夜，车桩比 1:2.5~1:3 → 4 个桩；1:4 → 3 个桩。
   拖「每车每夜充多少 kWh / 桩数 / 单车充电功率」：
   看排队排到几点、月成本（桩租金 + 需量电费 + 排队损失）。
   需量电费：同时满功率的枪数 × 功率 × 48 元/kW·月（教学口径，安徽最大需量）。
   ================================================================= */

const PILES = (() => {
  const board = $('pilesBoard'); if (!board) return;
  const ctx = board.getContext('2d');

  const N_CARS = 10;          // 车队规模（固定 10 台，看桩数）
  const START_H = 22;         // 22:00 回场开始充
  const DEMAND_YUAN = 48;     // 需量电费 元/kW·月
  const PILE_RENT = 1800;     // 每根桩月成本（含维护，教学）
  const WAIT_COST = 120;      // 每车每多等 1 小时 ≈ 120 元（少跑一趟的损失，教学）

  let trip = 60;              // 每车每夜充 kWh
  let piles = 2;              // 桩数
  let kw = 14;                // 单车充电功率 kW

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  /** 算：每车充多久、排到几点、最大需量、月成本、建议桩数 */
  function calc() {
    const perCarH = trip / Math.max(1, kw);                 // 每车要充几小时
    const totalH = (N_CARS * perCarH) / Math.max(1, piles);  // 全部充完要几小时
    const absMin = Math.round((START_H + totalH) * 60);        // 从 0 点起的绝对分钟
    const hh = Math.floor(absMin / 60) % 24, mm = absMin % 60;
    const endLabel = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    // 建议桩数：按 1:2.5~1:3 → ceil(10 / 2.5)=4 ~ ceil(10/3)=4；1:4 → ceil(10/4)=3
    const need = Math.ceil(N_CARS / 3);                      // 1:3 口径 → 4 根（10/3=3.33→4）
    // 同时满功率的枪数（= 桩数，但受车数限制）→ 最大需量 kW
    const demandKw = Math.min(piles, N_CARS) * kw;
    const demandFee = demandKw * DEMAND_YUAN;                // 元/月
    const rent = piles * PILE_RENT;                          // 元/月
    // 排队损失：只有当「排到超过 06:00」才算有车充不完（学生很快能理解）
    const overH = Math.max(0, totalH - 8);                   // 22:00 起 8 小时到 06:00
    const lateCars = Math.min(N_CARS, Math.ceil((overH / Math.max(perCarH, 0.5)) * piles));
    const waitFee = lateCars * WAIT_COST * Math.max(1, Math.round(overH));
    const total = rent + demandFee + waitFee;
    const nextDay = totalH > 8;                                // 超过 8h → 次日
    return { perCarH, totalH, endLabel, nextDay, need: Math.min(N_CARS, need), demandKw, demandFee, rent, waitFee, total, lateCars };
  }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 20;
    const r = calc();

    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`车桩比：${N_CARS} 台车 · ${piles} 根桩`, pad, 20);
    // 建议桩数角标
    const okPiles = piles >= r.need;
    ctx.fillStyle = okPiles ? COL.ok : COL.acc; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
    ctx.fillText(okPiles ? `✓ 够（建议 ≥${r.need}）` : `✗ 少（建议 ≥${r.need}）`, w - pad, 20);

    // ① 夜空时间轴 22:00 → 06:00
    const axisY = 46, axisH = 22, x0 = pad, x1 = w - pad;
    const span = 8;                                       // 8 小时
    const tX = (hr) => x0 + (x1 - x0) * Math.min(1, hr / span);
    // 底带
    ctx.fillStyle = 'rgba(255,255,255,.04)';
    ctx.beginPath(); ctx.roundRect(x0, axisY, x1 - x0, axisH, 6); ctx.fill();
    // 刻度 22 00 02 04 06
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    for (let i = 0; i <= span; i += 2) {
      const xx = tX(i);
      ctx.beginPath(); ctx.moveTo(xx, axisY); ctx.lineTo(xx, axisY + axisH + 4); ctx.stroke();
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(`${String((START_H + i) % 24).padStart(2, '0')}:00`, xx, axisY + axisH + 6);
    }
    // 充电条：每个桩一行（最多 4 行）
    // 先在 06:00 之后的区域标「06:00 截止」——用三角形标出
    ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(x1, axisY); ctx.lineTo(x1, axisY + axisH + 6); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.acc; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('06:00 要出车', x1, axisY - 2);

    // 先在 06:00 之后的区域标「06:00 截止」——用三角形标出
    ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(x1, axisY); ctx.lineTo(x1, axisY + axisH + 6); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.acc; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('06:00 要出车', x1, axisY - 2);

    const rows = Math.min(piles, 4);
    const rowY = axisY + axisH + 26;
    const rowH = 16;
    // 用「按车逐个分配」画成时间条：桩 0..piles-1，之间轮转
    for (let i = 0; i < N_CARS; i++) {
      const p = i % piles;
      const seg = Math.floor(i / piles);
      const s = seg * r.perCarH, e = s + r.perCarH;
      const yy = rowY + (p % rows) * (rowH + 4);
      ctx.fillStyle = p % 2 === 0 ? 'rgba(90,162,255,.55)' : 'rgba(255,176,46,.5)';
      ctx.beginPath(); ctx.roundRect(tX(s), yy, Math.max(2, tX(e) - tX(s)), rowH - 2, 3); ctx.fill();
    }
    // 桩标签
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (let p = 0; p < rows; p++) ctx.fillText('桩' + (p + 1), x0, rowY + (p % rows) * (rowH + 4) + rowH / 2 - 1);

    // 中段：每桩分到几台（填补空白，也让人看懂「为什么排不完」）
    const midBoxY = Math.max(rowY + rows * (rowH + 4) + 22, 170);
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('每根桩要充（车 × 每车时长）：', pad, midBoxY);
    const perPile = Math.ceil(N_CARS / piles);
    for (let p = 0; p < Math.min(piles, 6); p++) {
      const yy = midBoxY + 18 + p * 15;
      const bx = pad + 40, bw = w - pad * 2 - 40 - 80;
      ctx.fillStyle = COL.text3; ctx.textAlign = 'left';
      ctx.fillText('桩' + (p + 1), pad, yy);
      ctx.fillStyle = 'rgba(255,255,255,.05)';
      ctx.beginPath(); ctx.roundRect(bx, yy, bw, 11, 4); ctx.fill();
      const carsThis = Math.min(perPile, Math.max(0, N_CARS - p * perPile));
      const fw = bw * (carsThis / Math.max(1, perPile));
      ctx.fillStyle = 'rgba(90,162,255,.45)';
      ctx.beginPath(); ctx.roundRect(bx, yy, Math.max(2, fw), 11, 4); ctx.fill();
      ctx.fillStyle = COL.text2; ctx.textAlign = 'right';
      ctx.fillText(`${carsThis} 台 × ${r.perCarH.toFixed(1)}h`, w - pad, yy);
    }


    // ② 排到几点（左对齐，竖直堆 4 行，不左右互撞）
    const endOk = r.totalH <= span;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = endOk ? COL.ok : COL.acc; ctx.font = '700 12px ui-monospace,Menlo,monospace';
    ctx.fillText(`全部充完：${r.nextDay ? '次日 ' : ''}${r.endLabel}`, pad, h - 54);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText(`每车 ${r.perCarH.toFixed(1)}h · 共 ${r.totalH.toFixed(1)}h`, pad, h - 38);
    ctx.fillStyle = okPiles ? COL.ok : COL.acc;
    ctx.fillText(`同时 ${r.demandKw} kW → 需量 ¥${Math.round(r.demandFee)}/月`, pad, h - 22);
    ctx.fillStyle = COL.text3;
    ctx.fillText(`月成本 ¥${Math.round(r.total)} = 桩租¥${r.rent} + 需量¥${Math.round(r.demandFee)} + 排队¥${r.waitFee}`, pad, h - 6);
  }

  function refresh() {
    const r = calc();
    $('pilesNeed').textContent = `${r.need} 根`;
    $('pilesEnd').textContent = (r.nextDay ? '次日 ' : '') + r.endLabel;
    $('pilesCost').textContent = '¥' + Math.round(r.total);
    if ($('pilesTripO')) $('pilesTripO').textContent = trip + ' kWh';
    if ($('pilesPilesO')) $('pilesPilesO').textContent = piles;
    if ($('pilesKwO')) $('pilesKwO').textContent = kw + ' kW';
    $('pilesWhat').innerHTML =
      `<b>${N_CARS} 台车 · ${piles} 根桩 · 单车 ${kw}kW</b> → 每车充 <b>${r.perCarH.toFixed(1)} h</b>，全部充完 <b>${r.nextDay ? '次日 ' : ''}${r.endLabel}</b>` +
      `<br><span class="mini">${r.totalH <= 8 ? '06:00 前充完 ✓' : '排到' + (r.nextDay ? '次日 ' : ' ') + r.endLabel + ' —— 超过 06:00，有车第二天出不了车'}</span>`;
    const cmp = $('pilesCompare');
    if (cmp) cmp.innerHTML =
      `桩数建议 ≥ <b>${r.need}</b>（车桩比 1:2.5~1:3）· 最大需量 <b>${r.demandKw} kW</b>（${piles} 枪 × ${kw}kW）` +
      `<br>月成本 = 桩租 ¥${r.rent} + 需量 ¥${Math.round(r.demandFee)} + 排队 ¥${r.waitFee} = <b>¥${Math.round(r.total)}</b>`;
    drawBoard();
  }

  const tSl = $('pilesTrip'); if (tSl) tSl.addEventListener('input', (e) => { trip = +e.target.value; refresh(); });
  const pSl = $('pilesPiles'); if (pSl) pSl.addEventListener('input', (e) => { piles = +e.target.value; refresh(); });
  const kSl = $('pilesKw'); if (kSl) kSl.addEventListener('input', (e) => { kw = +e.target.value; refresh(); });
  const rst = $('pilesReset'); if (rst) rst.addEventListener('click', () => {
    trip = 60; piles = 2; kw = 14;
    if (tSl) tSl.value = 60; if (pSl) pSl.value = 2; if (kSl) kSl.value = 14;
    refresh();
  });

  refresh();
  return { refresh, calc };
})();

export default PILES;
