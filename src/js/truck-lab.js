import { makeGaTruck, gaTruckNext } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 14 GA·卡车路线 + 禁行 ==
   网格示意路网（不用高德、不联网）：6×5 的城市道路；几条边对卡车禁行（红斜杠）。
   基因 = 客户访问顺序；适应度 = 400 − 里程（卡车要绕开禁行 → 里程更长）。
   画布：左=路网（节点圆点 + 禁行边红斜杠 + 路线连线），右=里程读数。
   动效：路线描线、卡车沿路网跑（从仓库出发）、遇到禁行边红闪。
   ========================================================================= */

const TRUCK = (() => {
  const board = $('truckBoard');
  const ctx = board.getContext('2d');
  let ga = makeGaTruck();
  let pop = [];
  let gen = 0;
  let what = '';
  let busy = false;
  let autoTimer = null;
  let gens = [];
  let viewNo = null;
  let stall = 0;
  const BAN_LABEL = { '2,0': '限行', '3,2': '限高', '4,4': '限重' };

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

  // 网格坐标 → 画布坐标
  let G = null;
  function geom(w, h) {
    const pad = 30;
    const cw = (w - pad * 2) / (ga.cols - 1);
    const ch = (h - pad * 2 - 26) / (ga.rows - 1);
    return { pad, cw, ch, x: (c) => pad + c * cw, y: (r) => pad + 26 + r * ch };
  }

  // 用 BFS 找一条从起点到终点的最短路（卡车，绕禁行），返回节点序列
  function bfsPath(sx, sy, tx, ty) {
    const W = ga.cols, H = ga.rows;
    const prev = new Map(); const q = [[sx, sy]]; const seen = new Set([sx + ',' + sy]);
    while (q.length) {
      const [x, y] = q.shift();
      if (x === tx && y === ty) break;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (ga.isBanned(x, y, nx, ny)) continue;
        const k = nx + ',' + ny;
        if (seen.has(k)) continue;
        seen.add(k); prev.set(k, x + ',' + y); q.push([nx, ny]);
      }
    }
    // 回溯
    const path = []; let cur = tx + ',' + ty;
    while (cur) { path.unshift(cur.split(',').map(Number)); cur = prev.get(cur); }
    return path;
  }

  // 把整条路线（仓库→客户…→仓库）拆成一段段的节点序列
  function routeSegments(perm) {
    const segs = [];
    let px = ga.depot[0], py = ga.depot[1];
    for (const p of perm) {
      const c = ga.cust[p];
      segs.push(bfsPath(px, py, c.c, c.r));
      px = c.c; py = c.r;
    }
    segs.push(bfsPath(px, py, ga.depot[0], ga.depot[1]));
    return segs;
  }

  function drawBoard(perm, opts) {
    const o = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    G = geom(w, h);
    const ev = o.ev || evalOf(perm);

    // 路网底：所有相邻节点的边（灰线）；禁行边画红斜杠
    for (let r = 0; r < ga.rows; r++) {
      for (let c = 0; c < ga.cols; c++) {
        const x = G.x(c), y = G.y(r);
        if (c < ga.cols - 1) {
          const banned = ga.isBanned(c, r, c + 1, r);
          ctx.strokeStyle = banned ? 'rgba(255,90,60,.55)' : COL.line;
          ctx.lineWidth = banned ? 2.4 : 1;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(G.x(c + 1), y); ctx.stroke();
          if (banned) { // 红斜杠 + 小标签
            const mx = (x + G.x(c + 1)) / 2, my = y;
            ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.moveTo(mx - 5, my - 5); ctx.lineTo(mx + 5, my + 5); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(mx + 5, my - 5); ctx.lineTo(mx - 5, my + 5); ctx.stroke();
            ctx.fillStyle = 'rgba(255,90,60,.9)'; ctx.font = '7px ui-monospace,Menlo,monospace';
            ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
            ctx.fillText(BAN_LABEL[c + ',' + r], mx, my - 7);
          }
        }
        if (r < ga.rows - 1) {
          const banned = ga.isBanned(c, r, c, r + 1);
          ctx.strokeStyle = banned ? 'rgba(255,90,60,.55)' : COL.line;
          ctx.lineWidth = banned ? 2.4 : 1;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, G.y(r + 1)); ctx.stroke();
          if (banned) {
            const mx = x, my = (y + G.y(r + 1)) / 2;
            ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.moveTo(mx - 5, my - 5); ctx.lineTo(mx + 5, my + 5); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(mx + 5, my - 5); ctx.lineTo(mx - 5, my + 5); ctx.stroke();
          }
        }
      }
    }
    // 节点小圆点
    for (let r = 0; r < ga.rows; r++) for (let c = 0; c < ga.cols; c++) {
      ctx.fillStyle = COL.line2;
      ctx.beginPath(); ctx.arc(G.x(c), G.y(r), 1.6, 0, Math.PI * 2); ctx.fill();
    }

    // 路线（按段，沿 BFS 路径描出来）
    const segs = routeSegments(perm);
    const T = o.drawT != null ? o.drawT : 1;
    let totalSteps = 0;
    for (const s of segs) totalSteps += Math.max(0, s.length - 1);
    let remain = totalSteps * T;   // 剩余要画的「步数」
    ctx.strokeStyle = 'rgba(255,90,60,.75)'; ctx.lineWidth = 2.2;
    ctx.beginPath();
    let started = false;
    for (const s of segs) {
      for (let i = 1; i < s.length && remain > 0; i++) {
        const a = s[i - 1], b = s[i];
        const from = { x: G.x(a[0]), y: G.y(a[1]) }, to = { x: G.x(b[0]), y: G.y(b[1]) };
        const f = Math.min(1, remain);   // 每段一步，remain 是步数
        if (!started) { ctx.moveTo(from.x, from.y); started = true; }
        ctx.lineTo(from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f);
        remain -= 1;
      }
    }
    ctx.stroke();

    // 仓库
    ctx.fillStyle = COL.acc;
    ctx.beginPath(); ctx.arc(G.x(ga.depot[0]), G.y(ga.depot[1]), 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = COL.text; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('仓', G.x(ga.depot[0]), G.y(ga.depot[1]) - 12);

    // 客户点 + 访问序号；卡车经过时闪一圈（到站脉冲）
    perm.forEach((p, order) => {
      const c = ga.cust[p];
      const x = G.x(c.c), y = G.y(c.r);
      if (o.truck != null) {
        const near = segs[order];   // 这一站是 segs[order] 的终点
        const segEnd = (function () {
          let total = 0; for (const sg of segs) total += Math.max(0, sg.length - 1);
          let cum = 0;
          for (let k = 0; k < segs.length; k++) {
            cum += Math.max(0, segs[k].length - 1);
            if (k === order) return cum / total;   // 到站时的总进度
          }
          return 1;
        })();
        const d = Math.abs(o.truck - segEnd);
        if (d < 0.25) {
          const rr = 6 + (1 - d / 0.25) * 14;
          ctx.strokeStyle = COL.ok; ctx.globalAlpha = Math.max(0, 1 - d / 0.25);
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
      ctx.fillStyle = COL.blue; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL.text; ctx.font = 'bold 9px ui-monospace,Menlo,monospace';
      ctx.fillText(c.name, x, y - 14);
      ctx.fillStyle = COL.acc2; ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.fillText('第' + (order + 1), x, y + 17);
    });

    // 卡车（沿路线跑）：o.truck 是 0..1 的进度；同时画出车头方向箭头
    if (o.truck != null) {
      const pos = truckAt(segs, o.truck);
      if (pos) {
        // 方向：取下一小段的方向
        const dir = truckDir(segs, o.truck);
        if (dir) {
          const ax = pos.x + dir.x * 10, ay = pos.y + dir.y * 10;
          ctx.strokeStyle = COL.warn; ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - dir.x * 6 - dir.y * 4, ay - dir.y * 6 + dir.x * 4);
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - dir.x * 6 + dir.y * 4, ay - dir.y * 6 - dir.x * 4);
          ctx.stroke();
        }
        ctx.fillStyle = COL.warn;
        ctx.beginPath(); ctx.arc(pos.x, pos.y, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#1a1206'; ctx.font = 'bold 8px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('卡', pos.x, pos.y);
      }
    }

    // 底部读数
    ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`卡车 ${ev.km} 步 · 小车 ${ev.kmCar} 步 · 绕行 +${ev.detour} 步 · 适应度 ${ev.fit.toFixed(0)}`, 14, h - 6);
  }

  // 卡车当前方向（单位向量）
  function truckDir(segs, t) {
    let total = 0;
    for (const s of segs) total += Math.max(0, s.length - 1);
    let target = total * t;
    for (const s of segs) {
      for (let i = 1; i < s.length; i++) {
        if (target <= 1) {
          const a = s[i - 1], b = s[i];
          const dx = G.x(b[0]) - G.x(a[0]), dy = G.y(b[1]) - G.y(a[1]);
          const len = Math.hypot(dx, dy) || 1;
          return { x: dx / len, y: dy / len };
        }
        target -= 1;
      }
    }
    return null;
  }

  // 按「走过的总步数比例」求卡车当前位置
  function truckAt(segs, t) {
    let total = 0;
    for (const s of segs) total += Math.max(0, s.length - 1);
    let target = total * t;
    for (const s of segs) {
      for (let i = 1; i < s.length; i++) {
        if (target <= 1) {
          const a = s[i - 1], b = s[i];
          const f = Math.max(0, Math.min(1, target));
          return { x: G.x(a[0]) + (G.x(b[0]) - G.x(a[0])) * f, y: G.y(a[1]) + (G.y(b[1]) - G.y(a[1])) * f };
        }
        target -= 1;
      }
    }
    // 终点
    const last = segs[segs.length - 1];
    const p = last[last.length - 1];
    return { x: G.x(p[0]), y: G.y(p[1]) };
  }

  function refresh() {
    const b = bestOf(pop);
    $('truckGen').textContent = String(gen);
    $('truckKm').textContent = b.ev.km + ' 步';
    $('truckFit').textContent = b.ev.fit.toFixed(0);
    $('truckWhat').innerHTML = what;
  }

  function renderGens() {
    const box = $('truckGens');
    if (!box) return;
    box.innerHTML = gens.map((g2, i) => `<button type="button" class="st${viewNo === i ? ' on' : ''}" data-gen="${i}">${g2.gen}</button>`).join('');
    box.querySelectorAll('button[data-gen]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.gen;
        viewNo = i;
        const snap = gens[i];
        what = `<span class="big">第 ${snap.gen} 代（回看）</span>卡车 ${snap.km} 步，适应度 <b>${snap.fit.toFixed(0)}</b>。` +
          `<br><span class="mini">点「下一代」回到最新一代继续演化。</span>`;
        drawBoard(snap.perm, { ev: snap.ev });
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
      const last = gens[gens.length - 1];
      pop = last.pop.slice(); gen = last.gen; viewNo = null;
    }
    const b0 = bestOf(pop);
    const r2 = gaTruckNext(pop, ga);
    pop = r2.next; gen++;
    const evNew = r2.evals[r2.stats.bestIdx];
    const newBest = pop[r2.stats.bestIdx];
    gens.push({ gen, perm: newBest, pop: pop.slice(), km: evNew.km, fit: r2.stats.best, ev: evNew });
    const improved = r2.stats.best > b0.ev.fit + 1e-9;
    if (improved) stall = 0; else stall++;
    what = `<span class="big">第 ${gen} 代</span>卡车路线换成新的了。卡车 <b>${evNew.km} 步</b>、小车 ${evNew.kmCar} 步（绕行 +${evNew.detour}），适应度 <b>${r2.stats.best.toFixed(0)}</b>。` +
      (improved ? '<br><span class="mini">变好了：更短，或绕开了禁行。</span>' : '<br><span class="mini">这代没变好，再试一代。</span>');
    refresh();
    // 描线 + 卡车沿路跑
    await raf(700, (t) => {
      const e = easeOut(t);
      drawBoard(newBest, { ev: evNew, drawT: e, truck: e });
    });
    if (stall >= 3) {
      await raf(500, (t) => drawBoard(newBest, { ev: evNew, done: Math.sin(t * Math.PI) }));
      drawBoard(newBest, { ev: evNew, done: 1 });
    } else {
      drawBoard(newBest, { ev: evNew });
    }
    renderGens();
    busy = false;
  }

  function reset() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('truckAuto').textContent = '连跑多代'; }
    ga = makeGaTruck();
    pop = Array.from({ length: 12 }, () => ga.randomChromosome());
    gen = 0; busy = false; gens = []; viewNo = null; stall = 0;
    what = '<span class="big">初始路线</span>6 个客户、一张 6×5 的示意路网。<b>红色斜杠 = 卡车禁行</b>（限行 / 限高 / 限重），卡车必须绕开。' +
      '<br><span class="mini">黄色圆点是卡车，沿路线跑；路线会绕开禁行边。</span><br>点「下一代」看 GA 把路线改得越来越短、越来越合规。';
    drawBoard(pop[bestOf(pop).i], { ev: bestOf(pop).ev });
    renderGens(); refresh();
  }

  $('truckNext').addEventListener('click', stepOnce);
  $('truckAuto').addEventListener('click', () => {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('truckAuto').textContent = '连跑多代'; return; }
    $('truckAuto').textContent = '暂停';
    autoTimer = setInterval(() => { if (!busy) stepOnce(); }, 400);
  });
  $('truckReset').addEventListener('click', reset);

  reset();
  return {};
})();
