import { $, COL } from './rl-core.js';

/* ================================================================= 15 装车顺序 + 卸车顺序 ==
   车厢像一根管子（LIFO）：先装进去的在最里面，最后装的靠车门。
   6 个客户（每站 1 个托盘）按「第 1 站 → 第 6 站」送。
   装车：叉车从车门推进去 → 最后送的（第 6 站）先进、放最里面；第 1 站最后装、靠车门。
   卸车：到第 1 站，把门口那个卸掉，后面的依次露出。
   画布：一条横向车厢（左=车头里，右=车门），6 个货位；一个黄色叉车在门口推进/拉出。
   ========================================================================= */

const ORDER = (() => {
  const board = $('orderBoard');
  const ctx = board.getContext('2d');
  const N = 6;
  // 每站一个托盘：站序 1..6（1 最先送），重量不同
  const stops = [
    { n: 1, kg: 200 }, { n: 2, kg: 500 }, { n: 3, kg: 300 },
    { n: 4, kg: 700 }, { n: 5, kg: 400 }, { n: 6, kg: 600 },
  ];
  const COLORS = ['#ff5a3c', '#ffb02e', '#5aa2ff', '#35d07f', '#b78bff', '#ff8368'];
  // 车厢：6 个位子，索引 0 = 最里面（靠车头），N-1 = 靠车门
  let slot = new Array(N).fill(null);   // 每个位子放的是几号站（stop.n）
  let loaded = 0;     // 已装（1..6）
  let unloaded = 0;   // 已卸
  let fork = null;    // 叉车位置 {x, y} 或 null
  let busy = false;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  // 位子几何：车厢横放，左=车头（最里面），右=车门
  function geom(w, h) {
    const pad = 22, top = 86, boxH = h - top - 60;
    const boxW = w - pad * 2;
    const slotW = boxW / N;
    return {
      pad, top, boxH, boxW,
      x: (i) => pad + i * slotW,           // 第 i 个位子左边界
      slotW,
      // 位子中心
      cx: (i) => pad + i * slotW + slotW / 2,
      cy: () => top + boxH / 2,
      doorX: w - pad,                       // 车门（右边缘）
    };
  }

  function drawBoard(opts) {
    const o = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const g = geom(w, h);

    // ============ ① 车厢剖面（侧视图）：车头在左（封闭），车门在右（开口） ============
    // 车顶 + 地板：两条粗线，把「车厢」框出来
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(g.pad + 6, g.top); ctx.lineTo(g.pad + g.boxW, g.top);            // 车顶
    ctx.moveTo(g.pad + 6, g.top + g.boxH); ctx.lineTo(g.pad + g.boxW, g.top + g.boxH); // 地板
    ctx.stroke();
    // 车头（左侧竖墙 + 小鼻子）
    ctx.beginPath(); ctx.moveTo(g.pad + 6, g.top); ctx.lineTo(g.pad + 6, g.top + g.boxH); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.05)';
    ctx.beginPath(); ctx.roundRect(g.pad - 10, g.top + g.boxH * 0.30, 14, g.boxH * 0.40, 4); ctx.fill();
    ctx.strokeStyle = COL.line; ctx.lineWidth = 1; ctx.stroke();
    // 车门（右侧开口，两条斜线像敞开的门）
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(g.pad + g.boxW, g.top + 4); ctx.lineTo(g.pad + g.boxW + 12, g.top - 8);
    ctx.moveTo(g.pad + g.boxW, g.top + g.boxH - 4); ctx.lineTo(g.pad + g.boxW + 12, g.top + g.boxH + 8);
    ctx.stroke();
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('车头（最里面）', g.pad + 2, g.top - 14);
    ctx.textAlign = 'right';
    ctx.fillText('车门（最后装 / 先卸）', g.doorX - 2, g.top - 14);

    // ============ ② 6 个货位（虚线格）+ 编号 ============
    for (let i = 0; i < N; i++) {
      const x = g.x(i), cw = g.slotW;
      ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.roundRect(x + 4, g.top + 6, cw - 8, g.boxH - 12, 5); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText('位' + (i + 1), g.cx(i), g.top + g.boxH - 4);
    }

    // ============ ③ 货位上的托盘（当前装载状态） ============
    for (let i = 0; i < N; i++) {
      const x = g.x(i), cw = g.slotW;
      const stop = slot[i];
      if (stop != null) {
        const data = stops.find((s) => s.n === stop);
        const cc = COLORS[stop - 1];
        // 托盘（带托盘脚的箱子：底部一条浅色底座）
        const bx = x + 8, by = g.top + 12, bw = cw - 16, bh = g.boxH - 26;
        ctx.fillStyle = cc + '30';
        ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 5); ctx.fill();
        ctx.strokeStyle = cc; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 5); ctx.stroke();
        // 托盘脚（底部横条）
        ctx.fillStyle = cc + '88';
        ctx.fillRect(bx + 2, by + bh - 5, bw - 4, 4);
        ctx.fillStyle = COL.text; ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('站' + stop, g.cx(i), g.cy() - 4);
        ctx.font = '8px ui-monospace,Menlo,monospace'; ctx.fillStyle = COL.text2;
        ctx.fillText(data.kg + 'kg', g.cx(i), g.cy() + 9);
      }
    }

    // 叉车（黄色小方块）+ 叉上的货（推/拉的托盘）
    if (fork) {
      ctx.fillStyle = COL.warn;
      ctx.beginPath(); ctx.roundRect(fork.x - 12, fork.y - 9, 24, 18, 4); ctx.fill();
      ctx.fillStyle = '#1a1206'; ctx.font = 'bold 8px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('叉车', fork.x, fork.y);
      if (fork.cargo) {
        const cc = COLORS[fork.cargo - 1];
        ctx.fillStyle = cc + '44';
        ctx.beginPath(); ctx.roundRect(fork.x - 15, fork.y - 34, 30, 20, 4); ctx.fill();
        ctx.strokeStyle = cc; ctx.lineWidth = 1.4; ctx.stroke();
        ctx.fillStyle = COL.text; ctx.font = 'bold 9px ui-monospace,Menlo,monospace';
        ctx.fillText('站' + fork.cargo, fork.x, fork.y - 24);
      }
    }

    // 叉车走过的轨迹（虚线）
    if (o.track) {
      ctx.strokeStyle = 'rgba(255,176,46,.35)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(o.track.x1, o.track.y1); ctx.lineTo(o.track.x2, o.track.y2); ctx.stroke();
      ctx.setLineDash([]);
    }

    // 顶部读数
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`已装 ${loaded} / ${N}　已卸 ${unloaded} / ${N}`, g.pad, 22);
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'right';
    ctx.fillText('LIFO：先装进去的最后出来', w - g.pad, 22);
  }

  function refresh() {
    $('orderIn').textContent = loaded + ' / ' + N;
    $('orderOut').textContent = unloaded + ' / ' + N;
    const curStop = unloaded < N ? (unloaded + 1) : N;
    $('orderStop').textContent = unloaded >= N ? '全部送完' : ('第 ' + curStop + ' 站');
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

  /* ---------- 装车：叉车从车门推进，依次放第 6、5、4、3、2、1 站 ---------- */
  async function loadNext() {
    if (busy) return;
    if (loaded >= N) { $('orderWhat').innerHTML = '<b>已经装满了</b>——点「卸车」看卸货顺序。'; return; }
    busy = true;
    // 装车顺序：第 6 站先进（放最里面），第 1 站最后装（靠车门）
    const stopN = N - loaded;       // 6,5,4,3,2,1
    const progress = loaded + 1;    // 第几个装（1..6）
    const targetIdx = N - stopN;    // 0,1,2,3,4,5
    const [w, h] = sizeCanvas(board);
    const g = geom(w, h);
    // 叉车：从车门进入 → 推进到位子 → 退出
    const doorX = g.doorX - 18, cy = g.cy();
    await raf(500, (t) => {
      const e = easeOut(t);
      fork = { x: doorX + (g.cx(targetIdx) - doorX) * e, y: cy, cargo: stopN };
      drawBoard({ track: { x1: doorX, y1: cy, x2: g.cx(targetIdx), y2: cy } });
    });
    // 放下货
    slot[targetIdx] = stopN;
    loaded++;
    await raf(260, (t) => {
      const e = easeOut(t);
      fork = { x: g.cx(targetIdx) + (doorX - g.cx(targetIdx)) * e, y: cy };
      drawBoard({ track: { x1: doorX, y1: cy, x2: g.cx(targetIdx), y2: cy } });
    });
    fork = null;
    drawBoard(); refresh();
    $('orderWhat').innerHTML = `<b>装车</b>：第 <b>${loaded}</b> 个装的是 <b>站${stopN}</b>（${stops.find(s => s.n === stopN).kg}kg）——` +
      `送站顺序是 1→6，站${stopN} 在<b>第 ${stopN} 站</b>才卸${stopN === N ? '（最后一个卸）' : ''}，所以第 ${progress} 个装、放${targetIdx === 0 ? '最里面' : '位' + (targetIdx + 1)}` +
      (progress === N ? '，它<b>靠车门</b>、到第 1 站就能直接卸。' : '。');
    busy = false;
  }

  /* ---------- 卸车：到第 1 站，把门口（最右）那个卸掉 ---------- */
  async function unloadNext() {
    if (busy) return;
    if (unloaded >= N) { $('orderWhat').innerHTML = '<b>全部送完了</b>。'; return; }
    // 找「最靠门、已经装了货」的位子（从右往左）
    let idx = -1;
    for (let i = N - 1; i >= 0; i--) if (slot[i] != null) { idx = i; break; }
    if (idx < 0) { $('orderWhat').innerHTML = '<b>车厢是空的</b>——先点「装车」。'; return; }
    busy = true;
    const stopN = slot[idx];
    const [w, h] = sizeCanvas(board);
    const g = geom(w, h);
    const doorX = g.doorX - 18, cy = g.cy();
    // 叉车从门口伸进来，把最靠门的货拉出去
    await raf(420, (t) => {
      const e = easeOut(t);
      fork = { x: doorX + (g.cx(idx) - doorX) * e, y: cy };
      drawBoard({ track: { x1: doorX, y1: cy, x2: g.cx(idx), y2: cy } });
    });
    slot[idx] = null;
    unloaded++;
    await raf(420, (t) => {
      const e = easeOut(t);
      fork = { x: g.cx(idx) + (doorX - g.cx(idx)) * e, y: cy, cargo: stopN };
      drawBoard({ track: { x1: doorX, y1: cy, x2: g.cx(idx), y2: cy } });
    });
    fork = null;
    drawBoard(); refresh();
    $('orderWhat').innerHTML = `<b>卸车</b>：到 <b>第 ${unloaded} 站</b>，卸掉 <b>站${stopN}</b>——` +
      `它在最靠门的位置（位${idx + 1}）${idx === 0 ? '，这是最后一个' : '，不用挪里面的货，直接拉出来'}。`;
    busy = false;
  }

  function reset() {
    slot = new Array(N).fill(null);
    loaded = 0; unloaded = 0; fork = null; busy = false;
    $('orderWhat').innerHTML = '<span class="big">初始</span>6 个站（每站 1 个托盘），车厢空着。<br>' +
      '<span class="mini">点「装车」——叉车从车门把「最后送」的站先推进最里面；再点「卸车」——到站时把门口那个拉出来。</span>';
    drawBoard(); refresh();
  }

  $('orderLoad').addEventListener('click', loadNext);
  $('orderUnload').addEventListener('click', unloadNext);
  $('orderReset').addEventListener('click', reset);

  reset();
  return {};
})();
