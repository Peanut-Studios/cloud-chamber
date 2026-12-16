// Playtest bot. Plays Cloud Chamber the way a strong human would: at the start of each
// experiment it thinks about where magnets should go by tracing test particles through the
// real physics (advance/outcome from logic.js), then clicks them in one at a time with a
// human reaction delay, flipping the ones that need the other polarity. If the detectors
// fill too slowly it rethinks once and rebuilds its layout.
// Used by tests/playtest.mjs (rules in Node) and tests/smoke.mjs (real clicks in a browser).
import { RULES, SPECIES, WORLD } from './data.js';
import { advance, outcome } from './logic.js';
import { makeRng } from './rng.js';

const DT = RULES.dt;
const FDT = RULES.dt * 2;                     // the search flies test particles at half the frame rate (close enough, twice as fast)
const ANGLES = [-0.86, -0.57, -0.29, 0, 0.29, 0.57, 0.86]; // test launch angles, as fractions of the emitter spread
const SPEEDS = [0.97, 1.03, 0.99, 1.0, 1.01, 0.96, 1.04];  // and a little speed scatter, like the real emitters
const GAMMA_BINS = 4;                        // conversion times per gamma, by quantile of the decay law
const MIN_GAP = 16;                          // keep magnets apart so a click never lands on another one
const FLIGHTS = 9000;                         // test flights per search: counted, not timed, so the bot is deterministic

// ---------- pure planning (exported for the playtest) ----------

// The test particles for a level: {s, x, y, vx, vy, w} charged probes and gamma probes whose
// straight flight is fixed, so their conversion points are worked out once.
export function makeProbes(level) {
  const charged = [];
  const gammas = [];
  for (const e of level.emitters) {
    const ids = Object.keys(e.mix);
    const total = ids.reduce((t, k) => t + e.mix[k], 0);
    for (const s of ids) {
      const rate = e.rate * e.mix[s] / total;
      ANGLES.forEach((f, i) => {
        if (s === 'g' && i % 3) return; // gammas fly straight: three angles are plenty
        const a = e.angle + f * e.spread;
        const v = SPECIES[s].v * SPEEDS[i];
        const pr = { s, x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: rate / (s === 'g' ? 3 : ANGLES.length) };
        if (s === 'g') gammas.push(gammaProbe(level, pr)); else charged.push(pr);
      });
    }
  }
  // Gammas ignore the field: fly each one straight once, then split its weight into
  // "never converts" (lands where it lands) and conversions at quantile times along the way.
  const pairs = [];
  const gammaEnds = [];
  for (const g of gammas) {
    const lam = RULES.pairRate;
    const survive = Math.exp(-lam * g.t);
    gammaEnds.push({ res: g.res, w: g.w * survive });
    for (let k = 0; k < GAMMA_BINS; k++) {
      const q0 = (1 - survive) * k / GAMMA_BINS; const q1 = (1 - survive) * (k + 1) / GAMMA_BINS;
      const t = -Math.log(1 - (q0 + q1) / 2) / lam;
      const n = Math.max(1, Math.round(t / DT));
      const pt = g.path[Math.min(g.path.length - 1, n - 1)];
      const ang = Math.atan2(g.vy, g.vx);
      const w = g.w * (q1 - q0);
      for (const [s, d] of [['em', -1], ['ep', 1]]) {
        const a = ang + d * RULES.pairSplit / 2; const v = SPECIES[s].v;
        pairs.push({ s, x: pt.x, y: pt.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w, t0: t });
      }
    }
  }
  return { charged: charged.concat(pairs), gammaEnds };
}

function gammaProbe(level, pr) {
  const p = { s: 'g', x: pr.x, y: pr.y, px: pr.x, py: pr.y, vx: pr.vx, vy: pr.vy };
  const path = [];
  let res = null; let t = 0;
  while (t < RULES.maxLife) {
    advance(p, [], DT); t += DT;
    path.push({ x: p.x, y: p.y });
    res = outcome(p, level);
    if (res) break;
  }
  return { path, res, t, w: pr.w, vx: pr.vx, vy: pr.vy };
}

// Flight of one charged probe through a layout: the outcome, or null if it dies of old age.
export function fly(pr, mags, level) {
  const p = { s: pr.s, x: pr.x, y: pr.y, px: pr.x, py: pr.y, vx: pr.vx, vy: pr.vy };
  const tmax = RULES.maxLife - (pr.t0 || 0);
  for (let t = 0; t < tmax; t += FDT) {
    advance(p, mags, FDT);
    const r = outcome(p, level);
    if (r) return r;
  }
  return null;
}

// Net fill rate of each detector (correct hits minus penalties, particles per second).
export function rates(level, probes, mags) {
  const good = level.detectors.map(() => 0);
  const bad = level.detectors.map(() => 0);
  const tally = (s, res, w) => {
    if (!res || res.kind !== 'hit') return;
    if (level.detectors[res.det].accept.includes(s)) good[res.det] += w; else bad[res.det] += w;
  };
  for (const g of probes.gammaEnds) tally('g', g.res, g.w);
  for (const pr of probes.charged) tally(pr.s, fly(pr, mags, level), pr.w);
  return good.map((v, i) => v - bad[i] * RULES.wrongPenalty);
}

// How good a layout is: mostly the fill speed of the slowest detector (fraction of its need
// per second, on a log scale so a dead detector is a cliff the search climbs out of), plus a
// share of the others so the search has a slope everywhere.
export function scoreLayout(level, probes, mags) {
  const n = rates(level, probes, mags).map((r, i) => Math.log(0.002 + Math.max(0, r) / level.detectors[i].need));
  return Math.min(...n) + 0.3 * n.reduce((t, v) => t + v, 0) / n.length;
}

const active = (slots) => slots.filter((m) => m.on);

function spaced(slots) {
  const on = active(slots);
  for (let i = 0; i < on.length; i++) {
    for (let j = i + 1; j < on.length; j++) if ((on[i].x - on[j].x) ** 2 + (on[i].y - on[j].y) ** 2 < MIN_GAP * MIN_GAP) return false;
  }
  return true;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const randSlot = (rng) => ({ on: true, x: 16 + rng.next() * (WORLD.w - 32), y: 12 + rng.next() * (WORLD.h - 24), sign: rng.next() < 0.5 ? 1 : -1 });

// Searches magnet layouts for a level the way a sharp player sketches one: try one magnet
// over a (jittered) grid of spots, then a second next to the best first one, then random
// layouts, then hill-climb the best few (nudge a magnet, flip it, switch it off, or throw it
// somewhere new). Counts evaluations, not milliseconds, so it is deterministic per rng.
export function plan(level, budget, rng, start = null, flights = FLIGHTS) {
  const probes = makeProbes(level);
  const evals = Math.max(120, Math.min(150 + 130 * budget, Math.round(flights / probes.charged.length)));
  let used = 0;
  const score = (slots) => { used++; return spaced(slots) ? scoreLayout(level, probes, active(slots)) : -1e9; };
  const pool = [];
  const push = (slots) => { const c = { slots: slots.map((m) => ({ ...m })), v: score(slots) }; pool.push(c); return c; };
  if (start) push(start);
  // greedy grid: magnet by magnet, each over a 7x4 grid of spots, both signs
  let base = [];
  for (let k = 0; k < budget; k++) {
    const ox = rng.next(); const oy = rng.next();
    let best = null;
    for (let gx = 0; gx < 7; gx++) {
      for (let gy = 0; gy < 4; gy++) {
        for (const sign of [1, -1]) {
          const m = { on: true, x: 22 + (gx + ox) * (WORLD.w - 44) / 7, y: 18 + (gy + oy) * (WORLD.h - 36) / 4, sign };
          const slots = base.concat([m]);
          while (slots.length < budget) slots.push({ on: false, x: 0, y: 0, sign: 1 });
          const c = push(slots);
          if (!best || c.v > best.v) best = c;
        }
      }
    }
    base = best.slots.filter((m) => m.on);
  }
  const seeds = Math.round(evals * 0.15);
  for (let i = 0; i < seeds; i++) {
    const slots = [];
    for (let k = 0; k < budget; k++) { const s = randSlot(rng); s.on = k === 0 || rng.next() < 0.75; slots.push(s); }
    push(slots);
  }
  pool.sort((a, b) => b.v - a.v);
  const climbers = pool.slice(0, 3).map((c) => ({ slots: c.slots.map((m) => ({ ...m })), v: c.v }));
  const climbFrom = used;
  let k = 0;
  while (used < evals + climbFrom * 0.5) {
    const c = climbers[k++ % climbers.length];
    const frac = Math.min(1, (used - climbFrom) / Math.max(1, evals - climbFrom * 0.5));
    const sigma = 16 * (1 - frac) + 3;
    const next = c.slots.map((m) => ({ ...m }));
    const m = next[Math.floor(rng.next() * next.length)];
    const r = rng.next();
    if (r < 0.6 || !m.on) {
      if (!m.on) Object.assign(m, randSlot(rng));
      m.x = clamp(m.x + gauss(rng) * sigma, 4, WORLD.w - 4);
      m.y = clamp(m.y + gauss(rng) * sigma, 4, WORLD.h - 4);
    } else if (r < 0.78) m.sign = -m.sign;
    else if (r < 0.88) m.on = false;
    else Object.assign(m, randSlot(rng));
    const v = score(next);
    if (v >= c.v) { c.slots = next; c.v = v; }
  }
  climbers.sort((a, b) => b.v - a.v);
  const best = climbers[0];
  return { slots: active(best.slots).map((m) => ({ x: Math.round(m.x), y: Math.round(m.y), sign: m.sign })), value: best.v, probes };
}

function gauss(rng) {
  return Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
}

// ---------- the player ----------

export class Bot {
  constructor({ playing = true, seed = 1 } = {}) {
    this.playing = playing; // false = the idle player, who never acts
    this.rng = makeRng(seed);
    this.game = null;
    this.levelIndex = -1;
    this.queue = [];
    this.wait = 0;
    this.pending = null;   // a magnet just placed that still needs its flip
    this.refined = false;
    this.watch = null;     // fill progress sample for the mid-level check
    this.thinkMs = 0;      // time spent searching (for the playtest's report)
    this.plans = 0;        // searches run
  }

  // Returns {type:'place',x,y} | {type:'flip',id} | {type:'remove',id} | null. dt = time since the last call.
  decide(game, dt) {
    if (!this.playing) return null;
    if (game !== this.game || game.levelIndex !== this.levelIndex) {
      this.game = game; this.levelIndex = game.levelIndex;
      this.queue = []; this.pending = null; this.refined = false; this.watch = null; this.planned = false;
    }
    if (game.phase !== 'run') return null;
    if (!this.planned) {
      this.planned = true;
      this.queue = this.think(game, null);
      this.wait = 0.8 + 0.5 * game.level.magnets + this.rng.next() * 0.8; // sizes up the chamber, then moves
    }
    this.wait -= dt;
    if (this.wait > 0) return null;
    if (this.queue.length) return this.act(game);
    this.maybeRefine(game);
    return null;
  }

  think(game, start) {
    const t0 = now();
    const budget = game.level.magnets;
    const res = plan(game.level, budget, this.rng, start);
    this.thinkMs += now() - t0;
    this.plans++;
    this.planValue = res.value;
    const q = [];
    for (const m of res.slots) {
      q.push({ type: 'place', x: m.x, y: m.y });
      if (m.sign < 0) q.push({ type: 'flip', at: { x: m.x, y: m.y } });
    }
    return q;
  }

  act(game) {
    const a = this.queue.shift();
    this.wait = 0.25 + this.rng.next() * 0.25;
    if (a.type === 'flip') {
      const m = game.magnetAt(a.at.x, a.at.y, 6);
      return m ? { type: 'flip', id: m.id } : this.queue.length ? this.act(game) : null;
    }
    if (a.type === 'remove') return { type: 'remove', id: a.id };
    if (a.type === 'place' && game.magnetsLeft <= 0) return this.queue.length ? this.act(game) : null;
    return a;
  }

  // Once per experiment: if the detectors fill too slowly to finish in time, search again
  // from the current layout and rebuild it if a clearly better one turns up.
  maybeRefine(game) {
    if (this.refined) return;
    const lv = game.level;
    const done = lv.detectors.map((d, i) => Math.min(1, game.filled[i] / d.need));
    if (!this.watch) { this.watch = { t: game.timeLeft, done }; return; }
    const span = this.watch.t - game.timeLeft;
    if (span < 5) return;
    this.refined = true;
    let worst = 0;
    lv.detectors.forEach((d, i) => {
      const speed = (done[i] - this.watch.done[i]) / span;
      const need = 1 - done[i];
      if (need > 0) worst = Math.max(worst, speed > 0 ? need / speed : Infinity);
    });
    if (worst < game.timeLeft * 0.85) return;
    const start = game.magnets.map((m) => ({ on: true, x: m.x, y: m.y, sign: m.sign }));
    while (start.length < lv.magnets) start.push({ on: false, x: 0, y: 0, sign: 1 });
    const before = this.planValue;
    const q = this.think(game, start);
    if (this.planValue < before * 1.1 + 1e-3) return;
    this.queue = game.magnets.map((m) => ({ type: 'remove', id: m.id })).concat(q);
  }
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
