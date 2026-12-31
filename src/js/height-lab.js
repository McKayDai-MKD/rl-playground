import { $, COL } from './rl-core.js';

/* ================================================================= 板车 · 限高 ==
   GB1589：装载后整车外廓高 ≤ 4.0m（从地面起）。
   实际通过高度常到 4.2–4.5m；桥隧净空 ≥ 4.8m 才安全。
   拖「上层车高 / 下层车高」看总高与红线、桥隧。
   ================================================================= */

const HEIGHT = (() => {
  const board = $('heightBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  // 板车基础（教学）：车架高 1.3m、下平台 1.3m、上下层净间距（可调）
  const BASE = 1.3;        // 地面到下层车底
  const GAP = 0.15;        // 层间余量
  let upH = 1.5;           // 上层车高 m
  let dnH = 1.6;           // 下层车高 m
  let deckGap = 1.7;       // 上下层平台净高 m（可调 1.6–2.1）

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  // 总高 = 下层车底(BASE) + 下层车高 + 上平台厚度(0.1) + 上层车高
  function totalH() { return BASE + dnH + 0.1 + upH; }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const pad = 20;
    const TH = totalH();

    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('限高：4 米红线', pad, 20);

    // 比例尺：地面(底) 到 5m(顶)
    const groundY = h - 30;
    const scale = (h - 60) / 5.0;      // 5m 对应
    const yOf = (m) => groundY - m * scale;

    // 4m 红线
    ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(pad, yOf(4.0)); ctx.lineTo(w - pad, yOf(4.0)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.acc; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('4.0m 红线', w - pad, yOf(4.0) - 3);
    // 桥隧净空 4.8m 线
    ctx.strokeStyle = COL.text3; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(pad, yOf(4.8)); ctx.lineTo(w - pad, yOf(4.8)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = COL.text3; ctx.fillText('桥隧净空 4.8m', w - pad, yOf(4.8) - 3);

    // 车（侧视，双层）
    const cx0 = pad + 30, cw = 56;
    // 地面
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(pad, groundY); ctx.lineTo(w - pad, groundY); ctx.stroke();
    // 下层车
    const dnY = yOf(BASE + dnH);
    ctx.fillStyle = 'rgba(90,162,255,.5)'; ctx.strokeStyle = COL.blue; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(cx0, dnY, cw, dnH * scale, 4); ctx.fill(); ctx.stroke();
    // 上平台 + 上层车
    const upY = yOf(BASE + dnH + 0.1 + upH);
    ctx.fillStyle = 'rgba(255,176,46,.5)'; ctx.strokeStyle = COL.warn; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(cx0, upY, cw, upH * scale, 4); ctx.fill(); ctx.stroke();
    // 柱
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx0 - 6, upY); ctx.lineTo(cx0 - 6, groundY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx0 + cw + 6, upY); ctx.lineTo(cx0 + cw + 6, groundY); ctx.stroke();

    // 总高线
    ctx.strokeStyle = TH > 4.0 ? COL.acc : COL.ok; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx0 + cw + 16, yOf(TH)); ctx.lineTo(cx0 + cw + 16, groundY); ctx.stroke();
    ctx.fillStyle = TH > 4.0 ? COL.acc : COL.ok; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('总高 ' + TH.toFixed(2) + 'm', cx0 + cw + 22, (yOf(TH) + groundY) / 2);

    // 结论
    ctx.fillStyle = TH > 4.0 ? COL.acc : COL.ok; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(TH > 4.0 ? `✗ 超红线 ${(TH - 4.0).toFixed(2)}m` : `✓ 未超（余 ${(4.0 - TH).toFixed(2)}m）`, pad, h - 8);
  }

  function refresh() {
    const TH = totalH();
    $('heightTotal').textContent = TH.toFixed(2) + ' m';
    if ($('heightUpO')) $('heightUpO').textContent = Math.round(upH * 100) + 'cm';
    if ($('heightDnO')) $('heightDnO').textContent = Math.round(dnH * 100) + 'cm';
    $('heightWhat').innerHTML = `<b>上层车高 ${(upH * 1).toFixed(2)}m · 下层车高 ${(dnH * 1).toFixed(2)}m</b> → 装载总高 <b>${TH.toFixed(2)}m</b>` +
      `<br><span class="mini">${TH > 4.0 ? '超过 4.0m 红线 —— 违规，路上会被罚；要降低车高或把高车放下层。' : '在 4.0m 红线内 ✓'}</span>`;
    const cmp = $('heightCompare');
    if (cmp) cmp.innerHTML = TH > 4.0 ? `<span style="color:var(--acc)">超 ${(TH - 4.0).toFixed(2)}m</span> —— 把高车放下层、或换矮一点的车` : `<span style="color:var(--ok)">在红线内</span> —— 还余 ${(4.0 - TH).toFixed(2)}m`;
    drawBoard();
  }

  const uSl = $('heightUp'); if (uSl) uSl.addEventListener('input', (e) => { upH = +e.target.value / 100; refresh(); });
  const dSl = $('heightDn'); if (dSl) dSl.addEventListener('input', (e) => { dnH = +e.target.value / 100; refresh(); });

  refresh();
  return { refresh, totalH };
})();

export default HEIGHT;
