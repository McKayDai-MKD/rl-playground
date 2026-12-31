import { $, COL } from './rl-core.js';

/* ================================================================= 15 装车顺序 + 卸车顺序 ==
   轿运车（双层平台）的装卸：
     · 装车顺序：先下后上 —— 先把「下层」装满，再装「上层」；
     · 卸车顺序：反过来 —— 先卸上层、再卸下层；
     · 同一层里「先卸的靠车尾、后卸的靠车头」——到站不用挪别的车；
     · 重车在下层（下层承重），轻车在上层。
   6 辆车、3 个目的地（1/2/3 站），2 层 × 3 列 = 6 个位。
   画布：侧视轿运车双层平台（车头在左，车尾在右），每格一辆车。
   ========================================================================= */

const ORDER = (() => {
  const board = $('orderBoard');
  const ctx = board.getContext('2d');
  const N = 6;
  // 重车规则：kg >= 200 算「重车」—— 重车不能放上层（上层承重差），必须放下层
  const HEAVY_KG = 200;
  const cars = [
    { n: 1, kg: 180, model: '轿' }, { n: 1, kg: 160, model: '轿' },
    { n: 2, kg: 240, model: 'SUV' }, { n: 2, kg: 170, model: '轿' },
    { n: 3, kg: 210, model: 'MPV' }, { n: 3, kg: 190, model: '轿' },
  ];
  const isHeavy = (c) => c.kg >= HEAVY_KG;
  const COLORS = ['#ff5a3c', '#ffb02e', '#5aa2ff', '#35d07f', '#b78bff', '#ff8368'];

  // 位子：2 层（0=上层 / 1=下层）× 3 列（0=靠车头，2=靠车尾）
  const SLOTS = [];
  for (let row = 0; row < 2; row++) for (let col = 0; col < 3; col++) SLOTS.push({ row, col });
  let slot = new Array(N).fill(null);
  let loaded = 0;
  let unloaded = 0;
  let moving = null;
  let busy = false;
  // 装车方向：竖装（车头朝前，1 位 1 辆）vs 横装（车头朝侧面，并排 2 辆占 1 个「位」宽）
  // 横装：同样 6 个位子 → 每层每列可并 2 辆 → 理论上 2 倍运力，但车宽 > 1.95m 的放不下（要留通道）
  let horizontal = false;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function geom(w, h) {
    const pad = 18, cabW = 62;
    const boxX = pad + cabW + 8, boxW = w - pad * 2 - cabW - 8;
    const boxY = 74, boxH = h - boxY - 54;
    const colW = boxW / 3;
    const rowY = [boxY + boxH * 0.06, boxY + boxH * 0.54];
    const gh = boxH * 0.36;
    return {
      pad, cabW, boxX, boxW, boxY, boxH, colW, rowY, gh,
      cx: (col) => boxX + col * colW + colW / 2,
      cy: (row) => rowY[row] + gh / 2,
      doorX: boxX + boxW - 4,
    };
  }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const g = geom(w, h);

    // ① 车头（驾驶室，侧视）
    const cabX = g.pad, cabY = g.boxY + g.boxH * 0.06, cabH = g.boxH * 0.82;
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.roundRect(cabX, cabY, g.cabW, cabH, 8); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(90,162,255,.18)';
    ctx.beginPath(); ctx.roundRect(cabX + 8, cabY + 10, g.cabW * 0.5, 24, 4); ctx.fill();
    ctx.fillStyle = COL.warn;
    ctx.beginPath(); ctx.arc(cabX + 9, cabY + cabH - 14, 2.8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0a0b0e';
    ctx.beginPath(); ctx.arc(cabX + 16, cabY + cabH, 7, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cabX + g.cabW - 14, cabY + cabH, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = COL.text2; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('车头', cabX + g.cabW / 2, cabY + cabH * 0.66);

    // ② 双层平台
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(g.boxX - 4, g.rowY[0] + g.gh + 4); ctx.lineTo(g.boxX + g.boxW, g.rowY[0] + g.gh + 4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(g.boxX - 4, g.rowY[1] + g.gh + 4); ctx.lineTo(g.boxX + g.boxW, g.rowY[1] + g.gh + 4); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 1.4;
    for (const px of [g.boxX - 2, g.boxX + g.boxW, g.boxX + 2 * g.colW]) {
      ctx.beginPath(); ctx.moveTo(px, g.boxY + 4); ctx.lineTo(px, g.boxY + g.boxH - 4); ctx.stroke();
    }
    // 层标注：竖排单字（上 / 下），放平台左侧
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('上', g.boxX - 8, g.rowY[0] + g.gh / 2);
    ctx.fillText('下', g.boxX - 8, g.rowY[1] + g.gh / 2);
    // 方向标注
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText('← 车头', g.boxX, g.boxY - 12);
    ctx.textAlign = 'right'; ctx.fillText('车尾 →', g.boxX + g.boxW, g.boxY - 12);

    // ③ 位子 + 车
    const cw = g.colW - 10, ch = g.gh - 12;
    for (let i = 0; i < N; i++) {
      const s = SLOTS[i];
      const cx = g.cx(s.col), cy = g.cy(s.row);
      ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.roundRect(cx - cw / 2, cy - ch / 2, cw, ch, 5); ctx.stroke(); ctx.setLineDash([]);
      const ci = slot[i];
      if (ci == null) continue;
      const car = cars[ci];
      const col = COLORS[ci % COLORS.length];
      // 横装：每个位子并排 2 辆 → 每辆缩到一半宽（第二辆画淡色占位，示意「同一位子能塞 2 辆」）
      const half = horizontal;
      const perCar = half ? (cw - 8) / 2 : cw - 6;
      const bh = ch - 6;
      const drawOne = (bx0, ghost) => {
        const bx = bx0, by = cy - bh / 2;
        ctx.fillStyle = ghost ? 'rgba(90,162,255,.10)' : (col + '30');
        ctx.strokeStyle = ghost ? COL.line2 : col; ctx.lineWidth = ghost ? 1 : 1.5;
        ctx.beginPath(); ctx.roundRect(bx, by, perCar, bh, 4); ctx.fill(); ctx.stroke();
        if (!ghost) {
          ctx.fillStyle = col + '22';
          ctx.beginPath();
          ctx.moveTo(bx + perCar * 0.16, by + bh * 0.3); ctx.lineTo(bx + perCar * 0.7, by + bh * 0.3);
          ctx.lineTo(bx + perCar * 0.84, by + bh * 0.52); ctx.lineTo(bx + perCar * 0.1, by + bh * 0.52); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#0a0b0e';
          ctx.beginPath(); ctx.arc(bx + perCar * 0.24, by + bh - 2, 3.2, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(bx + perCar * 0.76, by + bh - 2, 3.2, 0, Math.PI * 2); ctx.fill();
        }
        return bx;
      };
      const bx0 = half ? cx - cw / 2 + 3 : cx - perCar / 2;
      drawOne(bx0, false);
      if (half) drawOne(bx0 + perCar + 2, true);
      ctx.fillStyle = COL.text; ctx.font = (half ? 'bold 8px' : 'bold 10px') + ' ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('站' + car.n, half ? bx0 + perCar / 2 : cx, cy - (half ? 6 : 8));
      ctx.font = (half ? '7px' : '8px') + ' ui-monospace,Menlo,monospace'; ctx.fillStyle = COL.text2;
      ctx.fillText(half ? car.kg + 'kg' : car.model + ' ' + car.kg + 'kg', half ? bx0 + perCar / 2 : cx, cy + (half ? 5 : 5));
      if (isHeavy(car) && s.row === 0) {
        ctx.fillStyle = COL.acc; ctx.font = 'bold 8px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'right'; ctx.textBaseline = 'top';
        ctx.fillText('重✗', cx + cw / 2 - 4, cy - ch / 2 + 3);
      }
    }
    if (moving) {
      const col = COLORS[moving.car % COLORS.length];
      ctx.fillStyle = col + '55'; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(moving.x - cw / 2 + 2, moving.y - ch / 2 + 2, cw - 6, ch - 6, 4); ctx.fill(); ctx.stroke();
      ctx.fillStyle = COL.text; ctx.font = 'bold 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('站' + cars[moving.car].n, moving.x, moving.y);
    }

    // ④ 进度
    ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(`已装 ${loaded}/${N}　已卸 ${unloaded}/${N}`, g.pad, 18);
    ctx.textAlign = 'right'; ctx.fillStyle = COL.text3;
    ctx.fillText('装：先下后上 ｜ 卸：先上后下', w - g.pad, 18);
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

  // 位子 → 站号：靠车头 col0=站3（最后卸）、col1=站2、靠车尾 col2=站1（最先卸）
  const STATION_BY_COL = [3, 2, 1];

  // 装车：先下后上
  async function loadNext() {
    if (busy) return;
    if (loaded >= N) { $('orderWhat').innerHTML = '<b>已经装满了</b>——点「卸车」看卸货顺序。'; return; }
    busy = true;
    let idx = -1;
    for (let i = 3; i < 6; i++) if (slot[i] == null) { idx = i; break; }   // 先下层
    if (idx < 0) for (let i = 0; i < 3; i++) if (slot[i] == null) { idx = i; break; }  // 再上层
    if (idx < 0) { busy = false; return; }
    const s = SLOTS[idx];
    const station = STATION_BY_COL[s.col];
    let ci = cars.findIndex((c, i) => c.n === station && !slot.includes(i));
    if (ci < 0) ci = loaded;
    slot[idx] = ci;

    const [w, h] = sizeCanvas(board);
    const g = geom(w, h);
    const tx = g.cx(s.col), ty = g.cy(s.row);
    const doorX = g.doorX + 20;
    await raf(380, (t) => {
      const e = easeOut(t);
      moving = { car: ci, x: doorX + (tx - doorX) * e, y: ty };
      drawBoard();
    });
    moving = null;
    loaded++;
    drawBoard(); refresh();
    const heavyUp = isHeavy(cars[ci]) && s.row === 0;     // 重车放上层 = 违规
    $('orderWhat').innerHTML = `装车（先下后上）：第 <b>${loaded}</b> 个 —— 把 <b>站${station}</b> 的车装进<b>${s.row === 0 ? '上层' : '下层'}</b>` +
      `（${s.col === 0 ? '靠车头' : s.col === 2 ? '靠车尾' : '中间'}）。${station === 1 ? '它最先卸 → 放最靠车尾。' : station === 3 ? '它最后卸 → 放最靠车头。' : ''}` +
      (heavyUp ? '<br><span style="color:var(--acc)">✗ 违规：这辆车 ' + cars[ci].kg + 'kg 是重车（≥200kg），上层承不了 → 重车必须放下层。</span>'
               : (isHeavy(cars[ci]) ? '<br><span style="color:var(--ok)">重车放下层 ✓</span>' : ''));
    busy = false;
  }

  // 卸车：先上后下
  async function unloadNext() {
    if (busy) return;
    if (unloaded >= N) { $('orderWhat').innerHTML = '<b>全部送完了</b>。'; return; }
    let idx = -1;
    for (let row = 0; row < 2; row++) {
      for (let col = 2; col >= 0; col--) {
        const i = row * 3 + col;
        if (slot[i] != null) { idx = i; break; }
      }
      if (idx >= 0) break;
    }
    if (idx < 0) { $('orderWhat').innerHTML = '<b>车是空的</b>——先点「装车」。'; return; }
    busy = true;
    const s = SLOTS[idx];
    const ci = slot[idx];
    const station = cars[ci].n;
    const [w, h] = sizeCanvas(board);
    const g = geom(w, h);
    const tx = g.cx(s.col), ty = g.cy(s.row);
    const doorX = g.doorX + 20;
    slot[idx] = null;
    await raf(380, (t) => {
      const e = easeOut(t);
      moving = { car: ci, x: tx + (doorX - tx) * e, y: ty };
      drawBoard();
    });
    moving = null;
    unloaded++;
    drawBoard(); refresh();
    $('orderWhat').innerHTML = `卸车（先上后下）：到 <b>第 ${unloaded} 站</b>，卸掉 <b>站${station}</b> 的车 —— 它在<b>${s.row === 0 ? '上层' : '下层'}</b>${s.col === 2 ? '靠车尾' : ''}，` +
      `${s.col === 2 ? '不用挪别的车' : '要先把车尾的挪开'}。`;
    busy = false;
  }

  function refresh() {
    $('orderIn').textContent = loaded + ' / ' + N;
    $('orderOut').textContent = unloaded + ' / ' + N;
    const nextStop = unloaded < N ? unloaded + 1 : N;
    $('orderStop').textContent = unloaded >= N ? '全部送完' : ('第 ' + nextStop + ' 站');
  }

  function reset() {
    slot = new Array(N).fill(null);
    loaded = 0; unloaded = 0; moving = null; busy = false;
    $('orderWhat').innerHTML = '<span class="big">初始</span>6 辆车（3 个目的地，每站 2 辆），轿运车双层平台空着。<br>' +
      '<span class="mini">点「装车」——<b>先下后上</b>：先把下层装满，再装上层；同一层里 <b>先卸的靠车尾、最后卸的靠车头</b>。<b>重车/高车放下层</b>（下层承重）。再点「卸车」——反过来 <b>先上后下</b>，先卸上层、再下层。</span>';
    drawBoard(); refresh();
  }

  $('orderLoad').addEventListener('click', loadNext);
  $('orderUnload').addEventListener('click', unloadNext);
  $('orderReset').addEventListener('click', reset);

  // 装车方向切换（竖装 / 横装）
  const dirSeg = $('orderDir');
  if (dirSeg) dirSeg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dir]');
    if (!b) return;
    horizontal = b.dataset.dir === 'h';
    dirSeg.querySelectorAll('[data-dir]').forEach((x) => x.classList.toggle('on', x === b));
    const note = $('orderDirNote');
    if (note) note.innerHTML = horizontal
      ? '<b>横装</b>：同一位子并排 2 辆（车头朝侧面）→ 理论运力翻倍，但车宽 &gt; 1.95m 的放不下（要留通道），且每辆都要横着进去、装车更慢。'
      : '竖装：1 位 1 辆，6 位 6 辆。横装：同一位子并排 2 辆 → 理论运力翻倍，但车宽 &gt; 1.95m 的放不下（要留通道）。';
    drawBoard();
  });

  reset();
  return {};
})();

export default ORDER;
