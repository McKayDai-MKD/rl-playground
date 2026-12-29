import { rng, makeGa, gaNextGen } from './sims.js';
import { $, COL, FONT, FX } from './rl-core.js';

/* ================================================================= 07 GA ==
   遗传算法：一群 01 串，每代「选好的 → 配对 → 偶尔变异」。
   与 RL 对照：RL 走一步改一个数；GA 一次改一整群。
   ========================================================================= */

const GA = (() => {
  const board = $('gaBoard');
  const ctx = board.getContext('2d');
  const ga = makeGa();
  let pop = ga.randomPopulation();
  let gen = 0;
  let snapshots = [];     // 每代的种群快照 [{pop, best, mean}]，下标 = 代数
  let viewNo = null;      // 回看第几代（null = 看最新）
  let what = '';
  let busy = false;       // 正在放四拍时挡住重复点击

  function sizeCanvas(c) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth || c.width, h = c.clientHeight || c.height;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    return [w, h];
  }

  function stats(p) {
    const fit = p.map((v) => ga.fitness(v));
    return { best: Math.max.apply(null, fit), mean: fit.reduce((a, b) => a + b, 0) / fit.length, fit };
  }

  function drawBoard(p, opts) {
    const { hi = null, crossover = null, mutate = null, fitPulse = false } = opts || {};
    const [w, h] = sizeCanvas(board);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COL.surface; ctx.fillRect(0, 0, w, h);
    const n = p.length;
    const pad = 12;
    const rowH = (h - pad * 2) / n;
    const geneW = Math.min(14, (w - 100) / ga.G);
    ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('亮块=1 暗块=0 · 左数字=适应度（满 ' + ga.G + '）', pad, 10);

    for (let i = 0; i < n; i++) {
      const y = pad + 14 + i * rowH;
      if (i < 2) { // 精英/最优两条淡淡标出来
        ctx.fillStyle = 'rgba(53,208,127,.06)'; ctx.fillRect(0, y, w, rowH);
      }
      if (hi != null && hi.includes(i)) {
        ctx.fillStyle = 'rgba(255,90,60,.10)'; ctx.fillRect(0, y, w, rowH);
      }
      const bits = ga.bitsOf(p[i]);
      const f = ga.fitness(p[i]);
      const ratio = f / ga.G;
      for (let g = 0; g < ga.G; g++) {
        const x = pad + 70 + g * geneW;
        ctx.fillStyle = bits[g] ? 'rgba(255,131,104,.9)' : 'rgba(100,109,125,.35)';
        ctx.fillRect(x, y + rowH * 0.22, geneW - 2, rowH * 0.56);
      }
      if (fitPulse) {
        // 公式亮到「适应度」时：左边整列泛红，让眼睛看到"适应度"就在这
        ctx.fillStyle = 'rgba(255,90,60,.10)';
        ctx.fillRect(0, y, 66, rowH);
      }
      ctx.fillStyle = ratio >= 1 ? COL.ok : COL.acc2;
      ctx.fillRect(4, y + rowH * 0.3, 56 * ratio, rowH * 0.4);
      ctx.fillStyle = COL.text3; ctx.font = '10px ui-monospace,Menlo,monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(f), 62, y + rowH / 2);
    }
    // 交叉点 / 变异位：画竖线标出来
    if (crossover != null) {
      const x = pad + 70 + crossover * geneW;
      ctx.strokeStyle = COL.warn; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(x, pad + 14); ctx.lineTo(x, h - pad); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COL.warn; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
      ctx.fillText('交叉点', Math.min(x + 4, w - 44), pad + 24);
    }
    if (mutate != null) {
      // 变异位：整列淡黄，但把数字区空出来（不压住适应度数字）
      ctx.fillStyle = 'rgba(255,176,46,.14)';
      const x = pad + 70 + mutate * geneW;
      ctx.fillRect(x, pad + 14, geneW - 2, h - pad * 2 - 14);
    }
  }

  function refresh() {
    const st = stats(pop);
    $('gaGen').textContent = String(gen);
    $('gaBest').textContent = st.best + ' / ' + ga.G;
    $('gaMean').textContent = st.mean.toFixed(1);
    $('gaWhat').innerHTML = what;
  }

  function renderGens() {
    const box = $('gaGens');
    if (!box) return;
    box.innerHTML = snapshots.map((s2, i) => {
      const on = viewNo === i ? ' on' : '';
      return `<button type="button" class="st${on}" data-gen="${i}" title="第 ${i} 代，点一下回看">${i}</button>`;
    }).join('');
    box.querySelectorAll('button[data-gen]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = +el.dataset.gen;
        viewNo = i; pop = snapshots[i].pop.slice(); gen = i;
        what = `<span class="big">第 ${i} 代（回看）</span>最好适应度 <b>${snapshots[i].best}</b> / ${ga.G}，平均 <b>${snapshots[i].mean.toFixed(1)}</b>。` +
          `<br><span class="mini">点「下一代」回到最新一代继续演化。</span>`;
        drawBoard(pop, null); renderGens(); refresh();
      });
    });
  }

  // 点「下一代」：真跑一代（选好的→配对交叉→变异），并四拍慢放把这一步说清楚
  async function nextGen() {
    if (busy) return;
    busy = true;
    // 回看某代后，想继续演化就先回到最新那一代
    if (viewNo != null) {
      const last = snapshots[snapshots.length - 1];
      pop = last.pop.slice(); gen = snapshots.length - 1; viewNo = null;
    }
    const before = pop.slice();
    const st0 = stats(before);
    const rank = before.map((v, i) => ({ i, f: ga.fitness(v) })).sort((a, b) => b.f - a.f);
    const hiIdx = rank.slice(0, Math.min(4, rank.length)).map((r) => r.i);

    // 第①拍：选择 —— 标出高分个体
    what = `<span class="big">第 ${gen + 1} 代</span><b>① 选择</b>：适应度高的更容易当父母（这一代最高 <b>${st0.best}</b> / ${ga.G}）`;
    drawBoard(before, { hi: hiIdx }); refresh();
    await sleep(900);

    // ② 交叉：画一条交叉线（随机切点），文本说明两父代各拿一半
    const cut = 1 + Math.floor(ga.rnd() * (ga.G - 1));
    what = `<b>② 交叉</b>：两个父母在「第 ${cut} 位」切开，各拿一段拼成孩子`;
    drawBoard(before, { hi: hiIdx, crossover: cut }); refresh();
    await sleep(900);

    // ③ 变异：标出会翻的那一位
    const flip = Math.floor(ga.rnd() * ga.G);
    what = `<b>③ 变异</b>：孩子的基因里偶尔有一位翻转（这次第 ${flip + 1} 位）`;
    drawBoard(before, { hi: hiIdx, crossover: cut, mutate: flip }); refresh();
    await sleep(900);

    // ④ 生成下一代
    const r2 = gaNextGen(before, ga, ga.rnd);
    pop = r2.next; gen++;
    snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean });
    what = `<b>④ 下一代</b>：新种群替换旧的。<br>` +
      `<span class="mini">最好适应度 ${st0.best} → <b>${r2.stats.best}</b>，平均 ${st0.mean.toFixed(1)} → <b>${r2.stats.mean.toFixed(1)}</b></span>`;
    drawBoard(pop, null);
    renderGens(); refresh();
    busy = false;
  }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // 公式令牌联动：令牌亮到哪一项，画布上对应位置闪一下
  let pulse = null;   // {kind:'fit'|'cross'|'mut', at}
  document.addEventListener('rl-fx-token', (e) => {
    const role = String(e.detail || '');
    if (!role.startsWith('ga-')) return;
    pulse = { kind: role.slice(3), at: performance.now() };
    const tick = () => {
      if (!pulse) return;
      const t = (performance.now() - pulse.at) / 900;
      drawBoard(pop, pulseOpts(pulse));
      if (t < 1) requestAnimationFrame(tick);
      else { pulse = null; drawBoard(pop, null); }
    };
    requestAnimationFrame(tick);
  });

  // 把脉冲转成 drawBoard 的高亮参数
  function pulseOpts(pl) {
    if (pl.kind === 'fit') {
      return { fitPulse: true };
    }
    if (pl.kind === 'cross') {
      // 交叉点：画一条竖线
      return { crossover: Math.floor(ga.G / 2) };
    }
    if (pl.kind === 'mut') {
      return { mutate: Math.floor(ga.G / 2) };
    }
    return null;
  }

  function reset() {
    pop = ga.randomPopulation();
    gen = 0; snapshots = [{ pop: pop.slice(), best: stats(pop).best, mean: stats(pop).mean }];
    viewNo = null; busy = false;
    what = '<span class="big">初始种群</span>12 条随机的 01 串，谁都不懂。点「下一代」看选择 → 交叉 → 变异 → 下一代 四拍，一趟一代。';
    drawBoard(pop, null);
    renderGens();
    refresh();
  }

  $('gaNext').addEventListener('click', nextGen);
  $('gaReset').addEventListener('click', reset);

  // 三个旋钮：种群大小 / 变异率 / 交叉率
  $('gaPop').addEventListener('input', (e) => {
    $('gaPopO').textContent = e.target.value;
    ga.cfg.pop = +e.target.value;
    reset();
  });
  $('gaMut').addEventListener('input', (e) => {
    $('gaMutO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.mutRate = +e.target.value;
  });
  $('gaCr').addEventListener('input', (e) => {
    $('gaCrO').textContent = (+e.target.value).toFixed(2);
    ga.cfg.crossRate = +e.target.value;
  });

  // 模式切换：① 一代一代看（默认手动） ② 连跑多代（一口气演化）
  let autoTimer = null;
  function setGaMode(mode) {
    $('gaTabStep').classList.toggle('on', mode === 'step');
    $('gaTabAuto').classList.toggle('on', mode === 'auto');
    $('gaTabStep').setAttribute('aria-selected', mode === 'step');
    $('gaTabAuto').setAttribute('aria-selected', mode === 'auto');
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (mode === 'auto') {
      autoTimer = setInterval(() => {
        if (!busy && snapshots.length < 40) {
          const r2 = gaNextGen(pop, ga, ga.rnd);
          pop = r2.next; gen++;
          snapshots.push({ pop: pop.slice(), best: r2.stats.best, mean: r2.stats.mean });
          what = `<span class="big">第 ${gen} 代（连跑中）</span>最好适应度 <b>${r2.stats.best}</b> / ${ga.G}，平均 <b>${r2.stats.mean.toFixed(1)}</b>`;
          drawBoard(pop, null); renderGens(); refresh();
        }
      }, 260);
    }
  }
  $('gaTabStep').addEventListener('click', () => setGaMode('step'));
  $('gaTabAuto').addEventListener('click', () => setGaMode('auto'));

  // 点「下一代」时如果在连跑模式，先切回单步
  $('gaNext').addEventListener('click', () => { if (autoTimer) setGaMode('step'); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' && !e.target.closest('input,textarea')) nextGen();
  });
  window.addEventListener('resize', () => drawBoard(pop, null));

  reset();
  return {};
})();

