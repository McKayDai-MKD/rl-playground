// GA 编码 / 解码 / 适应度 演示（排班问题：8 班 × 4 人，2 位 = 1 人，共 16 位）
import { $, COL } from './rl-core.js';

(() => {
  const root = $('gaBits');
  if (!root) return;

  const PREF = [
    [0.9, 0.2, 0.3, 0.1],
    [0.1, 0.8, 0.4, 0.2],
    [0.2, 0.3, 0.9, 0.1],
    [0.1, 0.2, 0.8, 0.3],
    [0.7, 0.1, 0.2, 0.6],
    [0.2, 0.7, 0.1, 0.5],
    [0.3, 0.2, 0.6, 0.7],
    [0.8, 0.1, 0.3, 0.4],
  ];
  const NIGHTS = [[2, 3], [6, 7]];
  const N_SHIFTS = 8, BITS = 2, PER = 4, CAP = 3;
  const STAFF_COLOR = ['p0', 'p1', 'p2', 'p3'];

  // 一条示例排班（每个班次给谁）：0..3
  // 选一条「有好有坏」的：有超班/夜班连排，也有好的地方 —— 这样适应度的扣分能演示出来
  // 初始示例：带一点「违规」（人0上 3 班 + 夜班 2/3 都是人0），这样适应度的扣分能看出来
  let assign = [0, 1, 0, 0, 3, 1, 2, 2];

  // 编码：assign → 16 位
  function encode(a) {
    let v = 0;
    for (let i = 0; i < N_SHIFTS; i++) v |= (a[i] & 3) << (i * BITS);
    return v;
  }
  function decode(v) {
    const out = [];
    for (let i = 0; i < N_SHIFTS; i++) out.push((v >> (i * BITS)) & 3);
    return out;
  }
  function evalAssign(a) {
    const load = new Array(PER).fill(0);
    let sat = 0;
    for (let i = 0; i < N_SHIFTS; i++) { load[a[i]]++; sat += PREF[i][a[i]]; }
    let pen = 0;
    for (let p = 0; p < PER; p++) {
      if (load[p] > CAP) pen += (load[p] - CAP) * 0.9;
      if (load[p] === 0) pen += 0.9;
    }
    for (const [x, y] of NIGHTS) if (a[x] === a[y]) pen += 0.8;
    return { sat, pen, load, fit: Math.max(0, sat - pen) };
  }

  // ---- DOM 骨架 ----
  const shiftsEl = $('gaShifts');
  const groupsEl = $('gaGroups');
  const decodeEl = $('gaDecodeRow');
  const fitEl = $('gaFitRow');
  const noteEl = $('gaGeneNote');
  const fitNote = $('gaFitNote');

  // 班次卡片
  shiftsEl.innerHTML = Array.from({ length: N_SHIFTS }, (_, i) =>
    `<div class="cm-shift" data-s="${i}"><b>班${i + 1}</b><i class="${STAFF_COLOR[0]}">?</i></div>`
  ).join('');
  // 组标
  groupsEl.innerHTML = Array.from({ length: N_SHIFTS }, (_, i) => `<span data-g="${i}">${i + 1}·2位</span>`).join('');
  // 解码格子
  decodeEl.innerHTML = Array.from({ length: N_SHIFTS }, (_, i) => `<div class="cm-decode" data-d="${i}">?</div>`).join('');
  // 位
  let bitsHtml = '';
  for (let i = 0; i < N_SHIFTS; i++) {
    bitsHtml += `<span class="cm-bit" data-bile="${i * 2}">0</span><span class="cm-bit" data-bile="${i * 2 + 1}">0</span>`;
    if (i < N_SHIFTS - 1) bitsHtml += `<span style="width:6px"></span>`;
  }
  root.innerHTML = bitsHtml;
  const bitEls = [...root.querySelectorAll('.cm-bit')];

  function bitOf(v, idx) { return (v >> idx) & 1; }

  function paintStatic() {
    const v = encode(assign);
    const dec = decode(v);
    bitEls.forEach((el, i) => {
      el.textContent = String(bitOf(v, i));
      el.classList.toggle('one', bitOf(v, i) === 1);
      el.classList.add('on');
    });
    groupsEl.querySelectorAll('span').forEach((el) => el.classList.add('on'));
    shiftsEl.querySelectorAll('.cm-shift').forEach((el) => {
      const i = +el.dataset.s;
      el.querySelector('i').textContent = `人${dec[i]}`;
      el.querySelector('i').className = STAFF_COLOR[dec[i]];
      el.classList.add('on');
    });
    decodeEl.querySelectorAll('.cm-decode').forEach((el) => {
      const i = +el.dataset.d;
      el.textContent = `班${i + 1} → 人${dec[i]}`;
      el.classList.add('on', 'ok');
      el.classList.remove('lit');
    });
    // 动画里可能把「on」之外的状态改了 —— 统一回静态态
    shiftsEl.querySelectorAll('.cm-shift').forEach((el) => el.classList.remove('lit'));
    groupsEl.querySelectorAll('span').forEach((el) => el.classList.remove('lit'));
    const r = evalAssign(dec);
    fitNote.textContent = `这个排法的适应度`;
    let html = `<span class="cm-fi on">满意度 ${r.sat.toFixed(2)}</span>`;
    html += `<span class="cm-fi on ${r.pen > 0 ? 'bad' : 'ok'}">违规扣分 −${r.pen.toFixed(2)}</span>`;
    html += `<span class="cm-fi on ok">适应度 = <b>${r.fit.toFixed(2)}</b></span>`;
    html += `<span class="cm-fi on">每人班数：${r.load.map((x) => x).join(' / ')}</span>`;
    fitEl.innerHTML = html;
    if (noteEl) noteEl.textContent = ` = 0x${v.toString(16).toUpperCase().padStart(4, '0')}`;
  }

  // ---- 动画：逐组点亮（每 2 位 → 一个人）----
  let playing = false;
  async function play() {
    if (playing) return;
    playing = true;
    const v = encode(assign);
    const dec = decode(v);
    // 重置
    bitEls.forEach((el) => el.classList.remove('lit'));
    shiftsEl.querySelectorAll('.cm-shift').forEach((el) => { el.classList.remove('lit'); });
    decodeEl.querySelectorAll('.cm-decode').forEach((el) => { el.classList.remove('lit'); el.classList.remove('ok'); });
    groupsEl.querySelectorAll('span').forEach((el) => el.classList.remove('lit'));
    fitEl.innerHTML = '';
    const hint = $('gaDecodeHint');
    if (hint) hint.textContent = '每一拍：2 位二进制 → 读成一个人 → 排到那个班';

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < N_SHIFTS; i++) {
      // 1) 两位亮起
      for (let k = 0; k < BITS; k++) {
        bitEls[i * 2 + k].classList.add('lit');
        groupsEl.querySelector(`span[data-g="${i}"]`).classList.add('lit');
      }
      await sleep(180);
      // 2) 读出来
      const d = decodeEl.querySelector(`.cm-decode[data-d="${i}"]`);
      d.classList.add('lit');
      await sleep(160);
      // 3) 排到班次
      const sh = shiftsEl.querySelector(`.cm-shift[data-s="${i}"]`);
      sh.classList.add('lit');
      const si = sh.querySelector('i');
      si.textContent = `人${dec[i]}`;
      si.className = STAFF_COLOR[dec[i]];
      // 4) 收尾：两位暗下去，但保留「已读」：这条解码一直亮着，直到整轮结束
      await sleep(120);
      bitEls[i * 2].classList.remove('lit'); bitEls[i * 2 + 1].classList.remove('lit');
      groupsEl.querySelector(`span[data-g="${i}"]`).classList.remove('lit');
    }
    // 5) 适应度
    const r = evalAssign(dec);
    fitNote.textContent = `在问题域里打分`;
    const items = [
      { t: `满意度 ${r.sat.toFixed(2)}`, cls: '' },
      { t: `违规扣分 −${r.pen.toFixed(2)}`, cls: r.pen > 0 ? 'bad' : 'ok' },
      { t: `适应度 = <b>${r.fit.toFixed(2)}</b>`, cls: 'ok' },
      { t: `每人班数：${r.load.join(' / ')}`, cls: '' },
    ];
    for (const it of items) {
      fitEl.insertAdjacentHTML('beforeend', `<span class="cm-fi ${it.cls}">${it.t}</span>`);
      await sleep(220);
      fitEl.lastElementChild.classList.add('on');
      await sleep(120);
    }
    if (hint) hint.textContent = `适应度只在「问题域」里算：先解码回排班表，再按偏好表打分。`;
    playing = false;
    paintStatic();
  }

  // 换一条 01 串
  const newBtn = $('gaDecodeNew');
  if (newBtn) newBtn.addEventListener('click', () => {
    if (playing) return;
    do {
      assign = Array.from({ length: N_SHIFTS }, () => Math.floor(Math.random() * PER));
    } while (assign.every((x) => x === assign[0]));
    paintStatic();
    if ($('gaDecodeHint')) $('gaDecodeHint').textContent = '换了一条串：点「看一遍」再走一次 编码 → 解码 → 适应度';
  });
  const playBtn = $('gaDecodePlay');
  if (playBtn) playBtn.addEventListener('click', play);

  paintStatic();
  // 首次也播一次（但很快：等用户点也行 —— 这里先静态）
})();
