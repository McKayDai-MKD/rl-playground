// RL Playground - shared core: $ / COL / FONT / FX (formula player) / mode switch / reveal
export const $ = (id) => document.getElementById(id);
export const COL = {
  bg: '#0a0b0e', surface: '#0d1014', line: '#262d3a', line2: '#3a4353',
  text: '#eef1f6', text2: '#9aa4b4', text3: '#646d7d',
  acc: '#ff5a3c', acc2: '#ff8368', ok: '#35d07f', warn: '#ffb02e',
  blue: '#5aa2ff', trap: '#ff5a3c',
};
export const FONT = "12px ui-monospace,'SF Mono','JetBrains Mono',Menlo,Consolas,'PingFang SC','Microsoft YaHei',monospace";

/* ================================================================ fx ==
   The formula is not a block of text — it is performed. Each token lights
   up in order (so the eye follows: 旧值 → 目标 → 新值), then the result
   cards fly in one by one. Same animation every time the panel is opened,
   so the reader learns the rhythm. "播放" replays it.
   ========================================================================= */
export const FX = (() => {
  const panels = Array.from(document.querySelectorAll('.fx-panel'));
  const timers = new WeakMap();

  // which piece of the grid does each formula token point to?
  // (only the Q-learning panel has roles; the others just light up)
  // 网格实验的 role（grpo-* 归 GR 模块处理）：一律派发，由各模块自己决定要不要响应
  const ROLE_PULSE = { old: 'old', old2: 'old', reward: 'reward', next: 'next', new: 'new', discount: 'discount', alpha: 'alpha' };

  function play(panel, onToken) {
    const toks = Array.from(panel.querySelectorAll('.fx-tok, .fx-op'));
    const cards = Array.from(panel.querySelectorAll('.fx-card'));
    // reset
    if (timers.get(panel)) { timers.get(panel).forEach(clearTimeout); }
    toks.forEach((el) => el.classList.remove('on'));
    cards.forEach((el) => el.classList.remove('on'));
    const ts = [];
    let delay = 140;
    // reveal tokens one-by-one; an operator lights up with the token before it
    // (a lone "←" hanging in space reads like a glitch)
    toks.forEach((el, i) => {
      ts.push(setTimeout(() => {
        el.classList.add('on');
        const prev = el.previousElementSibling;
        if (prev && prev.classList.contains('fx-op')) prev.classList.add('on');
        // tell the page which piece of the formula just lit — the grid uses
        // this to flash the matching cell (same beat as the formula)
        if (onToken) onToken(el, i, toks.length);
        else if (el.classList.contains('fx-tok')) {
          const role = el.getAttribute('data-role');
          if (role) document.dispatchEvent(new CustomEvent('rl-fx-token', { detail: role }));
        }
      }, delay + i * 70));
    });
    const tail = delay + toks.length * 70 + 90;
    cards.forEach((el, i) => {
      ts.push(setTimeout(() => el.classList.add('on'), tail + i * 180));
    });
    timers.set(panel, ts);
  }

  panels.forEach((panel) => {
    const btn = panel.querySelector('[data-play]');
    if (btn) btn.addEventListener('click', (e) => { e.preventDefault(); play(panel); });
    // opening the <details> plays it (the user asked to see the formula)
    const det = panel.closest('details');
    if (det) det.addEventListener('toggle', () => { if (det.open) play(panel); });
  });

  // if the page loads with panels already open (remembered math preference),
  // play them once after layout so they are not frozen at opacity 0
  requestAnimationFrame(() => {
    panels.forEach((panel) => { const d = panel.closest('details'); if (d && d.open) play(panel); });
  });

  return { play };
})();


/* ================================================================ mode ==
   "everyday words" is the default: no math symbols on screen. The button
   turns the math layer on (classes ending in `math`), and remembers the
   reader's choice — math people shouldn't have to re-enable it every visit,
   and math-averse people should never meet it by accident.
   ========================================================================= */
(() => {
  const btn = $('modeBtn');
  if (!btn) return;
  const KEY = 'rl-math-on';
  let on = false;
  try { on = localStorage.getItem(KEY) === '1'; } catch (e) {}
  function apply() {
    document.body.classList.toggle('show-math', on);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.textContent = on ? '数学符号：开' : '数学符号：关';
    // turning it on means "show me the formulas" — don't make the reader
    // click a second time on every collapsed details
    document.querySelectorAll('details.math').forEach((d) => { if (on) d.open = true; });
  }
  btn.addEventListener('click', () => {
    on = !on;
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {}
    apply();
  });
  apply();
})();


/* reveal on scroll */
(() => {
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }, { threshold: 0.08 }) : null;
  document.querySelectorAll('.sec').forEach((el) => {
    if (io) { el.classList.add('reveal'); io.observe(el); } else el.classList.add('in');
  });
})();

