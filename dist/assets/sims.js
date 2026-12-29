// RL Playground — simulation engines.
// No dependencies, no network. Every function returns plain objects so the
// engines can be unit-tested in node and drawn on <canvas> in the browser.

/* ---------------------------------------------------------------- utils -- */

export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function argmax(arr) {
  let best = 0;
  for (let i = 1; i < arr.length; i++) if (arr[i] > arr[best]) best = i;
  return best;
}

/* ------------------------------------------------------------- GridWorld --
   State = (row, col) flattened to r*cols+c. Actions: 0 up, 1 right, 2 down, 3 left.
   Rewards are the raw reward for entering a cell (step cost included).
--------------------------------------------------------------------------- */

export const GRID_DEFAULT = {
  rows: 5, cols: 5, seed: 3,
  start: [4, 0], goal: [0, 4],
  traps: [[1, 1], [2, 3]],
  walls: [[1, 2]],
  stepReward: -0.04, goalReward: 1, trapReward: -1,
  discount: 0.95, alpha: 0.2, epsilon: 0.2,
};

export function makeGrid(overrides) {
  const cfg = Object.assign({}, GRID_DEFAULT, overrides || {});
  const { rows, cols } = cfg;
  const n = rows * cols;
  const isTrap = (r, c) => cfg.traps.some(([tr, tc]) => tr === r && tc === c);
  const isWall = (r, c) => cfg.walls.some(([wr, wc]) => wr === r && wc === c);
  const isGoal = (r, c) => r === cfg.goal[0] && c === cfg.goal[1];

  const MOVE = [[-1, 0], [0, 1], [1, 0], [0, -1]];
  function step(s, a) {
    const r = Math.floor(s / cols), c = s % cols;
    let nr = r + MOVE[a][0], nc = c + MOVE[a][1];
    let reward = cfg.stepReward;
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols || isWall(nr, nc)) { nr = r; nc = c; }
    else if (isGoal(nr, nc)) reward = cfg.goalReward;
    else if (isTrap(nr, nc)) reward = cfg.trapReward;
    return { s2: nr * cols + nc, reward };
  }

  return {
    cfg, rows, cols, n, start: cfg.start[0] * cols + cfg.start[1],
    isTrap, isWall, isGoal, step,
    cell(s) { return [Math.floor(s / cols), s % cols]; },
    reset() { return this.start; },
  };
}

/* ----------------------------------------------------------- Q-learning -- */

export function makeQ(grid) {
  return new Float64Array(grid.n * 4); // 0-initialised is standard
}

function argmaxOf(q, s) {
  const b = s * 4;
  let best = 0;
  for (let k = 1; k < 4; k++) if (q[b + k] > q[b + best]) best = k;
  return best;
}

export function qLearnStep(q, grid, state, alpha, epsilon, r, discount) {
  const a = epsilon > 0 && r() < epsilon ? Math.floor(r() * 4) : argmaxOf(q, state);
  const { s2, reward } = grid.step(state, a);
  const oldQ = q[state * 4 + a];
  const maxNext = q[s2 * 4 + argmaxOf(q, s2)];
  const target = reward + discount * maxNext;
  const i = state * 4 + a;
  q[i] += alpha * (target - q[i]);
  return { s2, reward, a, oldQ, target, newQ: q[i], nextMax: maxNext };
}

/* --------------------------------------------------------------- Bandit --
   Multi-armed bandit. k arms, true means drawn once per run. The only thing
   you get back is a reward from the arm you chose.
--------------------------------------------------------------------------- */

export function makeMab(k, seed) {
  const r = rng(seed || 11);
  const means = Array.from({ length: k }, () => 0.15 + r() * 0.75);
  return {
    k, means,
    reset() {},
    pull(a) { return means[a] + (r() - 0.5) * 0.6; },
    best() { return means.indexOf(Math.max.apply(null, means)); },
  };
}

/* --------------- bandit algorithms (state is per-arm statistics) ----------- */

export function makeEpsGreedy(k, epsilon) {
  return { k, epsilon, n: new Int32Array(k), sum: new Float64Array(k) };
}
export function epsGreedyPick(st, r) {
  // untried arms first (optimistic initialisation)
  for (let a = 0; a < st.k; a++) if (st.n[a] === 0) return a;
  if (r() < st.epsilon) return Math.floor(r() * st.k);
  let best = 0, bv = -Infinity;
  for (let a = 0; a < st.k; a++) {
    const v = st.sum[a] / st.n[a];
    if (v > bv) { bv = v; best = a; }
  }
  return best;
}
export function updateMean(st, a, reward) { st.n[a]++; st.sum[a] += reward; }

/* ------------------------------------------------------------- Policy -- */

export function greedyTrajectory(grid, q, start) {
  const path = [start];
  let s = start;
  for (let t = 0; t < 200; t++) {
    if (grid.isGoal.apply(null, grid.cell(s)) || grid.isTrap.apply(null, grid.cell(s))) break;
    s = grid.step(s, argmaxOf(q, s)).s2;
    path.push(s);
  }
  return path;
}

/* ====================================================== 03 pricing ======
   Dynamic pricing: one product. We pick a price in {1..maxPrice}; demand
   falls as price rises, with noise. Reward = profit · demand is sold, stock
   decays, and every unit left in stock costs money at the end.
   State = (price, stock bucket) so the policy can learn "when stock is
   low, price up; when stock is full, discount".
--------------------------------------------------------------------------- */

export const PRICE_DEFAULT = {
  maxPrice: 10,
  baseDemand: 24,       // units demanded at price 0 (before noise)
  unitCost: 1.0,        // holding cost per unit per day — high on purpose: ice cream melts
  restockFee: 1,        // fixed cost of ordering a batch
  batch: 50,            // units per restock order
  stockMax: 60,         // capacity
  stock0: 60,           // starting stock
  days: 30,             // horizon per episode
  noise: 0.3,
  discount: 0.95, alpha: 0.3, epsilon: 0.2,
  epsMin: 0.05, epsDecay: 0.995,
};

export function makePricing(overrides) {
  const cfg = Object.assign({}, PRICE_DEFAULT, overrides || {});
  const { maxPrice, baseDemand, unitCost, restockFee, batch, stockMax, days } = cfg;
  const nPrices = maxPrice + 1;
  const nStock = stockMax + 1;
  // state = (price chosen yesterday, stock bucket, restocked yesterday 0/1)
  // The policy is free to choose price AND whether to reorder; the reorder
  // decision is invisible in the state except through the stock level, so the
  // second action is a separate column the agent learns for each state.
  const STOCKS = [0, 12, 24, 36, 48, 60];
  const sBucket = (v) => Math.min(STOCKS.length - 1, Math.round(v / (stockMax / (STOCKS.length - 1))));
  const nStates = nPrices * STOCKS.length * 2; // price × stock × ordered-flag
  const nActions = nPrices * 2;                // (price, reorder bit)
  const idx = (price, sb, ord) => (price * STOCKS.length + sb) * 2 + ord;
  const aIdx = (price, ord) => price * 2 + ord;

  let stock = cfg.stock0, day = 0, ord = 0;
  const r = rng(7);

  function demand(price) {
    const mean = baseDemand * (1 - price / nPrices) + (r() - 0.5) * cfg.noise * 2;
    return Math.max(0, Math.min(stock, Math.round(mean)));
  }

  function reset() { stock = cfg.stock0; day = 0; ord = 0; return idx(0, sBucket(stock), 0); }

  function step(state, action) {
    const p = Math.floor(action / 2);
    const reorder = action % 2 === 1;
    const sold = demand(p);
    const revenue = sold * p;
    const holding = stock * unitCost;
    stock = Math.max(0, stock - sold);
    let fee = 0;
    if (reorder) {
      const room = Math.max(0, stockMax - stock);
      const add = Math.min(batch, room);
      stock += add;
      fee = restockFee;
    }
    day++;
    const done = day >= days;
    const reward = revenue - holding - fee - (done ? stock * unitCost * 0.5 : 0);
    ord = reorder ? 1 : 0;
    return { s2: idx(p, sBucket(stock), ord), reward, revenue, sold, profit: revenue - holding - fee, done, stock, reorder };
  }

  // deterministic replay of a policy's action sequence from the starting stock
  function replay(actions) {
    let st = cfg.stock0, path = [], ret = 0;
    for (let i = 0; i < actions.length; i++) {
      const p = Math.floor(actions[i] / 2), reorder = actions[i] % 2 === 1;
      const mean = Math.max(0, Math.round(baseDemand * (1 - p / nPrices)));
      const sold = Math.min(st, mean);
      const revenue = sold * p, holding = st * unitCost;
      st = Math.max(0, st - sold);
      let fee = 0;
      if (reorder) { const add = Math.min(batch, Math.max(0, stockMax - st)); st += add; fee = restockFee; }
      const done = i === actions.length - 1;
      const reward = revenue - holding - fee - (done ? st * unitCost * 0.5 : 0);
      ret += reward;
      path.push({ price: p, profit: reward, sold, stock: st, reorder });
    }
    return { path, ret };
  }

  return { cfg, maxPrice, nPrices, nStock, nStates, nActions, idx, aIdx, reset, step, replay,
    get stock() { return stock; }, get day() { return day; }, get stockMax() { return stockMax; } };
}

/* ====================================================== 04 cooling ======
   A thermostat: room temperature 0..40, setpoint 22. Actions: cool, hold,
   heat. The plant has inertia toward the outside temperature (28°), so a
   controller that "bangs" overshoots and pays a penalty for |temp - target|
   every step. Q-learning over (temp bucket, outside bucket) finds a gentle
   nudge policy.
--------------------------------------------------------------------------- */

export const COOL_DEFAULT = {
  target: 22, startTemp: 28, outside: 34,
  coolPower: 0.8, heatPower: 0.8, inertia: 0.25,
  maxSteps: 60, stepCost: 0.05, settle: 0.5,
  discount: 0.95, alpha: 0.2, epsilon: 0.15,
};

export function makeCooling(overrides) {
  const cfg = Object.assign({}, COOL_DEFAULT, overrides || {});
  const tempMin = 0, tempMax = 40;
  const BUCKETS = 9; // 0..8 → ~4.4° per bucket
  const nStates = BUCKETS * BUCKETS; // (temp bucket, outside bucket)
  const nActions = 3;                 // 0 cool, 1 hold, 2 heat
  const lvl = (t) => Math.max(0, Math.min(BUCKETS - 1, Math.floor((t - tempMin) / ((tempMax - tempMin) / BUCKETS))));
  const idx = (tb, ob) => tb * BUCKETS + ob;

  let temp = cfg.startTemp, steps = 0;
  let outside = cfg.outside;

  function step(state, action) {
    let d = (outside - temp) * cfg.inertia * 0.1;
    if (action === 0) d -= cfg.coolPower;
    else if (action === 2) d += cfg.heatPower;
    temp = Math.max(tempMin, Math.min(tempMax, temp + d));
    steps++;
    const dev = Math.abs(temp - cfg.target);
    const reward = -dev - cfg.stepCost;
    const done = steps >= cfg.maxSteps || dev < cfg.settle;
    return { s2: idx(lvl(temp), lvl(outside)), reward, done, temp };
  }

  function reset() { temp = cfg.startTemp; steps = 0; outside = cfg.outside; return idx(lvl(temp), lvl(outside)); }
  return { cfg, BUCKETS, nStates, nActions, idx, lvl, reset, step,
    get temp() { return temp; }, get steps() { return steps; }, get outside() { return outside; } };
}

/* ====================================================== 05 ESP32 fan ======
   A room fan cannot change the room temperature — it only changes how hot
   you *feel*, and it costs electricity. Reward = comfort − electricity.

   The naive controller is a threshold (ON above 27°, OFF below 23°): it only
   knows "on/off", so it lives in the wrong band. The agent sees two numbers
   an ESP32 actually has (room temperature, feels-like temperature) and learns
   a graded rule — low at 25°, mid at 26°, high at 27°, rest at 23°.

   One episode = the room heats up from 22° toward 30°. State = (room bucket,
   feels-like bucket), action = 0..3.

   "sim2real" (realism) adds the three things the web simulation normally
   leaves out — sensor noise, actuator delay, external disturbance — so the
   learner can see WHY a policy trained in a perfect sim stops being safe
   on the board, and why you add those knobs to the sim before you burn.
--------------------------------------------------------------------------- */

export const FAN_DEFAULT = {
  startTemp: 22,          // room starts comfortable
  outside: 30,            // the room heats toward this
  heatRate: 1.1,          // °C per step while the fan is off
  relief: [0, 2.5, 3.5, 4.5],       // °C of feels-like relief per fan level
  comfort: 24, comfortBand: 1,     // feels-like target band: 23–25 (tight on purpose)
  powerCost: [0, 0.1, 0.1, 0.1],   // cost per step for each level
  maxSteps: 30, settle: 0.5,
  discount: 0.95, alpha: 0.25, epsilon: 0.05,
  ema: 0.5,                        // sensor smoothing: new = ema*new + (1-ema)*old
  // realism (sim2real). 0 = the clean textbook simulation.
  realism: 0,                      // 0..1 — the UI slider
  sensorNoise: 0.0,                // ± °C per reading (DHT22 is ±2)
  actionDelay: 0,                  // steps the fan command waits before taking effect
  disturbance: 0.0,                // occasional +°C jolt (sun through the window)
  disturbanceRate: 0.08,           // chance per step
};

export function makeFan(overrides) {
  const cfg = Object.assign({}, FAN_DEFAULT, overrides || {});
  const BUCKETS = 9;                       // 0..8 → 4.4° per bucket
  const nStates = BUCKETS * BUCKETS;       // (room bucket, feels-like bucket)
  const nActions = 4;
  const lvl = (t) => Math.max(0, Math.min(BUCKETS - 1, Math.floor(t / (40 / BUCKETS))));
  const feels = (temp, action) => temp - cfg.relief[action];

  // realism components, derived from the 0..1 slider
  const r = Math.max(0, Math.min(1, cfg.realism));
  const p = {
    noise: cfg.sensorNoise != null ? cfg.sensorNoise : r * 2.0,
    delay: cfg.actionDelay != null ? cfg.actionDelay : Math.round(r * 3),
    disturb: cfg.disturbance != null ? cfg.disturbance : r * 2.2,
  };
  const rnd = rng(17);

  // the RAW (possibly noisy) number the ESP32 reads; the agent only sees this
  let temp = cfg.startTemp, steps = 0;
  let sensor = temp;                       // shown in the UI: raw sensor value
  let pending = cfg.startTemp;             // temp after the actuator delay queue
  const queue = [];                        // pending feels-like bucket to land

  // obs: state index from a sensor reading. With noise, the reading can land
  // in a different bucket than the truth — that IS the sim2real lesson.
  const obsIdx = (reading, action) => {
    const feel = reading - cfg.relief[action];
    return lvl(reading) * BUCKETS + lvl(feel);
  };
  const trueIdx = (action) => lvl(temp) * BUCKETS + lvl(feels(temp, action));

  function reset() {
    temp = cfg.startTemp; steps = 0; sensor = temp; queue.length = 0;
    return obsIdx(sensor, 0);
  }

  function step(state, action) {
    // 1) the room heats (with occasional sun bursts when realism > 0)
    let heat = cfg.heatRate;
    if (p.disturb > 0 && rnd() < cfg.disturbanceRate) heat += p.disturb;
    temp = Math.min(cfg.outside + 2, temp + heat);

    // 2) the next sensor reading = truth + noise (DHT22 ±2°C)
    sensor = temp + (p.noise > 0 ? (rnd() - 0.5) * 2 * p.noise : 0);

    // 3) the actuator: this step's feel uses the command from `delay` steps ago
    //    (a queue of pending commands; older commands land first)
    let act = action;
    if (p.delay > 0) {
      queue.push(action);
      if (queue.length > p.delay) act = queue.shift();
      else act = 0;                         // fan has not reacted yet
    }
    const feel = feels(temp, act);
    steps++;
    const dev = Math.max(0, Math.abs(feel - cfg.comfort) - cfg.comfortBand);
    const reward = -dev - cfg.powerCost[action] * 3;
    const done = steps >= cfg.maxSteps || temp >= cfg.outside - 0.01;

    // the state the agent OBSERVES is built from the noisy sensor reading
    const obs = obsIdx(sensor, action);
    return { s2: obs, trueS2: trueIdx(act), reward, done, temp, sensor, feel, act };
  }

  return { cfg, BUCKETS, nStates, nActions, lvl, reset, step, feels, obsIdx, trueIdx,
    get temp() { return temp; }, get sensor() { return sensor; }, get steps() { return steps; },
    realismParams: p };
}

/* helper: the dumb threshold controller (ON above 27°, OFF below 23°) */
export function dumbFanController(temp, outside = 30) {
  return temp > 27 ? 2 : 0;
}

/* ====================================================== 07 genetic algo ==
   Genetic algorithm (遗传算法): a population of candidate solutions,
   each a bit-string (0/1). Every generation:
     1) 适应度 fitness — how good each individual is on the task
     2) 选择 selection — keep the better ones (tournament)
     3) 交叉 crossover — two parents exchange bit chunks → two children
     4) 变异 mutation  — flip a few bits at random
   The task here is a simple one: a bit string's fitness = number of bits
   that match the hidden target.
--------------------------------------------------------------------------- */

export const GA_DEFAULT = {
  pop: 12,            // population size
  genes: 16,          // bit-string length
  target: 0x5a3d,     // the hidden answer (16 bits) — 0101 1010 0011 1101
  elite: 2,           // best individuals carried over unchanged
  crossRate: 0.8,     // chance a pair is picked for crossover
  mutRate: 0.06,      // per-bit flip chance
  tournament: 2,      // tournament size
};

export function makeGa(overrides) {
  const cfg = Object.assign({}, GA_DEFAULT, overrides || {});
  const G = cfg.genes;
  const mask = (1 << G) - 1;
  const rnd = rng(23);

  const randBits = () => {
    let v = 0;
    for (let i = 0; i < G; i++) if (rnd() < 0.5) v |= (1 << i);
    return v;
  };
  const bitsOf = (v) => {
    const out = [];
    for (let i = 0; i < G; i++) out.push((v >> i) & 1);
    return out;
  };
  // fitness = how many bits match the target (0..G)
  const fitness = (v) => {
    let same = 0;
    for (let i = 0; i < G; i++) if (((v >> i) & 1) === ((cfg.target >> i) & 1)) same++;
    return same;
  };
  const fNorm = (v) => fitness(v) / G;

  function randomPopulation() {
    const pop = [];
    for (let i = 0; i < cfg.pop; i++) pop.push(randBits());
    return pop;
  }

  return { cfg, G, mask, bitsOf, fitness, fNorm, randomPopulation, randBits, rnd,
    target: cfg.target };
}

/* one generation. Returns the population plus a trace of what happened,
   so the UI can replay the four beats (选择 / 交叉 / 变异 / 下一代) truthfully:
     trace.parents  : indices chosen as parents (of the scored population)
     trace.pairs    : [{p1, p2, cut, c1, c2, flip1, flip2}] — one per crossover
   `pick` is called as pick(ranked) so the caller can see each pair as it forms.
*/
export function gaNextGen(pop, ga, rnd, opts) {
  const { cfg, G, fitness } = ga;
  const r = rnd || ga.rnd;
  const scored = pop.map((v, i) => ({ v, f: fitness(v), i })).sort((a, b) => b.f - a.f);
  const next = [];
  const trace = { parents: [], pairs: [], elites: [], crossed: 0, flipped: 0 };

  // 精英（最好的一批原样带进下一代）
  for (let i = 0; i < cfg.elite && i < scored.length; i++) {
    next.push(scored[i].v);
    trace.elites.push(scored[i].i);
    trace.parents.push(scored[i].i);
  }

  const pickOne = () => {
    let best = null, bestF = -1;
    for (let t = 0; t < cfg.tournament; t++) {
      const c = scored[Math.floor(r() * scored.length)];
      if (c.f > bestF) { bestF = c.f; best = c; }
    }
    return best;
  };

  while (next.length < cfg.pop) {
    const a = pickOne(), b = pickOne();
    const p1 = a.v, p2 = b.v;
    const cut = 1 + Math.floor(r() * (G - 1));   // single-point crossover, 1..G-1
    let c1 = p1, c2 = p2;
    const doCross = r() < cfg.crossRate;
    if (doCross) {
      const lowMask = (1 << cut) - 1;
      c1 = (p1 & lowMask) | (p2 & ~lowMask & ga.mask);
      c2 = (p2 & lowMask) | (p1 & ~lowMask & ga.mask);
      trace.crossed += 1;
    }
    // 变异：每个孩子按 mutRate 翻一位
    let m1 = c1, m2 = c2;
    let f1 = -1, f2 = -1;
    if (r() < cfg.mutRate) { f1 = Math.floor(r() * G); m1 ^= (1 << f1); trace.flipped += 1; }
    if (r() < cfg.mutRate) { f2 = Math.floor(r() * G); m2 ^= (1 << f2); trace.flipped += 1; }
    trace.pairs.push({ p1, p2, cut, c1, c2, m1, m2, f1, f2, doCross,
      i1: a.i, i2: b.i });
    if (next.length < cfg.pop) next.push(m1);
    if (next.length < cfg.pop) next.push(m2);
  }

  const fitNext = next.map((v) => fitness(v));
  const best = Math.max.apply(null, fitNext);
  const mean = fitNext.reduce((a, b) => a + b, 0) / fitNext.length;
  trace.nextFit = fitNext;
  return { next, trace, stats: { best, mean, bestIdx: fitNext.indexOf(best), fit: fitNext } };
}

/* ============================================== 08 GA · 排班（业务应用）==
   A small real-world-style problem: schedule 8 shifts among 4 staff.

   Encoding (the "gene"): one shift per index — gene[i] ∈ {0,1,2,3}
   says WHICH staff works shift i.  (2 bits each → 16-bit chromosome.)

   The hard constraint: every person takes at most `cap` shifts (2).
   The objective (fitness): satisfaction = sum of preference[shift][person]
   (0..1, how much this person likes that shift), and a big penalty for
   breaking the constraint or giving someone two night shifts in a row.
   GA searches for the assignment that satisfies the constraint and
   maximizes satisfaction — no calculus, just select / crossover / mutate.
--------------------------------------------------------------------------- */

export const GA_SCHED = {
  nShifts: 8,
  nStaff: 4,
  pop: 12,
  elite: 2,
  crossRate: 0.8,
  mutRate: 0.10,
  cap: 3,                 // each person takes at most 3 shifts
  nightSets: [[2, 3], [6, 7]],   // pairs of shifts that are consecutive nights
  // preference[shift][person] 0..1, hand-tuned so a good answer exists
  pref: [
    [0.9, 0.2, 0.3, 0.1],
    [0.1, 0.8, 0.4, 0.2],
    [0.2, 0.3, 0.9, 0.1],
    [0.1, 0.2, 0.8, 0.3],
    [0.7, 0.1, 0.2, 0.6],
    [0.2, 0.7, 0.1, 0.5],
    [0.3, 0.2, 0.6, 0.7],
    [0.8, 0.1, 0.3, 0.4],
  ],
};

export function makeGaSched(overrides) {
  const cfg = Object.assign({}, GA_SCHED, overrides || {});
  const { nShifts, nStaff, cap, pref, nightSets } = cfg;
  const rnd = rng(31);
  const MASK = 3;                      // 2 bits per gene
  const bits = 2;
  const G = nShifts * bits;            // 16

  // decode a chromosome (integer) → array of nShifts staff indices
  function decode(v) {
    const out = [];
    for (let i = 0; i < nShifts; i++) out.push((v >> (i * bits)) & MASK);
    return out;
  }
  function encode(arr) {
    let v = 0;
    for (let i = 0; i < nShifts; i++) v |= (arr[i] & MASK) << (i * bits);
    return v;
  }

  // 适应度：满意度 − 违规惩罚（每人超 cap、连上夜班）
  function evaluate(v) {
    const a = decode(v);
    const load = new Array(nStaff).fill(0);
    let sat = 0;
    for (let s = 0; s < nShifts; s++) {
      const p = a[s];
      load[p]++;
      sat += pref[s][p];
    }
    let penalty = 0;
    for (let p = 0; p < nStaff; p++) {
      if (load[p] > cap) penalty += (load[p] - cap) * 0.9;   // 超班
      if (load[p] === 0) penalty += 0.9;                     // 每人至少 1 班（不能有人闲着）
    }
    for (const pair of nightSets) {
      if (a[pair[0]] === a[pair[1]]) penalty += 0.8;   // same person on two consecutive nights
    }
    return { fit: Math.max(0, sat - penalty), sat, penalty, load, assign: a };
  }

  function randomChromosome() {
    const a = [];
    for (let i = 0; i < nShifts; i++) a.push(Math.floor(rnd() * nStaff));
    return encode(a);
  }

  return { cfg, G, bits, nShifts, nStaff, cap, pref, nightSets,
    decode, encode, evaluate, randomChromosome, rnd };
}

/* GA step for the schedule problem: tournament select → single-point
   crossover (cut on GENE boundaries, not bits, so 2-bit staff codes stay
   valid) → per-gene mutation.  Elite keeps best `elite`. */
export function gaSchedNext(pop, ga, rnd) {
  const cfg = ga.cfg;
  const r = rnd || ga.rnd;
  const scored = pop.map((v, i) => ({ v, f: ga.evaluate(v).fit, i })).sort((a, b) => b.f - a.f);
  const next = [];
  const elite = Math.max(1, cfg.elite || 1);
  for (let i = 0; i < elite && i < scored.length; i++) next.push(scored[i].v);
  const pickOne = () => {
    let best = scored[Math.floor(r() * scored.length)];
    for (let t = 1; t < 2; t++) {
      const c = scored[Math.floor(r() * scored.length)];
      if (c.f > best.f) best = c;
    }
    return best.v;
  };
  const nSH = ga.nShifts;
  while (next.length < cfg.pop) {
    const p1 = ga.decode(pickOne()), p2 = ga.decode(pickOne());
    const cut = 1 + Math.floor(r() * (nSH - 1));
    let c1, c2;
    if (r() < cfg.crossRate) {
      c1 = p1.slice(0, cut).concat(p2.slice(cut));
      c2 = p2.slice(0, cut).concat(p1.slice(cut));
    } else {
      c1 = p1.slice(); c2 = p2.slice();
    }
    // 变异：某个班换个人
    if (r() < cfg.mutRate) c1[Math.floor(r() * nSH)] = Math.floor(r() * ga.nStaff);
    if (r() < cfg.mutRate) c2[Math.floor(r() * nSH)] = Math.floor(r() * ga.nStaff);
    if (next.length < cfg.pop) next.push(ga.encode(c1));
    if (next.length < cfg.pop) next.push(ga.encode(c2));
  }
  const evals = next.map((v) => ga.evaluate(v));
  const fits = evals.map((e) => e.fit);
  const best = Math.max.apply(null, fits);
  const mean = fits.reduce((a, b) => a + b, 0) / fits.length;
  return { next, stats: { best, mean, bestIdx: fits.indexOf(best) }, evals };
}
