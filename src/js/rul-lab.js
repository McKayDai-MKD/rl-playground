import { makeEvPhm } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 32 · 电池寿命预测（RUL） ==
   PHM 的中间那一层：给一条 SOH 历史 → 外推「什么时候到报废线 65%」→ 还剩几个周期。
   两种假设：线性（按最近斜率匀速掉）vs 加速（越近报废掉得越快）。
   真答案：整条轨迹里真正跌到 65% 的位置（含未来，仅教学用）。
   画布：一条 SOH 轨迹 + 两条外推线（线性/加速）+ 报废线 65%。
   ================================================================= */

const RUL = (() => {
  const board = $('rulBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const phm = makeEvPhm();
  const tracks = phm.simulate(20261231);

  let at = 80;          // 当前时刻（第几周期）
  let pick = 0;         // 选哪条衰减车（索引指向 decayTracks() 列表）
  let picked = null;    // 选中的衰减车（{ i, tr, cross }）

  function decayTracks() {
    const out = [];
    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i].tr;
      const cross = tr.findIndex((v) => v <= 65);
      if (cross >= 0) out.push({ i, tr, cross });
    }
    return out;
  }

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
    const pad = 24, top = 30, bot = 28;
    const decay = decayTracks();
    if (!picked || !picked.tr) picked = decay[0];
    const tr = picked.tr;
    const xOf = (i) => pad + (i / (tr.length - 1)) * (w - pad * 2);
    const yOf = (v) => h - bot - (v / 100) * (h - top - bot);

    // 网格线
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    for (const v of [0, 25, 50, 65, 75, 100]) {
      const y = yOf(v);
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(w - pad, y); ctx.stroke();
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(v + '%', pad, y - 6);
    }
    // 报废线
    ctx.strokeStyle = COL.acc; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(pad, yOf(65)); ctx.lineTo(w - pad, yOf(65)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.acc; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
    ctx.fillText('报废线 65%', w - pad, yOf(65) - 8);

    // 历史（到 at）
    ctx.strokeStyle = COL.text; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i <= at; i++) { const x = xOf(i), y = yOf(tr[i]); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke();
    // 当前点
    ctx.fillStyle = COL.acc; ctx.beginPath(); ctx.arc(xOf(at), yOf(tr[at]), 4, 0, Math.PI * 2); ctx.fill();
    // 未来真值（淡）
    ctx.strokeStyle = 'rgba(238,241,246,.22)'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]); ctx.beginPath();
    for (let i = at; i < tr.length; i++) { const x = xOf(i), y = yOf(tr[i]); if (i === at) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke(); ctx.setLineDash([]);

    const cur = tr[at], rate = r.rate;

    // ============ 电池小图标（左上角，电量随当前 SOH 变） ============
    const batX = w - pad - 92, batY = 26, batW = 44, batH = 14;
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(batX, batY, batW, batH, 3); ctx.stroke();
    ctx.fillStyle = COL.line2; ctx.fillRect(batX + batW, batY + 4, 3, batH - 8);   // 电池正极
    const lvl = Math.max(0, Math.min(1, (cur - 65) / 35));                        // 65%→0, 100%→1
    ctx.fillStyle = lvl > 0.5 ? COL.ok : lvl > 0.25 ? COL.warn : COL.acc;
    ctx.fillRect(batX + 2, batY + 2, Math.max(0, (batW - 4) * lvl), batH - 4);
    ctx.fillStyle = COL.text2; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(`电池 ${cur.toFixed(0)}%`, batX + batW + 10, batY + batH / 2 + 1);

    // 两条外推：线性 / 加速（从当前点往右画到 65%）
    const drawExtrap = (ratePer, col, label) => {
      if (ratePer <= 1e-6 || cur <= 65) return;
      const steps = Math.min(tr.length - 1 - at, Math.ceil((cur - 65) / ratePer) + 2);
      ctx.strokeStyle = col; ctx.lineWidth = 2.4; ctx.beginPath();
      for (let k = 0; k <= steps; k++) {
        const i = at + k, v = Math.max(0, cur - ratePer * k);
        const x = xOf(Math.min(i, tr.length - 1)), y = yOf(v);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      // 标注用底衬，避免压在线上
      const lx = xOf(Math.min(at + steps, tr.length - 1)) - 30, ly = yOf(Math.max(0, cur - ratePer * steps)) - 8;
      ctx.fillStyle = COL.surface; ctx.fillRect(lx - 3, ly - 7, 26, 12);
      ctx.fillStyle = col; ctx.font = '700 9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(label, lx, ly + 3);
    };
    drawExtrap(rate, COL.warn, '线性');
    drawExtrap(rate * 1.3, COL.blue, '加速');

    // 标题
    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`SOH 历史（到第 ${at} 周期）当前 ${cur.toFixed(1)}%`, pad, 18);
    ctx.textAlign = 'right'; ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText(r.rul > 0 ? `真答案：还差 ${r.trueRul == null ? '—' : r.trueRul} 周期到报废` : '已到报废线', w - pad, 18);
  }

  function refresh() {
    const decay = decayTracks();
    if (!picked || !picked.tr) picked = decay[0];
    const tr = picked.tr;
    const r = phm.rulOf(tr.slice(0, at + 1));
    const trueRul = phm.trueRulAt(tr, at);
    if ($('rulAt')) $('rulAt').textContent = at;
    if ($('rulAtO')) $('rulAtO').textContent = at;
    $('rulSoh').textContent = r.cur.toFixed(1) + '%';
    $('rulLin').textContent = r.linear > 0 ? Math.round(r.linear) + ' 期' : '—';
    $('rulAcc').textContent = r.accel > 0 ? Math.round(r.accel) + ' 期' : '—';
    $('rulTrue').textContent = trueRul == null ? '—（没到线）' : trueRul + ' 期';
    const cmp = $('rulCompare');
    if (cmp) {
      const diff = (r.linear > 0 && trueRul != null) ? Math.round(r.linear - trueRul) : null;
      cmp.innerHTML = diff == null
        ? `<span class="mini">这条曲线现在还没到/已到报废线：把「当前周期」拖回更早，看预测长什么样。</span>`
        : `线性预测 <b>${Math.round(r.linear)}</b> 期　加速预测 <b>${Math.round(r.accel)}</b> 期　真答案 <b>${trueRul}</b> 期　→ 线性差 <b style="color:${diff > 0 ? 'var(--acc)' : 'var(--ok)'}">${diff > 0 ? '+' + diff : diff}</b> 期` +
          `<br><span class="mini">为什么差？退化在低位会加速——线性只按「最近斜率」匀速外推，会低估加速段；加速外推更接近真值。同一条观测，两种假设给出不同 RUL——这就是 PHM 的难点：<b>预测多准，取决于你假设的退化模型对不对</b>。</span>`;
    }
    $('rulWhat').innerHTML = `<b>第 ${at} 周期</b>：SOH <b>${r.cur.toFixed(1)}%</b>，最近 ${tr.length > at ? Math.min(20, at) : at} 期平均每期掉 <b>${ratePct(r.rate)}</b>。` +
      `<br><span class="mini">RUL = 剩余寿命。点「换一辆车」看别的轨迹；拖「当前周期」回到更早——真答案会随你选的时刻变，但「线性 vs 加速」的差一直在。</span>`;
    drawBoard({ ...r, trueRul });
  }

  function ratePct(rate) { return (rate * 100).toFixed(2) + '%/期'; }

  const atSl = $('rulAt');
  if (atSl) atSl.addEventListener('input', (e) => { at = +e.target.value; refresh(); });
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('rulNext', () => { const decay = decayTracks(); pick = (pick + 1) % decay.length; picked = decay[pick]; refresh(); });
  bind('rulReset', () => { at = 80; pick = 0; picked = null; if ($('rulAt')) $('rulAt').value = '80'; refresh(); });

  refresh();
  return { phm, refresh };
})();

export default RUL;
