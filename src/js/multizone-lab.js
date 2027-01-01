import { makeMultiZone } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 34 多温区冷链配载 ==
   一辆多温区冷藏车：冷冻区(-18℃) / 冷藏区(0~4℃) / 常温区，各有容积上限。
   6 件货：每件有「允许进的温区集合」+ 体积 + 卸货点。
   规则：① 货只能进允许的温区（不匹配 = 断链，罚 2000）；
         ② 每个温区容积不超（超了 500/格）；
         ③ 同温区内先卸的靠门。
   穷举 3^6 = 729 种；贪心 = 每件取第一个允许的温区（不看容量）当对照。
   ================================================================= */

const MULTIZONE = (() => {
  const board = $('mzBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const mz = makeMultiZone();
  const zones = mz.zones, goods = mz.goods, nZ = mz.nZ, nG = mz.nG;

  // 当前方案：每件货选温区（默认：贪心结果，读者再自己改）
  let assign = mz.greedy().assign;
  let viewing = null;          // 回看
  let steps = [];
  let best = null, brute = null;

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
    const pad = 14;
    const r = mz.evaluate(assign);

    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('多温区冷链配载：3 个温区 · 6 件货', pad, 20);
    ctx.fillStyle = r.feasible ? COL.ok : COL.acc; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
    ctx.fillText(r.feasible ? '✓ 可行' : r.mismatch ? `✗ 断链 ${r.mismatch}` : `✗ 超容 ${r.over}`, w - pad, 20);

    // 三个温区（横向条）
    const zoneY = 40, zoneGap = 12, zoneH = 70;
    const zw = (w - pad * 2 - zoneGap * (nZ - 1)) / nZ;
    zones.forEach((z, k) => {
      const zx = pad + k * (zw + zoneGap);
      const over = r.load[k] > z.cap;
      ctx.fillStyle = 'rgba(255,255,255,.03)';
      ctx.strokeStyle = over ? COL.acc : COL.line2; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.roundRect(zx, zoneY, zw, zoneH, 6); ctx.fill(); ctx.stroke();
      // 温区标题 + 容量
      ctx.fillStyle = z.color; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(z.name, zx + 8, zoneY + 6);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(`${z.temp}℃ · 容 ${z.cap}`, zx + 8, zoneY + 20);
      // 已装格
      const cellW = (zw - 14) / z.cap;
      for (let i = 0; i < z.cap; i++) {
        const cx = zx + 7 + i * cellW;
        const filled = i < Math.min(r.load[k], z.cap);
        const overIdx = i < r.load[k] && i >= z.cap;
        ctx.fillStyle = filled ? z.color + '88' : 'rgba(255,255,255,.05)';
        ctx.beginPath(); ctx.roundRect(cx + 1, zoneY + 36, cellW - 2, 16, 3); ctx.fill();
        if (overIdx) { ctx.fillStyle = 'rgba(255,90,60,.5)'; ctx.beginPath(); ctx.roundRect(cx + 1, zoneY + 36, cellW - 2, 16, 3); ctx.fill(); }
      }
      ctx.fillStyle = over ? COL.acc : COL.text; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
      ctx.fillText(`${r.load[k]}/${z.cap}`, zx + zw - 8, zoneY + 30);

      // 卸货顺序：同温区按 drop 升序（先卸靠门）→ 在格子里写货名首字 + 卸序号
      const ord = r.order[k] || [];
      ord.forEach((g, oi) => {
        const cx = zx + 7 + oi * cellW;
        ctx.fillStyle = '#0a0b0e'; ctx.font = 'bold 7px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(g.name.slice(0, 1), cx + 2, zoneY + 44);
      });
    });
    // 卸货顺序方向标注（门→里）
    ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('← 门（先卸）　　　里（后卸）→', pad, zoneY + zoneH + 2);

    // 货：6 件，各标「允许温区」+ 当前被放到哪个温区
    const gy0 = zoneY + zoneH + 34, rowH = 26;
    ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('货 → 当前放的温区（点一下换温区）', pad, gy0 - 6);
    for (let i = 0; i < nG; i++) {
      const g = goods[i];
      const gi = assign[i];
      const z = zones[gi];
      const ok = g.ok.includes(z.id);
      const yy = gy0 + i * rowH;
      ctx.fillStyle = ok ? COL.text2 : COL.acc; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(`${g.name} ${g.vol}格`, pad, yy + rowH / 2);
      // 允许温区小字
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(g.ok.map((id) => zones.find((zz) => zz.id === id).name.slice(0, 2)).join('/'), pad + 92, yy + rowH / 2);
      // 当前温区徽标（点击换）
      const bx = w - pad - 96, bw = 88, bh = 18;
      ctx.fillStyle = ok ? z.color + '33' : 'rgba(255,90,60,.22)';
      ctx.strokeStyle = ok ? z.color : COL.acc; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(bx, yy + 4, bw, bh, 4); ctx.fill(); ctx.stroke();
      ctx.fillStyle = ok ? COL.text : COL.acc; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(z.name + (ok ? '' : '✗'), bx + bw / 2, yy + 4 + bh / 2);
    }

    // 底部：结果
    ctx.fillStyle = r.feasible ? COL.ok : COL.acc; ctx.font = '700 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(r.feasible ? '✓ 合法（0 罚）' : `✗ 罚 ${r.cost} 元（断链 ${r.mismatch} · 超容 ${r.over}）`, pad, h - 10);
  }

  function refresh() {
    const r = mz.evaluate(assign);
    $('mzCost').textContent = r.feasible ? '0 元' : r.cost + ' 元';
    $('mzMismatch').textContent = String(r.mismatch);
    $('mzOver').textContent = String(r.over);
    $('mzWhat').innerHTML = `<b>${r.feasible ? '这个分配合法' : '这个分配不合法'}</b>：` +
      (r.mismatch ? `<span style="color:var(--acc)">断链 ${r.mismatch} 件（货进错了温区）</span>` : '') +
      (r.over ? `　<span style="color:var(--acc)">超容 ${r.over} 格</span>` : '') +
      (r.feasible ? '　✓ 断链 0、超容 0' : '') +
      `<br><span class="mini">点货右边的温区徽标 → 换一个温区，看罚分怎么变。</span>`;
    const cmp = $('mzCompare');
    if (cmp) {
      if (best) {
        const diff = r.cost - best.cost;
        cmp.innerHTML = `穷举最优 <b>${best.cost}</b> 元　你的方案 <b>${r.cost}</b> 元` +
          (r.feasible ? (diff === 0 ? '　<span style="color:var(--ok)">一样</span>' : `　差 ${diff} 元`) : '　<span style="color:var(--acc)">（不合法）</span>') +
          (brute && brute.greedy ? `<br><span class="mini">贪心（不看容量）：${brute.greedy.cost} 元 ${brute.greedy.feasible ? '✓' : '✗ 超容 ' + brute.greedy.over}</span>` : '');
      } else cmp.innerHTML = '';
    }
    drawBoard();
  }

  // 点货的徽标 → 循环换温区
  board.addEventListener('click', (e) => {
    const rect = board.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const w = board.clientWidth, h = board.clientHeight;
    const pad = 14, gy0 = 40 + 62 + 20, rowH = 26;
    const bx = w - pad - 96, bw = 88;
    const i = Math.floor((y - gy0) / rowH);
    if (i >= 0 && i < nG && x >= bx && x <= bx + bw) {
      assign[i] = (assign[i] + 1) % nZ;
      refresh();
    }
  });

  function runBrute() {
    const b = mz.bruteForce();
    best = b.best; brute = b;
    assign = b.best.assign.slice();
    refresh();
    $('mzWhat').innerHTML = `<span class="big">穷举最优 ${b.best.cost} 元</span>` +
      `729 种分配（3 个温区 × 6 件货）全试一遍 → 最优是 <b>${b.best.assign.map((k) => zones[k].name).join('、')}</b>。<br>` +
      `<span class="mini">已经帮你填好；可以再点徽标改，看罚分。</span>`;
  }
  function reset() {
    assign = mz.greedy().assign;
    best = null; brute = null;
    refresh();
  }
  const rb = $('mzBrute'); if (rb) rb.addEventListener('click', runBrute);
  const rs = $('mzReset'); if (rs) rs.addEventListener('click', reset);

  refresh();
  return { refresh };
})();

export default MULTIZONE;
