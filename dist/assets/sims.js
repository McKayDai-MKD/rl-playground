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

/*---------------------------------------------------------------------------
   GA · 车厢配板（实验 09）
   一辆厢式货车，车厢地板划成 nSlots 个「托盘位」；nSlots 张托盘要各就各位，
   而且必须同时满足：
     · 重不压轻：重的托盘不能跨在轻托盘上（层 0 放重货）
     · 后送先装：先卸的货只能放在靠门的位子上
   还要尽量减少：
     · 左右偏载（左边总重 − 右边总重）
     · 前后重量失衡（车头 / 车尾）
   基因 = 一个排列：第 i 个位子放第几号托盘（排列用「段交换」交叉，不会重复）。
   slotCount 是可选项：7 位板 / 8 位板 只是车厢能摆几块板，同一套算法。
--------------------------------------------------------------------------- */
// 车型（决定车厢内长/内宽/内高 → 决定能放几排、每排几个托盘）
//   真实数据（2026 在售 9.6m 厢式货车参数：箱内 9.6×2.45×2.5~2.95m）
//   托盘 1200×1000：横放时宽 1.0m 沿车厢宽 → 2.45÷1.0 = 2 列；纵放 1.2m 沿车长 → 9.6÷1.2 = 8 排 → 16 位
// ============ 09 · 轿运车「位板」（整车能装几辆轿车） ============
// 真实结构（中置轴轿运车，参考 360che 东风天锦 8 台装）：双层平台，
//   主车（牵引车）上层 2 位 + 下层 2 位；挂车上层 2 位 + 下层 2 位 = 8 位。
//   7 位板 = 少 1 位（最右下那格空着）。
// 约束（教学简化）：
//   ① 上层只能放「轻」车（重心高 → 重的放下层）；② 上层不能放太高的车（限高）；
//   ③ 先到的目的地靠后（后进先出）：dest 值越大越早卸 → 放靠车尾的位置。
export const PACK_TRUCKS = {
  '8位板': { label: '8 位板（中置轴轿运车）', slots: 8, rows: 2, cols: 4 },
  '7位板': { label: '7 位板（少 1 位）', slots: 7, rows: 2, cols: 4 },
};

export const GA_PACK = {
  nSlots: 8,
  // 车型规则（教学阈值，行业口径）：车宽 > 1.95m 或车长 > 5.2m → 占 2 个位；车高 > 1.8m → 不能放上层
  slotStd: { L: 4.8, W: 1.85, H: 1.5 },
  bigWidth: 1.95,
  bigLength: 5.2,
  tallH: 1.8,
  pop: 12,
  elite: 2,
  crossRate: 0.8,
  mutRate: 0.12,
  // 位子：2 层（0=上层 / 1=下层）× 4 列（0..3，列 0-1 主车、2-3 挂车）
  //   zone：卸货先后区（1 = 最先卸，越靠车尾/右）；col 越大越靠车尾
  slots: [
    { row: 0, col: 0, zone: 1 }, { row: 0, col: 1, zone: 2 }, { row: 0, col: 2, zone: 3 }, { row: 0, col: 3, zone: 4 },
    { row: 1, col: 0, zone: 1 }, { row: 1, col: 1, zone: 2 }, { row: 1, col: 2, zone: 3 }, { row: 1, col: 3, zone: 4 },
  ],
  // 7 位板：最右下（下层·车尾）那格没有位子
  slots7: [
    { row: 0, col: 0, zone: 1 }, { row: 0, col: 1, zone: 2 }, { row: 0, col: 2, zone: 3 }, { row: 0, col: 3, zone: 4 },
    { row: 1, col: 0, zone: 1 }, { row: 1, col: 1, zone: 2 }, { row: 1, col: 2, zone: 3 },
  ],
  // ★ 7 车版（8 位板）：1 辆大车（idx 5）占 2 格 + 6 辆普通 = 8 格正好占满 →
  //   「大车占 2 位」才真正生效。cars 的 id 就是 GA 染色体里的值。
  cars7: [
    { kg: 180, dest: 4, model: 'compact',  L: 4.5, W: 1.8, H: 1.45 },
    { kg: 200, dest: 4, model: 'sedan',    L: 4.8, W: 1.85, H: 1.5 },
    { kg: 160, dest: 3, model: 'compact',  L: 4.4, W: 1.78, H: 1.42 },
    { kg: 240, dest: 3, model: 'suv',      L: 4.9, W: 1.95, H: 1.75 },
    { kg: 170, dest: 2, model: 'sedan',    L: 4.8, W: 1.85, H: 1.5 },
    { kg: 260, dest: 2, model: 'suv',      L: 5.1, W: 2.0, H: 1.8 },
    { kg: 190, dest: 1, model: 'sedan',    L: 4.9, W: 1.88, H: 1.55 },
  ],
  // 8 辆车：重量（百公斤）· 目的地（4=最先卸，越靠车尾）· 车型（决定长宽高、占几个位、能不能上层）
  //   ★ 真实口径（行业标准轮位按轿车外廓：长 4.8m × 宽 1.85m × 高 1.5m）：
  //     车长 > 5.2m 或车宽 > 1.95m 的（中大型 SUV / MPV）→ 占 2 个位；车高 > 1.8m 的不能放上层。
  // ★ 7 辆车（含 1 辆大 SUV 占 2 位）→ 正好占满 8 位：7 车 + 1 大车多占 1 位 = 8
  cars: [
    { kg: 180, dest: 4, model: 'compact',  L: 4.5, W: 1.8, H: 1.45 },
    { kg: 200, dest: 4, model: 'sedan',    L: 4.8, W: 1.85, H: 1.5 },
    { kg: 160, dest: 3, model: 'compact',  L: 4.4, W: 1.78, H: 1.42 },
    { kg: 240, dest: 3, model: 'suv',      L: 4.9, W: 1.95, H: 1.75 },
    { kg: 170, dest: 2, model: 'sedan',    L: 4.8, W: 1.85, H: 1.5 },
    { kg: 260, dest: 2, model: 'suv',      L: 5.1, W: 2.0, H: 1.8 },
    { kg: 190, dest: 1, model: 'sedan',    L: 4.9, W: 1.88, H: 1.55 },
    { kg: 210, dest: 1, model: 'mpv',      L: 5.0, W: 1.95, H: 1.75 },
  ],
};

export function makeGaPack(overrides) {
  const cfg = Object.assign({}, GA_PACK, overrides || {});
  const nSlots = cfg.nSlots;
  const slots = (nSlots === 7 ? (cfg.slots7 || GA_PACK.slots7) : (cfg.slots || GA_PACK.slots)).slice(0, nSlots);
  // ★ 7 车 8 位版：8 位板用 cars7（7 辆，含 1 辆大车占 2 格）；7 位板用 cars（前 7 辆）
  const bigDouble = nSlots === 8 && (cfg.bigDouble !== false);   // 8 位板默认开「大车占 2 格」
  const cars = bigDouble ? (cfg.cars7 || GA_PACK.cars7).slice(0, 7) : (cfg.cars || GA_PACK.cars).slice(0, nSlots);
  const n = nSlots;
  const rnd = rng(9);
  const fact = (k) => { let r = 1; for (let i = 2; i <= k; i++) r *= i; return r; };

  function swap(a, i, j) { const t = a[i]; a[i] = a[j]; a[j] = t; }
  function randPerm() {
    const a = [];
    if (bigDouble) {
      // 7 辆车（0..6）+ 大车（bigIdx）再复制一份 → 共 8 格
      const bigIdx = cars.findIndex(isBig);
      for (let i = 0; i < cars.length; i++) a.push(i);
      a.push(bigIdx >= 0 ? bigIdx : 0);
    } else {
      for (let i = 0; i < n; i++) a.push(i);
    }
    for (let i = a.length - 1; i > 0; i--) swap(a, i, Math.floor(rnd() * (i + 1)));
    return a;
  }

  // 一辆车放到某个位子的「硬伤」数（0 = 合规）
  function placeIssues(car, slot) {
    let v = 0;
    if (car.H > cfg.tallH && slot.row === 0) v += 1;        // 高车（>1.8m）不能放上层
    if (car.dest < slot.zone) v += 1;                        // 先卸的靠车尾
    return v;
  }
  function isBig(car) { return car.W > cfg.bigWidth || car.L > cfg.bigLength; }

  // ★ 7 车 8 位版：大车在 perm 里出现 2 次（占同层相邻 2 格），其余 6 辆各 1 次。
  //   大车必须「同层 + 相邻列」，否则算挤占违规；上下层总重差照旧扣分。
  function evaluateBigDouble(perm) {
    let tallUp = 0, orderBad = 0, up = 0, dn = 0, overlap = 0;
    const bigIdx = cars.findIndex(isBig);
    const bigPos = [];
    for (let s = 0; s < n; s++) {
      const p = cars[perm[s]];
      if (perm[s] === bigIdx) bigPos.push(s);
      if (!p) continue;                                     // 兜底：非法 perm
      if (p.H > cfg.tallH && slots[s].row === 0) tallUp++;
      if (p.dest < slots[s].zone) orderBad++;
      // 大车占 2 格：两格分别计重（上层/下层都摊到各自层）
      if (slots[s].row === 0) up += p.kg; else dn += p.kg;
    }
    // 大车必须 2 次且同层相邻
    if (bigIdx >= 0) {
      if (bigPos.length !== 2) overlap += 1;
      else {
        const a = slots[bigPos[0]], b = slots[bigPos[1]];
        if (a.row !== b.row || Math.abs(a.col - b.col) !== 1) overlap += 1;
      }
    }
    const diff = Math.abs(up - dn);
    const sidePen = diff / 1000;
    const penalty = sidePen + tallUp * 0.8 + orderBad * 0.8 + overlap * 0.8;
    const fit = Math.max(0, 100 - penalty * 10);
    const bad = [];
    for (let s = 0; s < n; s++) {
      const p = cars[perm[s]], slot = slots[s];
      const isB = p && isBig(p);
      bad.push({ tallUp: p && p.H > cfg.tallH && slot.row === 0, order: p && p.dest < slot.zone, big: !!isB, overlap: false });
    }
    return { fit, penalty, sidePen, tallUp, orderBad, overlap, up, dn, bigOn1: bigPos.length ? 1 : 0, bigDouble: true, load: { up, dn, diff }, bad };
  }

  function evaluate(perm) {
    if (bigDouble) return evaluateBigDouble(perm);
    let tallUp = 0, orderBad = 0, up = 0, dn = 0, bigOn1 = 0, overlap = 0;
    // 大车（宽>1.95 或长>5.2）占 2 个位：它会「吃掉」同一层相邻的下一个位子（col+1）
    const taken = {};
    for (let s = 0; s < n; s++) {
      const p = cars[perm[s]];
      const slot = slots[s];
      if (p.H > cfg.tallH && slot.row === 0) tallUp++;      // 高车上层（超限）
      if (p.dest < slot.zone) orderBad++;                   // 先卸被堵
      if (isBig(p)) {
        bigOn1++;
        // 占两个位：本格 + 同层右侧一格
        const key2 = slot.row + ':' + (slot.col + 1);
        if (slot.col + 1 < 4) {
          if (taken[key2]) overlap++;   // 那格已经被别人占了 → 挤占
          taken[key2] = true;
        }
      }
      if (slot.row === 0) up += p.kg; else dn += p.kg;
    }
    // 检查：每个位子如果被大车「占掉」了，而它自己还停了车 → 也多算一次挤占
    for (let s = 0; s < n; s++) {
      const slot = slots[s];
      const k = slot.row + ':' + slot.col;
      if (taken[k] && !isBig(cars[perm[s]])) overlap++;
    }
    const diff = Math.abs(up - dn);
    const sidePen = diff / 1000;
    // 注：大车「占 2 位」在这里只做运力统计（bigOn1），不参与适应度——否则 8 车 8 位永远有 1 次挤占、满分不可达。
    //   教学点：大车会让「这趟能装几辆」变少（运力），但不影响「怎么摆合规」。
    const penalty = sidePen + tallUp * 0.8 + orderBad * 0.8;
    const fit = Math.max(0, 100 - penalty * 10);
    const bad = [];
    for (let s = 0; s < n; s++) {
      const p = cars[perm[s]], slot = slots[s];
      bad.push({ tallUp: p.H > cfg.tallH && slot.row === 0, order: p.dest < slot.zone, big: isBig(p), overlap: taken[slot.row + ':' + slot.col] && !isBig(p) });
    }
    return { fit, penalty, sidePen, tallUp, orderBad, overlap, up, dn, bigOn1, load: { up, dn, diff }, bad };
  }

  function randomChromosome() { return randPerm(); }

  return { cfg, nSlots: n, n, slots, cars, pallets: cars, rnd, decode: (c) => c.slice(), encode: (a) => a.slice(),
    evaluate, randomChromosome, placeIssues, fact };
}

/* 排列的 GA 一步：锦标赛 → 交换式交叉（始终保持排列）→ 对调变异 → 精英保留 */
export function gaPackNext(pop, ga, rnd) {
  const cfg = ga.cfg, r = rnd || ga.rnd;
  const scored = pop.map((v, i) => ({ v, f: ga.evaluate(v).fit, i })).sort((a, b) => b.f - a.f);
  const next = [];
  const elite = Math.max(1, cfg.elite || 1);
  for (let i = 0; i < elite && i < scored.length; i++) next.push(scored[i].v.slice());
  const pickOne = () => {
    let best = scored[Math.floor(r() * scored.length)];
    for (let t = 1; t < 2; t++) {
      const c = scored[Math.floor(r() * scored.length)];
      if (c.f > best.f) best = c;
    }
    return best.v;
  };
  const n = ga.nSlots;
  // 每代留一点「随机新人」，防止种群早熟（全都变成同一个方案后交叉不再产生新东西）
  const randFrac = 0.12;
  // 交叉 = 随机挑 1~3 个位子，把两个方案里「放同一个托盘的位子」互换
  // （本质是两个方案做一次交换式重组，始终保持 0..n-1 的排列）
  const cross = (a, b) => {
    const k = 1 + Math.floor(r() * 3);
    const child = a.slice();
    const done = new Set();
    for (let t = 0; t < k; t++) {
      const pos = Math.floor(r() * n);
      if (done.has(pos)) continue;
      done.add(pos);
      const want = b[pos];                    // b 在这个位子放什么
      const at = child.indexOf(want);         // 这个托盘现在在 child 的哪个位子
      if (at !== pos) { const tmp = child[pos]; child[pos] = child[at]; child[at] = tmp; }
    }
    return child;
  };
  // 变异 = 随机对换两个位子的托盘（很小的一步）
  const mutate = (a) => {
    if (r() < cfg.mutRate) {
      const i = Math.floor(r() * n), j = Math.floor(r() * n);
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  };
  // 局部修补（弱版）：只修一个违规位子 —— 把那个位子上的托盘换到能减少违规的位子。
  // 不是直接跳到最优，而是「走一步、变好一点」，所以画面上是一代一代爬上去。
  const repair = (a) => {
    const rp = (cfg && cfg.repairProb != null) ? cfg.repairProb : 0.35;
    if (r() > rp) return a;
    // 只修「硬伤」：违规最重的那一位，把它换成能减少违规的托盘
    const ev = ga.evaluate(a);
    let worst = -1, worstScore = -1;
    for (let s = 0; s < n; s++) { const sc = (ev.bad[s].heavyUp ? 2 : 0) + (ev.bad[s].order ? 2 : 0); if (sc > worstScore) { worstScore = sc; worst = s; } }
    if (worstScore <= 0) return a;
    let bestJ = -1, bestF = ev.fit;
    for (let j = 0; j < n; j++) {
      if (j === worst) continue;
      const t = a[worst]; a[worst] = a[j]; a[j] = t;
      const f = ga.evaluate(a).fit;
      a[j] = a[worst]; a[worst] = t;
      if (f > bestF + 0.2) { bestF = f; bestJ = j; }
    }
    if (bestJ >= 0) { const t = a[worst]; a[worst] = a[bestJ]; a[bestJ] = t; }
    return a;
  };
  while (next.length < cfg.pop) {
    if (r() < randFrac) { next.push(ga.randomChromosome()); continue; }
    const p1 = pickOne().slice(), p2 = pickOne().slice();
    let c1, c2;
    if (r() < cfg.crossRate) { c1 = cross(p1, p2); c2 = cross(p2, p1); }
    else { c1 = p1.slice(); c2 = p2.slice(); }
    mutate(c1); mutate(c2);
    repair(c1); repair(c2);
    if (next.length < cfg.pop) next.push(c1);
    if (next.length < cfg.pop) next.push(c2);
  }
  const evals = next.map((v) => ga.evaluate(v));
  const fits = evals.map((e) => e.fit);
  const best = Math.max.apply(null, fits);
  const mean = fits.reduce((a, b) => a + b, 0) / fits.length;
  return { next, stats: { best, mean, bestIdx: fits.indexOf(best) }, evals };
}

/* 局部搜索（爬山）：把一个排列丢进去，反复「对调两个位子」直到再也变不好为止。
   这是 Memetic 算法里 GA 后面接的那一步 —— GA 负责找区域，它负责在区域里挖到最好。
   返回 { perm, fit, tries }：tries 是尝试过的邻居数。 */
export function packLocalSearch(ga, perm) {
  let cur = perm.slice();
  let best = ga.evaluate(cur).fit;
  let tries = 0;
  let improved = true;
  const trace = [];   // 每次改进记录：{perm: 改进后的排列, fit, pair:[i,j]}（爬山轨迹）
  while (improved) {
    improved = false;
    for (let i = 0; i < cur.length; i++) {
      for (let j = i + 1; j < cur.length; j++) {
        const t = cur[i]; cur[i] = cur[j]; cur[j] = t;
        const f = ga.evaluate(cur).fit;
        tries++;
        if (f > best + 1e-9) {
          best = f; improved = true;
          trace.push({ perm: cur.slice(), fit: best, pair: [i, j] });
        } else { cur[j] = cur[i]; cur[i] = t; }
      }
    }
  }
  return { perm: cur, fit: best, tries, trace };
}

/* GA + 局部搜索（Memetic）：对种群每个个体，先做一次爬山再进下一代。 */
export function gaPackNextMemetic(pop, ga, rnd) {
  const r = gaPackNext(pop, ga, rnd);
  const next = r.next.map((v) => packLocalSearch(ga, v).perm);
  const evals = next.map((v) => ga.evaluate(v));
  const fits = evals.map((e) => e.fit);
  const best = Math.max.apply(null, fits);
  const mean = fits.reduce((a, b) => a + b, 0) / fits.length;
  return { next, stats: { best, mean, bestIdx: fits.indexOf(best) }, evals };
}

/*---------------------------------------------------------------------------
   GA · 路线与配载（实验 10）
   送 6 个客户的一车货：客户有坐标和订单量（重 + 体积），一辆车一趟送完。
   基因 = 客户的访问顺序（排列）；适应度 = 里程越短越好 + 装载合规（不超重、顺序对）。
   货物按访问顺序从「靠车门」往「车头」排：最后送的放最里面 → 后送先装。
--------------------------------------------------------------------------- */
export const GA_ROUTE = {
  pop: 12,
  elite: 2,
  crossRate: 0.8,
  mutRate: 0.18,
  depot: { x: 0.5, y: 0.5 },
  customers: [
    { x: 0.14, y: 0.18, kg: 500, vol: 2 },
    { x: 0.86, y: 0.22, kg: 300, vol: 1 },
    { x: 0.90, y: 0.78, kg: 400, vol: 2 },
    { x: 0.22, y: 0.82, kg: 250, vol: 1 },
    { x: 0.50, y: 0.12, kg: 350, vol: 1 },
    { x: 0.50, y: 0.90, kg: 200, vol: 1 },
  ],
  capKg: 2100,
  capVol: 8,
};

export function makeGaRoute(overrides) {
  const cfg = Object.assign({}, GA_ROUTE, overrides || {});
  const cust = cfg.customers;
  const n = cust.length;
  const rnd = rng(17);

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y) * 100; } // 0..100 km
  function routeKm(perm) {
    let d = dist(cfg.depot, cust[perm[0]]);
    for (let i = 1; i < n; i++) d += dist(cust[perm[i - 1]], cust[perm[i]]);
    d += dist(cust[perm[n - 1]], cfg.depot);
    return d;
  }
  function evaluate(perm) {
    let d = routeKm(perm);
    const kg = perm.reduce((a, p) => a + cust[p].kg, 0);
    const vol = perm.reduce((a, p) => a + cust[p].vol, 0);
    let penalty = 0;
    if (kg > cfg.capKg) penalty += (kg - cfg.capKg) / 200;
    if (vol > cfg.capVol) penalty += (vol - cfg.capVol);
    // 顺序分：越靠前（先送）越该靠车门；这里用访问顺序直接决定装载序，所以不另扣
    const fit = Math.max(0, 600 - d - penalty * 10);
    return { fit, km: d, kg, vol, penalty };
  }
  function randomChromosome() {
    const a = []; for (let i = 0; i < n; i++) a.push(i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  return { cfg, n, cust, depot: cfg.depot, dist, routeKm, evaluate, randomChromosome, rnd };
}

/* 排列的 GA 一步（同 09 的思路）：随机挑 1~3 个位子置换 + 对调变异 + 随机新人 */
export function gaRouteNext(pop, ga, rnd) {
  const cfg = ga.cfg, r = rnd || ga.rnd;
  const scored = pop.map((v, i) => ({ v, f: ga.evaluate(v).fit, i })).sort((a, b) => b.f - a.f);
  const next = [];
  const elite = Math.max(1, cfg.elite || 1);
  for (let i = 0; i < elite && i < scored.length; i++) next.push(scored[i].v.slice());
  const pickOne = () => {
    let best = scored[Math.floor(r() * scored.length)];
    for (let t = 1; t < 2; t++) { const c = scored[Math.floor(r() * scored.length)]; if (c.f > best.f) best = c; }
    return best.v;
  };
  const n = ga.n;
  const cross = (a, b) => {
    const k = 1 + Math.floor(r() * 3);
    const child = a.slice();
    const done = new Set();
    for (let t = 0; t < k; t++) {
      const pos = Math.floor(r() * n);
      if (done.has(pos)) continue;
      done.add(pos);
      const want = b[pos];
      const at = child.indexOf(want);
      if (at !== pos) { const tmp = child[pos]; child[pos] = child[at]; child[at] = tmp; }
    }
    return child;
  };
  const mutate = (a) => {
    if (r() < cfg.mutRate) { const i = Math.floor(r() * n), j = Math.floor(r() * n); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  while (next.length < cfg.pop) {
    if (r() < 0.12) { next.push(ga.randomChromosome()); continue; }
    const p1 = pickOne().slice(), p2 = pickOne().slice();
    let c1, c2;
    if (r() < cfg.crossRate) { c1 = cross(p1, p2); c2 = cross(p2, p1); }
    else { c1 = p1.slice(); c2 = p2.slice(); }
    mutate(c1); mutate(c2);
    if (next.length < cfg.pop) next.push(c1);
    if (next.length < cfg.pop) next.push(c2);
  }
  const evals = next.map((v) => ga.evaluate(v));
  const fits = evals.map((e) => e.fit);
  const best = Math.max.apply(null, fits);
  const mean = fits.reduce((a, b) => a + b, 0) / fits.length;
  return { next, stats: { best, mean, bestIdx: fits.indexOf(best) }, evals };
}

/*---------------------------------------------------------------------------
   RL · 装车序贯决策（实验 11）
   一个托盘一个托盘地放：状态 = 车厢已经摆成什么样 + 手上是第几张托盘；
   动作 = 放进哪个空位；奖励 = 这一步配载合不合规（+1 合规 / −1 违规 / 全放完 +10）。
   用表格型 Q-learning：每「走一步」就按 Q 更新一格。
   为让 Q 表小到能在浏览器里跑，规模压到 6 个位子 + 6 张托盘。
--------------------------------------------------------------------------- */
export const LOAD_RL = {
  nSlots: 6,          // 6 个位子（和 09 配板同一辆车）
  nPallets: 6,        // 6 张托盘
  slots: [
    { side: 'L', x: 0.10, zone: 3 }, { side: 'R', x: 0.10, zone: 3 },
    { side: 'L', x: 0.40, zone: 2 }, { side: 'R', x: 0.40, zone: 2 },
    { side: 'L', x: 0.72, zone: 1 }, { side: 'R', x: 0.72, zone: 1 },
  ],
  pallets: [
    { kg: 800, stop: 3, tier: 0 },
    { kg: 600, stop: 2, tier: 0 },
    { kg: 400, stop: 1, tier: 0 },
    { kg: 200, stop: 3, tier: 0 },
    { kg: 120, stop: 2, tier: 1 },
    { kg: 100, stop: 1, tier: 1 },
  ],
  alpha: 0.3,
  gamma: 0.9,
  eps: 0.3,
};

export function makeLoadRL(overrides) {
  const cfg = Object.assign({}, LOAD_RL, overrides || {});
  const nS = cfg.nSlots, nP = cfg.nPallets;
  const slots = cfg.slots.slice(0, nS);
  const pallets = cfg.pallets.slice(0, nP);
  const NS = 1 << nS;
  const NP = 1 << nP;
  // 每次「重来」给不同的随机初值，这样读者能反复试「这一车怎么放」
  const rnd = rng((cfg.seed != null ? cfg.seed : 29));
  // 状态 = (已摆位子的位图, 已放托盘的位图)：两者都进状态，Q 表才「记全了局面」
  const NA = nS * nP;
  let Q = new Float32Array(NS * NP * NA);
  for (let i = 0; i < Q.length; i++) Q[i] = (rnd() - 0.5) * 0.6;
  let eps = cfg.eps;

  function idx(s, d) { return (s * NP + d) * NA; }   // 状态起点
  function q(s, d, a) { return Q[idx(s, d) + a]; }
  function nextPallet(s, d) {
    // 手里下一张托盘 = 还没放过的托盘里最小序号的；没有就返回 -1
    for (let p = 0; p < nP; p++) if (!(d & (1 << p))) return p;
    return -1;
  }
  function canPlace(s, slot) { return (s & (1 << slot)) === 0; }
  function reward(s, d, slot) {
    const p = nextPallet(s, d);
    if (p < 0) return 0;
    const pa = pallets[p], sl = slots[slot];
    let r = 0;
    if (pa.tier === 1 && pa.kg > 250) r -= 1;
    if (pa.stop > sl.zone) r -= 1;
    if (r === 0) r = 1;
    return r;
  }
  function bestAction(s, d) {
    let ba = 0, bv = -Infinity;
    for (let a = 0; a < nS; a++) if (canPlace(s, a) && q(s, d, a) > bv) { bv = q(s, d, a); ba = a; }
    return ba;
  }
  function choose(s, d) {
    if (rnd() < eps) {
      const empty = [];
      for (let a = 0; a < nS; a++) if (canPlace(s, a)) empty.push(a);
      return empty[Math.floor(rnd() * empty.length)];
    }
    return bestAction(s, d);
  }
  function update(s, d, a, r2) {
    const s2 = s | (1 << a), d2 = d | (1 << nextPallet(s, d));
    const p2 = nextPallet(s2, d2);
    let maxNext = 0;
    if (p2 >= 0) { let mv = -Infinity; for (let b = 0; b < nS; b++) if (canPlace(s2, b)) mv = Math.max(mv, q(s2, d2, b)); if (mv !== -Infinity) maxNext = mv; }
    const target = r2 + (p2 >= 0 ? cfg.gamma * maxNext : 0);
    const before = q(s, d, a);
    const after = before + cfg.alpha * (target - before);
    Q[idx(s, d) + a] = after;
    return { before, after, target };
  }
  function rollout() {
    let s = 0, d = 0, total = 0;
    const seq = [];
    while (d !== NP - 1) {
      const a = choose(s, d);
      const r2 = reward(s, d, a);
      const pi = nextPallet(s, d);
      seq.push({ s, d, a, r: r2, pi });
      update(s, d, a, r2);
      s |= (1 << a);
      d |= (1 << pi);
      total += r2;
    }
    return { seq, total };
  }
  // 小随机初值：让第一步不是注定选 0 号位 —— 读者才能看到「先试错、再学对」
  // （全 0 时 bestAction 永远返回 0 号位，一上来就碰巧对了，看不出「学」的过程）
  function initQ() {
    Q = new Float32Array(NS * NP * NA);
    for (let i = 0; i < Q.length; i++) Q[i] = (rnd() - 0.5) * 0.6;
  }
  function reset() { initQ(); }
  return { cfg, nSlots: nS, nPallets: nP, slots, pallets, nextPallet, canPlace, reward, q, bestAction, choose, update, rollout, reset,
    get eps() { return eps; }, set eps(v) { eps = v; } };
}


/* end of logistics models */

/*---------------------------------------------------------------------------
   RL · AGV 调度（实验 12）
   两台 AGV 在 6×6 格子里各自去一个格口：状态 = 两车位置；
   动作 = 每车选「上/下/左/右/等」（联合动作 25 种）；
   奖励 = 送到 +1，撞车/出界 −0.5，绕路 −0.01。
   用表格型 Q-learning：状态 = (p1, p2)，p 是 0..35 的格子号。
   为了能跑，简化为 6×6、两车、两个固定格口。
--------------------------------------------------------------------------- */
export const AGV_RL = {
  n: 6,
  start: [[0, 0], [5, 5]],
  goals: [[5, 0], [0, 5]],
  alpha: 0.25,
  gamma: 0.95,
  eps: 0.2,
};

export function makeAgv(overrides) {
  const cfg = Object.assign({}, AGV_RL, overrides || {});
  const n = cfg.n;
  const N = n * n;
  const rnd = rng(41);
  // 状态：p1*N+p2（两车位置），动作：两车各 5 选 → 25 种
  const NA = 25;
  let Q = new Float32Array(N * N * NA);
  let eps = cfg.eps;
  // 动作解码：a -> [d1, d2]，方向 0 上 / 1 下 / 2 左 / 3 右 / 4 等
  const DIR = [[0, -1], [0, 1], [-1, 0], [1, 0], [0, 0]];
  function dec(a) { return [Math.floor(a / 5), a % 5]; }
  function move(pos, di, grid) {
    const [r, c] = [Math.floor(pos / grid), pos % grid];
    const [dr, dc] = DIR[di];
    const nr = Math.max(0, Math.min(grid - 1, r + dr));
    const nc = Math.max(0, Math.min(grid - 1, c + dc));
    return nr * grid + nc;
  }
  function q(s, a) { return Q[s * NA + a]; }
  function step(s, a) {
    const p1 = Math.floor(s / N), p2 = s % N;
    const g1 = cfg.goals[0][0] * n + cfg.goals[0][1];
    const g2 = cfg.goals[1][0] * n + cfg.goals[1][1];
    let d1, d2;
    if (p1 === g1) d1 = 4; else { d1 = dec(a)[0]; }
    if (p2 === g2) d2 = 4; else { d2 = dec(a)[1]; }
    const p1b = move(p1, d1, n), p2b = move(p2, d2, n);
    let r = -0.01;
    // 首次到达才给分
    if (p1 !== g1 && p1b === g1) r += 1;
    if (p2 !== g2 && p2b === g2) r += 1;
    // 撞车
    if (p1b === p2b) r -= 0.5;
    return { s2: p1b * N + p2b, r, p1: p1b, p2: p2b };
  }
  function choose(s, r2) {
    if (rnd() < eps) return Math.floor(rnd() * NA);
    let ba = 0, bv = -Infinity;
    for (let a = 0; a < NA; a++) if (q(s, a) > bv) { bv = q(s, a); ba = a; }
    return ba;
  }
  function update(s, a, r2, s2) {
    let mv = -Infinity;
    for (let b = 0; b < NA; b++) mv = Math.max(mv, q(s2, b));
    const target = r2 + cfg.gamma * (mv === -Infinity ? 0 : mv);
    Q[s * NA + a] += cfg.alpha * (target - q(s, a));
  }
  return { cfg, n, N, NA, q, step, choose, update, move,
    get eps() { return eps; }, set eps(v) { eps = v; } };
}

/*---------------------------------------------------------------------------
   RL · 分拣格口（实验 13）
   包裹一条条来，每单要立刻选一个格口。格口有容量、满一个就清空重来；
   高峰期格口容量还会偷偷变小——奖励不是固定的（非平稳）。
   状态 = 每个格口「满/没满」（位图）+ 时段（平峰/高峰）；动作 = 选 1/2/3 号口。
   奖励 = 没满 +1，满了 −1。用表格型 Q-learning。
--------------------------------------------------------------------------- */
export const SORT_RL = {
  nBins: 3,
  caps: [3, 3, 3],
  alpha: 0.2,
  gamma: 0.9,
  eps: 0.2,
  peakEvery: 6,
};

export function makeSort(overrides) {
  const cfg = Object.assign({}, SORT_RL, overrides || {});
  const K = cfg.nBins;
  const rnd = rng(53);
  const NSTATE = (1 << K) * 2;
  let Q = new Float32Array(NSTATE * K);
  let eps = cfg.eps;
  let n = 0;
  let load = new Array(K).fill(0);
  const caps = cfg.caps.slice();
  let lastPeak = false;

  function isPeak() { return Math.floor(n / cfg.peakEvery) % 2 === 1; }
  function capOf(b) { return isPeak() ? Math.max(2, caps[b] - 1) : caps[b]; }
  function stateKey() {
    let full = 0;
    for (let b = 0; b < K; b++) if (load[b] >= capOf(b)) full |= (1 << b);
    return full * 2 + (isPeak() ? 1 : 0);
  }
  function q(s, a) { return Q[s * K + a]; }
  function reward(s, a) { return load[a] < capOf(a) ? 1 : -1; }
  function choose(s) {
    if (rnd() < eps) return Math.floor(rnd() * K);
    let ba = 0, bv = -Infinity;
    for (let a = 0; a < K; a++) if (q(s, a) > bv) { bv = q(s, a); ba = a; }
    return ba;
  }
  function step() {
    const s = stateKey();
    const a = choose(s);
    const r = reward(s, a);
    if (r > 0) load[a]++;
    else { load[a] = 0; }        // 塞满了 → 这格清空重来（卸走了）
    n++;
    const s2 = stateKey();
    let mv = -Infinity;
    for (let b = 0; b < K; b++) mv = Math.max(mv, q(s2, b));
    const target = r + cfg.gamma * (mv === -Infinity ? 0 : mv);
    Q[s * K + a] += cfg.alpha * (target - q(s, a));
    lastPeak = isPeak();
    return { s, a, r, s2 };
  }
  function resetBins() { load = new Array(K).fill(0); n = 0; }
  function resetAll() { Q = new Float32Array(NSTATE * K); resetBins(); }
  // 回看用：把格子装载与计数恢复到某一步（Q 不动，它是「学的」，回看不该改它）
  function restore(loadSnap, nSnap) { load = loadSnap.slice(); n = nSnap; }
  return { cfg, K, capOf, isPeak, stateKey, q, reward, choose, step, load: () => load, resetBins, resetAll, restore,
    get n() { return n; }, get caps() { return caps; }, get eps() { return eps; }, set eps(v) { eps = v; },
    get Q() { return Q; }, get lastPeak() { return lastPeak; } };
}

/*---------------------------------------------------------------------------
   GA · 卡车路线 + 禁行（实验 14）
   内嵌一个小型示意路网（网格状城市道路），部分路段对卡车禁行（限行时段/限高）。
   基因 = 客户访问顺序；适应度 = 里程（绕开禁行会变长）− 违规惩罚。
   地图用网格坐标表达：节点 (c,r)，边走「相邻节点」；一条边若被标为禁行，卡车不能走。
   卡车路线必须绕开禁行边；小车（对比）可以直接穿。
--------------------------------------------------------------------------- */
export const GA_TRUCK = {
  pop: 12, elite: 2, crossRate: 0.8, mutRate: 0.25,
  cols: 6, rows: 5,
  depot: [0, 0],
  customers: [
    { c: 5, r: 0, name: 'A' },
    { c: 5, r: 4, name: 'B' },
    { c: 0, r: 4, name: 'C' },
    { c: 3, r: 2, name: 'D' },
    { c: 2, r: 0, name: 'E' },
    { c: 4, r: 4, name: 'F' },
  ],
  // 禁行边：'x1,y1-x2,y2'（无序），卡车不能走
  banned: [
    '2,0-3,0',    // 顶部主干道一段限行
    '3,2-3,3',    // 中间竖向一段禁行
    '4,4-5,4',    // 右下角一段
  ],
};

export function makeGaTruck(overrides) {
  const cfg = Object.assign({}, GA_TRUCK, overrides || {});
  const cust = cfg.customers;
  const n = cust.length;
  const rnd = rng(71);
  const cols = cfg.cols, rows = cfg.rows;
  const banned = cfg.banned || [];
  const isBanned = (ax, ay, bx, by) => {
    const k1 = ax + ',' + ay + '-' + bx + ',' + by;
    const k2 = bx + ',' + by + '-' + ax + ',' + ay;
    return banned.includes(k1) || banned.includes(k2);
  };
  // 曼哈顿距离（网格步数）；卡车路线需绕开禁行：用 BFS 求最短路
  function bfsDist(sx, sy, tx, ty) {
    const W = cols, H = rows;
    const seen = new Set(); const q = [[sx, sy, 0]];
    seen.add(sx + ',' + sy);
    while (q.length) {
      const [x, y, d] = q.shift();
      if (x === tx && y === ty) return d;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (isBanned(x, y, nx, ny)) continue;
        const k = nx + ',' + ny;
        if (seen.has(k)) continue;
        seen.add(k); q.push([nx, ny, d + 1]);
      }
    }
    return Infinity;
  }
  // 只算「曼哈顿距离」，不计禁行（用来对比小车）
  function manhattan(ax, ay, bx, by) { return Math.abs(ax - bx) + Math.abs(ay - by); }
  function routeDist(perm, withBan) {
    const dist = withBan
      ? (ax, ay, bx, by) => bfsDist(ax, ay, bx, by)
      : (ax, ay, bx, by) => manhattan(ax, ay, bx, by);
    let d = 0;
    let px = cfg.depot[0], py = cfg.depot[1];
    for (const p of perm) {
      const c = cust[p];
      d += dist(px, py, c.c, c.r);
      px = c.c; py = c.r;
    }
    d += dist(px, py, cfg.depot[0], cfg.depot[1]);
    return d;
  }
  function evaluate(perm) {
    const d = routeDist(perm, true);            // 卡车（绕禁行）
    const dm = routeDist(perm, false);          // 小车（可穿禁行）
    const fit = Math.max(0, 400 - d);
    return { fit, km: d, kmCar: dm, detour: d - dm };
  }
  function randomChromosome() {
    const a = []; for (let i = 0; i < n; i++) a.push(i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  return { cfg, n, cust, depot: cfg.depot, cols, rows, isBanned, bfsDist, manhattan, evaluate, randomChromosome, rnd };
}

export function gaTruckNext(pop, ga, rnd) {
  const cfg = ga.cfg, r = rnd || ga.rnd;
  const scored = pop.map((v, i) => ({ v, f: ga.evaluate(v).fit })).sort((a, b) => b.f - a.f);
  const next = [];
  const elite = Math.max(1, cfg.elite || 1);
  for (let i = 0; i < elite && i < scored.length; i++) next.push(scored[i].v.slice());
  const pickOne = () => {
    let best = scored[Math.floor(r() * scored.length)];
    for (let t = 1; t < 2; t++) { const c = scored[Math.floor(r() * scored.length)]; if (c.f > best.f) best = c; }
    return best.v;
  };
  const n = ga.n;
  const cross = (a, b) => {
    const k = 1 + Math.floor(r() * 3);
    const child = a.slice(); const done = new Set();
    for (let t = 0; t < k; t++) {
      const pos = Math.floor(r() * n);
      if (done.has(pos)) continue; done.add(pos);
      const want = b[pos]; const at = child.indexOf(want);
      if (at !== pos) { const tmp = child[pos]; child[pos] = child[at]; child[at] = tmp; }
    }
    return child;
  };
  const mutate = (a) => {
    if (r() < cfg.mutRate) { const i = Math.floor(r() * n), j = Math.floor(r() * n); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  while (next.length < cfg.pop) {
    if (r() < 0.12) { next.push(ga.randomChromosome()); continue; }
    const p1 = pickOne().slice(), p2 = pickOne().slice();
    let c1, c2;
    if (r() < cfg.crossRate) { c1 = cross(p1, p2); c2 = cross(p2, p1); } else { c1 = p1.slice(); c2 = p2.slice(); }
    mutate(c1); mutate(c2);
    if (next.length < cfg.pop) next.push(c1);
    if (next.length < cfg.pop) next.push(c2);
  }
  const evals = next.map((v) => ga.evaluate(v));
  const fits = evals.map((e) => e.fit);
  const best = Math.max.apply(null, fits);
  const mean = fits.reduce((a, b) => a + b, 0) / fits.length;
  return { next, stats: { best, mean, bestIdx: fits.indexOf(best) }, evals };
}

/*---------------------------------------------------------------------------
   27 · 电动货车：电花在哪了（路线 C · 电动化车队）
   已知确定性的电耗模型 → 真答案就是「逐段算出来」；再用一张很小的 Q 表
   做对照，讲清两件事：
     (1) 表法用之前必须先离散化（连续 SOC → 5 档），档位越粗越不准；
     (2) 电耗是已知公式，所以真值用 DP/贪心直接算；Q 表只是「另一种会学歪」
         的对照实验（呼应实验 05：连续量一多，表格就装不下）。
   一段 6 点路程：起点 → 客户 A → 客户 B → 客户 C → 充电站 → 终点。
   动作：匀速(slow) / 快跑(fast) / 慢充(slowChg) / 快充(fastChg)
   车必须在每一段「时效 + 电量可行」；违规重罚。
   教学参数，非真实标定。
--------------------------------------------------------------------------- */
/* ============================================================================
   冷链增补（横切）：
   冷链不是新路线，是「货类开关 + 两个状态变量（厢温/冷量）+ 一个时间积分项」。
   电耗公式改为：
     E_total = E_drive(距离, 载重) + P_reefer(ΔT, 环境温度, 开门次数) × t_elapsed
   ——注意后半截是「功率 × 时间」：堵车、排队、月台等待、开门都在耗电，
   却不产生里程。这是冷链下「里程最短 ≠ 成本最低」的根源（本实验的五个特殊性之一）。
   ============================================================================ */
export const COLD_CARGO = {
  dry:   { key: 'dry',   label: '普货',   window: null,        p: 0,    note: '不需要制冷' },
  fresh: { key: 'fresh', label: '生鲜',   window: [0, 4],     p: 1.6,  note: '0–4℃ 保鲜' },
  frozen:{ key: 'frozen',label: '冷冻',   window: [-18, -15], p: 2.6,  note: '-18℃ 冷冻' },
  pharma:{ key: 'pharma',label: '药品',   window: [2, 8],     p: 2.0,  note: '2–8℃ 刚性窗口' },
};

export const EV_TEACH = {
  nSoc: 5,                          // SOC 离散为 5 档：0/25/50/75/100 %
  segs: [
    { name: '起点',  type: 'start',  km: 0,  limit: 0 },
    { name: '客户 A', type: 'cust',  km: 66, limit: 72 },
    { name: '客户 B', type: 'cust',  km: 24, limit: 92 },
    { name: '客户 C', type: 'cust',  km: 22, limit: 110 },
    { name: '充电站', type: 'charge', km: 20, limit: 128 },
    { name: '终点',   type: 'end',   km: 24, limit: 155 },
  ],
  baseKwhPerKm: 0.45,               // 教学参数：空载匀速每公里耗电 kWh
  fullKm: 100,                      // 满电续航（教学）——这一段路电是不够的，得充电
  // ★ SOH 联动（横切）：健康度低于阈值 → 可用电量/续航线性打折（老电池更不经用）
  lowSohThreshold: 85,
  lowSohRangeFactor: 0.75,          // 85% 以下：85% 时 100%，65% 时 75%
  loadFactor: 0.25,                 // 满载多耗 25%
  tempFactor: 0.12,                 // 环境温度影响（原「开温控」的常数项，保留兼容）
  fastFactor: 1.28,                 // 快跑多耗 28%
  slowChg: 1, fastChg: 2,           // 一次充电涨 SOC 档数
  slowChgMin: 12, fastChgMin: 18,   // 充电耗时（分钟）
  vSlow: 50, vFast: 70,             // 匀速 / 快跑 km/h
  latePenalty: 40,                  // 每超时 1 分钟罚 40 分
  tripPenalty: 200,                 // 抛锚（中途电量归零）罚 200 分
  kwhPrice: 1.2,                    // 教学电价 元/kWh
  // ---- 冷链增补参数（教学参数，非真实标定）----
  cargo: 'dry',                     // 货类：dry / fresh / frozen / pharma
  ambTemp: 30,                      // 环境温度 ℃（教学）
  reeferCoeff: 0.12,                // P_reefer = 冷链功率基准 × ΔT 系数（每 1℃ 温差）
  reeferDoorKwh: 0.35,              // 每次开门热冲击的等效耗电（kWh）——按次数累加
  doorOpen: 0,                      // 开门次数（沿程累计，由每段的装卸触发）
  tempState: null,                  // {c: 厢温} 初始由货类窗口中点决定，可被「预冷」影响
  preCool: false,                   // 是否预冷（谷电先买冷量）
};

export function makeEV(overrides) {
  const cfg = Object.assign({}, EV_TEACH, overrides || {});
  const nS = cfg.nSoc;
  const segs = cfg.segs;
  const nSeg = segs.length - 1;        // 5 段路
  const step = 100 / (nS - 1);         // 每档 = 25 %

  // 每段路的行驶耗电（用 % 表示）：base × 距离 × (1+载重) × (1+温控) × (快跑?)
  function usePct(segIdx, fast, load, temp) {
    const f = (1 + (load ? cfg.loadFactor : 0)) * (1 + (temp ? cfg.tempFactor : 0)) * (fast ? cfg.fastFactor : 1);
    const kwh = cfg.baseKwhPerKm * segs[segIdx + 1].km * f;
    return kwh / cfg.fullKm * 100;
  }
  function kwhOf(segIdx, fast, load, temp) {
    const f = (1 + (load ? cfg.loadFactor : 0)) * (1 + (temp ? cfg.tempFactor : 0)) * (fast ? cfg.fastFactor : 1);
    return cfg.baseKwhPerKm * segs[segIdx + 1].km * f;
  }
  // 匀速 / 快跑各自的行驶分钟
  function driveMin(segIdx, fast) {
    const km = segs[segIdx + 1].km;
    return Math.ceil(km / (fast ? cfg.vFast : cfg.vSlow) * 60);
  }

  /* ---------------- 冷链：制冷功率 × 时间（时间积分项） ---------------- */
  // P_reefer（kW）= 货类基准功率 × (1 + ΔT 系数 × (环境温度 - 窗口上限))
  //   ΔT = 环境温度 - 货类窗口的上限；普货没有窗口 → P=0
  function cargoDef() { return COLD_CARGO[cfg.cargo] || COLD_CARGO.dry; }
  function pReeferKw() {
    const cd = cargoDef();
    if (!cd.window) return 0;
    const dT = Math.max(0, cfg.ambTemp - cd.window[1]);
    return cd.p * (1 + cfg.reeferCoeff * dT);
  }
  // 一个「时间项」：在某段时间 tMin 分钟内，制冷额外耗多少 kWh
  //   = P_reefer × (tMin/60) + 开门热冲击次数 × reeferDoorKwh
  function reeferKwh(tMin, doors) {
    return pReeferKw() * (tMin / 60) + (doors || 0) * cfg.reeferDoorKwh;
  }
  // 冷链总电耗（kWh）：E_drive + P_reefer × t_elapsed + 开门热冲击
  function totalKwh(segIdx, fast, load, temp, tMin, doors) {
    return kwhOf(segIdx, fast, load, temp) + reeferKwh(tMin, doors);
  }

  /* ---------------- 温度状态：厢温是否在窗口内 ---------------- */
  // 简化：初始厢温 = 窗口中点（若预冷则贴近下限）；随关门 / 开门变化：
  //   关门时靠制冷「压」在窗口内；开门时上升 dT_open；ΔT 越大开门热冲击越猛。
  // 这段给「断链硬约束」用：药品必须全程在窗口内，越界直接判不可行（阶跃损失，非平滑惩罚）。
  function startTemp(preOverride) {
    const cd = cargoDef();
    if (!cd.window) return null;
    const [lo, hi] = cd.window;
    const pc = (preOverride != null) ? !!preOverride : cfg.preCool;
    return pc ? lo + 1 : (lo + hi) / 2;
  }
  // 一段路后的厢温（℃）与是否越界
  // 简化模型：厢温在窗口内被冷机「拉」住；漂移与环境温度无关（教学），
  // 只有「开门」或「长时间停驻（非行驶）」才会把厢温顶出窗口。
  function tempAfter(segIdx, cur, doorsOpen, preOverride) {
    const cd = cargoDef();
    if (!cd.window) return { t: null, ok: true };
    let t = cur == null ? startTemp(preOverride) : cur;
    // 关门时冷机把它稳在窗口中点附近（小幅回归，不漂）
    const mid = (cd.window[0] + cd.window[1]) / 2;
    t = t + (mid - t) * 0.2;              // 向中点回归 20%（冷机在压）
    // 开门热冲击：每次开门抬一点；预冷后（蓄冷）冲击小 40%
    const pc = (preOverride != null) ? !!preOverride : cfg.preCool;
    if (doorsOpen > 0) t = t + 0.8 * doorsOpen * (pc ? 0.6 : 1);
    const ok = t >= cd.window[0] && t <= cd.window[1];
    return { t, ok };
  }

  // 可行性 + 成本：给一条「每段动作」序列，算出总成本（迟到 + 电量 + 时间 + 电费）
  //   冷链下：电耗包含 P_reefer × 时间（时间积分项），并与温度窗口硬约束直接挂钩。
  // ★ SOH 联动（可选）：opts = { fleetSoh } —— 车的电池健康度（%）。
  //   SOH < lowSohThreshold（85%）→ 可用电量打折（线性：85% 时 100%，65% 时 75%），
  //   等效于「满电可跑里程 fullKm 变小」：原来 100% 可跑 fullKm，现在只剩 fullKm × sohF。
  //   → 同一套动作下更容易抛锚，最优动作会变（被迫更早充电 / 少快跑）。
  //   不传 opts 时与原行为完全一致（向后兼容）。
  function evaluate(acts, load, temp, cargoOpt, doorsOpt, preCoolOpt, opts) {
    const prevCargo = cfg.cargo, prevDoors = cfg.doorOpen, prevPre = cfg.preCool, prevFull = cfg.fullKm;
    const prevPreRaw = cfg.preCool;
    if (cargoOpt) cfg.cargo = cargoOpt;
    if (doorsOpt != null) cfg.doorOpen = doorsOpt;
    if (preCoolOpt != null) cfg.preCool = !!preCoolOpt;
    // ★ 逐段开关（画布内）：doorSeq[k] = 第 k 段开门次数；preCoolSeq[k] = 第 k 段是否预冷（在该段开始时一次性耗电）
    const doorSeq = (opts && opts.doorSeq) || null;
    const preCoolSeq = (opts && opts.preCoolSeq) || null;
    // 逐段开启后，用数组覆盖全局的 doorOpen / preCool（让 pReeferKw / tempAfter 都按「这一段」算）
    if (doorSeq) cfg.doorOpen = 0;          // 逐段：默认每段 0 次，由 doorsNow 覆盖
    if (preCoolSeq) cfg.preCool = false;     // 逐段：默认不预冷，由 preSeg 覆盖
    if (opts && opts.fleetSoh != null) {
      const soh = opts.fleetSoh;
      const sohF = (soh < cfg.lowSohThreshold) ? (cfg.lowSohRangeFactor + (1 - cfg.lowSohRangeFactor) * Math.max(0, Math.min(1, (soh - 65) / (cfg.lowSohThreshold - 65)))) : 1;
      // 老电池跑同样 100 km 要多耗电（可用能量少 → 每公里折成更多 % SOC）
      cfg.fullKm = prevFull * sohF;
    }
    let socPct = 100, t = 0, late = 0, kwh = 0, minSoc = 100, feasi = true, chargeUsed = 0;
    // 注：谷电预冷的一次性耗电（0.6 kWh）在循环里「第一段开始时」记一次（全局与逐段同一口径）
    let tempState = startTemp(), tempOk = true, tempViol = [];
    const socTrace = [100];
    for (let seg = 0; seg < nSeg; seg++) {
      let a = acts[seg] || 'slow';
      const atStation = segs[seg].type === 'charge';
      if ((a === 'slowChg' || a === 'fastChg') && !atStation) { a = 'slow'; }
      // 充电：时间与电量都涨，但这段时间制冷照样耗电（充电时间 ≠ 休息时间）
      if (a === 'slowChg' || a === 'fastChg') {
        const add = (a === 'slowChg' ? cfg.slowChg : cfg.fastChg) * step;
        socPct = Math.min(100, socPct + add);
        t += a === 'slowChg' ? cfg.slowChgMin : cfg.fastChgMin;
        chargeUsed++;
      }
      const fast = a === 'fast';
      const driveMinNow = driveMin(seg, fast);
      const tSeg = driveMinNow + ((a === 'slowChg' || a === 'fastChg') ? (a === 'slowChg' ? cfg.slowChgMin : cfg.fastChgMin) : 0);
      // 冷链：这一段「时间」里制冷持续耗电（时间积分项）
      // ★ 逐段开关（画布内）：doorSeq 覆盖「这一段开几次门」；preCoolSeq 在该段开始时一次性预冷
      let doorsNow = cfg.doorOpen || 0;
      if (doorSeq) doorsNow = doorSeq[seg] || 0;
      let preSeg = preCoolSeq ? !!preCoolSeq[seg] : prevPreRaw;   // 这一段：逐段数组 or 全局
      // 预冷蓄冷状态是「累积」的：预冷过（第 0 段）→ 之后各段仍在蓄冷，直到没预冷；只要本段或此前预冷过就作数
      const preState = preCoolSeq ? preSeg : prevPreRaw;
      if (preSeg && seg === 0) { kwh += 0.6; socPct -= 0.6 / cfg.fullKm * 100; }   // 预冷：一次性耗电记在第一段
      const preBeforeSeg = cfg.preCool;
      cfg.preCool = preState;                          // 这一段：让 pReeferKw / startTemp / tempAfter 读到「这一段」的预冷状态
      const reeferAdd = pReeferKw() * (tSeg / 60) + (doorsNow > 0 ? doorsNow * cfg.reeferDoorKwh : 0);
      socPct -= usePct(seg, fast, load, temp);
      kwh += kwhOf(seg, fast, load, temp) + reeferAdd;
      if (socPct < 0) { feasi = false; }
      minSoc = Math.min(minSoc, socPct);
      t += driveMinNow;
      if (t > segs[seg + 1].limit) late += (t - segs[seg + 1].limit);
      // 温度硬约束：越界（药品直接不可行；生鲜/冷冻也越界）
      const tt = tempAfter(seg, tempState, doorsNow, preState);
      if (!tt.ok) { tempOk = false; tempViol.push(seg); }
      tempState = tt.t;
      cfg.preCool = preBeforeSeg;                     // 还原，别让下一段读到错的
      socTrace.push(Math.max(0, socPct));
    }
    const lateCost = late * cfg.latePenalty;
    const tripCost = minSoc < 0 ? cfg.tripPenalty : 0;
    const cost = lateCost + tripCost + kwh * cfg.kwhPrice;
    // 冷链断链 = 不可逆阶跃损失（不参与平滑惩罚）：药品直接判不可行
    const chainBreach = !tempOk;
    const feasible = feasi && late === 0 && !(chainBreach && cargoDef().window);
    const out = { cost, late, lateCost, tripCost, kwh, t, socPct, minSoc, feasible, acts, socTrace, chargeUsed,
      tempState, tempOk, tempViol, chainBreach, doors: cfg.doorOpen || 0, cargo: cfg.cargo };
    cfg.cargo = prevCargo; cfg.doorOpen = prevDoors; cfg.preCool = prevPre; cfg.fullKm = prevFull;
    return out;
  }

  // 真答案：枚举 4^nSeg 条动作序列 → 取成本最小的（规模小，直接穷举，不依赖任何库）
  const ALLA = ['slow', 'fast', 'slowChg', 'fastChg'];
  function bruteForce(load, temp, cargoOpt, doorsOpt, preCoolOpt, opts) {
    let best = null;
    const acts = new Array(nSeg);
    const total = Math.pow(ALLA.length, nSeg);
    for (let i = 0; i < total; i++) {
      let x = i;
      for (let k = 0; k < nSeg; k++) { acts[k] = ALLA[x % ALLA.length]; x = Math.floor(x / ALLA.length); }
      const r = evaluate(acts.slice(), load, temp, cargoOpt, doorsOpt, preCoolOpt, opts);
      if (r.feasible && (!best || r.cost < best.cost)) best = r;
    }
    return best;
  }

  /* ---------------- Q 表（小规模对照：状态 = SOC 档 × 段号 × 累计时段档） ---------------- */
  // 时间不是状态就学不会「快一点」，所以把「该段的截止时间」也当成离散状态：deadline 档 0..5
  const ACTS = ['slow', 'fast', 'slowChg', 'fastChg'];
  const nD = 6;                              // 截止时间档：0..5
  const nSt = nS * nSeg * nD;
  const stIdx = (socIdx, seg, dIdx) => (socIdx * nSeg + seg) * nD + (dIdx || 0);
  // Q 表只在「离散 SOC 档」上转：真实的 SOC 先四舍五入到最近的档（这就是离散化的代价）
  function socPctToIdx(pct) { return Math.max(0, Math.min(nS - 1, Math.round(pct / step))); }
  // 段序号 → 截止时间档（0=不急, 越大越紧）——只用来给 Q 表一个「现在赶不赶」的提示
  const DEADLINE = segs.map((g, i) => g.limit || 0);
  // 时限档：按「此刻是否已经过了该段时间的一半」给一个粗粒度提示
  function deadlineIdx(seg, elapsed) { const L = DEADLINE[seg + 1] || 1; return elapsed > L ? 5 : elapsed > L * 0.8 ? 3 : elapsed > L * 0.5 ? 1 : 0; }

  function runQ(eps, iters, opts) {
    opts = opts || {};
    const hitDeadline = opts.timeAware !== false;   // true=时间进状态；false=时间不进状态（旧做法）
    const rnd = rng(2027);
    const Q = new Float32Array(nSt * ACTS.length);
    for (let i = 0; i < Q.length; i++) Q[i] = (rnd() - 0.5) * 1.0;
    const alpha = 0.25, gamma = 0.9;
    const qval = (s, a) => Q[s * ACTS.length + a];
    const avail = (seg) => ACTS.filter((aa) => !(segs[seg].type !== 'charge' && (aa === 'slowChg' || aa === 'fastChg')));
    for (let it = 0; it < iters; it++) {
      let socIdx = nS - 1, seg = 0, elapsed = 0, dIdx = 0;
      while (seg < nSeg) {
        const s = stIdx(socIdx, seg, hitDeadline ? dIdx : 0);
        const av = avail(seg); let ai;
        if (rnd() < eps) ai = Math.floor(rnd() * ACTS.length);
        else { let bv = -Infinity; ai = 0; for (let k = 0; k < ACTS.length; k++) { const v = qval(s, k); if (v > bv) { bv = v; ai = k; } } }
        if (!av.includes(ACTS[ai])) { // 非法动作（非充电站充电）→ 当成慢走
          const avi = av.map((aa) => ACTS.indexOf(aa)); ai = avi[Math.floor(rnd() * avi.length)];
        }
        const a = ACTS[ai];
        // 状态转移
        let socPct = (socIdx / (nS - 1)) * 100;
        if (a === 'slowChg' || a === 'fastChg') socPct = Math.min(100, socPct + (a === 'slowChg' ? cfg.slowChg : cfg.fastChg) * step);
        const fast = a === 'fast';
        socPct -= usePct(seg, fast, false, false);
        const nsocIdx = socPctToIdx(socPct);
        // 奖励 = 负的「本段成本 + 迟到罚 + 抛锚罚」
        const tseg = driveMin(seg, fast) + (a === 'slowChg' ? cfg.slowChgMin : a === 'fastChg' ? cfg.fastChgMin : 0);
        elapsed += tseg;
        const limit = DEADLINE[seg + 1];
        let r = -kwhOf(seg, fast, false, false) * cfg.kwhPrice;
        r -= (a === 'slowChg' ? cfg.slowChgMin : a === 'fastChg' ? cfg.fastChgMin : 0) * 0.1;
        r -= Math.max(0, elapsed - limit) * cfg.latePenalty;
        if (socPct < -6) r -= cfg.tripPenalty;
        const nseg = seg + 1;
        const nd = hitDeadline ? deadlineIdx(nseg, elapsed) : 0;
        let target = r;
        if (nseg < nSeg) {
          const s2 = stIdx(nsocIdx, nseg, nd);
          let mx = -Infinity;
          for (const aa of avail(nseg)) mx = Math.max(mx, qval(s2, ACTS.indexOf(aa)));
          target = r + gamma * mx;
        }
        Q[s * ACTS.length + ai] += alpha * (target - qval(s, ai));
        socIdx = nsocIdx; seg = nseg; dIdx = nd;
      }
    }
    // 用学到的 Q 表贪心出策略：按真实连续 SOC 走，查表用「最近的 SOC 档 + 时间档」
    const plan = []; let socPct = 100, seg = 0, elapsed = 0;
    while (seg < nSeg) {
      const s = stIdx(socPctToIdx(socPct), seg, hitDeadline ? deadlineIdx(seg, elapsed) : 0);
      const av = avail(seg);
      let bestA = av[0], bv = -Infinity;
      for (const aa of av) { const v = Q[s * ACTS.length + ACTS.indexOf(aa)]; if (v > bv) { bv = v; bestA = aa; } }
      plan.push(bestA);
      if (bestA === 'slowChg' || bestA === 'fastChg') { socPct = Math.min(100, socPct + (bestA === 'slowChg' ? cfg.slowChg : cfg.fastChg) * step); elapsed += bestA === 'slowChg' ? cfg.slowChgMin : cfg.fastChgMin; }
      socPct -= usePct(seg, bestA === 'fast', false, false);
      elapsed += driveMin(seg, bestA === 'fast');
      seg++;
    }
    return plan;
  }

  return { cfg, nSeg, nS, segs, ACTS, usePct, kwhOf, driveMin, evaluate, bruteForce, stIdx, runQ, totalQStates: nSt, step, COLD_CARGO, pReeferKw, reeferKwh };
}

/*---------------------------------------------------------------------------
   28 · 几辆车抢 2 个桩（路线 C · 电动化车队）
   4 辆车各有交付时限与电量缺口，2 个充电桩（同一时刻一个桩只能一辆车）。
   要做的事：决定「每辆车用哪个桩、哪个时段充电」，让总费用最小：
     高峰电价贵、超时交付罚、桩冲突/排不开罚。
   硬约束由穷举行调度保证（不做惩罚项碰运气）；GA 只作「够好解」的对照。
   规模：4 车 × 2 桩 × 5 时段 = 10 个「桩-时段」格子（每格最多 1 车）。
   教学参数，非真实标定。
--------------------------------------------------------------------------- */
export const EV_CHG = {
  nSlots: 6,                                   // 6 个时段，每段 30 分钟（22:30 → 01:30）
  slots: [
    { t: 0, label: '22:30' }, { t: 1, label: '23:00' }, { t: 2, label: '23:30' },
    { t: 3, label: '00:00' }, { t: 4, label: '00:30' }, { t: 5, label: '01:00' },
  ],
  // 峰谷电价（元/kWh，教学：深谷 0.30 / 平段 0.65 / 峰 1.01，只取夜里的相邻几段）
  //   22:30-23:00 平 → 23:00-01:00 深谷 → 01:00-01:30 平 → 01:30-02:00 峰（示例）
  price: [0.65, 0.30, 0.30, 0.30, 0.65, 1.01],
  // 需量电费（元/kW·月，教学：安徽最大需量 48 元/kW·月）——按「同一时段同时充电的桩数 × 单车功率」算最大需量
  demandPrice: 48,
  // 一晚 24 小时按 30 天折算：需量 ¥/月 ÷ 30 天 → 这一晚的需量成本
  demandFactor: 1 / 30,
  // 每辆车：要充几个时段（每次 30 分钟）、最晚几点得充完（按 00:00 起算的时段序号）、功率 kW
  // ★ SOH（电池健康度）：健康度低的电池不许「满功率快充」——充电功率按 soh 打折，实际充入的电量变少，
  //   于是「need 个时段也充不满」→ 要更早排、花更多时段。这就是「健康进调度」。
  trucks: [
    { id: 'T1', name: '1 号车', need: 2, deadline: 2, kw: 60, soh: 95 },
    { id: 'T2', name: '2 号车', need: 1, deadline: 4, kw: 60, soh: 88 },
    { id: 'T3', name: '3 号车', need: 2, deadline: 4, kw: 60, soh: 72 },   // 健康度偏低：限功率
    { id: 'T4', name: '4 号车', need: 1, deadline: 3, kw: 60, soh: 93 },
  ],
  // 健康度 < 85 的电池：充电功率打折（教学：每低 1% 打 0.8 折……简化为 0.8 倍充电量）
  lowSohThreshold: 85,
  lowSohChargeFactor: 0.8,
  chargers: ['桩 A', '桩 B'],
  latePenalty: 120,       // 每超 1 个时段（30 分钟）罚 120 元（教学）
  kwhPerSlot: 30,         // 每个充电时段充入的电量 kWh（教学：60kW × 0.5h）
};

export function makeChgSchedule(overrides) {
  const cfg = Object.assign({}, EV_CHG, overrides || {});
  const nT = cfg.trucks.length, nC = cfg.chargers.length, nS = cfg.nSlots;

  // 方案 = 每辆车一个「谁在哪个时段、哪个桩」：{c, start}（连续占 need 个时段）
  function evaluate(plan) {
    const occ = Array.from({ length: nC }, () => new Array(nS).fill(null)); // occ[桩][时段] = 车序号
    let conflict = 0, outOfRange = 0;
    for (let i = 0; i < nT; i++) {
      const p = plan[i], need = cfg.trucks[i].need;
      for (let k = 0; k < need; k++) {
        const s = p.start + k;
        if (s >= nS || p.c < 0 || p.c >= nC) { outOfRange++; continue; }
        if (occ[p.c][s] !== null) conflict++; else occ[p.c][s] = i;
      }
    }
    let late = 0; const lateBy = [];
    for (let i = 0; i < nT; i++) {
      const end = plan[i].start + cfg.trucks[i].need;
      if (end > cfg.trucks[i].deadline) { late += (end - cfg.trucks[i].deadline) * cfg.latePenalty; lateBy.push({ i, d: end - cfg.trucks[i].deadline }); }
    }
    // 电费：每个被占用的时段 → kwhPerSlot × 该时段电价
    // 健康度低的电池：充电功率打折 → 同一时段实际充进的电量更少（但费用按电量算）
    let elec = 0, nOcc = 0, lowSoh = 0;
    for (let c = 0; c < nC; c++) for (let s = 0; s < nS; s++) {
      if (occ[c][s] !== null) {
        const tk = cfg.trucks[occ[c][s]];
        const f = (tk.soh != null && tk.soh < cfg.lowSohThreshold) ? cfg.lowSohChargeFactor : 1;
        elec += cfg.kwhPerSlot * f * cfg.price[s]; nOcc++;
        if (f < 1) lowSoh++;
      }
    }
    // 需量电费：同一时段「同时充电的桩数 × 单车功率」取最大 → 最大需量 kW
    //   ¥ = 最大需量 × 需量单价（48 元/kW·月）× 1/30（按一晚摊）
    let maxKw = 0;
    for (let s = 0; s < nS; s++) {
      let kw = 0;
      for (let c = 0; c < nC; c++) if (occ[c][s] !== null) kw += cfg.trucks[occ[c][s]].kw || 60;
      if (kw > maxKw) maxKw = kw;
    }
    const demand = maxKw * cfg.demandPrice * cfg.demandFactor;
    const totalCost = elec + late + demand;
    return { occ, conflict, outOfRange, late, lateBy, elec, lowSoh, demand, maxKw, totalCost, feasible: conflict === 0 && outOfRange === 0, plan };
  }

  // 穷举：方案数 = Π 每辆车自由选项数（很小，直接全搜）
  function bruteForce() {
    const options = [];
    for (let i = 0; i < nT; i++) {
      const need = cfg.trucks[i].need, opts = [];
      for (let c = 0; c < nC; c++) for (let s = 0; s <= nS - need; s++) opts.push({ c, start: s });
      options.push(opts);
    }
    let best = null, bestAny = null;
    const plan = new Array(nT);
    const rec = (i) => {
      if (i === nT) {
        const r = evaluate(plan.slice());
        if (r.feasible && (!best || r.totalCost < best.totalCost)) best = r;
        if (!bestAny || r.totalCost < bestAny.totalCost) bestAny = r;
        return;
      }
      for (const o of options[i]) { plan[i] = o; rec(i + 1); }
    };
    rec(0);
    const totalCombos = options.reduce((a, o) => a * o.length, 1);
    // 同时统计「有多少种排法满足硬约束（无桩冲突）」
    let feasCount = 0;
    const rec2 = (i) => {
      if (i === nT) { if (evaluate(plan.slice()).feasible) feasCount++; return; }
      for (const o of options[i]) { plan[i] = o; rec2(i + 1); }
    };
    // 注：为避免重复递归两遍，这里只算 feasCount 一次
    rec2(0);
    return { best, bestAny, totalCombos, feasCount };
  }

  /* ---------------- GA 对照：够好解（带惩罚，求「松约束」版本的近似） ---------------- */
  // 基因 = 每辆车的 {c, start}；适应度 = −(电费 + 迟到 + 冲突罚 + 越界罚)
  function randPlan(rnd) {
    return cfg.trucks.map((t) => ({ c: Math.floor(rnd() * nC), start: Math.floor(rnd() * (nS - t.need + 1)) }));
  }
  function gaRun(iters, seed) {
    const rnd = rng(seed || 12345);
    const POP = 40;
    let pop = [];
    for (let i = 0; i < POP; i++) pop.push(randPlan(rnd));
    const fit = (p) => { const r = evaluate(p); return -(r.totalCost + r.conflict * 999 + r.outOfRange * 500); };
    let best = pop[0], bestF = -Infinity;
    for (let it = 0; it < iters; it++) {
      const scored = pop.map((p) => ({ p, f: fit(p) })).sort((a, b) => b.f - a.f);
      if (scored[0].f > bestF) { bestF = scored[0].f; best = scored[0].p; }
      const next = [scored[0].p, scored[1].p];
      while (next.length < POP) {
        const a = scored[Math.floor(rnd() * Math.min(6, POP))].p, b = scored[Math.floor(rnd() * Math.min(6, POP))].p;
        const child = a.map((pa, i) => (rnd() < 0.5 ? { c: pa.c, start: pa.start } : { c: b[i].c, start: b[i].start }));
        if (rnd() < 0.25) { const k = Math.floor(rnd() * nT); const t = cfg.trucks[k]; child[k] = { c: Math.floor(rnd() * nC), start: Math.floor(rnd() * (nS - t.need + 1)) }; }
        next.push(child);
      }
      pop = next;
    }
    return { plan: best, res: evaluate(best) };
  }

  return { cfg, nT, nC, nS, evaluate, bruteForce, gaRun };
}

/*---------------------------------------------------------------------------
   29 · 带电量的路线（E-VRP，路线 C · 电动化车队）
   6 个客户要送，一辆电车从仓库出发。
   目标：跑完所有客户、电量不归零、总成本（里程 + 充电罚）最低。
   和实验 14 的区别：14 是「禁行路网 + 绕路」，29 是「电量不够就得先绕去充电站」。
   主工具：穷举（6! = 720 条路线全试，能核对）；对照：最近邻贪心（更短视）。
   规模很小，真答案直接穷举。
   教学参数，非真实标定。
--------------------------------------------------------------------------- */
export const EV_VRP = {
  depot: { x: 0, y: 0 },
  vKmh: 50,                    // 平均速度 km/h（冷链下「最短里程」≠「最短时间」→ 分开算）
  chargeTimeMin: 18,           // 一次充电耗时（分钟）
  serviceMin: 8,               // 每个客户驻留（开门/装卸）分钟
  // release = 最早可服务分钟（先到要等）；due = 最晚到达分钟（晚到按分钟罚，硬时间窗）
  //   ★ 没有 due 就不叫「时间目标」：时间 = 里程 ÷ 常数，分叉全靠一个 release 巧劲。
  //   A 上午 11:10 前、D 10:55 前、F 11:25 前要到；其余客户没时限。
  //   → 三个目标各走不同路线：里程 46.6 km / 时间 51.8 km 但 114 分 / 成本 48.8 km 且 0 迟到。
  customers: [
    { id: 'A', x: 6,  y: 2,  release: 0,  due: 70 },
    { id: 'B', x: 10, y: 6,  release: 0,  due: null },
    { id: 'C', x: 3,  y: 8,  release: 0,  due: null },
    { id: 'D', x: 7,  y: 9,  release: 0,  due: 55 },
    { id: 'E', x: 12, y: 2,  release: 0,  due: null },
    { id: 'F', x: 14, y: 8,  release: 40, due: 85 },
  ],
  latePenalty: 0.8,             // 晚到 1 分钟的成本（元/分）——和 1 元/km 同一「元」口径，可直接相加
  station: { x: 8, y: 4 },      // 中途唯一的充电站（可以经过，也可以不经过）
  range: 40,                    // 满电可跑里程（教学）——不够跑全程，必须中途充电
  chargeAdd: 0.8,               // 到站充一次，电量补满 80%
  chargePenalty: 12,            // 充电罚（时间成本，元）—— 只作成本
  speedCostPerKm: 1,            // 每公里成本
  // ★ SOH 联动（横切）：健康度低于阈值 → 有效续航打折（老电池满电跑不到标称）
  lowSohThreshold: 85,
  lowSohRangeFactor: 0.75,      // 85% 以下：满电可跑里程 ×0.75（教学简化）
};

export function makeEvVrp(overrides) {
  const cfg = Object.assign({}, EV_VRP, overrides || {});
  const pts = [cfg.depot].concat(cfg.customers);       // 0 = 仓库, 1..6 = 客户
  const n = cfg.customers.length;
  const station = cfg.station;

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  const D = pts.map((a) => pts.map((b) => dist(a, b)));

  // 给一条「客户顺序 + 是否回充电站」的路线，算 总成本/是否可行
  // route = [1..6 的排列]；useStation = 是否在电量不足时绕去充电站
  // 客户时间窗（release = 最早可服务分钟）；冷链下「先到要等」→ 里程最短 ≠ 时间最短
  // ★ SOH 联动（可选）：opts = { fleetSoh } —— 车队的电池健康度（%）。
  //   SOH < lowSohThreshold（85%）→ 有效续航线性打折：0.75 + 0.25×(SOH−65)/(85−65)。
  //   85% 时 100%，65% 时 75%；SOH 越低越吃紧（老电池满电跑不到标称里程）。
  //   ① 续航打折 ② 充电间隔变短 ③ 「最便宜的那条路」会换 → 里程目标/时间目标的最优解都跟着动。
  //   不传 opts 时与原行为完全一致（向后兼容）。
  //   （口径：教学简化；真实 SOH 对续航的影响还取决于温度、放电倍率、可用 SOC 窗口，这里只取「线性打折」一项。）
  function evaluate(order, useStation, opts) {
    const o = opts || {};
    const soh = (o.fleetSoh != null) ? o.fleetSoh : 100;
    const sohF = (soh < cfg.lowSohThreshold) ? (cfg.lowSohRangeFactor + (1 - cfg.lowSohRangeFactor) * Math.max(0, Math.min(1, (soh - 65) / (cfg.lowSohThreshold - 65)))) : 1;
    const effRange = cfg.range * sohF;      // 本次「满电能跑多少 km」
    let x = cfg.depot.x, y = cfg.depot.y;
    let remain = effRange, total = 0, charged = 0, feasible = true, chargeAt = -1, nCharge = 0;
    let tMin = 0, lateMin = 0;            // 累计时间（分钟）、晚到分钟（> due 的部分）
    for (let k = 0; k < n; k++) {
      const c = cfg.customers[order[k] - 1];
      let d = Math.hypot(c.x - x, c.y - y);
      // 若电量不够到下一个客户，而 useStation：先绕去充电站
      if (d > remain && useStation) {
        const ds = Math.hypot(station.x - x, station.y - y) + Math.hypot(c.x - station.x, c.y - station.y);
        total += ds; x = c.x; y = c.y; remain = effRange * cfg.chargeAdd; charged = 1; chargeAt = k; nCharge++;
        tMin += ds / cfg.vKmh * 60 + cfg.chargeTimeMin;
        // 到客户后若早于窗口 → 等
        if (c.release != null && tMin < c.release) tMin = c.release;
        if (c.due != null && tMin > c.due) lateMin += tMin - c.due;
        tMin += cfg.serviceMin;
        continue;
      }
      if (d > remain) { feasible = false; return { total: total + d + cfg.chargePenalty, km: total + d, timeMin: Math.round(tMin + d / cfg.vKmh * 60), late: lateMin, feasible, charged, chargeAt, nCharge, effRange, x: c.x, y: c.y }; }
      total += d; remain -= d; x = c.x; y = c.y;
      tMin += d / cfg.vKmh * 60;
      if (c.release != null && tMin < c.release) tMin = c.release;   // 等窗口开
      if (c.due != null && tMin > c.due) lateMin += tMin - c.due;     // 晚到 → 计迟到分钟
      tMin += cfg.serviceMin;
    }
    // 回仓库
    const back = Math.hypot(cfg.depot.x - x, cfg.depot.y - y);
    if (back > remain && useStation) { total += Math.hypot(station.x - x, station.y - y) + Math.hypot(cfg.depot.x - station.x, cfg.depot.y - station.y); charged = 1; nCharge++; tMin += cfg.chargeTimeMin; }
    else if (back > remain) { feasible = false; }
    total += back;
    tMin += back / cfg.vKmh * 60;
    // 总成本（元）= 里程 × 1 元/km + 充电罚 12 + 晚到分钟 × 0.8 元/分 —— 同一「元」口径，可直接相加
    return { total: total * cfg.speedCostPerKm + charged * cfg.chargePenalty + lateMin * cfg.latePenalty, km: total,
      timeMin: Math.round(tMin),
      late: lateMin, lateCost: lateMin * cfg.latePenalty,
      feasible, charged, chargeAt, nCharge, effRange };
  }

  // 穷举 6! = 720 条顺序 × 2 种是否用充电站
  // opts = { fleetSoh }（可选，SOH 联动；不传 = 原行为）
  // 穷举 6! = 720 条顺序 × 2 种是否用充电站。
  //   默认按「总成本」选（里程 + 充电罚 + 晚到分钟 × 0.8）；
  //   opts.objective = 'km' → 按里程选（教学里用来对比「只看里程会怎样」）；
  //   opts.objective = 'time' → 按在途时间选（同 bruteForceByTime）。
  //   opts = { fleetSoh, objective }（都可不传）
  function bruteForce(opts) {
    const o = opts || {};
    const obj = o.objective || 'cost';
    const idx = [1, 2, 3, 4, 5, 6];
    let best = null, bestAny = null, bestKm = null;
    const perm = idx.slice();
    const permute = (k) => {
      if (k === n) {
        for (const useSt of [false, true]) {
          const r = evaluate(perm, useSt, o);
          const rec = { order: perm.slice(), useStation: useSt, ...r };
          const key = obj === 'km' ? r.km : obj === 'time' ? r.timeMin : r.total;
          if (r.feasible && (!best || key < (obj === 'km' ? best.km : obj === 'time' ? best.timeMin : best.total))) best = rec;
          if (!bestAny || r.total < bestAny.total) bestAny = rec;
          if (r.feasible && (!bestKm || r.km < bestKm.km)) bestKm = rec;
        }
        return;
      }
      for (let i = k; i < n; i++) { [perm[k], perm[i]] = [perm[i], perm[k]]; permute(k + 1); [perm[k], perm[i]] = [perm[i], perm[k]]; }
    };
    permute(0);
    return { best, bestAny, bestKm, totalCombos: 720 * 2 };
  }

  // 对照目标：按「在途时间」最优（同一套穷举，只是目标函数换成 timeMin）
  function bruteForceByTime(opts) {
    return bruteForce(Object.assign({}, opts || {}, { objective: 'time' })).best;
  }

  // 对照：最近邻贪心（从仓库出发，每次去最近的没去过客户）
  function nearestGreedy() {
    const left = [1, 2, 3, 4, 5, 6]; const order = [];
    let cx = cfg.depot.x, cy = cfg.depot.y;
    while (left.length) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < left.length; i++) {
        const c = cfg.customers[left[i] - 1];
        const d = Math.hypot(c.x - cx, c.y - cy);
        if (d < bd) { bd = d; bi = i; }
      }
      const id = left.splice(bi, 1)[0];
      order.push(id);
      const c = cfg.customers[id - 1]; cx = c.x; cy = c.y;
    }
    return order;
  }

  return { cfg, customers: cfg.customers, station, depot: cfg.depot, evaluate, bruteForce, bruteForceByTime, nearestGreedy, n };
}

/*---------------------------------------------------------------------------
   30 · 电池健康与预警（路线 C · 电动化车队，标题不写 PHM 作术语）
   一辆电车的电池随着「快充次数 / 温度 / 放电深度」慢慢退化（SOH 曲线，教学简化）。
   你要定一个「预警阈值」：SOH 低到多少就预警去检修。
     阈太松 → 误报多（每次检查都停工花钱）→ 总成本高；
     阈太紧 → 漏报多（半路抛锚，大额损失）→ 总成本高。
   于是总成本随阈值先降后升 = U 型，最优阈值就在谷底。
   同时：SOH 偏低的车，调度策略要改（改派短途、限制快充）——这是「健康进调度」。
   教学参数，非真实标定。
--------------------------------------------------------------------------- */
export const EV_PHM = {
  sohStart: 100,              // 新电池 SOH = 100%
  sohStop: 65,                // 低于 65% 算「必须换」的报废线（教学）
  sohWarn: 66,                // 预警阈值下限（sohStop+1 起，给足提前量）
  sohWarnMax: 84,             // 预警阈值上限（从哪扫起）
  defaultThr: 78,             // 默认阈值
  // 简化退化：每次运营周期掉多少 SOH，受三个因素影响
  baseDegrade: 0.07,          // 每个周期基础掉 0.07%
  fastBonus: 0.13,            // 每次快充额外多掉 0.13%
  tempBonus: 0.10,            // 高温多掉 0.10%（如果开高温）
  deepBonus: 0.09,            // 深度放电多掉 0.09%
  // 单体不一致：整包按「最弱的那颗电芯」先到报废线 → 整包寿命缩短约 20%（教学）
  cellSpread: 0.20,
  // 误报与漏报成本（元）
  costFalseAlarm: 110,        // 一次误报：白跑一次检修 + 停工
  costMiss: 1800,             // 一次漏报：半路抛锚，拖车 + 停运
  costCheck: 0,               // 每次检修本身成本（含在误报里）
  // 一个周期有多少辆车？为了算概率，用「一批 100 辆」的例子
  fleetSize: 200,
  // 退化轨迹：从 100% 起，模拟 N 个周期；快充/高温/深放的频率（比例 0~1）
  fastRate: 0.4, tempRate: 0.3, deepRate: 0.3,
  periods: 260,               // 260 个运营周期（教学）
};

export function makeEvPhm(overrides) {
  const cfg = Object.assign({}, EV_PHM, overrides || {});
  function makeRnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  /* ---------- 真实轨迹 ----------
     两种车：
       「健康车」：260 周期后还在 78~90%（不会报废）——阈值一旦设高（>78），它也会被误报。
       「衰减车」：逐步衰减并跌破 sohStop=65% —— 在报废前会经过 66~78 这段「可预警窗口」。
     阈值太低（66 附近）→ 衰减车在窗口末端才碰到阈值 → 报警太晚 → 漏报。
     阈值太高（>78）→ 健康车也被误报 → 白检。
     谷底就在两者之间。 */
  function simulate(seed) {
    const rnd = makeRnd(seed || 20261231);
    const N = cfg.fleetSize;
    const tracks = [];
    for (let i = 0; i < N; i++) {
      const bad = i % 5 < 2 ? rnd() < 0.5 : rnd() < 0.25;   // 大约 35% 衰减车
      let soh = cfg.sohStart;
      const tr = [soh];
      // 健康车：掉得慢，最终停在 78~92
      // 衰减车：掉得快，最终跌破 65
      const per = bad ? 0.24 + 0.09 * rnd() : 0.06 + 0.05 * rnd();
      for (let t = 0; t < cfg.periods; t++) {
        let d = per;
        if (bad && soh < 80) d *= Math.min(3.2, 1.15 + (80 - soh) * 0.14);      // 衰减车越临近窗口掉得越快（临床式崩塌）
        soh -= d * (0.85 + 0.3 * rnd());
        tr.push(Math.max(0, soh));
      }
      tracks.push({ tr });
    }
    return tracks;
  }

  /* ---------- 给定阈值 thr 评价这批车 ---------- *
   * 规则：SOH 跌到 thr 就报警去检修。一天下来有三种结果：
   *   hit  = 报警后确实需要修（后来真的跌破 sohStop）→ 有用
   *   falseAlarm = 报警了但车还行（后来没跌破 sohStop）→ 白检一次，花钱
   *   miss = 没报警，却跌破了 sohStop → 半路抛锚，赔大了
   * 另外单独记账：「报警后隔了几个周期才真跌到报废线」= 提前量。
   */
  function evaluateThreshold(thr, tracks) {
    let hit = 0, falseAlarm = 0, miss = 0, total = 0, leadSum = 0;
    for (const item of tracks) {
      const tr = item.tr;
      const failIdx = tr.findIndex((v) => v <= cfg.sohStop);
      const alarmIdx = tr.findIndex((v) => v <= thr);
      total++;
      if (failIdx < 0) {
        if (alarmIdx >= 0) falseAlarm++;
        continue;
      }
      if (alarmIdx >= 0 && failIdx - alarmIdx >= 4) { hit++; leadSum += (failIdx - alarmIdx); }   // 提前 ≥4 个周期才算「来得及修」
      else miss++;   // 没报警，或报警太晚（提前量不足 4 个周期）——都算来不及修
    }
    // 成本从 0 起：误报白检花钱，漏报抛锚赔大钱。命中不扣钱（它本来就不该花钱）
    const cost = falseAlarm * cfg.costFalseAlarm + miss * cfg.costMiss;
    return { thr, hit, falseAlarm, miss, total, leadAvg: hit ? leadSum / hit : 0, cost };
  }

  function sweep(tracks) {
    const out = [];
    for (let thr = cfg.sohWarn; thr <= cfg.sohWarnMax; thr++) out.push(evaluateThreshold(thr, tracks));
    let best = out[0];
    for (const r of out) if (r.cost < best.cost) best = r;
    return { curve: out, best };
  }

  // 调度联动：按 SOH 档位映射「能跑多远 / 能快充吗」（教学映射）
  function allowFast(soh) { return soh >= 85; }
  function tripKm(soh) { return soh >= 85 ? 180 : soh >= 75 ? 120 : 70; }

  /* ================= PHM 加深 · RUL（剩余寿命）预测 =================
     前面只在「阈值 → 误报/漏报」这一层。PHM 的中间那层是：
       给一条 SOH 历史 → 推断「退化速度」→ 外推「什么时候到报废线 (65%)」→ 还剩几个周期 (RUL)
     两种外推假设：
       线性：每周期掉固定速度（把最近 k 期的平均斜率外推）——简单、但会低估加速退化
       加速：退化在低位加速（指数）——更接近真实（越临近报废掉得越快）
     结论：同一条观测曲线，两种假设给出的 RUL 可能差一倍——这也是 PHM 的难点：
           「预测多准」取决于「你假设的退化模型对不对」。 */
  function rulOf(track, opts) {
    const o = opts || {};
    const sohStop = cfg.sohStop;          // 65 = 报废线
    const k = o.window || 20;             // 用最近 k 期估速度
    const cur = track[track.length - 1];
    const curIdx = track.length - 1;
    if (cur <= sohStop) return { rul: 0, rate: 0, linear: 0, accel: 0, cur };
    // 最近 k 期的平均斜率（每周期掉多少 SOH）
    const from = Math.max(0, curIdx - k);
    const rate = from < curIdx ? (track[from] - cur) / (curIdx - from) : 0;
    // 线性外推：还要 (cur - sohStop) / rate 个周期
    const linear = rate > 1e-6 ? (cur - sohStop) / rate : Infinity;
    // 加速外推：把「越近报废掉得越快」算进去（用最近斜率的放大系数 1.3 近似指数）
    const rateAcc = Math.max(rate, 1e-6) * (o.accel || 1.3);
    const accel = (cur - sohStop) / rateAcc;
    // 按当前速度外推（线性的整数周期）
    const rul = Math.max(0, Math.round(linear));
    return { rul, rate, linear, accel, cur, sohStop };
  }
  // 真答案：从整条轨迹里「下一个跌破 sohStop 的位置」——真正还剩多少周期
  function trueRul(track) {
    const cur = track[track.length - 1];
    if (cur <= cfg.sohStop) return 0;
    for (let i = track.length - 1; i >= 0; i--) if (track[i] <= cfg.sohStop) return 0;
    return null; // 这条轨迹现在没到线（只看未来不可知 → 用整条真轨迹：从当前往后找）
  }
  // 用整条轨迹（含未来，当「真答案」）看当前时刻离报废还有多少期
  //   注意：衰减车如果已经在 at 之前跌破 65（报废了），真答案 = 0（寿命已到）；
  //   若在 at 后才跌到 65 → 返回「还差几期」；若整条都没到 65 → null（健康车）。
  function trueRulAt(track, at) {
    if (track[at] <= cfg.sohStop) return 0;
    for (let i = at + 1; i < track.length; i++) if (track[i] <= cfg.sohStop) return i - at;
    return null; // 这条车到轨迹结束都没报废（健康车）
  }
  // 给一批车：当前 RUL 分布 + 线性/加速 两种预测对比（在「当前时刻 at」）
  function rulBatch(tracks, at) {
    const out = [];
    let sumLin = 0, sumAcc = 0, n = 0, sumTrue = 0, nTrue = 0;
    for (const t of tracks) {
      const r = rulOf(t.tr.slice(0, at + 1));
      const tr = trueRulAt(t.tr, at);
      out.push({ ...r, trueRul: tr });
      if (r.cur > cfg.sohStop) { sumLin += r.linear; sumAcc += r.accel; n++; }
      if (tr != null) { sumTrue += tr; nTrue++; }
    }
    return { list: out, avgLinear: n ? sumLin / n : 0, avgAccel: n ? sumAcc / n : 0, avgTrue: nTrue ? sumTrue / nTrue : 0, n, nTrue };
  }

  return { cfg, simulate, evaluateThreshold, sweep, allowFast, tripKm, rulOf, trueRulAt, rulBatch };
}/*---------------------------------------------------------------------------
   扰动层（第 3 批）· 滚动时域重优化
   给物流链 3 个环节各做一个「扰动 → 重新求解 → 对比成本」的最小演示。
   重规划用同一个穷举求解器（扰动来了就再解一次，不是重新学一个 agent）。
   规模很小，教学用。教学参数，非真实标定。
--------------------------------------------------------------------------- */
export function makeDisturb() {
  /* ============ 环节 A：路线配载（6 客户顺序，扰动 = 客户 B 搬家） ============ */
  const ADDR = {
    customer: [
      { id: 'A', x: 6, y: 2 }, { id: 'B', x: 10, y: 6 }, { id: 'C', x: 3, y: 8 },
      { id: 'D', x: 7, y: 9 }, { id: 'E', x: 12, y: 2 }, { id: 'F', x: 14, y: 8 },
    ],
    depot: { x: 0, y: 0 },
  };
  function routeKm(order, addr) {
    const pts = addr.customer;
    let x = addr.depot.x, y = addr.depot.y, d = 0;
    for (const id of order) { const p = pts[id - 1]; d += Math.hypot(p.x - x, p.y - y); x = p.x; y = p.y; }
    d += Math.hypot(addr.depot.x - x, addr.depot.y - y);
    return d;
  }
  function bestRoute(addr) {
    const idx = [1, 2, 3, 4, 5, 6];
    let best = null, bestD = Infinity;
    const perm = idx.slice();
    const rec = (k) => {
      if (k === 6) { const d = routeKm(perm, addr); if (d < bestD) { bestD = d; best = perm.slice(); } return; }
      for (let i = k; i < 6; i++) { [perm[k], perm[i]] = [perm[i], perm[k]]; rec(k + 1); [perm[k], perm[i]] = [perm[i], perm[k]]; }
    };
    rec(0);
    return { order: best, km: bestD };
  }
  // 扰动：客户 B 搬家 (10,6)→(14,10)：原路线还最优吗？原计划在新地址下要多走多少？
  function disturbRoute() {
    const before = bestRoute(ADDR);
    const after = JSON.parse(JSON.stringify(ADDR));
    after.customer[1] = { id: 'B', x: 19, y: 2 };
    const newBest = bestRoute(after);
    const oldPlanKmAfter = routeKm(before.order, after);
    return { before, after, newBest, oldPlanKmAfter, extra: oldPlanKmAfter - before.km, saved: oldPlanKmAfter - newBest.km, changed: before.order.join() !== newBest.order.join() };
  }

  /* ============ 环节 B：充电排班（2 桩 × 5 时段，扰动 = 桩A时段0 被占） ============ */
  const CHG = {
    nS: 5, nC: 2,
    price: [0.35, 0.30, 0.30, 0.45, 0.60],
    trucks: [
      { id: 'T1', need: 2, deadline: 2, kw: 60 }, { id: 'T2', need: 1, deadline: 4, kw: 60 },
      { id: 'T3', need: 2, deadline: 4, kw: 60 }, { id: 'T4', need: 1, deadline: 3, kw: 60 },
    ],
  };
  function chgEval(plan, cfg, blocked) {
    const occ = Array.from({ length: cfg.nC }, () => new Array(cfg.nS).fill(null));
    let conflict = 0, out = 0;
    for (let i = 0; i < cfg.trucks.length; i++) {
      const p = plan[i], need = cfg.trucks[i].need;
      for (let k = 0; k < need; k++) {
        const sl = p.start + k;
        if (sl >= cfg.nS || p.c < 0 || p.c >= cfg.nC) { out++; continue; }
        if (occ[p.c][sl] !== null) conflict++; else occ[p.c][sl] = i;
      }
    }
    if (blocked) for (const b of blocked) { const [c, sl] = b.split(',').map(Number); if (occ[c][sl] !== null) conflict++; }
    let late = 0;
    for (let i = 0; i < cfg.trucks.length; i++) { const end = plan[i].start + cfg.trucks[i].need; if (end > cfg.trucks[i].deadline) late += (end - cfg.trucks[i].deadline) * 120; }
    let elec = 0; for (let c = 0; c < cfg.nC; c++) for (let sl = 0; sl < cfg.nS; sl++) if (occ[c][sl] !== null) elec += 30 * cfg.price[sl];
    return { feasible: conflict === 0 && out === 0, conflict, late, elec, cost: elec + late };
  }
  function chgBest(cfg, blocked) {
    const options = cfg.trucks.map((t) => { const o = []; for (let c = 0; c < cfg.nC; c++) for (let s = 0; s <= cfg.nS - t.need; s++) o.push({ c, start: s }); return o; });
    let best = null; const plan = new Array(cfg.trucks.length);
    const rec = (i) => {
      if (i === cfg.trucks.length) { const r = chgEval(plan, cfg, blocked); if (r.feasible && (!best || r.cost < best.cost)) best = { plan: plan.map((q) => ({ ...q })), ...r }; return; }
      for (const o of options[i]) { plan[i] = o; rec(i + 1); }
    };
    rec(0);
    return best;
  }
  function disturbCharge() {
    const before = chgBest(CHG, null);
    const blocked = ['0,0'];           // 桩 A 时段 0 被占
    const after = chgBest(CHG, blocked);
    const oldAtBlocked = chgEval(before.plan, CHG, blocked);
    return { before, blocked, after, oldAtBlocked, extra: oldAtBlocked.cost - before.cost, saved: oldAtBlocked.cost - after.cost };
  }

  /* ============ 环节 C：路线配载 + 临时插单（7 个点 · 新增客户 G） ============ */
  // 扰动 = 临时插单：新增客户 G (9, 3)，必须加进路线。
  // 衡量：原路线（按原顺序 6 点）在新客户下要多绕多少；重规划后（7 点重新排）能省多少。
  function disturbInsert() {
    const base = ADDR;
    const G = { id: 'G', x: 9, y: 3 };
    // 原计划路线（对 6 点最优）
    const before = bestRoute(base);
    // 原路线把 G 插在最后 appended
    const oldKm = routeKm(before.order, base);
    // 原路线 + G 放尾部（粗暴接单）
    const appendOrder = before.order.concat([7]);
    const withG = JSON.parse(JSON.stringify(base));
    withG.customer = base.customer.map((p) => ({ ...p })).concat([G]);
    const appendKm = routeKm(appendOrder, withG);
    // 重规划：7! = 5040 全排
    const idx = [1, 2, 3, 4, 5, 6, 7];
    let best = null, bestD = Infinity;
    const perm = idx.slice();
    const rec = (k) => {
      if (k === 7) { const d = routeKm(perm, withG); if (d < bestD) { bestD = d; best = perm.slice(); } return; }
      for (let i = k; i < 7; i++) { [perm[k], perm[i]] = [perm[i], perm[k]]; rec(k + 1); [perm[k], perm[i]] = [perm[i], perm[k]]; }
    };
    rec(0);
    return { before: { order: before.order, km: oldKm }, append: { order: appendOrder, km: appendKm }, best: { order: best, km: bestD }, extra: appendKm - oldKm, saved: appendKm - bestD, newCustomer: G };
  }

  /* ============ 环节 D：时间累积型扰动（冷链特有） ============ */
  // 扰动 = 堵车 30 分钟 / 月台等待 20 分钟 / 开门次数 0→4 / 高温 30℃→38℃：
  // 这几样都「不产生里程」，却让制冷持续耗电（P_reefer × t）+ 开门热冲击 → 要重规划（预冷/改派/推迟）。
  // 用一个极简的「时间积分」模型：E_extra = P_reefer × (Δ堵车分钟/60) + 开门增量 × reeferDoorKwh + 高温系数×ΔT
  function disturbTime() {
    const base = { kw: 2.0, amb: 30, door: 0, delayMin: 0 };   // 药品 2–8℃，基准
    const kwAt = (amb) => base.kw * (1 + 0.12 * Math.max(0, amb - 8));   // ΔT = amb - 窗口上限 8
    const eExtra = (p) => (kwAt(p.amb) * (p.delayMin / 60)) + p.door * 0.35;   // kWh：时间积分项
    const scenario = [
      { key: 'jam',   label: '堵车 30 分钟',   p: { ...base, delayMin: 30 } },
      { key: 'dock',  label: '月台等待 20 分钟', p: { ...base, delayMin: 20 } },
      { key: 'door',  label: '开门次数 0→4',   p: { ...base, door: 4 } },
      { key: 'heat', label: '高温 30→38℃',    p: { ...base, amb: 38, delayMin: 10 } },
    ].map((x) => ({ ...x, kwh: eExtra(x.p) }));
    return { scenario, base: eExtra(base), kwAt: (amb) => kwAt(amb) };
  }

  // ============ 环节 E：连续扰动（30 天累计） ============
  // 真实一天的扰动不是一个「点」，是一串。这里把「路线扰动（客户搬家）」重复 30 天：
  //   策略①「固定计划」：当初排好的路线不改，天天直接套 → 每天走 oldPlanKmAfter
  //   策略②「每次重解」：扰动来了就再穷举一次 → 每天走 newBest
  //   策略③「隔几天重解」：不是每次扰动都重解（重解也有成本）→ 这里取「每 k 天重解一次」
  //   重解成本（计算/调度）按「每次重解 = 0.2 km 的等价代价」计入（教学：这是可争议的假设，可以改）。
  function disturbMany(opts) {
    const o = opts || {};
    const days = o.days || 30;
    const reoptEvery = o.reoptEvery || 1;        // 每 k 天重规划一次
    const reoptCostKm = (o.reoptCostKm != null) ? o.reoptCostKm : 0.2;
    const r = disturbRoute();
    const fixedPerDay = r.oldPlanKmAfter, reoptPerDay = r.newBest.km;
    const nReopt = Math.ceil(days / reoptEvery);
    const fixedTotal = fixedPerDay * days;
    const reoptTotal = reoptPerDay * days + nReopt * reoptCostKm;
    // 每隔 k 天重解：重解后的那天用最优，之后 k-1 天沿用（用 oldApplied 近似）——按周期混合
    const mixTotal = (() => {
      let tot = 0;
      for (let d = 0; d < days; d++) tot += (d % reoptEvery === 0) ? reoptPerDay : fixedPerDay;
      return tot + nReopt * reoptCostKm;
    })();
    return { days, reoptEvery, reoptCostKm, fixedPerDay, reoptPerDay, fixedTotal, reoptTotal, mixTotal, nReopt, saved: fixedTotal - reoptTotal, savedMix: fixedTotal - mixTotal };
  }

  return { ADDR, disturbRoute, CHG, disturbCharge, disturbInsert, disturbTime, disturbMany };
}

/*---------------------------------------------------------------------------
   31 · 运力供给（一天的单子，几辆车跑得完？）
   前 30 个实验都是「一个订单怎么排」，这里换视角：**一批订单 × 一批车 × 一天工时**。
   问题：今天 30 单，8 台车，每台车一天最多跑 8 小时（或 6 单）——够不够？缺几台？
     不够 → 加车（加班/临时租）还是加人？加车成本 vs 迟到/拒单损失。
   模型（教学）：每单 = 1 个「车·小时」；每车每天 8 小时、最多 6 单；超时算加班（成本 ×1.5）。
   主工具：简单算 + 穷举最小的车数；对照：直接按「单量 ÷ 每车单量」估（会低估）。
   教学参数，非真实标定。
--------------------------------------------------------------------------- */
export const FLEET_CAP = {
  orders: 30,                 // 一天的订单数
  trucks: 8,                  // 现有车数
  hoursPerTruck: 8,           // 每车每天工时上限
  maxOrdersPerTruck: 4,       // 每车每天最多单数（装卸/路线物理上限）——8 车 × 4 = 32 单；30 单装得下但很挤，再加单就缺车
  hoursPerOrder: 1.0,         // 每单平均耗时（车·小时）
  overtimeFactor: 1.5,        // 加班车成本倍率（临时租车/加班）
  lateCostPerHour: 40,        // 迟到 1 小时 → 客户罚款成本（元/时）
  costPerTruckDay: 900,       // 一台车一天的成本（元）
};

export function makeFleetCap(overrides) {
  const cfg = Object.assign({}, FLEET_CAP, overrides || {});
  const n = cfg.orders;

  // 给定车数 → 每车分到多少单、各自工时、是否超时、要几台加班 / 迟到多少小时
  function evaluate(trucks) {
    const base = Math.min(trucks, cfg.trucks);       // 已有车
    const extra = Math.max(0, trucks - cfg.trucks);  // 加班/临租车
    const capacity = trucks * cfg.maxOrdersPerTruck;
    const assign = Math.min(n, capacity);            // 能接的单（超出 = 拒单）
    // 平均分单
    const per = trucks > 0 ? assign / trucks : 0;
    const hoursEach = per * cfg.hoursPerOrder;
    const over = Math.max(0, hoursEach - cfg.hoursPerTruck);
    // 成本（元）：已有车 × 一天成本 + 加班/临租车 × 一天成本 × 倍率；超时 → 迟到罚（总超时小时 × 罚率）
    const truckCost = base * cfg.costPerTruckDay + extra * cfg.costPerTruckDay * cfg.overtimeFactor;
    const lateHours = over * trucks;                 // 总超时小时 = 每车超时 × 车数
    const lateCost = lateHours * cfg.lateCostPerHour;
    const total = truckCost + lateCost;
    const feasible = assign >= n;                    // 能接完全部单吗
    return { trucks, base, extra, capacity, assign, per, hoursEach, over, lateHours, truckCost, lateCost, total, feasible, rejected: n - assign };
  }

  // 穷举：给「能接完全部单」的车数集合里，找**成本最低**的车数（不是最少车数）
  //   —— 这个题的真答案是「够用 + 最便宜」：多租一台车能少加班/少迟到，可能反而便宜。
  function bestTrucks() {
    let best = null;
    for (let t = cfg.trucks; t <= n; t++) {
      const r = evaluate(t);
      if (r.feasible && (!best || r.total < best.total)) best = r;
    }
    return best;
  }
  // 够用的最小车数（只看可行性）
  function minTrucks() {
    for (let t = cfg.trucks; t <= n; t++) { const r = evaluate(t); if (r.feasible) return r; }
    return evaluate(n);
  }
  // 对照 1：直接估（单量 ÷ 每车单量）——只算「能不能装下」，不看加班/迟到
  function naive() {
    const need = Math.ceil(n / cfg.maxOrdersPerTruck);
    return evaluate(need);
  }
  // 对照 2：现有 8 车硬跑（不租车）——工时超了就加班（加班小时 × 罚率）；接不完就拒单（拒单损失 = 一单 1200 元）
  function overwork() {
    const r = evaluate(cfg.trucks);
    const lateHours = Math.max(0, r.hoursEach - cfg.hoursPerTruck) * cfg.trucks;
    const rejCost = r.rejected * 1200;                // 拒一单的损失（教学）
    const total = r.truckCost + lateHours * cfg.lateCostPerHour + rejCost;
    return { ...r, lateHours, lateCost: lateHours * cfg.lateCostPerHour, rejCost, total };
  }
  return { cfg, n, evaluate, bestTrucks, minTrucks, naive, overwork };
}



/*---------------------------------------------------------------------------
   AXLE · 轿运车轴荷与重心（板车页 ④）
   板车有 3 个轴：前轴（牵引车）、中轴（挂车前）、后轴（挂车后）—— 教学简化成 3 组轴。
   每辆车放到某个位子，会按「离哪个轴近」把重量分摊到轴上。
   约束：单轴 ≤ 10t；并装双轴 ≤ 18t；重心偏移（左右/前后）不能超出安全带。
   教学参数，非真实标定。
--------------------------------------------------------------------------- */
export const AXLE = {
  axes: [
    { name: '前轴', x: 0.18, cap: 10 },   // 牵引车
    { name: '中轴', x: 0.55, cap: 10 },   // 挂车前
    { name: '后轴', x: 0.85, cap: 10 },   // 挂车后
  ],
  totalCap: 49,       // 总质量限 49t
  // 8 个位子（2 层 × 4 列）的相对位置 x（0=车头，1=车尾）
  slotX: [0.10, 0.30, 0.52, 0.78],
};

export function makeAxle() {
  const cfg = AXLE;
  // 给定「每列放多重的车」（8 个位，单位 t），算每个轴的受力
  function axleLoad(weigh) {
    // weigh: 长度 8（row*4+col），单位吨
    const loads = cfg.axes.map(() => 0);
    for (let i = 0; i < 8; i++) {
      const col = i % 4, w = weigh[i] || 0;
      if (w <= 0) continue;
      const x = cfg.slotX[col];
      // 按距离反比分摊到最近的轴
      let sum = 0; const d = cfg.axes.map((a) => { const dd = Math.abs(a.x - x); sum += 1 / (dd + 0.08); return 1 / (dd + 0.08); });
      cfg.axes.forEach((a, k) => { loads[k] += w * d[k] / sum; });
    }
    const total = loads.reduce((a, b) => a + b, 0);
    const cg = loads.reduce((a, l, k) => a + l * cfg.axes[k].x, 0) / (total || 1);
    const maxOver = cfg.axes.reduce((m, a, k) => Math.max(m, loads[k] - a.cap), 0);
    return { loads: loads.map((v) => Math.round(v * 10) / 10), total: Math.round(total * 10) / 10, cg: Math.round(cg * 100) / 100, maxOver: Math.round(maxOver * 10) / 10, feasible: maxOver <= 0 && total <= cfg.totalCap };
  }
  return { cfg, axleLoad };
}

/*---------------------------------------------------------------------------
   多温区冷链配载（实验 34）
   一辆多温区冷藏车：冷冻区(-18℃) / 冷藏区(0~4℃) / 常温区，各有容积上限。
   6 件货：每件有「必须进的温区」+ 体积 + 卸货点(1/2/3)。
   规则：① 温区必须匹配（冷冻货进冷藏区 = 断链，罚 2000）；
         ② 每个温区容积不超（超了 = 装不下）；
         ③ 同温区内「先卸的靠门」。
   穷举 = 每件货选温区（3^6=729 种）× 判断；贪心 = 按件选最省温区。
--------------------------------------------------------------------------- */
export const MZ_ZONES = [
  { id: 'frozen', name: '冷冻区', temp: -18, cap: 4, color: '#5aa2ff' },
  { id: 'chilled', name: '冷藏区', temp: 2, cap: 5, color: '#35d07f' },
  { id: 'ambient', name: '常温区', temp: 20, cap: 5, color: '#ffb02e' },
];
export const MZ_GOODS = [
  { id: 1, name: '冰淇淋', ok: ['frozen'], vol: 2, drop: 1 },           // 只能冷冻
  { id: 2, name: '冻肉', ok: ['frozen'], vol: 2, drop: 2 },             // 只能冷冻
  { id: 3, name: '鲜奶', ok: ['chilled'], vol: 2, drop: 1 },            // 只能冷藏
  { id: 4, name: '蔬菜', ok: ['chilled'], vol: 3, drop: 3 },            // 只能冷藏
  { id: 5, name: '鲜果汁', ok: ['chilled', 'ambient'], vol: 2, drop: 2 }, // 冷藏/常温都行
  { id: 6, name: '饮料', ok: ['chilled', 'ambient'], vol: 3, drop: 1 }, // 冷藏/常温都行（有弹性，贪心会先塞冷藏）
];

export function makeMultiZone(overrides) {
  const cfg = Object.assign({ zones: MZ_ZONES, goods: MZ_GOODS, mismatchPenalty: 2000 }, overrides || {});
  const zones = cfg.zones, goods = cfg.goods;
  const nZ = zones.length, nG = goods.length;

  // 一个方案：assign[i] = 第 i 件货放进哪个温区（0..nZ-1）
  function evaluate(assign) {
    let mismatch = 0, over = 0;
    const load = zones.map(() => 0);
    const zoneGoods = zones.map(() => []);
    for (let i = 0; i < nG; i++) {
      const z = zones[assign[i]], g = goods[i];
      if (!z) { over++; continue; }
      load[assign[i]] += g.vol;
      if (!g.ok.includes(z.id)) mismatch++;      // 温区不匹配 → 断链
      zoneGoods[assign[i]].push(g);
    }
    for (let k = 0; k < nZ; k++) if (load[k] > zones[k].cap) over += load[k] - zones[k].cap;
    // 卸货顺序（drop）：同一温区内，按 drop 升序（先卸）→ 从门往里摆。
    //   这里算「每件货在温区内的摆放序号」：drop 越小越靠门（序 0 = 最靠门）。
    //   若两件货 drop 相同 → 并列（不影响）。
    const order = zones.map(() => []);
    for (let k = 0; k < nZ; k++) {
      const gs = zoneGoods[k].slice().sort((a, b) => a.drop - b.drop);
      order[k] = gs;               // 已按「先卸靠门」排好（摆放顺序由分配确定）
    }
    const penalty = mismatch * cfg.mismatchPenalty + over * 500;
    const cost = penalty;
    return { load, mismatch, over, penalty, cost, feasible: mismatch === 0 && over === 0, assign: assign.slice(), order };
  }

  // 穷举：每件货 3 个温区 → 3^6 = 729 种
  function bruteForce() {
    let best = null, bestAny = null;
    const a = new Array(nG).fill(0);
    const rec = (i) => {
      if (i === nG) {
        const r = evaluate(a);
        if (!bestAny || r.cost < bestAny.cost) bestAny = r;
        if (r.feasible && (!best || r.cost < best.cost)) best = r;
        return;
      }
      for (let k = 0; k < nZ; k++) { a[i] = k; rec(i + 1); }
    };
    rec(0);
    return { best, bestAny, combos: Math.pow(nZ, nG) };
  }

  // 贪心：每件货挑「当前最空 + 温区匹配」的
  function greedy() {
    const load = zones.map(() => 0);
    const a = [];
    for (let i = 0; i < nG; i++) {
      const g = goods[i];
      // 贪心：只看「第一个允许的温区」，不检查容量（这就是贪心的毛病）
      let pick = zones.findIndex((z) => g.ok.includes(z.id));
      if (pick < 0) pick = 0;
      a.push(pick); load[pick] += g.vol;
    }
    return { assign: a, ...evaluate(a) };
  }

  return { cfg, zones, goods, nZ, nG, evaluate, bruteForce, greedy };
}
