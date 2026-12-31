// Shared micro-animation toolkit for RL experiments 02–06.
// Zero dependency. Each experiment keeps its own state machine, these helpers
// just give every transition the same feel (ease, stagger, ripple, tween).
export const easeOut = (t) => 1 - Math.pow(1 - t, 3);
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Run a rAF tween for `ms`, calling draw(t) every frame (t in 0..1). Returns a Promise. */
export function raf(ms, draw) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => {
      const t = Math.min(1, (performance.now() - t0) / ms);
      draw(t);
      if (t < 1) requestAnimationFrame(tick); else resolve();
    };
    requestAnimationFrame(tick);
  });
}

/** Promise-based timeout that is cheap and can be cancelled by caller-side flags. */
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Round-rect helper (older canvases lack roundRect in some browsers). */
export function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/** Expanding ring around (cx, cy) — used for "this is the cell that got picked". */
export function ripple(ctx, cx, cy, r0, r1, color, t, alpha) {
  if (t < 0 || t > 1) return;
  const r = lerp(r0, r1, easeOut(t));
  ctx.save();
  ctx.globalAlpha = (alpha == null ? 1 : alpha) * (1 - t) * 0.9;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

/** A token flying from A to B along a tween (drawn as a glowing dot). */
export function flyDot(ctx, x0, y0, x1, y1, t, color, r) {
  if (t < 0 || t > 1) return;
  const e = easeInOut(t);
  const x = lerp(x0, x1, e), y = lerp(y0, y1, e);
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, (r || 4) * 2.2, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath(); ctx.arc(x, y, r || 4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/** Sweep an arc from start to start+span (progress 0..1) — for "value bar filling". */
export function sweepArc(ctx, cx, cy, radius, a0, a1, color, lw, t) {
  const e = easeOut(t);
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = lw || 3; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, a0, a0 + (a1 - a0) * e);
  ctx.stroke();
  ctx.restore();
}

/** Floating "+0.35" text that rises and fades. */
export function floatText(ctx, x, y, text, color, t, opts) {
  if (t < 0 || t > 1) return;
  const o = opts || {};
  const e = easeOut(t);
  const rise = (o.rise == null ? 26 : o.rise) * e;
  ctx.save();
  ctx.globalAlpha = Math.min(1, t * 3) * (1 - Math.max(0, t - 0.6) / 0.4);
  ctx.fillStyle = color;
  ctx.font = (o.font || '700 13px ui-monospace,Menlo,monospace');
  ctx.textAlign = o.align || 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, y - rise);
  ctx.restore();
}

/** Stagger helper: returns per-item delay in ms by index. */
export const stagger = (i, step, start) => (start == null ? 0 : start) + i * (step == null ? 30 : step);

/** Eased count for numbers inside a canvas redraw. */
export function tweenVal(from, to, t) {
  return lerp(from, to, easeOut(clamp(t, 0, 1)));
}
