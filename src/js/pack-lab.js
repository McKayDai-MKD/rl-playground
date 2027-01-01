import { makeGaPack, gaPackNext, gaPackNextMemetic, packLocalSearch, PACK_TRUCKS } from './sims.js';
import { $, COL, FONT, FX } from './rl-core.js';

/* ================================================================= 09 GA·车厢配板 ==
   真实业务场景：一车 8 个托盘位（或 7 个），8 张托盘各就各位。
   约束：重不压轻（层 0 放重货）、后送先装（先卸的只能靠车门）；软约束：左右不偏载。
   基因 = 一个排列：第 i 个位子放第几号托盘。
   适应度 = 100 − 偏载 − 违规惩罚；满分 ≈ 100。
   画布：车厢俯视图（车头在左、车门在右），每个位子画一个托盘块。
   ========================================================================= */

const PACK = (() => {
  const board = $('packBoard');
  const ctx = board.getContext('2d');
  const chart = $('packChart');
  const cctx = chart.getContext('2d');
  let ga = makeGaPack();
  let pop = [];
  let gen = 0;
  let snapshots = [];
  let viewNo = null;
  let what = '';
  let busy = false;
  let autoTimer = null;
  let pulse = null;
  let epoch = 0;             // 每次 reset/切档位 +1；旧动画看到过期就停手
  let localSearch = false;   // 局部搜索精修（Memoetic 开关）

  // 位板数（7 或 8）由分段按钮控制
  const segN = $('packN');
  let nSlots = 8;
  // 两个位板数各自最合适的变异率（实测：8 位用 0.12 有上升过程；7 位用 0.2 才过得了 91 分）
  const BEST_MUT = { 8: 0.12, 7: 0.20 };
  let chartDrop = 1;              // 「新点落下」动画进度 0→1（未声明会被严格模式报错）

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
  function meanOf(p) {
    let s = 0;
    for (const v of p) s += evalOf(v).fit;
    return s / p.length;
  }

  /* ---------- 画布：车厢俯视图 ---------- */
  // 颜色：按卸货点分（1=红最先卸，4=灰最后卸）
  const STOP_COLOR = { 1: '#ff5a3c', 2: '#ffb02e', 3: '#5aa2ff', 4: '#8b93a1' };
  // 轿运车：颜色=目的地（4=红 最先卸 → 1=灰 最后卸）
  const DEST_COLOR = { 1: '#8b93a1', 2: '#5aa2ff', 3: '#ffb02e', 4: '#ff5a3c' };
  const MODEL_LABEL = { compact: '紧凑轿车', sedan: '中型轿车', suv: 'SUV', mpv: 'MPV' };

  // 车厢俯视图几何：先把「车厢轮廓 + 货位网格」画出来（7 位板 = 右列第 4 格空着），
  // 再把「托盘（当前方案）」叠到格子里 —— 托盘有脚、有重量条，不再是一排色块。
  let truckKey = '8位板';
  function truckNow() { return PACK_TRUCKS[truckKey] || PACK_TRUCKS['8位板']; }

  function slotGeom(w, h) {
    const padX = 14;
    const t = truckNow();
    const cabW = 74, cabGap = 6, cabAcross = cabW + cabGap;
    const boxX = padX + cabAcross, boxW = w - padX * 2 - cabAcross;
    const boxY = 134, boxH = h - boxY - 84;
    const cols = 4;
    const gx0 = boxX + 22, gx1 = boxX + boxW - 6;
    const gw = (gx1 - gx0) / cols;
    const rowY = [boxY + boxH * 0.10, boxY + boxH * 0.56];
    const gh = boxH * 0.34;
    const n = ga.nSlots;
    const centers = ga.slots.map((s, i) => {
      const col = Math.max(0, Math.min(cols - 1, s.col));
      const cx = gx0 + col * gw + gw / 2;
      const cy = (s.row === 0 ? rowY[0] : rowY[1]) + gh / 2;
      return { cx, cy, zone: s.zone, col, row: s.row };
    });
    return { boxX, boxY, boxW, boxH, centers, n, cols, gx0, gw, rowY, gh, gx1, cabW, cabAcross, truck: t };
  }

  function drawBoard(p, opts) {
    const o = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const g = slotGeom(w, h);
    const ev = o.ev || evalOf(p);

    // ============ ⓪ 车头（驾驶室，侧视） ============
    const cabW2 = 74, cabH2 = g.boxH * 0.86;
    const cabX2 = g.boxX - cabW2 - 6, cabY2 = g.boxY + g.boxH * 0.07;
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.roundRect(cabX2, cabY2, cabW2, cabH2, 9); ctx.fill(); ctx.stroke();
    // 挡风玻璃
    ctx.fillStyle = 'rgba(90,162,255,.18)'; ctx.strokeStyle = COL.line2; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(cabX2 + 9, cabY2 + 10, cabW2 * 0.52, cabH2 * 0.26, 4); ctx.fill(); ctx.stroke();
    // 车灯
    ctx.fillStyle = COL.warn;
    ctx.beginPath(); ctx.arc(cabX2 + 8, cabY2 + cabH2 - 14, 2.8, 0, Math.PI * 2); ctx.fill();
    // 轮子
    ctx.fillStyle = '#0a0b0e';
    ctx.beginPath(); ctx.arc(cabX2 + 18, cabY2 + cabH2, 8, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cabX2 + cabW2 - 14, cabY2 + cabH2, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = COL.text2; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('车头', cabX2 + cabW2 / 2, cabY2 + cabH2 * 0.62);

    // ============ ① 轿运车轮廓：双层平台 ============
    // 上层平台 / 下层平台（两条横梁）
    const topDeck = g.rowY[0] + g.gh + 4, botDeck = g.rowY[1] + g.gh + 4;
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(g.boxX - 4, topDeck); ctx.lineTo(g.boxX + g.boxW, topDeck); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(g.boxX - 4, botDeck); ctx.lineTo(g.boxX + g.boxW, botDeck); ctx.stroke();
    // 立柱（液压立柱）
    ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 1.4;
    for (const px of [g.boxX - 2, g.boxX + g.boxW, g.gx0 + g.gw * 3 - 4]) {
      ctx.beginPath(); ctx.moveTo(px, g.boxY + 6); ctx.lineTo(px, g.boxY + g.boxH - 4); ctx.stroke();
    }

    // 车型/结构标注（顶部）
    ctx.fillStyle = COL.text; ctx.font = '700 12px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(g.truck.label, g.boxX, g.boxY - 40);
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.fillText(`上层 2+2 · 下层 2+2 = ${g.truck.slots} 位（上层/下层 × 主车/挂车）`, g.boxX, g.boxY - 24);
    ctx.fillStyle = COL.warn; ctx.font = '8px ui-monospace,Menlo,monospace';
    ctx.fillText('高 > 1.8m 不能上层 · 宽 > 1.95m 或长 > 5.2m 占 2 位', g.boxX, g.boxY - 12);
    ctx.fillStyle = COL.warn; ctx.font = '8px ui-monospace,Menlo,monospace';
    ctx.fillText('高 > 1.8m 不能上层 · 宽 > 1.95m 或长 > 5.2m 占 2 位', g.boxX, g.boxY - 12);

    // 左右方向标注
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText('← 车头', g.boxX - 16, g.boxY - 4);
    ctx.textAlign = 'right'; ctx.fillText('车尾 →', g.boxX + g.boxW, g.boxY - 4);

    // 层 / 主车挂车 标注
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left';
    ctx.fillText('上层', g.boxX + 2, g.rowY[0] + g.gh / 2);
    ctx.fillText('下层', g.boxX + 2, g.rowY[1] + g.gh / 2);
    ctx.textAlign = 'center'; ctx.font = '8px ui-monospace,Menlo,monospace';
    ctx.fillText('主车', g.gx0 + g.gw, g.boxY + g.boxH - 6);
    ctx.fillText('挂车', g.gx0 + g.gw * 3, g.boxY + g.boxH - 6);

    // ============ ② 位子网格（虚线）+ 位号 ============
    const n = g.n;
    const slotW = g.gw - 8;
    // 位子坐标：中心按 (row,col) 算（slotGeom 已算）
    const slideTo = (o.slide && o.slide.to) || null;
    const slideT = o.slide ? (o.slide.t != null ? o.slide.t : 1) : 1;
    for (let s = 0; s < n; s++) {
      const c = g.centers[s];
      const pi = p[s];
      const car = ga.cars[pi];
      const bad = ev.bad[s];
      const wrong = bad && (bad.tallUp || bad.order);
      const hot = o.hotSlots && o.hotSlots.includes(s);
      let pop = o.pop != null ? 0.55 + 0.45 * o.pop : 1;
      if (o.stagger) {
        const local = Math.max(0, Math.min(1, (o.stagger.t - s / (o.stagger.n || n) * 0.6) / 0.4));
        pop = 0.35 + 0.65 * easeOut(local);
      }
      let cx = c.cx, cy = c.cy;
      let sliding = false;
      if (slideTo) {
        const targetSlot = slideTo.indexOf(pi);
        if (targetSlot >= 0 && targetSlot !== s) {
          const tc = g.centers[targetSlot];
          cx = c.cx + (tc.cx - c.cx) * slideT;
          cy = c.cy + (tc.cy - c.cy) * slideT;
          sliding = true;
        }
      }
      // 空位子：虚线框 + 位号
      ctx.strokeStyle = wrong ? COL.acc : (hot ? COL.acc2 : 'rgba(255,255,255,.14)');
      ctx.lineWidth = hot ? 2 : 1;
      if (!wrong && !hot) ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.roundRect(c.cx - slotW / 2, c.cy - g.gh / 2 + 6, slotW, g.gh - 12, 6); ctx.stroke();
      ctx.setLineDash([]);

      // 车（侧视：车身+车窗+轮）
      const bw = slotW - 14, bh = g.gh - 26;
      const bx = cx - bw / 2, by = cy - bh / 2 + 2;
      if (sliding) {
        ctx.fillStyle = 'rgba(0,0,0,.35)';
        ctx.beginPath(); ctx.roundRect(bx + 2, by + 3, bw - 4, bh - 2, 5); ctx.fill();
      }
      // 车身颜色：按目的地（4=红最先卸 → 1=灰最后卸）
      const destCol = DEST_COLOR[car.dest] || COL.text2;
      const t = Math.min(1, car.kg / 260);
      ctx.fillStyle = `rgba(90,162,255,${0.18 + 0.32 * t * pop})`;
      ctx.strokeStyle = destCol; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 5); ctx.fill(); ctx.stroke();
      // 车窗
      ctx.fillStyle = `rgba(90,162,255,${0.14 * pop})`;
      ctx.beginPath();
      ctx.moveTo(bx + bw * 0.16, by + bh * 0.30); ctx.lineTo(bx + bw * 0.72, by + bh * 0.30);
      ctx.lineTo(bx + bw * 0.84, by + bh * 0.52); ctx.lineTo(bx + bw * 0.10, by + bh * 0.52); ctx.closePath(); ctx.fill();
      // 轮子
      ctx.fillStyle = '#0a0b0e';
      ctx.beginPath(); ctx.arc(bx + bw * 0.22, by + bh - 2, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(bx + bw * 0.78, by + bh - 2, 3.4, 0, Math.PI * 2); ctx.fill();
      // 车号 + 车型 + 重量
      ctx.fillStyle = COL.text; ctx.font = 'bold 11px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('#' + (pi + 1), cx - 4, cy - 8);
      ctx.font = '8px ui-monospace,Menlo,monospace'; ctx.fillStyle = COL.text2;
      const mdl = MODEL_LABEL[car.model] || car.model || '';
      ctx.fillText(mdl, cx, cy + 5);
      if (car.W > 1.95 || car.L > 5.2) {
        ctx.fillStyle = COL.warn; ctx.font = 'bold 8px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
        ctx.fillText('占2位', cx + slotW / 2 - 6, cy + g.gh / 2 - 8);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      }
      // 目的地小徽标（右上）
      ctx.fillStyle = destCol; ctx.font = 'bold 9px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'top';
      ctx.fillText('送' + car.dest, cx + slotW / 2 - 6, cy - g.gh / 2 + 12);
      // 违规标记
      if (wrong) {
        ctx.fillStyle = COL.acc; ctx.font = 'bold 10px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText(bad.tallUp ? '高' : '序', cx - slotW / 2 + 6, cy + g.gh / 2 - 16);
      }
      if (o.crossSlots && o.crossSlots.includes(s)) {
        ctx.strokeStyle = COL.warn; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.roundRect(cx - slotW / 2 - 2, cy - g.gh / 2 + 4, slotW + 4, g.gh - 8, 8); ctx.stroke();
      }
      // 位号
      ctx.fillStyle = COL.text3; ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText('位' + (s + 1), cx, cy + g.gh / 2 - 2);
    }

    // ============ ③ 上层 / 下层 总重条 ============
    const barY = h - 30, barX = g.boxX, barW = g.boxW;
    const maxSide = 1200;
    const up = o.sideTween ? o.sideTween.left : ev.up;
    const dn = o.sideTween ? o.sideTween.right : ev.dn;
    const uw = Math.min(1, up / maxSide) * barW * 0.46;
    const dw = Math.min(1, dn / maxSide) * barW * 0.46;
    ctx.fillStyle = COL.blue; ctx.fillRect(barX, barY, uw, 8);
    ctx.fillStyle = COL.warn; ctx.fillRect(barX + barW - dw, barY, dw, 8);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('上层 ' + Math.round(up) + 'kg', barX, barY + 22);
    ctx.textAlign = 'right';
    ctx.fillText('下层 ' + Math.round(dn) + 'kg', barX + barW, barY + 22);
    ctx.textAlign = 'center';
    const diff = o.sideTween ? Math.abs(up - dn) : ev.load.diff;
    ctx.fillStyle = diff > 300 ? COL.acc : COL.text3;
    ctx.fillText('上下差 ' + Math.round(diff) + 'kg', barX + barW / 2, barY + 22);

    // ============ ④ 读数 ============
    ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const sideCut = ev.sidePen * 10, badCut = ev.penalty * 10 - sideCut;
    ctx.fillText(`适应度 ${ev.fit.toFixed(1)} = 100 − 上下差${sideCut.toFixed(1)} − 违规${badCut.toFixed(1)}`, g.boxX, 16);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.fillText(`   序错 ${ev.orderBad} 处、超高 ${ev.tallUp} 处（各扣 8）`, g.boxX, 30);
    if (o.note) {
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(o.note, w - g.boxX, 16);
    }

    // ============ ⑤ 种群缩略图 ============
    if (!o.popFit && pop.length) {
      o.popFit = pop.map((v) => evalOf(v).fit);
      if (o.viewIdx == null) {
        const key = p.join(',');
        const at = pop.findIndex((v) => v.join(',') === key);
        o.viewIdx = at >= 0 ? at : bestOf(pop).i;
      }
    }
    if (o.popFit) {
      const cols = 6, cw = 12, ch = 7, gap = 3;
      const gx = w - g.boxX - cols * cw - (cols - 1) * gap;
      const gy = 62;
      ctx.font = '8px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = COL.text3;
      ctx.fillText('12 个方案 ▸', gx - 58, gy);
      for (let i = 0; i < o.popFit.length; i++) {
        const col = i % cols, row = Math.floor(i / cols);
        const x = gx + col * (cw + gap), y = gy + row * (ch + gap);
        const f = Math.max(0, Math.min(100, o.popFit[i])) / 100;
        ctx.fillStyle = `rgba(255,90,60,${0.15 + 0.65 * f})`;
        ctx.fillRect(x, y, cw, ch);
        if (i === o.viewIdx) {
          ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.4;
          ctx.strokeRect(x - 0.5, y - 0.5, cw + 1, ch + 1);
        }
      }
    }

    // 达标徽章
    if (o.done && o.done > 0) {
      const glow = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.6);
      glow.addColorStop(0, `rgba(53,208,127,${0.10 * o.done})`);
      glow.addColorStop(1, 'rgba(53,208,127,0)');
      ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
      const bw = 96, bh = 26, bx2 = w / 2 - bw / 2, by2 = 6;
      ctx.fillStyle = 'rgba(53,208,127,.92)';
      ctx.beginPath(); ctx.roundRect(bx2, by2, bw, bh, 13); ctx.fill();
      ctx.fillStyle = '#06210f'; ctx.font = 'bold 12px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('✓ 达标 100 分', w / 2, by2 + bh / 2 + 1);
    }

    // 最佳方案光晕
    if (o.bestGlow) {
      for (let s = 0; s < n; s++) {
        const c = g.centers[s];
        const grd = ctx.createRadialGradient(c.cx, c.cy, 4, c.cx, c.cy, 44);
        grd.addColorStop(0, `rgba(255,176,46,${0.18 * o.bestGlow})`);
        grd.addColorStop(1, 'rgba(255,176,46,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(c.cx, c.cy, 44, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 爬山轨迹
    if (o.climb && o.climb.pair) {
      const [i, j] = o.climb.pair;
      const ci = g.centers[i], cj = g.centers[j];
      if (ci && cj) {
        ctx.save();
        ctx.strokeStyle = COL.ok; ctx.lineWidth = 2; ctx.globalAlpha = 0.9 * (o.climb.t != null ? o.climb.t : 1);
        ctx.beginPath();
        ctx.moveTo(ci.cx, ci.cy);
        const mx = (ci.cx + cj.cx) / 2, my = (ci.cy + cj.cy) / 2 - 34;
        ctx.quadraticCurveTo(mx, my, cj.cx, cj.cy);
        ctx.stroke();
        const ang = Math.atan2(cj.cy - my, cj.cx - mx);
        ctx.beginPath(); ctx.moveTo(cj.cx, cj.cy);
        ctx.lineTo(cj.cx - 8 * Math.cos(ang - 0.4), cj.cy - 8 * Math.sin(ang - 0.4));
        ctx.moveTo(cj.cx, cj.cy);
        ctx.lineTo(cj.cx - 8 * Math.cos(ang + 0.4), cj.cy - 8 * Math.sin(ang + 0.4));
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (snapshots.length < 2) {
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center'; cctx.textBaseline = 'middle';
      cctx.fillText('多推几代，这里画出适应度曲线', w / 2, h / 2);
      return;
    }
    const pad = 18, n = snapshots.length;
    const max = 100;
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const yv = (v) => h - pad - (Math.max(0, Math.min(max, v)) / max) * (h - pad * 2);
    cctx.strokeStyle = 'rgba(90,162,255,.7)'; cctx.lineWidth = 1.4; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.mean)));
    cctx.stroke();
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 2; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.best)));
    cctx.stroke();
    const last = snapshots[snapshots.length - 1];
    // 新点落下：从上方 30px 落到最终位置
    const ly = yv(last.best) - (1 - chartDrop) * 30;
    cctx.fillStyle = COL.acc2; cctx.beginPath(); cctx.arc(x(n - 1), ly, 3, 0, Math.PI * 2); cctx.fill();
    // 落下的光圈
    if (chartDrop < 1) { cctx.strokeStyle = 'rgba(255,131,104,.7)'; cctx.lineWidth = 1.5; cctx.beginPath(); cctx.arc(x(n - 1), ly, 3 + (1 - chartDrop) * 8, 0, Math.PI * 2); cctx.stroke(); }
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left'; cctx.textBaseline = 'alphabetic';
    cctx.fillText('—最好  —平均', pad, 14);
    cctx.textAlign = 'right'; cctx.fillText('第 ' + (n - 1) + ' 代', w - pad, 14);
  }

  // 数字滚动：从 from 滚到 to（ms 毫秒），用 rAF 缓动
  function countTo(el, from, to, ms, decimals) {
    if (!el) return;
    const dec = decimals != null ? decimals : 1;
    const t0 = performance.now();
    const tick = () => {
      const t = Math.min(1, (performance.now() - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      el.textContent = (from + (to - from) * e).toFixed(dec);
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  let lastBestShown = null, lastMeanShown = null;

  function refresh(animate) {
    const b = bestOf(pop);
    $('packGen').textContent = String(gen);
    if (animate && lastBestShown != null) {
      countTo($('packBest'), lastBestShown, b.ev.fit, 500);
      countTo($('packMean'), lastMeanShown, meanOf(pop), 500);
    } else {
      $('packBest').textContent = b.ev.fit.toFixed(1);
      $('packMean').textContent = meanOf(pop).toFixed(1);
    }
    lastBestShown = b.ev.fit; lastMeanShown = meanOf(pop);
    $('packWhat').innerHTML = what;
    drawChart();
  }

  function renderGens() {
    const box = $('packGens');
    if (!box) return;
    box.innerHTML = snapshots.map((s2, i) => {
      const on = viewNo === i ? ' on' : '';
      return `<button type="button" class="st${on}" data-gen="${i}">${i}</button>`;
    }).join('');
    box.querySelectorAll('button[data-gen]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.gen;
        viewNo = i;
        const snap = snapshots[i];
        pop = snap.pop.slice(); gen = i;
        what = `<span class="big">第 ${i} 代（回看）</span>最好适应度 <b>${snap.best.toFixed(1)}</b>，平均 <b>${snap.mean.toFixed(1)}</b>。` +
          `<br><span class="mini">点「下一代」回到最新一代继续演化。</span>`;
        // 回看动画：从「上一代的最优方案」滑到「这一代的最优方案」
        const prev = snapshots[i - 1];
        if (prev && prev.bestPerm && snap.bestPerm && i > 0) {
          const prevEv = prev.ev || evalOf(prev.bestPerm);
          raf(700, (t) => {
            drawBoard(prev.bestPerm, { ev: snap.ev, pop: 1, slide: { to: snap.bestPerm, t: easeOut(t) }, bestGlow: 0.5 * Math.sin(t * Math.PI) });
          }).then(() => { if (viewNo === i) drawBoard(snap.bestPerm, { ev: snap.ev }); });
        } else {
          drawBoard(snap.bestPerm || pop[0], { ev: snap.ev });
        }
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

  /* ---------- 下一代：四拍动画 ---------- */
  async function nextGen() {
    if (busy) return;
    busy = true;
    const g = ga;                 // 绑住这一拍用的 ga，中途切档位也不会用错
    const myEpoch = epoch;
    if (viewNo != null) {
      const last = snapshots[snapshots.length - 1];
      pop = last.pop.slice(); gen = snapshots.length - 1; viewNo = null;
    }
    const before = pop.map((c) => c.slice());
    if (before.length === 0 || before[0].length !== g.nSlots) { busy = false; return; }
    const b0 = bestOf(before);
    const r2 = localSearch ? gaPackNextMemetic(before, g) : gaPackNext(before, g);
    const bi = r2.stats.bestIdx;
    const evNew = r2.evals[bi];
    const newBest = r2.next[bi];

    // ① 评价
    what = `<span class="big">第 ${gen + 1} 代</span><b>① 评价</b>：每个方案各自摆一遍车厢，逐位算「压错 / 序错 / 偏载」。` +
      `<br><span class="mini">当前最好：适应度 ${b0.ev.fit.toFixed(1)}（序错 ${b0.ev.orderBad}、重错 ${b0.ev.heavyUp}、偏载 ${b0.ev.load.diff}kg）</span>`;
    refresh(true);
    // 偏载条缓动：从「上一次显示的左/右」缓到本代最好的左/右
    const fromLeft = (before[b0.i] ? g2 => 0 : null);
    await raf(900, (t) => {
      const e = easeOut(t);
      // 条的左右值：从 0 缓入到目标（第一次显示时从 0 生长出来）
      const side = { left: b0.ev.left * e, right: b0.ev.right * e };
      drawBoard(before[b0.i], { ev: b0.ev, pop: e, sideTween: side, hotBar: t < 1 });
    });
    if (myEpoch !== epoch) { busy = false; return; }

    // ② 选择：把最好的两条提出来（最佳方案发光）
    what = `<b>② 选择</b>：适应度最高的两条当父母（锦标赛：随机挑两条，留更好的）。`;
    refresh();
    await raf(800, (t) => {
      const e = easeOut(t);
      drawBoard(before[b0.i], { ev: b0.ev, pop: 1, bestGlow: 0.5 + 0.5 * Math.sin(e * Math.PI) });
    });
    if (myEpoch !== epoch) { busy = false; return; }

    // ③ 交叉：交换几个位子上的托盘（同时指出「哪两位换了」）
    const scored = before.map((v, i) => ({ v, f: g.evaluate(v).fit })).sort((a, b) => b.f - a.f);
    const p1 = scored[0].v, p2 = scored[1].v;
    const crossPos = [];
    for (let s = 0; s < g.n; s++) if (p1[s] !== p2[s]) crossPos.push(s);
    const child = p1.slice();
    let swappedPair = [];
    if (crossPos.length) {
      const s = crossPos[Math.floor(Math.random() * crossPos.length)];
      const want = p2[s]; const at = child.indexOf(want);
      if (at !== s) { child[s] = want; child[at] = p1[s]; swappedPair = [s, at].sort((a, b) => a - b); }
    }
    what = `<b>③ 交叉</b>：` + (swappedPair.length
      ? `把 <b>位${swappedPair[0] + 1}</b> 和 <b>位${swappedPair[1] + 1}</b> 上的托盘互换——橙色框就是换了的两格（孩子还是 8 个托盘各一次，不会重复不会少）。`
      : '父母本来就不一样多了，这次没有可换的位子。');
    refresh();
    // 滑动动画：从 p1 的托盘位置，滑到 child 的托盘位置（缓出 + 轻微过冲）
    const crossEv = g.evaluate(child);
    await raf(900, (t) => {
      const e = easeOut(t);
      drawBoard(p1, { ev: crossEv, pop: 1, crossSlots: swappedPair, slide: { to: child, t: e } });
    });
    if (myEpoch !== epoch) { busy = false; return; }

    // ④ 变异：随机对调
    const mutChild = child.slice();
    let mutPair = [];
    if (Math.random() < 0.9) {
      const i = Math.floor(Math.random() * g.n), j = Math.floor(Math.random() * g.n);
      const tmp = mutChild[i]; mutChild[i] = mutChild[j]; mutChild[j] = tmp;
      mutPair = [i, j].sort((a, b) => a - b);
    }
    what = `<b>④ 变异</b>：` + (mutPair.length ? `随机对调 <b>位${mutPair[0] + 1}</b> 和 <b>位${mutPair[1] + 1}</b> 上的托盘` : '这次没有变异') +
      '——防止卡在同一个答案。';
    refresh();
    // 变异也该滑：从 child 滑到 mutChild
    const mutEv = g.evaluate(mutChild);
    await raf(700, (t) => {
      const e = easeOut(t);
      drawBoard(child, { ev: mutEv, pop: 1, crossSlots: mutPair, slide: { to: mutChild, t: e } });
    });
    if (myEpoch !== epoch) { busy = false; return; }

    // ④.5 局部搜索（混合）：打开时，展示「爬山」——从孩子对调两个位子找到更好解
    if (localSearch) {
      const ls = packLocalSearch(g, mutChild);
      if (ls.trace.length) {
        const steps = Math.min(4, ls.trace.length);
        for (let k = 0; k < steps; k++) {
          const tr = ls.trace[k];
          const prev = k === 0 ? mutChild : ls.trace[k - 1].perm;
          what = `<b>④.5 爬山</b>：对调 <b>位${tr.pair[0] + 1}</b> 和 <b>位${tr.pair[1] + 1}</b>，适应度 → <b>${tr.fit.toFixed(1)}</b>（变好了就留下，这是局部搜索）`;
          refresh();
          await raf(450, (t) => drawBoard(prev, { ev: g.evaluate(prev), pop: 1, climb: { pair: tr.pair, t: easeOut(t) } }));
          if (myEpoch !== epoch) { busy = false; return; }
        }
      }
    }

    // ⑤ 下一代
    pop = r2.next; gen++;
    snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean, ev: evNew, bestPerm: newBest });
    const improved = r2.stats.best > b0.ev.fit + 1e-9;
    what = improved
      ? `<b>⑤ 下一代</b>：新种群。适应度从 <b>${b0.ev.fit.toFixed(1)}</b> → <b>${r2.stats.best.toFixed(1)}</b> 变好了！`
      : `<b>⑤ 下一代</b>：新种群。适应度 <b>${r2.stats.best.toFixed(1)}</b>（上一代 ${b0.ev.fit.toFixed(1)}）。`;
    chartDrop = 0;
    refresh(true);
    // 新种群：错峰淡入（从左到右，每个位子晚一点亮），曲线点落下
    await raf(900, (t) => {
      chartDrop = easeOut(t);
      drawBoard(newBest, { ev: evNew, pop: 0.4 + 0.6 * easeOut(t), stagger: { t, n: g.n }, bestGlow: improved ? 0.6 * (1 - t) : 0 });
      drawChart();
    });
    if (myEpoch !== epoch) { busy = false; return; }
    chartDrop = 1;
    const isDone = r2.stats.best >= 99.5;
    // 达标：整张车厢亮一下 + 徽章
    if (isDone) {
      await raf(900, (t) => drawBoard(newBest, { ev: evNew, done: Math.sin(Math.min(1, t * 1.4) * Math.PI) }));
    }
    drawBoard(newBest, { ev: evNew, done: isDone ? 1 : 0 });
    drawChart();
    renderGens();
    busy = false;
  }

  function reset() {
    epoch++;
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('packAuto').textContent = '连跑多代'; }
    truckKey = nSlots === 7 ? '7位板' : '8位板';
    ga = makeGaPack({ nSlots, mutRate: BEST_MUT[nSlots] });
    if ($('packMut')) { $('packMut').value = String(BEST_MUT[nSlots]); }
    if ($('packMutO')) { $('packMutO').textContent = BEST_MUT[nSlots].toFixed(2); }
    pop = Array.from({ length: 12 }, () => ga.randomChromosome());
    gen = 0;
    const b = bestOf(pop);
    snapshots = [{ pop: pop.slice(), best: b.ev.fit, mean: meanOf(pop), ev: b.ev, bestPerm: pop[b.i] }];
    viewNo = null; busy = false;
    what = '<span class="big">初始装车</span>12 个随意摆的装车方案——车是乱放的：高车可能被放到上层（超限）、先卸的车可能被堵在最里。<br>' +
      '<span class="mini">每个格子是一个「位」（上层/下层 × 主车/挂车）。<b>#号=车号</b>，下方=重量，右上=第几个卸（<b>颜色=目的地</b>，红最先卸 → 灰最后卸）。<br>' +
      '画布底部那行「100 − 上下差 − 违规」就是适应度，能自己算一遍。</span><br>' +
      '点「下一代」看 GA 怎么把车摆到上层不超高、先卸的靠车尾。';
    drawBoard(pop[b.i], { ev: b.ev });
    renderGens();
    refresh();
  }

  /* ---------- 控件 ---------- */
  $('packNext').addEventListener('click', nextGen);
  $('packReset').addEventListener('click', reset);

  $('packAuto').addEventListener('click', () => {
    if (autoTimer) {
      clearInterval(autoTimer); autoTimer = null; $('packAuto').textContent = '连跑多代'; return;
    }
    $('packAuto').textContent = '暂停';
    autoTimer = setInterval(() => {
      if (busy) return;
      const r2 = localSearch ? gaPackNextMemetic(pop, ga) : gaPackNext(pop, ga);
      pop = r2.next; gen++;
      const evBest = r2.evals[r2.stats.bestIdx];
      snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean, ev: evBest, bestPerm: pop[r2.stats.bestIdx] });
      what = `<span class="big">第 ${gen} 代（连跑中）</span>最高适应度 <b>${r2.stats.best.toFixed(1)}</b>，平均 <b>${r2.stats.mean.toFixed(1)}</b>`;
      drawBoard(pop[r2.stats.bestIdx], { ev: evBest });
      renderGens(); refresh();
      if (r2.stats.best >= 99.5) {
        clearInterval(autoTimer); autoTimer = null; $('packAuto').textContent = '连跑多代';
      }
    }, 300);
  });

  $('packMut').addEventListener('input', (e) => {
    $('packMutO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.mutRate = +e.target.value;
  });

  // 局部搜索精修（混合算法）开关
  if ($('packLS')) {
    $('packLS').addEventListener('change', (e) => {
      localSearch = e.target.checked;
      if (localSearch) {
        what = '<b>已打开局部搜索</b>：现在每代挑完孩子，还会「对调两个位子、变好就留下」——这就是 GA + 局部搜索的混合（Memetic）。看它几代就到 100。';
      } else {
        what = '<b>已关闭局部搜索</b>：回到纯遗传算法，只靠交叉 + 变异碰运气。';
      }
      refresh();
    });
  }

  // 位板数切换：7 / 8
  if (segN) {
    segN.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const n = +btn.dataset.n;
        if (n === nSlots) return;
        nSlots = n;
        segN.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.n === n));
        if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('packAuto').textContent = '连跑多代'; }
        reset();
      });
    });
  }

  window.addEventListener('resize', () => { const bb = bestOf(pop); drawBoard(pop[bb.i], { ev: bb.ev }); drawChart(); });

  /* ---------- 公式令牌联动 ---------- */
  document.addEventListener('rl-fx-token', (e) => {
    const role = String(e.detail || '');
    if (!role.startsWith('pack-')) return;
    pulse = { kind: role.slice(5), at: performance.now() };
    const tick = () => {
      if (!pulse) return;
      const t = (performance.now() - pulse.at) / 900;
      const b = bestOf(pop);
      drawBoard(pop[b.i], { ev: b.ev, hotSlots: t < 0.5 ? [0, 1, 2, 3, 4, 5, 6, 7] : [] });
      if (t < 1) requestAnimationFrame(tick);
      else { pulse = null; drawBoard(pop[b.i], { ev: b.ev }); }
    };
    requestAnimationFrame(tick);
  });

  reset();
  return {};
})();
