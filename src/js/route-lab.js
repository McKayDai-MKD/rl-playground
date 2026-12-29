import { makeGaRoute, gaRouteNext } from './sims.js';
import { $, COL, FONT } from './rl-core.js';

/* ================================================================= 10 GA·路线与配载 ==
   6 个客户、一辆车：先决定访问顺序（基因），再由顺序决定装载（后送→车头、先送→车门）。
   画布：左半是地图（仓库 + 6 个客户 + 连线），右半是车厢（按访问顺序倒着装）。
   适应度 = 600 − 里程 − 惩罚；越高越好。
   ========================================================================= */

const ROUTE = (() => {
  const board = $('routeBoard');
  const ctx = board.getContext('2d');
  let ga = makeGaRoute();
  let pop = [];
  let gen = 0;
  let what = '';
  let busy = false;
  let autoTimer = null;
  let gens = [];       // 每代快照：{gen, perm, km, fit}
  let viewNo = null;   // 回看第几代

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }
  function evalOf(perm) { return ga.evaluate(perm); }
  function bestOf(p) {
    let bi = 0, bf = -1;
    for (let i = 0; i < p.length; i++) { const e = evalOf(p[i]); if (e.fit > bf) { bf = e.fit; bi = i; } }
    return { i: bi, ev: evalOf(p[bi]) };
  }

  /* ---------- 画布 ---------- */
  function drawBoard(perm, opts) {
    const o = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const ev = o.ev || evalOf(perm);

    const mapW = w * 0.56;            // 地图区
    const pad = 14;
    const mx = pad, my = 30, mw = mapW - pad * 1.5, mh = h - 44;

    // 地图底框
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    ctx.strokeRect(mx, my, mw, mh);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('地图（6 个客户）', mx + 6, my + 4);

    const px = (x) => mx + 10 + x * (mw - 20);
    const py = (y) => my + 10 + y * (mh - 20);
    const depot = ga.depot;

    // 路线连线
    ctx.strokeStyle = 'rgba(255,90,60,.55)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(px(depot.x), py(depot.y));
    for (const p of perm) ctx.lineTo(px(ga.cust[p].x), py(ga.cust[p].y));
    ctx.lineTo(px(depot.x), py(depot.y));
    ctx.stroke();

    // 访问序号（在线上的点标第几个到）
    // 仓库
    ctx.fillStyle = COL.acc;
    ctx.beginPath(); ctx.arc(px(depot.x), py(depot.y), 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = COL.text; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('仓', px(depot.x), py(depot.y) - 14);

    // 客户点
    perm.forEach((p, order) => {
      const c = ga.cust[p];
      const cx = px(c.x), cy = py(c.y);
      ctx.fillStyle = COL.blue; ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(p + 1), cx, cy + 15);
      ctx.fillStyle = COL.acc2; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText('第' + (order + 1) + '个', cx, cy + 26);
    });

    /* 右半：车厢装载（按访问顺序倒着装：最后送的放最里面 = 左侧车头） */
    const tx = mapW, tw = w - mapW - pad;
    const ty = 30, th = h - 44;
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
    ctx.strokeRect(tx + 2, ty, tw - 4, th);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('车厢（车头→车门）', tx + 8, ty + 4);

    const slotW = (tw - 12) / ga.n;
    const baseY = ty + th - 20;
    const maxKg = 500;
    perm.forEach((p, order) => {
      const c = ga.cust[p];
      // 装车位置：访问顺序 0（先送）放最右（靠车门），顺序 n-1（最后送）放最左（靠车头）
      const loadIdx = ga.n - 1 - order;
      const bx = tx + 6 + loadIdx * slotW;
      const bh = Math.min(th - 40, (c.kg / maxKg) * (th - 60));
      ctx.fillStyle = `rgba(90,162,255,${0.25 + 0.5 * (c.kg / maxKg)})`;
      ctx.fillRect(bx + 1, baseY - bh, slotW - 4, bh);
      ctx.strokeStyle = COL.blue; ctx.lineWidth = 1;
      ctx.strokeRect(bx + 1, baseY - bh, slotW - 4, bh);
      ctx.fillStyle = COL.text; ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(p + 1), bx + slotW / 2 - 1, baseY - bh / 2);
      ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.fillText('送' + (order + 1), bx + slotW / 2 - 1, baseY + 8);
    });

    // 底部读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`里程 ${ev.km.toFixed(0)}km　载重 ${ev.kg}kg　体积 ${ev.vol}　适应度 ${ev.fit.toFixed(0)}`, 14, 20);
  }

  function refresh() {
    const b = bestOf(pop);
    $('routeGen').textContent = String(gen);
    $('routeKm').textContent = b.ev.km.toFixed(0) + ' km';
    $('routeFit').textContent = b.ev.fit.toFixed(0);
    $('routeWhat').innerHTML = what;
  }

  function reset() {
    ga = makeGaRoute();
    pop = Array.from({ length: 12 }, () => ga.randomChromosome());
    gen = 0; busy = false; gens = []; viewNo = null;
    what = '<span class="big">初始路线</span>12 条随机访问顺序，货车里的货跟着顺序倒着装——先送的靠车门，最后送的放最里面。<br>' +
      '<span class="mini">左上是地图（连线是路线，客户下方是第几个到）；右边是车厢装载（从左到右：车头→车门）。</span><br>点「下一代」看路线怎么被越改越顺。';
    drawBoard(pop[bestOf(pop).i], { ev: bestOf(pop).ev });
    renderGens();
    refresh();
  }

  function renderGens() {
    const box = $('routeGens');
    if (!box) return;
    box.innerHTML = gens.map((g2, i) => `<button type="button" class="st${viewNo === i ? ' on' : ''}" data-gen="${i}">${g2.gen}</button>`).join('');
    box.querySelectorAll('button[data-gen]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.gen;
        viewNo = i;
        const snap = gens[i];
        what = `<span class="big">第 ${snap.gen} 代（回看）</span>里程 <b>${snap.km.toFixed(0)}km</b>，适应度 <b>${snap.fit.toFixed(0)}</b>。` +
          `<br><span class="mini">点「下一代」回到最新一代继续演化。</span>`;
        drawBoard(snap.perm, { ev: ga.evaluate(snap.perm) });
        renderGens(); refresh();
      });
    });
  }

  function stepOnce() {
    if (viewNo != null) {
      // 从回看态回到最新代
      const last = gens[gens.length - 1];
      pop = last.pop.slice(); gen = last.gen; viewNo = null;
    }
    const b0 = bestOf(pop);
    const r2 = gaRouteNext(pop, ga);
    pop = r2.next; gen++;
    const evNew = r2.evals[r2.stats.bestIdx];
    gens.push({ gen, perm: pop[r2.stats.bestIdx], pop: pop.slice(), km: evNew.km, fit: r2.stats.best });
    drawBoard(pop[r2.stats.bestIdx], { ev: evNew });
    renderGens();
    const improved = r2.stats.best > b0.ev.fit + 1e-9;
    what = `<span class="big">第 ${gen} 代</span>路线顺序换成新的了。里程 <b>${evNew.km.toFixed(0)}km</b>，适应度 <b>${r2.stats.best.toFixed(0)}</b>（上一代 ${b0.ev.fit.toFixed(0)}）。` +
      (improved ? '<br><span class="mini">变好了：路线更短，或者装载更合规矩。</span>' : '<br><span class="mini">这代没变好，再试一代。</span>');
    refresh();
  }

  $('routeNext').addEventListener('click', () => { if (busy) return; stepOnce(); });
  $('routeAuto').addEventListener('click', () => {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('routeAuto').textContent = '连跑多代'; return; }
    $('routeAuto').textContent = '暂停';
    autoTimer = setInterval(() => { if (!busy) stepOnce(); }, 280);
  });
  $('routeReset').addEventListener('click', reset);

  reset();
  return {};
})();
