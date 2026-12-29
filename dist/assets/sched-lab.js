import { makeGaSched, gaSchedNext, rng } from './sims.js';
import { $, COL, FONT, FX } from './rl-core.js';

/* ================================================================= 08 GA·排班 ==
   真实业务场景：8 个班次分给 4 个员工，每人最多 3 班、夜班不连排。
   基因 = 8 个班次各给谁（每位 2 bit，共 16 bit）。
   适应度 = 满意度（每个人干到他喜欢的班拿高分）− 违规惩罚。
   画布：8 行（班次）× 4 列（员工）的偏好矩阵；当前排班用圈标出。
   ========================================================================= */

const SCHED = (() => {
  const board = $('schedBoard');
  const ctx = board.getContext('2d');
  const chart = $('schedChart');
  const cctx = chart.getContext('2d');
  let ga = makeGaSched();
  let pop = [];
  let gen = 0;
  let snapshots = [];
  let viewNo = null;
  let what = '';
  let busy = false;
  let bestEver = null;   // {assign, fit, load}
  let autoTimer = null;

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function bestOf(p) {
    let bi = -1, bf = -1;
    for (let i = 0; i < p.length; i++) { const e = ga.evaluate(p[i]); if (e.fit > bf) { bf = e.fit; bi = i; } }
    return { i: bi, ev: ga.evaluate(p[bi]) };
  }
  function meanOf(p) {
    let s = 0;
    for (const v of p) s += ga.evaluate(v).fit;
    return s / p.length;
  }

  /* ---------- 画布：偏好矩阵（8 行班次 × 4 列员工） ---------- */
  const COLORS = ['#5aa2ff', '#35d07f', '#ff8368', '#b78bff'];

  function drawBoard(p, opts) {
    const o = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const { nShifts, nStaff, pref, cap } = ga;
    const padX = 16, padTop = 48, padBottom = 44;
    const labelW = 44, staffW = (w - padX * 2 - labelW) / nStaff;
    const rowH = (h - padTop - padBottom) / nShifts;

    // 表头：员工列
    ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let s = 0; s < nStaff; s++) {
      const x = padX + labelW + s * staffW + staffW / 2;
      ctx.fillStyle = COLORS[s % COLORS.length];
      ctx.fillText('员工 ' + (s + 1), x, 18);
      // 该员工当前被排到几个班（>cap 标红）
      if (o.load && o.load[s] != null) {
        const over = o.load[s] > cap;
        ctx.fillStyle = over ? COL.acc : COL.text3;
        ctx.font = '10px ui-monospace,Menlo,monospace';
        ctx.fillText(o.load[s] + ' 班' + (over ? ' ⚠' : ''), x, 34);
        ctx.font = '11px ui-monospace,Menlo,monospace';
      }
    }

    // 8 行：每个班次 × 4 个员工的偏好格子
    for (let sh = 0; sh < nShifts; sh++) {
      const y = padTop + sh * rowH;
      const isNight = ga.nightSets.some((pr) => pr.includes(sh));
      // 行标签：班次序号（夜班加月牙）
      ctx.fillStyle = COL.text3; ctx.font = '11px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText('班' + (sh + 1) + (isNight ? ' ☾' : ''), padX + labelW - 8, y + rowH / 2);

      for (let s = 0; s < nStaff; s++) {
        const x = padX + labelW + s * staffW;
        const prefV = pref[sh][s];
        // 偏好底色：喜好越高越亮
        ctx.fillStyle = `rgba(90,162,255,${0.06 + 0.32 * prefV})`;
        ctx.fillRect(x + 2, y + 2, staffW - 4, rowH - 4);
        ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
        ctx.strokeRect(x + 2.5, y + 2.5, staffW - 5, rowH - 5);
        // 偏好数值
        ctx.fillStyle = prefV >= 0.7 ? COL.text : COL.text3;
        ctx.font = '10px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(prefV.toFixed(1), x + staffW / 2, y + rowH / 2);
      }
    }

    // 当前排班：在对应格子上画圈 + 打勾
    if (o.assign) {
      for (let sh = 0; sh < nShifts; sh++) {
        const s = o.assign[sh];
        const x = padX + labelW + s * staffW + staffW / 2;
        const y = padTop + sh * rowH + rowH / 2;
        ctx.beginPath(); ctx.arc(x, y, staffW * 0.30 * (o.pop != null ? 0.85 + 0.15 * o.pop : 1), 0, Math.PI * 2);
        ctx.strokeStyle = COLORS[s % COLORS.length]; ctx.lineWidth = 3; ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, staffW * 0.30, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fill();
        // 勾：标记这里被选中（放在圆圈内偏右上）
        ctx.fillStyle = COLORS[s % COLORS.length]; ctx.font = 'bold 11px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('✓', x + staffW * 0.16, y - rowH * 0.18);
      }
    }

    // 底部：满意度 / 惩罚 读数
    if (o.ev) {
      ctx.textAlign = 'left'; ctx.font = '11px ui-monospace,Menlo,monospace';
      ctx.fillStyle = COL.text2;
      ctx.fillText(`满意度 ${o.ev.sat.toFixed(2)}　惩罚 ${o.ev.penalty.toFixed(2)}　适应度 ${o.ev.fit.toFixed(2)}`, padX, h - 14);
    }
    if (o.note) {
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(o.note, w - padX, h - 14);
    }
  }

  /* ---------- 曲线 ---------- */
  function drawChart() {
    const [w, h] = sizeCanvas(chart);
    cctx.clearRect(0, 0, w, h);
    cctx.fillStyle = COL.surface; cctx.fillRect(0, 0, w, h);
    if (snapshots.length < 2) {
      cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'center';
      cctx.fillText('多推几代，这里画出满意度曲线', w / 2, h / 2);
      return;
    }
    const pad = 18, n = snapshots.length;
    const max = Math.max(6, ...snapshots.map((s) => s.best), ...snapshots.map((s) => s.mean));
    const x = (i) => pad + (i / Math.max(1, n - 1)) * (w - pad * 2);
    const yv = (v) => h - pad - (Math.max(0, v) / max) * (h - pad * 2);
    cctx.strokeStyle = 'rgba(90,162,255,.7)'; cctx.lineWidth = 1.4; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.mean)));
    cctx.stroke();
    cctx.strokeStyle = COL.acc2; cctx.lineWidth = 2; cctx.beginPath();
    snapshots.forEach((s, i) => cctx[i ? 'lineTo' : 'moveTo'](x(i), yv(s.best)));
    cctx.stroke();
    const last = snapshots[snapshots.length - 1];
    cctx.fillStyle = COL.acc2; cctx.beginPath(); cctx.arc(x(n - 1), yv(last.best), 3, 0, Math.PI * 2); cctx.fill();
    cctx.fillStyle = COL.text3; cctx.font = FONT; cctx.textAlign = 'left'; cctx.textBaseline = 'alphabetic';
    cctx.fillText('—最好  —平均', pad, 14);
    cctx.textAlign = 'right'; cctx.fillText('第 ' + (n - 1) + ' 代', w - pad, 14);
  }

  function refresh() {
    const b = bestOf(pop);
    $('schedGen').textContent = String(gen);
    $('schedBest').textContent = b.ev.fit.toFixed(2);
    $('schedMean').textContent = meanOf(pop).toFixed(2);
    $('schedWhat').innerHTML = what;
    drawChart();
  }

  function renderGens() {
    const box = $('schedGens');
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
        what = `<span class="big">第 ${i} 代（回看）</span>最好适应度 <b>${snap.best.toFixed(2)}</b>，平均 <b>${snap.mean.toFixed(2)}</b>。` +
          `<br><span class="mini">点「下一代」回到最新一代继续演化。</span>`;
        drawBoard(pop, { assign: snap.assign, ev: snap.ev, load: snap.load });
        renderGens(); refresh();
      });
    });
  }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  /* ---------- 下一代（每代做一个“渐进替换”的小动画）--------- */
  async function nextGen() {
    if (busy) return;
    busy = true;
    if (viewNo != null) {
      const last = snapshots[snapshots.length - 1];
      pop = last.pop.slice(); gen = snapshots.length - 1; viewNo = null;
    }
    const before = pop.slice();
    const b0 = bestOf(before);
    const r2 = gaSchedNext(before, ga);
    const evals = r2.evals;
    // 找到这一代里最好的
    const bi = r2.stats.bestIdx;
    const newBest = r2.next[bi];
    const evBest = ga.evaluate(newBest);

    what = `<span class="big">第 ${gen + 1} 代</span><b>① 评价</b>：看这一代 12 个排班方案，各自算一遍「满意度 − 惩罚」。` +
      `<br><span class="mini">最高的：${b0.ev.fit.toFixed(2)}（满意度 ${b0.ev.sat.toFixed(2)} − 惩罚 ${b0.ev.penalty.toFixed(2)}）</span>`;
    refresh();

    // 评价动画：逐行把当前最好的排班圈出来
    await new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        const t = Math.min(1, (performance.now() - t0) / 700);
        drawBoard(before, { assign: b0.ev.assign, ev: b0.ev, load: b0.ev.load, pop: easeOut(t) });
        if (t < 1) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });

    // 新一代：逐格“扫”过去（简单的 flash）
    pop = r2.next; gen++;
    snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean, assign: evBest.assign, ev: evBest, load: evBest.load });
    const improved = r2.stats.best > b0.ev.fit + 1e-9;
    what = improved
      ? `<b>② 下一代</b>：新种群。满意度从 <b>${b0.ev.fit.toFixed(2)}</b> → <b>${r2.stats.best.toFixed(2)}</b> 变好了！`
      : `<b>② 下一代</b>：新种群。满意度 <b>${r2.stats.best.toFixed(2)}</b>（上一代 ${b0.ev.fit.toFixed(2)}）。`;
    refresh();

    await new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        const t = Math.min(1, (performance.now() - t0) / 600);
        drawBoard(pop, { assign: evBest.assign, ev: evBest, load: evBest.load, pop: 0.4 + 0.6 * easeOut(t) });
        if (t < 1) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });

    drawBoard(pop, { assign: evBest.assign, ev: evBest, load: evBest.load });
    renderGens();
    busy = false;
  }

  function reset() {
    ga = makeGaSched();
    pop = Array.from({ length: 12 }, () => ga.randomChromosome());
    gen = 0;
    const b = bestOf(pop);
    snapshots = [{ pop: pop.slice(), best: b.ev.fit, mean: meanOf(pop), assign: b.ev.assign, ev: b.ev, load: b.ev.load }];
    viewNo = null; busy = false;
    what = '<span class="big">初始排班</span>12 个随机的排班表——谁上哪个班基本是瞎排的，经常有人一天连上好几个班。<br>' +
      '<span class="mini">蓝/绿/红/紫 = 四个员工；格子里的小数字是「这个人对这个班的喜欢程度」（0~1）。圆圈 ✓ = 当前这个班里派给了谁。</span><br>' +
      '点「下一代」看 GA 怎么把排班改得越来越「合大家胃口」。';
    drawBoard(pop, { assign: b.ev.assign, ev: b.ev, load: b.ev.load });
    renderGens();
    refresh();
  }

  /* ---------- 控件 ---------- */
  $('schedNext').addEventListener('click', nextGen);
  $('schedReset').addEventListener('click', reset);

  $('schedAuto').addEventListener('click', () => {
    if (autoTimer) {
      clearInterval(autoTimer); autoTimer = null; $('schedAuto').textContent = '连跑多代'; return;
    }
    $('schedAuto').textContent = '暂停';
    autoTimer = setInterval(() => {
      if (busy) return;
      const r2 = gaSchedNext(pop, ga);
      pop = r2.next; gen++;
      const bi = r2.stats.bestIdx;
      const evBest = ga.evaluate(pop[bi]);
      snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean, assign: evBest.assign, ev: evBest, load: evBest.load });
      what = `<span class="big">第 ${gen} 代（连跑中）</span>最高满意度 <b>${r2.stats.best.toFixed(2)}</b>，平均 <b>${r2.stats.mean.toFixed(2)}</b>`;
      drawBoard(pop, { assign: evBest.assign, ev: evBest, load: evBest.load });
      renderGens(); refresh();
    }, 320);
  });

  $('schedMut').addEventListener('input', (e) => {
    $('schedMutO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.mutRate = +e.target.value;
  });

  window.addEventListener('resize', () => { drawBoard(pop, null); drawChart(); });

  /* ---------- 公式令牌联动 ---------- */
  let pulse = null;
  document.addEventListener('rl-fx-token', (e) => {
    const role = String(e.detail || '');
    if (!role.startsWith('sched-')) return;
    pulse = { kind: role.slice(6), at: performance.now() };
    const tick = () => {
      if (!pulse) return;
      const t = (performance.now() - pulse.at) / 900;
      drawBoard(pop, { assign: bestOf(pop).ev.assign, ev: bestOf(pop).ev, load: bestOf(pop).ev.load, note: '' });
      if (t < 1) requestAnimationFrame(tick);
      else { pulse = null; drawBoard(pop, { assign: bestOf(pop).ev.assign, ev: bestOf(pop).ev, load: bestOf(pop).ev.load }); }
    };
    requestAnimationFrame(tick);
  });

  reset();
  return {};
})();
