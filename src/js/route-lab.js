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
  let stall = 0;       // 连续几代没变好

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

    // 路线连线：drawT 0..1 时按折线累计长度「描」出来（像笔在画线）
    const T = o.drawT != null ? o.drawT : 1;
    if (T > 0) {
      const pts = [{ x: px(depot.x), y: py(depot.y) }];
      for (const p of perm) pts.push({ x: px(ga.cust[p].x), y: py(ga.cust[p].y) });
      pts.push({ x: px(depot.x), y: py(depot.y) });
      let total = 0; const segs = [];
      for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); segs.push(d); total += d; }
      let remain = total * T;
      ctx.strokeStyle = 'rgba(255,90,60,.55)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length && remain > 0; i++) {
        const d = segs[i - 1];
        const f = Math.min(1, remain / d);
        ctx.lineTo(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f);
        remain -= d;
      }
      ctx.stroke();
    }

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
    // 柱子过渡：cargoFrom 是旧顺序（每个客户在旧顺序里的位置），cargoT 0..1
    // 每个客户块从「旧位」滑到「新位」（线性插值），让人看到「顺序一变，货跟着挪」
    const cargoFrom = o.cargoFrom || null;
    const cargoT = o.cargoT != null ? o.cargoT : 1;
    // 错峰生长：每根柱子的高度按顺序晚一点长出来（从左到右）
    let cargoStagger = o.cargoStagger;  // 0..1
    perm.forEach((p, order) => {
      const c = ga.cust[p];
      const loadIdx = ga.n - 1 - order;
      const bxNew = tx + 6 + loadIdx * slotW;
      let bx = bxNew;
      if (cargoFrom && cargoT < 1) {
        const oldOrder = cargoFrom.indexOf(p);
        if (oldOrder >= 0) {
          const oldIdx = ga.n - 1 - oldOrder;
          const bxOld = tx + 6 + oldIdx * slotW;
          bx = bxOld + (bxNew - bxOld) * cargoT;
        }
      }
      let bh = Math.min(th - 40, (c.kg / maxKg) * (th - 60));
      if (cargoStagger != null) {
        const local = Math.max(0, Math.min(1, (cargoStagger - loadIdx / ga.n * 0.6) / 0.4));
        bh = bh * (1 - Math.pow(1 - local, 3));
      }
      // 过渡中加阴影，强调「在动」
      if (cargoFrom && cargoT < 1 && Math.abs(bx - bxNew) > 0.5) {
        ctx.fillStyle = 'rgba(0,0,0,.35)';
        ctx.fillRect(bx + 3, baseY - bh + 3, slotW - 4, bh);
      }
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

    // 达标徽章（当连续 3 代没再变好时：已收敛）
    if (o.done) {
      const bw = 108, bh = 24, bx = w / 2 - bw / 2, by = h - 26;
      ctx.fillStyle = `rgba(53,208,127,${0.92 * o.done})`;
      ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 12); ctx.fill();
      ctx.fillStyle = '#06210f'; ctx.font = 'bold 11px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('✓ 路线已收敛', w / 2, by + bh / 2 + 1);
    }
  }

  function refresh() {
    const b = bestOf(pop);
    $('routeGen').textContent = String(gen);
    $('routeKm').textContent = b.ev.km.toFixed(0) + ' km';
    $('routeFit').textContent = b.ev.fit.toFixed(0);
    $('routeWhat').innerHTML = what;
  }

  function reset() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('routeAuto').textContent = '连跑多代'; }
    ga = makeGaRoute();
    pop = Array.from({ length: 12 }, () => ga.randomChromosome());
    gen = 0; busy = false; gens = []; viewNo = null; stall = 0;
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

  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  function raf(ms, drawFn) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        const t = Math.min(1, (performance.now() - t0) / ms);
        drawFn(t);
        if (t < 1) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  async function stepOnce() {
    if (busy) return;
    busy = true;
    if (viewNo != null) {
      // 从回看态回到最新代
      const last = gens[gens.length - 1];
      pop = last.pop.slice(); gen = last.gen; viewNo = null;
    }
    const prevBest = pop.reduce((a, c) => (ga.evaluate(c).fit > ga.evaluate(a).fit ? c : a), pop[0]);
    const b0 = bestOf(pop);
    const r2 = gaRouteNext(pop, ga);
    pop = r2.next; gen++;
    const evNew = r2.evals[r2.stats.bestIdx];
    const newBest = pop[r2.stats.bestIdx];
    gens.push({ gen, perm: newBest, pop: pop.slice(), km: evNew.km, fit: r2.stats.best });
    const improved = r2.stats.best > b0.ev.fit + 1e-9;
    if (improved) stall = 0; else stall++;
    what = `<span class="big">第 ${gen} 代</span>路线顺序换成新的了。里程 <b>${evNew.km.toFixed(0)}km</b>，适应度 <b>${r2.stats.best.toFixed(0)}</b>（上一代 ${b0.ev.fit.toFixed(0)}）。` +
      (improved ? '<br><span class="mini">变好了：路线更短，或者装载更合规矩。</span>' : '<br><span class="mini">这代没变好，再试一代。</span>');
    refresh();
    // 描线动画：路线从仓库起沿路径画出来（0→1），同时车厢从旧顺序滑到新顺序
    await raf(700, (t) => {
      const e = easeOut(t);
      drawBoard(newBest, { ev: evNew, drawT: e, cargoFrom: prevBest, cargoT: e, cargoStagger: t });
    });
    // 连续 3 代没变好 → 收敛
    if (stall >= 3) {
      await raf(500, (t) => drawBoard(newBest, { ev: evNew, done: Math.sin(t * Math.PI) }));
      drawBoard(newBest, { ev: evNew, done: 1 });
    } else {
      drawBoard(newBest, { ev: evNew });
    }
    renderGens();
    busy = false;
  }

  $('routeNext').addEventListener('click', () => { if (busy) { if ($('routeNext').dataset.busy !== '1') { $('routeNext').dataset.busy = '1'; $('routeNext').title = '上一代动画正在播放，马上就好'; } return; } stepOnce(); });
  $('routeAuto').addEventListener('click', () => {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('routeAuto').textContent = '连跑多代'; return; }
    $('routeAuto').textContent = '暂停';
    autoTimer = setInterval(() => { if (!busy) stepOnce(); }, 400);
  });
  $('routeReset').addEventListener('click', reset);

  reset();
  return {};
})();
