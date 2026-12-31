import { makeEV } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 横切 · 多需求方争电池 ==
   驱动 / 制冷 / 快充 抢同一块电池。
   模型（教学简化，和实验 27 同源）：
     - 电池 100% ≈ fullKm=100 km 的续航；5 段路（每段 km 见 EV_TEACH）
     - 驱动耗电 = 每段基础电耗（载重/温控/快跑略有加成，这里简化成按档位）
     - 制冷耗电 = 制冷功率档 × 行驶分钟（时间积分：停着、堵着、充电时也在耗）
     - 快充 = 0/1/2 次，每次 +40% 电、花 18 分钟（这 18 分钟冷机照样耗电）
   要的是「三件事同时满足」：不抛锚（SOC≥0）、不迟到、温度不越界。
   这里把三方的电费/分配画成三条比例条 + 一个剩余电量环，找最优分配用穷举。
   ================================================================= */

const BATT = (() => {
  const board = $('battBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const ev = makeEV();
  const nSeg = ev.nSeg;
  const segKm = ev.segs.slice(1).map((s) => s.km);

  // 制冷功率档（kW）—— 4 档，档越高越稳但越费电
  const COOL = [
    { k: 0, label: '关',  p: 0.0,  temp: 0,  note: '不制冷（普货才这样）' },
    { k: 1, label: '低',  p: 0.6,  temp: 1,  note: '低档：够用，省电' },
    { k: 2, label: '中',  p: 1.2,  temp: 2,  note: '中档：稳，但耗电快' },
    { k: 3, label: '高',  p: 2.0,  temp: 3,  note: '高档：最稳，最费电' },
  ];

  // 一次「方案」的结算：charge 次快充、制冷档 cool
  function run(charge, coolIdx) {
    const cd = COOL[coolIdx];
    // 驱动：全部匀速（把「快跑」留给实验 27），每段 kwh 用 ev.kwhOf
    let driveKwh = 0;
    for (let s = 0; s < nSeg; s++) driveKwh += ev.kwhOf(s, false, false, false);
    // 行驶时间（分钟）：每段 driveMin，匀速
    let driveMin = 0;
    for (let s = 0; s < nSeg; s++) driveMin += ev.driveMin(s, false);
    // 快充时间（分钟）
    const chgMin = charge * ev.cfg.fastChgMin;
    // 总时间
    const tMin = driveMin + chgMin;
    // 制冷耗电（kWh）= 功率 × 时间(小时)。★ 冷链：只在「有货要保冷」的那段（行驶 + 充电）里耗电；
    //   制冷档越高越稳、但越费电（这里用「温度达标余量」表示：档低时若窗口太窄会断链）
    const coolKwh = cd.p * (tMin / 60);
    // 快充补电（kWh）：每次 +40%（= fullKm 的 40% × baseKwhPerKm... 用「%」更直观）
    // 用 % 统一：满格 = 100%，驱动每 km 耗 (baseKwhPerKm / fullKm * 100)%
    const pctPerKm = 100 / ev.cfg.fullKm;   // 满格 100% ↔ fullKm 公里续航 → 每 km 耗 1%
    const drivePct = driveKwh * pctPerKm;
    const coolPct = coolKwh * pctPerKm;
    // 快充补电：每次 +50%（充电站一整格 = 25% × 2），但顺序是「先耗后充」——
    //   简单起见：可充额度 = min(charge × 50, 已耗电)（不能把电池充到 100% 以上）
    const usedPct = drivePct + coolPct;
    const chgPct = Math.min(charge * 50, usedPct);
    const socEnd = 100 - usedPct + chgPct;
    const trip = socEnd < 0;
    // 温度硬约束：药品需要 ≥ 中档（低档压不住）；生鲜 ≥ 低档
    const tempOk = (coolIdx >= 2);       // 本场景按「药品」算：制冷低于中档 → 断链
    const feasible = !trip && tempOk;
    // 成本（教学）：抛锚 200 分 + 快充罚 12/次（充电罚）+ 制冷多耗的电 × 电价
    const cost = (trip ? 200 : 0) + charge * 12 + (coolKwh * ev.cfg.kwhPrice);
    return { charge, coolIdx, cd, drivePct, coolPct, chgPct, socEnd, trip, tempOk, feasible, cost, tMin, driveMin, chgMin, driveKwh, coolKwh };
  }

  // 穷举 3 档充电 × 4 档制冷 = 12 种组合。
  // 种组合，怎么比？→ 比「综合代价」：制冷档越高货物越新鲜（稳），但电费越高 → 在
  //   「可行（不断链、不抛锚）」里取「总代价 = 电费 + 快充罚 + 新鲜度损耗」最小。
  // 新鲜度损耗 = (最高档 − 当前档) × 20（教学：档位越高选，越新鲜；低档省电但货物打折）。
  function score(r) {
    const freshPenalty = (COOL.length - 1 - r.coolIdx) * 20;
    return { ...r, freshPenalty, score: r.cost + freshPenalty };
  }
  function bestOf() {
    let best = null;
    for (let c = 0; c < 3; c++) for (let k = 0; k < COOL.length; k++) {
      const r = score(run(c, k));
      if (r.feasible && (!best || r.score < best.score)) best = r;
    }
    return best;
  }

  let charge = 1, coolIdx = 2;
  let best = null;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function drawBoard(r) {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 22;

    // 标题
    ctx.fillStyle = COL.text; ctx.font = '700 13px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('电池预算：驱动 / 制冷 / 快充', pad, 26);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText(`满格 100% · 快充 ${r.charge} 次 · 制冷「${r.cd.label}」档`, pad, 44);

    // 剩余电量圆环
    const cx = w - 70, cy = 68, rad = 30;
    ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(255,255,255,.08)';
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
    const frac = Math.max(0, Math.min(1, r.socEnd / 100));
    ctx.strokeStyle = r.socEnd < 0 ? COL.acc : r.socEnd < 25 ? COL.warn : COL.ok;
    ctx.beginPath(); ctx.arc(cx, cy, rad, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();
    ctx.fillStyle = COL.text; ctx.font = '700 14px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(Math.round(r.socEnd) + '%', cx, cy + 1);
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.fillText('剩余', cx, cy + rad + 14);

    // ============ 一块大电池：驱动 + 制冷 把 100% 吃掉，快充补回来 ============
    //   口径：电池满格 100% → 驱动吃一块 + 制冷吃一块 → 快充补回一块 → 剩余
    //   所以电池条按「驱动 | 制冷 | 剩余」切；快充用下方「充电箭头」表示「补了多少」
    const batX = pad, batY = 72, bwid = w - pad * 2 - 108, bhgt = 84;
    // 电池外壳
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.roundRect(batX, batY, bwid, bhgt, 10); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(batX + bwid, batY + bhgt / 2 - 10, 8, 20, 3); ctx.fillStyle = COL.line2; ctx.fill();
    // 内部格
    ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.lineWidth = 1;
    for (let k = 1; k < 12; k++) { const gx = batX + (bwid / 12) * k; ctx.beginPath(); ctx.moveTo(gx, batY + 4); ctx.lineTo(gx, batY + bhgt - 4); ctx.stroke(); }

    const segs = [
      { v: r.drivePct, col: COL.acc, label: '驱动', detail: `${r.driveKwh.toFixed(1)} kWh` },
      { v: r.coolPct,  col: COL.warn, label: '制冷', detail: `${r.coolKwh.toFixed(1)} kWh` },
    ];
    const innerW = bwid - 6, innerH = bhgt - 6;
    let cursor = batX + 3;
    segs.forEach((sg) => {
      const wSeg = Math.max(0, Math.min(1, sg.v / 100)) * innerW;
      if (wSeg > 1) {
        ctx.fillStyle = sg.col; ctx.globalAlpha = 0.75;
        ctx.beginPath(); ctx.roundRect(cursor, batY + 3, wSeg, innerH, 4); ctx.fill();
        ctx.globalAlpha = 1;
        if (wSeg > 30) {
          ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(Math.round(sg.v) + '%', cursor + wSeg / 2, batY + 3 + innerH / 2 - 6);
          ctx.font = '8px ui-monospace,Menlo,monospace';
          ctx.fillText(sg.label, cursor + wSeg / 2, batY + 3 + innerH / 2 + 9);
        }
      }
      cursor += wSeg;
    });
    // 剩余（100 − 驱动 − 制冷，再加上快充补回的）
    const remainPct = Math.max(0, Math.min(100, r.socEnd));
    const rw = Math.min(batX + bwid - 6 - cursor, (remainPct / 100) * innerW);
    if (rw > 1) {
      ctx.fillStyle = 'rgba(53,208,127,.14)';
      ctx.beginPath(); ctx.roundRect(cursor, batY + 3, rw, innerH, 4); ctx.fill();
      if (rw > 30) {
        ctx.fillStyle = COL.ok; ctx.font = 'bold 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(Math.round(remainPct) + '%', cursor + rw / 2, batY + 3 + innerH / 2 - 6);
        ctx.font = '8px ui-monospace,Menlo,monospace';
        ctx.fillText('剩余', cursor + rw / 2, batY + 3 + innerH / 2 + 9);
      }
    }
    // 图例（电池下方）：驱动 / 制冷 / 剩余 / 快充补回
    ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let lx = batX;
    segs.forEach((sg) => {
      ctx.fillStyle = sg.col; ctx.fillRect(lx, batY + bhgt + 10, 8, 8);
      ctx.fillStyle = COL.text2; ctx.fillText(`${sg.label} ${Math.round(sg.v)}%`, lx + 12, batY + bhgt + 15);
      lx += 96;
    });
    ctx.fillStyle = COL.ok; ctx.fillRect(lx, batY + bhgt + 10, 8, 8);
    ctx.fillStyle = COL.text2; ctx.fillText(`剩余 ${Math.round(remainPct)}%`, lx + 12, batY + bhgt + 15);
    lx += 96;
    ctx.fillStyle = COL.blue; ctx.fillRect(lx, batY + bhgt + 10, 8, 8);
    ctx.fillStyle = COL.text2; ctx.fillText(`快充补回 ${Math.round(r.chgPct)}%`, lx + 12, batY + bhgt + 15);

    // 环形（右侧）
    // const cx = w - 70, cy = 68, rad = 30; —— 已在上面画


    // 底部结论
    const by = h - 26;
    ctx.fillStyle = r.feasible ? COL.ok : COL.acc; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(r.feasible ? `✓ 可行 · 成本 ${Math.round(r.cost)} 分` : (r.trip ? `✗ 抛锚 · 电量不够（差 ${Math.abs(Math.round(r.socEnd))}%）` : '✗ 断链 · 制冷档太低，货物温度越界'), pad, by);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
    ctx.fillText(`总耗时 ${r.tMin} 分（行驶 ${r.driveMin} + 充电 ${r.chgMin}）`, w - pad, by);
  }

  function refresh() {
    const r = score(run(charge, coolIdx));
    if ($('battChargeO')) $('battChargeO').textContent = charge;
    if ($('battCoolO')) $('battCoolO').textContent = COOL[coolIdx].label;
    if ($('battCharge')) $('battCharge').value = charge;
    if ($('battCool')) $('battCool').value = coolIdx;
    const st = r.feasible ? '✓ 可行' : (r.trip ? '✗ 抛锚' : '✗ 断链（制冷不足）');
    $('battWhat').innerHTML = `<b>当前分配</b>：驱动 <b>${Math.round(r.drivePct)}%</b> + 制冷 <b>${Math.round(r.coolPct)}%</b>，快充满 <b>${Math.round(r.chgPct)}%</b> → 剩余 <b>${Math.round(r.socEnd)}%</b>　<span style="color:${r.feasible ? 'var(--ok)' : 'var(--acc)'}">${st}</span>` +
      `<br><span class="mini">制冷「${r.cd.label}」档（${r.cd.p} kW）按时间耗电：${r.tMin} 分钟里冷机一直在工作——快充的 ${r.chgMin} 分钟也算在制冷时间里。把上面两个滑块拖一拖，看电怎么被三方分掉。</span>`;
    const cmp = $('battCompare');
    if (cmp) {
      const b = best;
      if (b) {
        const same = b.charge === r.charge && b.coolIdx === r.coolIdx;
        cmp.innerHTML = `最优分配：快充 <b>${b.charge}</b> 次 + 制冷「<b>${b.cd.label}</b>」档 → 剩电 ${Math.round(b.socEnd)}%，综合代价 <b>${Math.round(b.score)}</b> 分（电费 ${Math.round(b.cost)} + 新鲜度 ${b.freshPenalty}）` +
          (same ? '　<span style="color:var(--ok)">就是你当前的分法</span>' : `　你的方案 ${Math.round(r.score)} 分（${r.feasible ? '差 ' + Math.round(r.score - b.score) + ' 分' : '不可行'}）`);
      } else cmp.innerHTML = '';
    }
    drawBoard(r);
  }

  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  const chargeSl = $('battCharge'); if (chargeSl) chargeSl.addEventListener('input', (e) => { charge = +e.target.value; refresh(); });
  const coolSl = $('battCool'); if (coolSl) coolSl.addEventListener('input', (e) => { coolIdx = +e.target.value; refresh(); });
  bind('battBest', () => { best = bestOf(); if (best) { charge = best.charge; coolIdx = best.coolIdx; refresh(); } });
  bind('battReset', () => { charge = 1; coolIdx = 2; refresh(); });

  refresh();
  return { run, refresh };
})();

export default BATT;
