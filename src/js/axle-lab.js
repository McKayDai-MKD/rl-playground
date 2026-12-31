import { makeAxle } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 板车 · 轴荷与重心 ==
   3 个轴（前/中/后），每个轴有载重上限 10t；每辆车按「离哪个轴近」把重量摊到轴上。
   拖「每列的重量」看：轴荷怎么变、重心在哪、有没有超限。
   ================================================================= */

const AXLELAB = (() => {
  const board = $('axleBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const ax = makeAxle();

  // 每列（车头→车尾 4 列）× 2 层 的重量（吨）—— 初始给一组「偏重」的值
  let weigh = [1.8, 3.0, 2.6, 2.0, 1.8, 2.6, 3.0, 2.4];   // 8 位（上4 + 下4），单位：吨

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 20;
    const r = ax.axleLoad(weigh);

    // 标题
    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('轴荷与重心', pad, 20);
    ctx.fillStyle = r.feasible ? COL.ok : COL.acc; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
    ctx.fillText(r.feasible ? '✓ 未超限' : `✗ 超限 ${r.maxOver.toFixed(1)} t`, w - pad, 20);

    // ① 车（侧视）：8 个位子按重量画
    const deckY = 44, deckH = 70;
    // 上平台 / 下平台
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(pad, deckY + deckH * 0.5); ctx.lineTo(w - pad, deckY + deckH * 0.5); ctx.stroke();  // 中横梁
    ctx.beginPath(); ctx.moveTo(pad, deckY + deckH); ctx.lineTo(w - pad, deckY + deckH); ctx.stroke();            // 地板
    const colW = (w - pad * 2) / 4;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 4; col++) {
        const i = row * 4 + col;
        const x = pad + col * colW + 4, y = deckY + (row === 0 ? 2 : deckH * 0.5 + 2);
        const ww = colW - 8, hh = deckH * 0.5 - 8;
        // 车重 → 色深
        const t = Math.min(1, (weigh[i] || 0) / 3.5);
        ctx.fillStyle = `rgba(90,162,255,${0.14 + 0.5 * t})`;
        ctx.strokeStyle = COL.blue; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect(x, y, ww, hh, 4); ctx.fill(); ctx.stroke();
        ctx.fillStyle = COL.text; ctx.font = 'bold 9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText((weigh[i] * 1000).toFixed(0) + 'kg', x + ww / 2, y + hh / 2);
      }
    }
    // 轴位置标记（在下方刻度线上）
    const axisY = deckY + deckH + 18;
    ctx.strokeStyle = COL.text3; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(pad, axisY); ctx.lineTo(w - pad, axisY); ctx.stroke(); ctx.setLineDash([]);
    ax.cfg.axes.forEach((a) => {
      const x = pad + a.x * (w - pad * 2);
      ctx.fillStyle = COL.warn; ctx.beginPath(); ctx.arc(x, axisY, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(a.name, x, axisY + 8);
    });

    // ② 三个轴的载荷条（相对各自上限）
    const barY0 = axisY + 30;
    const barH = 22, gap = 14;
    ax.cfg.axes.forEach((a, k) => {
      const y = barY0 + k * (barH + gap);
      const load = r.loads[k];
      const ratio = Math.min(1, load / a.cap);
      ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(a.name, pad, y + barH / 2);
      const bx = pad + 44, bw = w - pad - 44 - 70;
      ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(bx, y, bw, barH, 5); ctx.fill();
      ctx.fillStyle = load > a.cap ? COL.acc : ratio > 0.85 ? COL.warn : COL.ok;
      ctx.beginPath(); ctx.roundRect(bx, y, Math.max(2, bw * ratio), barH, 5); ctx.fill();
      ctx.fillStyle = load > a.cap ? COL.acc : COL.text; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText(`${load} / ${a.cap} t`, bx + bw + 8, y + barH / 2);
    });

    // ③ 重心位置条（0=车头 .. 1=车尾）
    const cgY = barY0 + 3 * (barH + gap) + 6;
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('重心位置', pad, cgY + 4);
    const gx0 = pad + 54, gw = w - pad - 54 - 40;
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(gx0, cgY, gw, 8);
    ctx.fillStyle = COL.acc2; ctx.beginPath(); ctx.arc(gx0 + r.cg * gw, cgY + 4, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
    ctx.fillText('车头', gx0, cgY + 22); ctx.textAlign = 'right'; ctx.fillText('车尾', gx0 + gw, cgY + 22);
    ctx.textAlign = 'center'; ctx.fillStyle = COL.text2;
    ctx.fillText('重心 ' + r.cg.toFixed(2), gx0 + gw / 2, cgY + 22);

    // 底部说明
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
    ctx.fillText(`总重 ${r.total} t / 限 49 t`, pad, h - 10);
  }

  function refresh() {
    const r = ax.axleLoad(weigh);
    $('axleWhat').innerHTML = `<b>当前装载</b>：总重 <b>${r.total} t</b>（限 49 t）　` +
      `<span style="color:${r.feasible ? 'var(--ok)' : 'var(--acc)'}">${r.feasible ? '✓ 未超限' : '✗ 超限 ' + r.maxOver.toFixed(1) + ' t'}</span>` +
      `<br><span class="mini">轴荷：${ax.cfg.axes.map((a, k) => a.name + ' ' + r.loads[k] + 't').join('　')}　重心位置 ${r.cg.toFixed(2)}（0=车头 1=车尾）。` +
      `<br>拖上面「哪一列多重」的滑块：重的放后面 → 后轴被压超；重的放前面 → 前轴超。把重的往中间挪、让三个轴都 ≤ 10t。</span>`;
    drawBoard();
  }

  // 4 个滑块：每列（上+下 平均）重量
  const sliders = ['axleCol0', 'axleCol1', 'axleCol2', 'axleCol3'];
  sliders.forEach((id, ci) => {
    const el = $(id);
    if (el) el.addEventListener('input', (e) => {
      const v = +e.target.value / 1000;   // kg → t
      weigh[ci] = v; weigh[4 + ci] = v;    // 上下同列同重（简化）
      if ($(id + 'O')) $(id + 'O').textContent = e.target.value + 'kg';
      refresh();
    });
  });
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('axleReset', () => { weigh = [1.8, 3.0, 2.6, 2.0, 1.8, 2.6, 3.0, 2.4]; sliders.forEach((id, ci) => { const el = $(id); if (el) { el.value = Math.round(weigh[ci] * 1000); if ($(id + 'O')) $(id + 'O').textContent = Math.round(weigh[ci] * 1000) + 'kg'; } }); refresh(); });

  refresh();
  return { refresh, ax };
})();

export default AXLELAB;
