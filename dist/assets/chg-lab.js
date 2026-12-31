import { makeChgSchedule } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 28 EV·充电排班 ==
   4 辆车抢 2 个充电桩：每辆要充 need 个时段、有最晚充完时刻；
   同一时刻一个桩只服务一辆车（硬约束）。
   穷举 = 真答案（14400 种排法，4144 种合法）；GA = 够好解对照（带惩罚）。
   画布：2 个桩 × 5 个时段的时间轴色块；点色块循环安排。
   ★ 画布内开关（扰动预演）：点「桩 A」名字 → 这个桩被占 / 恢复；
     被占时 = 只剩 1 个桩、桩 A 时段 0 不可用（扰动层 B 的「桩被占」在画布内直接试）。
   ========================================================================= */

const CHG = (() => {
  const board = $('chgBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const chg = makeChgSchedule();

  let plan = chg.cfg.trucks.map((t, i) => ({ c: i % chg.nC, start: 0 }));
  let viewing = null;
  let steps = [];
  let best = null, ga = null;
  let busy = false;
  let blocked = [];               // 被占的格子（"桩,时段"，如 "0,0"）
  let lowNeedDouble = false;      // 开关：SOH<85 的车要充的时段翻倍（健康度进「需求」，不只是进功率）
  let occupiedSlot0 = false;      // 画布开关：桩 A 时段 0 被占（扰动预演）

  const COLORS = [COL.acc, COL.blue, COL.ok, COL.warn, '#a78bfa'];
  const SHORT = chg.cfg.trucks.map((t) => t.id.replace('T', '') + '车');

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  // 低健康车「要充的时段翻倍」时，用它来算实际需要的时段数（健康度进调度：既限功率、又要多排）
  function effNeed(t) { return lowNeedDouble && t.soh < chg.cfg.lowSohThreshold ? t.need * 2 : t.need; }
  /* ---------------- 画布 ---------------- */
  // 被占格子的统一判断：可点击的「桩-时段」格（4 车 × 2 桩 × 6 时段的格子里，被占后不能再停车）
  function isBlocked(c, s) { return blocked.includes(c + ',' + s); }
  // 某辆车当前的要排的格子是否碰到被占格
  function hitsBlocked(planArr) {
    for (let i = 0; i < chg.nT; i++) {
      const p = planArr[i], need = chg.cfg.trucks[i].need;
      for (let k = 0; k < need; k++) if (isBlocked(p.c, p.start + k)) return true;
    }
    return false;
  }
  // 给排法打分（以 chg.evaluate 为底；被占 = 极罚，方便穷举筛）
  // 以 t.need 实际占用的时段数判冲突：低健康×2 时，它要占 need×2 格，撞到别人也要算冲突
  function planConflict(planArr) {
    const occ = Array.from({ length: chg.nC }, () => new Array(chg.nS).fill(null));
    let conflict = 0, outOfRange = 0;
    for (let i = 0; i < chg.nT; i++) {
      const p = planArr[i], need = effNeed(chg.cfg.trucks[i]);
      for (let k = 0; k < need; k++) {
        const s = p.start + k;
        if (s >= chg.nS || p.c < 0 || p.c >= chg.nC) { outOfRange++; continue; }
        if (occ[p.c][s] !== null) conflict++; else occ[p.c][s] = i;
      }
    }
    return { conflict, outOfRange };
  }
  function scorePlan(planArr) {
    const r = chg.evaluate(planArr);
    const pc = planConflict(planArr);
    // 低健康×2 时，迟到要按「实际占用（effNeed）的充完时刻」重算——chg.evaluate 只认 need
    let late = r.late, lateBy = r.lateBy;
    if (lowNeedDouble) {
      late = 0; lateBy = [];
      for (let i = 0; i < chg.nT; i++) {
        const end = planArr[i].start + effNeed(chg.cfg.trucks[i]);
        if (end > chg.cfg.trucks[i].deadline) { const d = end - chg.cfg.trucks[i].deadline; late += d * chg.cfg.latePenalty; lateBy.push({ i, d }); }
      }
    }
    const total = r.totalCost - r.late + late;
    if (blocked.length && hitsBlocked(planArr)) return { ...r, feasible: false, blocked: true, conflict: pc.conflict, outOfRange: pc.outOfRange, late, lateBy, totalCost: total + 9999 };
    if (pc.conflict > 0 || pc.outOfRange > 0) return { ...r, feasible: false, conflict: pc.conflict, outOfRange: pc.outOfRange, late, lateBy, totalCost: total };
    return { ...r, late, lateBy, totalCost: total };
  }

  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const cur = viewing != null ? steps[viewing] : null;
    const p = cur ? cur.plan : plan;
    const r = scorePlan(p);

    const padX = 40, topY = 46;
    const leftLab = 34, colW = (w - padX * 2) / chg.nS;
    const rowH = (h - topY - 84) / chg.nC;

    // 顶部电价
    ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COL.text3; ctx.textAlign = 'left';
    ctx.fillText('电价（元/kWh）', 6, 22);
    for (let s = 0; s < chg.nS; s++) {
      const x = padX + leftLab + s * colW;
      ctx.fillStyle = chg.cfg.price[s] >= 0.45 ? COL.acc : COL.text3;
      ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      ctx.fillText(chg.cfg.price[s].toFixed(2), x + colW / 2, 22);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(chg.cfg.slots[s].label, x + colW / 2, 34);
    }

    // 桩行
    for (let c = 0; c < chg.nC; c++) {
      const y = topY + c * rowH;
      ctx.fillStyle = COL.text2; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(chg.cfg.chargers[c], 6, y + rowH / 2);
      // 桩名字旁提示：点它 → 桩被占（扰动预演）
      if (c === 0) {
        ctx.fillStyle = blocked.length ? COL.acc : COL.text3; ctx.font = '8.5px ui-monospace,Menlo,monospace';
        ctx.textAlign = 'left'; ctx.fillText(blocked.length ? '（已占）' : '（点＝被占）', 6, y + rowH / 2 + 13);
      }
      // 格子
      for (let s = 0; s < chg.nS; s++) {
        const x = padX + leftLab + s * colW;
        const tid = r.occ[c][s];
        const blk = isBlocked(c, s);
        ctx.fillStyle = 'rgba(255,255,255,.03)';
        ctx.fillRect(x + 2, y + 4, colW - 4, rowH - 8);
        ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
        ctx.strokeRect(x + 2, y + 4, colW - 4, rowH - 8);
        if (blk) {
          // 被占：红框 + 斜杠
          ctx.fillStyle = 'rgba(255,90,60,.14)'; ctx.fillRect(x + 2, y + 4, colW - 4, rowH - 8);
          ctx.strokeStyle = COL.acc; ctx.lineWidth = 1.5; ctx.strokeRect(x + 2, y + 4, colW - 4, rowH - 8);
          ctx.beginPath(); ctx.moveTo(x + 6, y + 8); ctx.lineTo(x + colW - 6, y + rowH - 8); ctx.stroke();
        }
        if (tid !== null) {
          const col = COLORS[tid % COLORS.length];
          ctx.fillStyle = col; ctx.globalAlpha = blk ? 0.35 : 0.85;
          ctx.beginPath(); ctx.roundRect(x + 4, y + 6, colW - 8, rowH - 12, 6); ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle = '#0a0b0e'; ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(SHORT[tid], x + colW / 2, y + rowH / 2);
        } else if (blk) {
          ctx.fillStyle = COL.acc; ctx.font = '700 10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('占', x + colW / 2, y + rowH / 2);
        }
      }
    }

    // 底部：图例（紧接网格下方，一行一个，长度够用）
    let by = topY + chg.nC * rowH + 8;
    const rowH2 = 15;
    for (let i = 0; i < chg.nT; i++) {
      const t = chg.cfg.trucks[i];
      const start = p[i].start, end = start + effNeed(t);
      const late = end > t.deadline;
      const col = COLORS[i % COLORS.length];
      const yy = by + i * rowH2;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(8, yy + 4, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL.text2; ctx.font = '9.5px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const lowSoh = t.soh < chg.cfg.lowSohThreshold;
      ctx.fillText(`${SHORT[i]}${lowSoh ? ' ⚠' + t.soh + '%' : ''} 充${t.need}段 → 时段${end} 完（限${t.deadline}）${lowSoh ? ' · 优先充' : ''}`, 16, yy + 4);
      ctx.fillStyle = late ? COL.acc : COL.ok; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
      ctx.fillText(late ? `迟到 ${end - t.deadline} 段` : '合规', w - 10, yy + 4);
    }
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.font = '9px ui-monospace,Menlo,monospace';
    ctx.fillText('点色块 → 换桩/换时段', w / 2, h - 3);
  }

  /* ---------------- 读数 ---------------- */
  function refresh() {
    const cur = viewing != null ? steps[viewing] : null;
    const r = cur ? scorePlan(cur.plan) : scorePlan(plan);
    const showCost = r.blocked ? r.totalCost - 9999 : r.totalCost;
    $('chgCost').textContent = Math.round(showCost) + ' 元';
    $('chgElec').textContent = Math.round(r.elec) + ' 元';
    if ($('chgDemand')) $('chgDemand').textContent = Math.round(r.demand || 0) + ' 元';
    $('chgLate').textContent = r.late + ' 元';
    const st = $('chgState');
    if (st) {
      st.textContent = r.blocked ? `✗ 占用冲突（桩 A 时段 0 被占）` : (r.feasible ? '✓ 可行' : `✗ 冲突 ${r.conflict} 处 · 越界 ${r.outOfRange}`);
      st.style.color = r.feasible ? 'var(--ok)' : 'var(--acc)';
    }
    if ($('chgOcc')) {
      $('chgOcc').textContent = blocked.length ? '桩 A 时段 0 被占（扰动预演）' : '正常（点画布「桩 A」可预演桩被占）';
      $('chgOcc').style.color = blocked.length ? 'var(--acc)' : 'var(--txt-3, var(--text-3))';
    }
    const cmp = $('chgCompare');
    if (cmp) {
      if (best) {
        const diff = Math.round(r.totalCost - best.totalCost);
        cmp.innerHTML = `穷举最优 <b>${Math.round(best.totalCost)}</b> 元　你的方案 <b>${Math.round(r.totalCost)}</b> 元` +
          (r.feasible ? (diff > 0 ? `　<span style="color:var(--acc)">差 ${diff} 元</span>` : diff < 0 ? '　（找到更便宜的）' : '　<span style="color:var(--ok)">一样</span>') : '　<span style="color:var(--acc)">（不可行，先消冲突）</span>') +
          (ga ? `<br><span class="mini">GA 够好解：${Math.round(ga.res.totalCost)} 元 ${ga.res.feasible ? '✓ 合法' : '✗ 有冲突'}——只找「差不多」的，硬约束它管不住；差 ${Math.round(ga.res.totalCost - best.totalCost)} 元</span>` : '') + (best && best.lowSoh ? `<br><span class="mini">SOH 联动：${best.lowSoh} 个时段限功率（3 号车 SOH 72% 只充 8 折）</span>` : '');
      } else cmp.innerHTML = '';
    }
    $('chgWhat').innerHTML = `<b>${cur ? '回看第 ' + (cur.i + 1) + ' 套方案' : '当前排班'}</b>：总费用 <b>${Math.round(r.totalCost)}</b> 元（电费 ${Math.round(r.elec)} + 需量 ${Math.round(r.demand || 0)} + 迟到罚 ${Math.round(r.late)}）` +
      (r.blocked ? `<span style="color:var(--acc)"> —— 桩 A 时段 0 被占了，这个排班不合法：点「穷举最优」看重排后的结果。</span>`
        : r.feasible ? '。' : `<span style="color:var(--acc)"> —— 桩冲突 ${r.conflict} 处，同一时刻一个桩只能一辆车。</span>`) +
      (r.lowSoh ? `　<span style="color:var(--warn)">其中 ${r.lowSoh} 个时段是低健康车限功率充电（SOH<85% 只充 8 折）</span>` : '') +
      (r.feasible ? (() => {
        // 低健康车（SOH<85）的最早开始时段：看它们是不是排在健康车前面 → 优先排序的体现
        const lowIdx = chg.cfg.trucks.map((t, i) => ({ i, soh: t.soh })).filter((x) => x.soh < chg.cfg.lowSohThreshold).map((x) => x.i);
        const starts = lowIdx.map((i) => plan[i].start);
        const lowStart = Math.min.apply(null, starts), hiStart = Math.min.apply(null, chg.cfg.trucks.map((t, i) => (lowIdx.includes(i) ? 99 : plan[i].start)));
        return lowIdx.length
          ? `　<span class="mini">低健康车（SOH<85）最早开始时段 <b>${lowStart}</b>，健康车最早 <b>${hiStart === 99 ? '—' : hiStart}</b>${lowStart < hiStart ? ' → 它被优先排上了（诊断优先 = 排进早时段）' : lowStart === hiStart ? ' → 与健康车同段起' : ' → 它被排到后面了'}</span>`
          : '';
      })() : '') +
      `<br><span class="mini">「穷举最优」把 14400 种排法搜一遍；「用 GA 找」是同一题的另一条路（带惩罚项，可能不合法）——硬约束（桩冲突）靠穷举保证，不靠罚分碰运气。<br>健康度联动：SOH 低于 85% 的车（这里是 3 号车 72%）只充 8 折电量 → 电费按实充算，所以最优方案会把它往便宜的时段排。</span>`;
    drawBoard();
    paintSteplist();
  }

  function paintSteplist() {
    const box = $('chgSteps'); if (!box) return;
    box.innerHTML = steps.map((st, i) => {
      const cls = 'st' + (viewing === i ? ' on' : '') + (st.res.feasible ? '' : ' bad');
      return `<button type="button" class="${cls}" data-step="${i}">${st.res.feasible ? '✓' : '✗'} ${Math.round(st.res.totalCost)} 元</button>`;
    }).join('');
  }

  /* ---------------- 点色块：改这辆车的桩/时段；点「桩 A」名字：开关占用 ---------------- */
  function onCanvasClick(e) {
    const rect = board.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const w = rect.width, h = rect.height;
    const padX = 40, topY = 46, leftLab = 34, colW = (w - padX * 2) / chg.nS, rowH = (h - topY - 46) / chg.nC;
    // 点桩 A 的名字（左侧标签区）→ 切换「桩 A 时段 0 被占」
    if (x < padX + leftLab && y > topY && y < topY + rowH) {
      occupiedSlot0 = !occupiedSlot0;
      blocked = occupiedSlot0 ? ['0,0'] : [];
      viewing = null; best = null;
      refresh(); return;
    }
    const c = Math.floor((y - topY) / rowH);
    const s = Math.floor((x - padX - leftLab) / colW);
    if (c < 0 || c >= chg.nC || s < 0 || s >= chg.nS) return;
    if (y < topY || y > topY + chg.nC * rowH) return;
    // 谁占着这个格子？改它的方案
    const r = chg.evaluate(plan);
    const tid = r.occ[c][s];
    if (tid === null || tid === undefined) return;
    viewing = null;
    const t = chg.cfg.trucks[tid];
    const maxStart = chg.nS - t.need;
    // 循环：换桩（c+1），换到桩数上限后再换起点
    let { c: nc, start } = plan[tid];
    nc = nc + 1;
    if (nc >= chg.nC) { nc = 0; start = start + 1; if (start > maxStart) start = 0; }
    plan[tid] = { c: nc, start };
    refresh();
  }
  board.addEventListener('click', onCanvasClick);

  /* ---------------- 按钮 ---------------- */
  // 按当前设置（被占格 + 低健康翻倍）枚举全空间；用 scorePlan 判约束
  function bruteCurrent() {
    const nt = chg.nT, nc = chg.nC, ns = chg.nS;
    const options = [];
    for (let i = 0; i < nt; i++) {
      const need = effNeed(chg.cfg.trucks[i]), opts = [];
      for (let c = 0; c < nc; c++) for (let s = 0; s <= ns - need; s++) opts.push({ c, start: s });
      options.push(opts);
    }
    let bestR = null; const planArr = new Array(nt);
    const rec = (i) => {
      if (i === nt) { const pl = planArr.map((o) => ({ ...o })); const r = scorePlan(pl); if (r.feasible && (!bestR || r.totalCost < bestR.totalCost)) bestR = { ...r, plan: pl }; return; }
      for (const o of options[i]) { planArr[i] = o; rec(i + 1); }
    };
    rec(0);
    return bestR;
  }
  function runBrute() {
    if (busy) return; busy = true;
    // 穷举全部排法：被占格 / 低健康翻倍都筛（硬约束，不靠罚分）
    best = bruteCurrent();
    if (best) { plan = best.plan.map((p) => ({ c: p.c, start: p.start })); viewing = null; steps.push({ plan: plan.map((p) => ({ ...p })), res: scorePlan(plan), i: steps.length }); }
    refresh(); busy = false;
  }
  function runGA() {
    if (busy) return; busy = true;
    ga = chg.gaRun(1200, 7);
    if (ga.res.feasible && !(blocked.length && hitsBlocked(ga.plan))) { plan = ga.plan.map((p) => ({ c: p.c, start: p.start })); viewing = null; steps.push({ plan: plan.map((p) => ({ ...p })), res: scorePlan(plan), i: steps.length }); }
    refresh(); busy = false;
  }
  function resetAll() {
    plan = chg.cfg.trucks.map((t, i) => ({ c: i % chg.nC, start: 0 })); viewing = null; steps = []; best = null; ga = null;
    occupiedSlot0 = false; blocked = []; lowNeedDouble = false;
    if ($('chgLowSoh')) $('chgLowSoh').classList.remove('on');
    refresh();
  }

  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('chgBrute', runBrute);
  bind('chgGA', runGA);
  bind('chgReset', resetAll);
  const list = $('chgSteps');
  if (list) list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]'); if (!b) return;
    const i = +b.dataset.step; viewing = viewing === i ? null : i; refresh();
  });
  const occBtn = $('chgOccBtn');
  if (occBtn) occBtn.addEventListener('click', () => { occupiedSlot0 = !occupiedSlot0; blocked = occupiedSlot0 ? ['0,0'] : []; viewing = null; best = null; refresh(); });
  bind('chgLowSoh', () => { lowNeedDouble = !lowNeedDouble; const el = $('chgLowSoh'); if (el) el.classList.toggle('on', lowNeedDouble); viewing = null; best = null; refresh(); });

  refresh();
  return { chg, refresh };
})();

export default CHG;
