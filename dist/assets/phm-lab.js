import { makeEvPhm } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 30 EV·电池健康与预警 ==
   一辆电车的电池健康状况（SOH）随周期退化。你要定一个「预警阈值」：
   太松漏报（半路抛锚赔大钱），太紧误报（白检白修）。
   画布：左边 200 辆车的 SOH 散点/轨迹带，右边成本-阈值曲线（U 型）；
   拖动阈值滑块 → 看误报/漏报怎么变、总成本怎么变。
   ========================================================================= */

// 调度联动面板的样式（只在本页注入一次）
(() => {
  if (document.getElementById('phm-dispatch-style')) return;
  const st = document.createElement('style');
  st.id = 'phm-dispatch-style';
  st.textContent = '.pd-row{display:flex;align-items:baseline;gap:8px;padding:6px 0;border-bottom:1px dashed rgba(255,255,255,.08);font-size:12px}.pd-row:last-child{border-bottom:0}.pd-k{color:var(--text-2);flex:0 0 auto}.pd-n{color:var(--text);font-family:var(--mono);flex:0 0 auto}.pd-a{color:var(--text-3);font-size:11px;flex:1;min-width:0;text-align:right}.pd-cold{border-top:1px solid var(--line);margin-top:8px;padding-top:8px;font-size:12px;color:var(--text-2);line-height:1.6}';
  document.head.appendChild(st);
})();

const PHM = (() => {
  const board = $('phmBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const phm = makeEvPhm();

  let seed = 20261231;
  let tracks = phm.simulate(seed);
  let sw = phm.sweep(tracks);
  let thr = 78;                     // 当前阈值（滑块）
  let cur = phm.evaluateThreshold(thr, tracks);
  let busy = false;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }
  const fmt = (v) => (v < 0 ? '−' : '') + Math.abs(Math.round(v)).toLocaleString('zh-CN');

  /* ---------------- 画布：左 轨迹图，右 成本曲线 ---------------- */
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const pad = 16;
    const midX = Math.round(w * 0.54);
    const topY = 26, botY = h - 30;
    const plotH = botY - topY;

    // ===== 左：SOH 轨迹（200 辆车） =====
    const x0 = pad + 26, x1 = midX - 10;
    const ySoh = (v) => topY + (1 - (v - 40) / 60) * plotH;   // 40~100
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('每辆车一年 SOH%（左）', pad, 14);
    // 轴
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, topY); ctx.lineTo(x0, botY); ctx.lineTo(x1, botY); ctx.stroke();
    // 刻度 40/65/80/100
    [40, 65, 80, 100].forEach((v) => {
      const y = ySoh(v);
      ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      ctx.fillStyle = COL.text3; ctx.textAlign = 'right'; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(v + '%', x0 - 4, y + 3);
    });
    // 报废线
    ctx.strokeStyle = COL.acc; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(x0, ySoh(65)); ctx.lineTo(x1, ySoh(65)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.acc; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
    ctx.fillText('报废线 65%', x0 + 4, ySoh(65) - 4);
    // 阈值线
    ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x0, ySoh(thr)); ctx.lineTo(x1, ySoh(thr)); ctx.stroke();
    ctx.fillStyle = COL.ok; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
    ctx.fillText(`阈值 ${thr}%`, x1 - 2, ySoh(thr) - 5);

    // 轨迹：200 辆全画会糊成一团 → 先画「背景层」的淡线（只抽 1/4），再画 8 条重点线（漏报/误报各 4 条）
    const nT = tracks.length, nP = tracks[0].tr.length;
    const xOf = (i) => x0 + (i / (nP - 1)) * (x1 - x0);
    // ① 背景：稀疏抽样（每 4 条抽 1 条），非常淡
    for (let k = 0; k < nT; k += 4) {
      const tr = tracks[k].tr;
      ctx.strokeStyle = 'rgba(255,255,255,.045)'; ctx.lineWidth = 1; ctx.beginPath();
      for (let i = 0; i < nP; i += 6) { const px = xOf(i), py = ySoh(Math.max(40, Math.min(100, tr[i]))); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
      ctx.stroke();
    }
    // ② 重点：4 条「漏报（跌破报废线却没报警）」+ 4 条「误报（报警但没坏）」各画粗一点
    const missed = [], falseAlarm = [];
    for (const item of tracks) {
      const tr = item.tr;
      const fail = tr.some((v) => v <= 65);
      let alerted = false;
      for (const v of tr) if (v <= thr) { alerted = true; break; }
      if (fail && !alerted) missed.push(item);
      else if (!fail && alerted) falseAlarm.push(item);
    }
    const pick = (arr, n) => arr.slice(0, n);
    const drawOne = (item, col, lw) => {
      const tr = item.tr;
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
      for (let i = 0; i < nP; i += 3) { const px = xOf(i), py = ySoh(Math.max(40, Math.min(100, tr[i]))); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
      ctx.stroke();
    };
    pick(missed, 4).forEach((it) => drawOne(it, 'rgba(255,90,60,.85)', 1.6));
    pick(falseAlarm, 4).forEach((it) => drawOne(it, 'rgba(255,176,46,.7)', 1.3));
    // 图例
    ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(255,90,60,.9)'; ctx.fillText('■ 漏报（坏了但没报警）', x0 + 4, botY - 34);
    ctx.fillStyle = 'rgba(255,176,46,.9)'; ctx.fillText('■ 误报（报警但没坏）', x0 + 4, botY - 22);
    ctx.fillStyle = COL.text3; ctx.fillText(`共 ${nT} 辆（背景淡线）；只画了少数代表`, x0 + 4, botY - 10);

    // ===== 右：成本-阈值曲线 =====
    const rx0 = midX + 26, rx1 = w - pad;
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('总成本（右）', midX + 2, 14);
    const curve = sw.curve;
    const cMin = Math.min(...curve.map((c) => c.cost)), cMax = Math.max(...curve.map((c) => c.cost));
    const yC = (v) => botY - ((v - cMin) / (cMax - cMin || 1)) * plotH;
    const xC = (t) => rx0 + ((t - curve[0].thr) / (curve[curve.length - 1].thr - curve[0].thr || 1)) * (rx1 - rx0);
    ctx.strokeStyle = COL.line; ctx.beginPath(); ctx.moveTo(rx0, topY); ctx.lineTo(rx0, botY); ctx.lineTo(rx1, botY); ctx.stroke();
    // 曲线
    ctx.strokeStyle = COL.warn; ctx.lineWidth = 2; ctx.beginPath();
    curve.forEach((c, i) => { const px = xC(c.thr), py = yC(c.cost); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
    ctx.stroke();
    // 当前阈值点
    const pc = xC(thr), pcy = yC(cur.cost);
    ctx.fillStyle = COL.acc; ctx.beginPath(); ctx.arc(pc, pcy, 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = COL.acc; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(pc, topY); ctx.lineTo(pc, botY); ctx.stroke(); ctx.setLineDash([]);
    // 谷底
    if (sw.best) {
      const bx = xC(sw.best.thr), by = yC(sw.best.cost);
      ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(bx, by, 6, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = COL.ok; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      ctx.fillText('谷底 ' + sw.best.thr + '%', bx, by - 10);
    }
    // x 轴刻度
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
    [66, 72, 78, 84].forEach((t) => { if (t >= curve[0].thr && t <= curve[curve.length - 1].thr) ctx.fillText(String(t), xC(t), botY + 12); });
  }

  /* ---------------- 读数 ---------------- */
  function refresh() {
    cur = phm.evaluateThreshold(thr, tracks);
    const r = cur;
    $('phmThr').textContent = thr + '%';
    $('phmCost').textContent = fmt(r.cost) + ' 元';
    $('phmFalse').textContent = r.falseAlarm + ' 次';
    $('phmMiss').textContent = r.miss + ' 次';
    $('phmLead').textContent = r.leadAvg.toFixed(1) + ' 周期';
    const cmp = $('phmCompare');
    if (cmp) {
      const d = r.cost - sw.best.cost;
      const opt = sw.curve.filter((c) => c.cost === sw.best.cost).map((c) => c.thr + '%').join('~');
      // 最优阈值 = 成本比的函数：比值变，谷底就挪（误报 110 / 漏报 1800 → 比值 16.4）
      const ratio = (phm.cfg.costMiss / phm.cfg.costFalseAlarm).toFixed(1);
      cmp.innerHTML = `最优阈值区间 <b>${opt}</b>　你的阈值 <b>${thr}%</b>` + (d > 0 ? `　<span style="color:var(--acc)">高 ${fmt(d)} 元</span>` : '　<span style="color:var(--ok)">在最优区间里</span>') +
        `<br><span class="mini">★ 最优阈值不是「标准值」：它是<b>成本比</b>的函数（这里漏报 1800 / 误报 110 = ${ratio} 倍）。比值变大 → 最优阈值往<b>高</b>挪（更怕漏报，宁可多检）；比值变小 → 往<b>低</b>挪。换一家车队（客户罚单不同）谷底就换个位置。</span>`;
    }
    $('phmWhat').innerHTML = `阈值 <b>${thr}%</b> 时：命中 <b>${r.hit}</b> 辆（真预警）、误报 <b>${r.falseAlarm}</b> 次（白检）、漏报 <b>${r.miss}</b> 次（抛锚）；提前量平均 <b>${r.leadAvg.toFixed(1)}</b> 个周期。` +
      `<br><span class="mini">阈值太低 → 电池快报废了才报警，来不及修 → 漏报；阈值太高 → 好车也被叫去检修 → 误报。总成本先降后升，谷底就是最优阈值。</span>`;
    paintDispatch(r);
    drawBoard();
  }

  /* ---------------- 调度联动：SOH 降到阈值以下，车该怎么派 ---------------- */
  function paintDispatch(r) {
    const box = $('phmDispatch'); if (!box) return;
    // 用「最后一年的 SOH」（轨迹末值）判断当前该派哪种车：健康 / 预警 / 报废
    // 分三档（按末年 SOH）：> 阈值 健康；阈值以下但没报废 预警；≤ 65 报废
    // 为了让三档都可读：预警档用「在当前阈值下，这一年里曾被报出过、但最后没报废」的车
    const hist = { healthy: 0, warn: 0, dead: 0 };
    for (const item of tracks) {
      const last = item.tr[item.tr.length - 1];
      if (last <= 65) hist.dead++;
      else if (last <= thr) hist.warn++;
      else hist.healthy++;
    }
    const rule = [
      { n: '健康（SOH > ' + thr + '%）', c: hist.healthy, a: '照常派单 · 可快充 · 180 km 长途' },
      { n: '预警（' + thr + '% ≥ SOH > 65%）', c: hist.warn, a: '改派短途 · 停快充 · 120 km 以内' },
      { n: '报废（≤ 65%）', c: hist.dead, a: '停用 · 进检修' },
    ];
    box.innerHTML = rule.map((x) => `<div class="pd-row"><span class="pd-k">${x.n}</span><b class="pd-n">${x.c} 辆</b><span class="pd-a">${x.a}</span></div>`).join('')
      + `<div class="pd-cold"><b>冷链观测（温度偏差分级）</b>：冷机健康 & 厢温偏差是同一套「阈值决策」——<br><span class="mini">偏差 0–1℃ = 观察（0.5 kWh）；1–2℃ = 闷热（2 kWh）；&gt;2℃ = 警戒（断链风险，药品直接拒收）。<br>故障标签稀疏 → 用「报童期望成本」的同一招：阈值定在成本谷底；老虎机噪声观测用来估「冷机是不是该修了」。</span></div>`;
  }

  /* ---------------- 交互 ---------------- */
  const slider = $('phmSlider');
  if (slider) slider.addEventListener('input', (e) => { thr = +e.target.value; $('phmThrO').textContent = thr; refresh(); });

  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('phmNew', () => { seed = (seed * 7 + 13) % 100000; tracks = phm.simulate(seed); sw = phm.sweep(tracks); refresh(); });
  bind('phmBest', () => { thr = sw.best.thr; if (slider) slider.value = String(thr); if ($('phmThrO')) $('phmThrO').textContent = String(thr); refresh(); });
  bind('phmReset', () => { thr = 78; if (slider) slider.value = '78'; if ($('phmThrO')) $('phmThrO').textContent = '78'; refresh(); });

  if ($('phmThrO')) $('phmThrO').textContent = String(thr);
  refresh();
  return { phm, refresh, thr };
})();

export default PHM;
