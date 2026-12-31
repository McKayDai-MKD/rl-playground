import { $, COL } from './rl-core.js';

/* ================================================================= 33 · 先修谁（检修优先级） ==
   PHM 的终点不是「诊断」，是「资源有限下的决策」。
   一辆车 / 一条线上有多个可退化部件（电池、冷机、刹车、轮胎），一天只能修一个——
   先修谁？两种排法：
     ① 紧急度优先：还剩寿命（RUL）按失败损失加权 → 先修「又快坏又赔得多」的
     ② 便宜优先：先修成本低的（能修两个 vs 修一个贵的）
   算一下「一天只能修 k 个」下，总损失（没修到的部件若坏了 → 失败损失 × 概率）最小。
   ================================================================= */

const REPAIR = (() => {
  const board = $('repBoard'); if (!board) return;
  const ctx = board.getContext('2d');

  // 部件：名字 / 剩余寿命（周期）/ 失败损失（元）/ 维修成本（元）
  const PARTS = [
    { key: 'batt',  name: '电池包',   rul: 6,  failCost: 1800, fixCost: 900 },
    { key: 'reef',  name: '冷机',     rul: 3,  failCost: 2600, fixCost: 500 },
    { key: 'brake', name: '刹车',     rul: 2,  failCost: 1500, fixCost: 300 },
    { key: 'tire',  name: '轮胎',     rul: 8,  failCost: 400,  fixCost: 200 },
  ];

  let k = 1;              // 一天能修几个
  let mode = 'risk';      // risk=紧急度优先 / cheap=便宜优先
  let best = null;        // 穷举最优（k 个里选哪几个）

  // 概率：RUL 越短越危险（教学：p = 1 - rul/10，越近 0 越危险）
  function prob(p) { return Math.max(0, Math.min(1, 1 - p.rul / 10)); }
  // 修了 → 不损失；没修 → 期望损失 = 失败损失 × 概率
  function evalPlan(picked) {
    const set = new Set(picked);
    let loss = 0, cost = 0;
    for (const p of PARTS) {
      if (set.has(p.key)) cost += p.fixCost;
      else loss += p.failCost * prob(p);
    }
    return { loss, cost, total: loss + cost };
  }
  // 穷举：k 个里选哪 k 个（组合）→ 总损失最小
  function bestOf() {
    let bestR = null;
    const n = PARTS.length;
    const rec = (start, chosen) => {
      if (chosen.length === k) { const r = evalPlan(chosen); if (!bestR || r.total < bestR.total) bestR = { ...r, chosen: chosen.slice() }; return; }
      for (let i = start; i < n; i++) { chosen.push(PARTS[i].key); rec(i + 1, chosen); chosen.pop(); }
    };
    rec(0, []);
    return bestR;
  }
  // 两种启发式：紧急度（失败损失×概率 降序）/ 便宜（fixCost 升序）
  function heur(m) {
    const list = PARTS.map((p) => ({ ...p, score: m === 'risk' ? p.failCost * prob(p) : -p.fixCost })).sort((a, b) => b.score - a.score).slice(0, k);
    return list.map((p) => p.key);
  }

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function drawBoard(picked) {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 22;
    ctx.fillStyle = COL.text; ctx.font = '700 13px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`一天只能修 ${k} 个 —— 先修谁？`, pad, 26);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText('部件：剩余寿命 / 失败损失 / 是否已修', pad, 44);

    const set = new Set(picked);
    const y0 = 70, rowH = 62;
    PARTS.forEach((p, i) => {
      const y = y0 + i * rowH;
      const done = set.has(p.key);
      const pr = prob(p);
      // 部件「卡片」：一条圆角框，里面放部件图形 + 三条状态
      const bx = pad, bw = w - pad * 2, bh = rowH - 10;
      ctx.fillStyle = done ? 'rgba(53,208,127,.06)' : 'rgba(255,255,255,.025)';
      ctx.strokeStyle = done ? COL.ok : COL.line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(bx, y, bw, bh, 8); ctx.fill(); ctx.stroke();

      // 部件图形（左侧小图标：电池 / 冷机 / 刹车 / 轮胎）
      const ix = bx + 16, iy = y + bh / 2;
      ctx.save(); ctx.translate(ix, iy);
      if (p.key === 'batt') {   // 电池：横矩形 + 正极
        ctx.strokeStyle = done ? COL.ok : COL.warn; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.roundRect(-11, -7, 20, 14, 3); ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle; ctx.fillRect(9, -4, 3, 8);
        ctx.fillStyle = done ? 'rgba(53,208,127,.5)' : 'rgba(255,176,46,.45)';
        ctx.fillRect(-9, -5, 14, 10);
      } else if (p.key === 'reef') {  // 冷机：雪花
        ctx.strokeStyle = done ? COL.ok : COL.blue; ctx.lineWidth = 1.5;
        for (let a = 0; a < 3; a++) {
          ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(0, 9);
          ctx.stroke(); ctx.rotate(Math.PI / 3);
        }
      } else if (p.key === 'brake') {  // 刹车：圆盘 + 卡钳
        ctx.strokeStyle = done ? COL.ok : COL.acc; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
        ctx.fillRect(7, -5, 5, 10);
      } else {                        // 轮胎：圆 + 内圈
        ctx.strokeStyle = done ? COL.ok : COL.text2; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();

      // 名字 + 剩余寿命条（横条从右往左缩：RUL 越短条越短）
      ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(p.name, bx + 36, y + 18);
      // 剩余寿命条：满 10 期
      const barX = bx + 36, barY = y + 26, barW = bw - 120, barH = 7;
      ctx.fillStyle = 'rgba(255,255,255,.07)';
      ctx.beginPath(); ctx.roundRect(barX, barY, barW, barH, 3); ctx.fill();
      const f = Math.max(0.06, Math.min(1, p.rul / 10));
      ctx.fillStyle = p.rul <= 3 ? COL.acc : p.rul <= 6 ? COL.warn : COL.ok;
      ctx.beginPath(); ctx.roundRect(barX, barY, barW * f, barH, 3); ctx.fill();
      ctx.fillStyle = COL.text2; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(`剩 ${p.rul} 期`, barX + barW + 8, y + 33);

      // 第二行：失败损失 / 维修成本
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(`失败 ${p.failCost} 元 · 修 ${p.fixCost} 元 · 失败概率 ${(pr * 100).toFixed(0)}%`, bx + 36, y + 46);

      // 右上：已修 / 待修徽章
      ctx.textAlign = 'right'; ctx.font = '700 10px ui-monospace,Menlo,monospace';
      if (done) {
        ctx.fillStyle = COL.ok; ctx.fillText('✓ 已修', bx + bw - 10, y + 18);
      } else {
        ctx.fillStyle = COL.acc; ctx.fillText('待修', bx + bw - 10, y + 18);
      }
      ctx.textAlign = 'left';
    });
    // 底部
    const r = evalPlan(picked);
    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
    ctx.fillText(`当前方案：修 ${picked.length} 个 · 总代价 ${Math.round(r.total)} 元（维修 ${r.cost} + 期望损失 ${Math.round(r.loss)}）`, pad, h - 12);
  }

  function refresh() {
    const picked = mode === 'risk' ? heur('risk') : heur('cheap');
    const r = evalPlan(picked);
    if ($('repK')) $('repK').value = k;
    if ($('repKO')) $('repKO').textContent = k;
    $('repPick').textContent = picked.map((kk) => PARTS.find((p) => p.key === kk).name).join('、');
    $('repLoss').textContent = Math.round(r.total) + ' 元';
    const cmp = $('repCompare');
    if (cmp) {
      const b = bestOf();
      const diff = Math.round(r.total - b.total);
      cmp.innerHTML = `你的排法（${mode === 'risk' ? '紧急度优先' : '便宜优先'}）：总代价 <b>${Math.round(r.total)}</b> 元　穷举最优：<b>${Math.round(b.total)}</b> 元` +
        (diff > 0 ? `　<span style="color:var(--acc)">多花 ${diff} 元</span>` : '　<span style="color:var(--ok)">一样</span>') +
        `<br><span class="mini">穷举把「修哪 ${k} 个」的所有组合都试了一遍（4 选 ${k}）；启发式的两条路——「谁最危险先修」不一定对，因为还要看「修它贵不贵」「失败了赔多少」。</span>`;
    }
    $('repWhat').innerHTML = `<b>决策顺序：紧急度 vs 成本 vs 失败损失</b>——` +
      (mode === 'risk' ? '先修「失败损失 × 概率」最高的（越危险、越赔钱越先修）。' : '先修最便宜的（同样钱能修更多个）。') +
      `<br><span class="mini">PHM 的最后一步不是「诊断出什么坏了」，而是<b>「一堆坏东西里，先修哪个」</b>——这就是把「预测」接上「决策」。</span>`;
    drawBoard(picked);
  }

  const kSl = $('repK');
  if (kSl) kSl.addEventListener('input', (e) => { k = +e.target.value; refresh(); });
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('repModeRisk', () => { mode = 'risk'; $('repModeRisk').classList.add('on'); $('repModeCheap').classList.remove('on'); refresh(); });
  bind('repModeCheap', () => { mode = 'cheap'; $('repModeCheap').classList.add('on'); $('repModeRisk').classList.remove('on'); refresh(); });
  bind('repBest', () => { const b = bestOf(); if (b) { $('repCompare').innerHTML += `<br><span class="mini">穷举最优选的 ${k} 个：<b>${b.chosen.map((kk) => PARTS.find((p) => p.key === kk).name).join('、')}</b></span>`; } });

  refresh();
  return { PARTS, refresh };
})();

export default REPAIR;
