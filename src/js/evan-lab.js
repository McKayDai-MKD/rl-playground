import { makeEV } from './sims.js';
import { $, COL } from './rl-core.js';

/* ================================================================= 27 EV·电动货车：电花在哪了 ==
   路线 C · 电动化车队第一个实验。
   已知确定性电耗模型 → 穷举就是真答案；再用一张 Q 表做对照（看到「时间不进状态就学不会」）。
   画布：路线 6 个点 + 电量条 + 每段动作标签；侧栏：读数 + 每一步记录 + 数学版。
   ========================================================================= */

const EV = (() => {
  const board = $('evBoard'); if (!board) return;
  const ctx = board.getContext('2d');
  const ev = makeEV();

  const A_LABEL = { slow: '匀速', fast: '快跑', slowChg: '慢充', fastChg: '快充' };
  const A_ICON = { slow: '→', fast: '⇉', slowChg: '⟳', fastChg: '⚡' };
  const CAN_CHARGE = ev.segs.map((s) => s.type === 'charge');

  let load = false, temp = false;
  let cargo = 'dry', doors = 0, preCool = false;
  let acts = ['slow', 'slow', 'slow', 'slow', 'slow'];
  let viewing = null;          // 回看某一步
  let best = null;             // 穷举最优
  let qPlan = null, qRes = null, qNoTime = null, qNoTimeRes = null;
  let busy = false;
  let steps = [];              // 记录 [{acts, res}]

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }
  function fmtCost(c) { return c >= 1000 ? Math.round(c).toLocaleString('zh-CN') : c.toFixed(0); }

  /* ---------------- 画布 ---------------- */
  function drawBoard() {
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);

    const padX = 26, topY = 58;
    const n = ev.nSeg;
    const stopX = (i) => padX + (w - padX * 2) * (i / n);
    const cur = viewing != null ? steps[viewing] : null;
    const r = cur ? cur.res : ev.evaluate(acts, load, temp, cargo, doors, preCool);

    // 标题
    ctx.fillStyle = COL.text3; ctx.font = '11px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const CD = ev.COLD_CARGO ? ev.COLD_CARGO[cargo] : null;
    ctx.fillText(`SOC 剩 ${Math.round(r.socPct)}%　载重 ${load ? '满载' : '空载'} · ${CD && CD.window ? CD.label + ' ' + CD.window[0] + '~' + CD.window[1] + '℃' : '普货'}`, padX, 24);
    ctx.textAlign = 'right';
    ctx.fillStyle = r.feasible ? COL.ok : COL.acc;
    ctx.fillText(r.feasible ? '✓ 可行' : (r.late > 0 ? `迟到 ${r.late} 分` : '✗ 抛锚'), w - padX, 24);

    // 电量条
    const barX = padX, barY = 34, barW = w - padX * 2, barH = 10;
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.roundRect(barX, barY, barW, barH, 5); ctx.fill();
    const socW = Math.max(0, Math.min(1, r.socPct / 100)) * barW;
    ctx.fillStyle = r.socPct > 30 ? COL.ok : r.socPct > 10 ? COL.warn : COL.acc;
    ctx.beginPath(); ctx.roundRect(barX, barY, socW, barH, 5); ctx.fill();
    ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
    ctx.fillText('0%', barX, barY + barH + 12);
    ctx.textAlign = 'right'; ctx.fillText('100%', barX + barW, barY + barH + 12);

    // 路线折线
    const laneY = h * 0.52;
    ctx.strokeStyle = COL.line2; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(stopX(0), laneY); ctx.lineTo(stopX(n), laneY); ctx.stroke();

    for (let k = 0; k < n; k++) {
      const x0 = stopX(k), x1 = stopX(k + 1), mx = (x0 + x1) / 2;
      const a = cur ? (cur.acts[k] || 'slow') : acts[k];
      const used = ev.usePct(k, a === 'fast', load, temp);
      ctx.strokeStyle = a === 'fast' ? COL.warn : (a === 'slowChg' || a === 'fastChg') ? COL.blue : COL.line2;
      ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x0 + 8, laneY); ctx.lineTo(x1 - 8, laneY); ctx.stroke();
      ctx.fillStyle = a === 'fast' ? COL.warn : a === 'slow' ? COL.text2 : COL.blue;
      ctx.font = '700 11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(`${A_ICON[a]} ${A_LABEL[a]}`, mx, laneY - 16);
      ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace';
      ctx.fillText(`${ev.driveMin(k, a === 'fast')} 分 · ${used.toFixed(0)}%`, mx, laneY + 16);
    }

    for (let i = 0; i <= n; i++) {
      const x = stopX(i), g = ev.segs[i];
      const isChg = g.type === 'charge';
      ctx.beginPath(); ctx.arc(x, laneY, isChg ? 9 : 7, 0, Math.PI * 2);
      ctx.fillStyle = isChg ? COL.blue : g.type === 'end' ? COL.ok : g.type === 'start' ? COL.text2 : COL.text;
      ctx.fill();
      ctx.strokeStyle = COL.surface; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = COL.text2; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(g.name, x, laneY + 22);
      if (g.limit) { ctx.fillStyle = COL.text3; ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.fillText(`≤${g.limit}分`, x, laneY + 36); }
    }

    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('点每段的路面切换动作：匀速 / 快跑（充电站还有 慢充 / 快充）→ 看总成本怎么变', w / 2, h - 10);
  }

  /* ---------------- 读数 ---------------- */
  function refresh() {
    const cur = viewing != null ? steps[viewing] : null;
    const r = cur ? cur.res : ev.evaluate(acts, load, temp, cargo, doors, preCool);
    $('evSoc').textContent = Math.round(r.socPct) + '%';
    $('evCost').textContent = fmtCost(r.cost) + ' 分';
    $('evTime').textContent = r.t + ' 分';
    $('evKwh').textContent = r.kwh.toFixed(1) + ' kWh';
    const st = $('evState');
    if (st) {
      const tempBad = r.tempOk === false;
      st.textContent = r.feasible ? (preCool ? '✓ 可行（已预冷）' : '✓ 可行') : (tempBad ? '✗ 断链（温度越界）' : r.minSoc < 0 ? '✗ 抛锚（电量归零）' : `✗ 迟到 ${r.late} 分`);
      st.style.color = r.feasible ? 'var(--ok)' : 'var(--acc)';
    }
    // 最优对照提示
    const cmp = $('evCompare');
    if (cmp) {
      if (best) {
        const diff = Math.round(r.cost - best.cost);
        cmp.innerHTML = `穷举最优 <b>${fmtCost(best.cost)}</b> 分　你的方案 <b>${fmtCost(r.cost)}</b> 分` +
          (diff > 0 ? `　<span style="color:var(--acc)">差 ${diff} 分</span>` : diff < 0 ? '　（比最优还低？说明你发现了一个更好的）' : '　<span style="color:var(--ok)">一样</span>') +
          (qRes ? `<br><span class="mini">Q 表（时间进状态）：${fmtCost(qRes.cost)} 分 ${qRes.feasible ? '✓ 可行' : '✗ 不可行'}；` +
            `Q 表（时间不进状态）：${fmtCost(qNoTimeRes.cost)} 分 ${qNoTimeRes.feasible ? '✓ 可行（学歪了，比最优差）' : '✗ 不可行'}</span>` : '');
      } else cmp.innerHTML = '';
    }
    $('evWhat').innerHTML = `<b>${cur ? '回看第 ' + (cur.i + 1) + ' 段' : '当前方案'}</b>：总成本 <b>${fmtCost(r.cost)}</b> 分 —— 迟到 ${r.late} 分、耗电 ${r.kwh.toFixed(1)} kWh、终电量 ${Math.round(r.socPct)}%。` +
      `<br><span class="mini">点画布上的任一段路面（或下方按钮）切换动作；点「穷举最优」看真答案长什么样；「用 Q 表学一次」看表格法在连续量上的极限。</span>`;
    drawBoard();
    paintSteplist();
  }

  function paintSteplist() {
    const box = $('evSteps');
    if (!box) return;
    box.innerHTML = steps.map((st, i) => {
      const cls = 'st' + (viewing === i ? ' on' : '') + (st.res.feasible ? '' : ' bad');
      return `<button type="button" class="${cls}" data-step="${i}">${st.res.feasible ? '✓' : '✗'} ${fmtCost(st.res.cost)} 分</button>`;
    }).join('');
  }

  /* ---------------- 点击某一段：切换动作 ---------------- */
  function onCanvasClick(e) {
    const rect = board.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const w = rect.width, h = rect.height;
    const padX = 26, laneY = h * 0.52;
    const n = ev.nSeg;
    const segW = (w - padX * 2) / n;
    const k = Math.floor((x - padX) / segW);
    if (k < 0 || k >= n) return;
    if (Math.abs(y - laneY) > 44) return;
    viewing = null;
    const opts = CAN_CHARGE[k] ? ['slow', 'fast', 'slowChg', 'fastChg'] : ['slow', 'fast'];
    const i = opts.indexOf(acts[k]);
    acts[k] = opts[(i + 1) % opts.length];
    refresh();
  }
  board.addEventListener('click', onCanvasClick);

  /* ---------------- 按钮 ---------------- */
  function runBrute() {
    if (busy) return;
    busy = true;
    best = ev.bruteForce(load, temp, cargo, doors, preCool);
    if (best) { acts = best.acts.slice(); viewing = null; steps.push({ acts: acts.slice(), res: ev.evaluate(acts, load, temp, cargo, doors, preCool), i: steps.length }); }
    refresh();
    busy = false;
  }
  function runQTable() {
    if (busy) return;
    busy = true;
    qPlan = ev.runQ(0.1, 2000, { timeAware: true });
    qRes = ev.evaluate(qPlan, load, temp, cargo, doors);
    qNoTime = ev.runQ(0.1, 2000, { timeAware: false });
    qNoTimeRes = ev.evaluate(qNoTime, load, temp, cargo, doors);
    if (qRes.feasible) { acts = qPlan.slice(); viewing = null; steps.push({ acts: acts.slice(), res: ev.evaluate(acts, load, temp, cargo, doors, preCool), i: steps.length }); }
    refresh();
    busy = false;
  }
  function resetAll() {
    acts = ['slow', 'slow', 'slow', 'slow', 'slow']; viewing = null; steps = []; best = null; qPlan = null; qRes = null;
    cargo = 'dry'; doors = 0; preCool = false; if ($('evPreCool')) $('evPreCool').classList.remove('on');
    if ($('evDoors')) { $('evDoors').value = '0'; $('evDoorsO').textContent = '0'; }
    [['evCargoDry', 'dry'], ['evCargoFresh', 'fresh'], ['evCargoFrozen', 'frozen'], ['evCargoPharma', 'pharma']].forEach(([id, key]) => { const el = $(id); if (el) el.classList.toggle('on', key === 'dry'); });
    refresh();
  }

  function setCargo(c) {
    cargo = c; viewing = null;
    [['evCargoDry', 'dry'], ['evCargoFresh', 'fresh'], ['evCargoFrozen', 'frozen'], ['evCargoPharma', 'pharma']].forEach(([id, key]) => {
      const el = $(id); if (el) el.classList.toggle('on', key === c);
    });
    refresh();
  }
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bind('evLoad', () => { load = !load; if ($('evLoad')) $('evLoad').classList.toggle('on', load); viewing = null; refresh(); });
  bind('evCargoDry', () => setCargo('dry'));
  bind('evCargoFresh', () => setCargo('fresh'));
  bind('evCargoFrozen', () => setCargo('frozen'));
  bind('evCargoPharma', () => setCargo('pharma'));
  bind('evPreCool', () => { preCool = !preCool; const el = $('evPreCool'); if (el) el.classList.toggle('on', preCool); viewing = null; refresh(); });
  const doorsSl = $('evDoors');
  if (doorsSl) doorsSl.addEventListener('input', (e) => { doors = +e.target.value; if ($('evDoorsO')) $('evDoorsO').textContent = doors; viewing = null; refresh(); });
  bind('evTemp', () => { temp = !temp; if ($('evTemp')) $('evTemp').classList.toggle('on', temp); viewing = null; refresh(); });
  bind('evBrute', runBrute);
  bind('evQ', runQTable);
  bind('evReset', resetAll);

  const list = $('evSteps');
  if (list) list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    const i = +b.dataset.step;
    viewing = viewing === i ? null : i;
    refresh();
  });

  refresh();
  return { ev, drawBoard, refresh, board };
})();

export default EV;
