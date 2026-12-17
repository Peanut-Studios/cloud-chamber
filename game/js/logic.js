// The rules of Cloud Chamber. Pure logic: no DOM, runs in Node for the playtest.
// Charged particles stream from emitters across the chamber. The player places magnets
// (disks of uniform field); inside one a particle turns at omega = q B / m. Particles that
// reach a detector that wants them fill it; wrong ones knock its count down. Fill every
// detector before the clock runs out to clear the experiment.
import { RULES, SPECIES, LEVELS, WORLD } from './data.js';
import { makeRng } from './rng.js';

const R2 = RULES.magnetR * RULES.magnetR;

// Field at (x, y) from a list of magnets: sum of sign * B over the disks that contain the point.
export function fieldAt(magnets, x, y) {
  let b = 0;
  for (let i = 0; i < magnets.length; i++) {
    const m = magnets[i];
    const dx = x - m.x; const dy = y - m.y;
    if (dx * dx + dy * dy <= R2) b += m.sign * RULES.field;
  }
  return b;
}

const inRect = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

// Moves one particle by dt. Returns nothing; mutates p (x, y, vx, vy, px, py).
export function advance(p, magnets, dt) {
  const sp = SPECIES[p.s];
  const sub = RULES.substeps;
  const h = dt / sub;
  for (let k = 0; k < sub; k++) {
    if (sp.q !== 0) {
      const b = fieldAt(magnets, p.x, p.y);
      if (b !== 0) {
        const a = (sp.q * b / sp.m) * h;
        const c = Math.cos(a); const s = Math.sin(a);
        const vx = p.vx * c - p.vy * s;
        p.vy = p.vx * s + p.vy * c;
        p.vx = vx;
      }
    }
    if (sp.drag) { const f = 1 - sp.drag * h; p.vx *= f; p.vy *= f; }
    p.x += p.vx * h; p.y += p.vy * h;
  }
}

// What happens to a particle at its current spot: null (still flying), or
// {kind: 'hit', det} | {kind: 'lead'} | {kind: 'out'} | {kind: 'stop'}.
export function outcome(p, level) {
  for (let i = 0; i < level.detectors.length; i++) if (inRect(level.detectors[i], p.x, p.y)) return { kind: 'hit', det: i };
  for (const r of level.lead) if (inRect(r, p.x, p.y)) return { kind: 'lead' };
  if (p.x < -2 || p.y < -2 || p.x > WORLD.w + 2 || p.y > WORLD.h + 2) return { kind: 'out' };
  if (p.vx * p.vx + p.vy * p.vy < RULES.minSpeed * RULES.minSpeed && SPECIES[p.s].q !== 0) return { kind: 'stop' };
  return null;
}

export function makeParticle(s, x, y, angle, speed = SPECIES[s].v) {
  return { s, x, y, px: x, py: y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0, id: 0 };
}

// Deterministic flight of one test particle with no pair conversion (used by the bot and tests).
// Gammas convert at convertAt seconds when given. Returns the list of outcomes (two for a pair).
export function trace(level, magnets, s, x, y, angle, convertAt = -1, maxT = RULES.maxLife) {
  const out = [];
  const stack = [{ p: makeParticle(s, x, y, angle), t: 0 }];
  while (stack.length) {
    const { p } = stack.pop();
    let t = 0;
    let res = null;
    while (t < maxT) {
      advance(p, magnets, RULES.dt);
      t += RULES.dt;
      if (p.s === 'g' && convertAt >= 0 && t >= convertAt) {
        const ang = Math.atan2(p.vy, p.vx);
        stack.push({ p: makeParticle('em', p.x, p.y, ang - RULES.pairSplit / 2) });
        stack.push({ p: makeParticle('ep', p.x, p.y, ang + RULES.pairSplit / 2) });
        res = { kind: 'pair' };
        break;
      }
      res = outcome(p, level);
      if (res) break;
    }
    if (!res) res = { kind: 'stop' };
    if (res.kind !== 'pair') out.push({ s: p.s, ...res });
  }
  return out;
}

export class Game {
  // opts.single: play only this one experiment (level mode); clearing it wins the game.
  constructor(seed = 0, startLevel = 0, opts = {}) {
    this.seed = seed;
    this.single = !!opts.single;
    this.rng = makeRng(seed);
    this.score = 0;
    this.elapsed = 0;
    this.over = false;
    this.won = false;
    this.events = [];
    this.nextId = 1;
    this.loadLevel(startLevel);
  }

  loadLevel(i) {
    this.levelIndex = i;
    this.level = LEVELS[i];
    this.phase = 'run'; // run | break | over | won
    this.timeLeft = this.level.time;
    this.breakLeft = 0;
    this.parts = [];
    this.magnets = [];
    this.filled = this.level.detectors.map(() => 0);
    this.stats = { good: 0, wrong: 0, lost: 0, pairs: 0 };
    this.emitAcc = this.level.emitters.map(() => 0);
    this.events.push({ type: 'level', level: i });
  }

  get magnetsLeft() { return this.level.magnets - this.magnets.length; }

  // ---- the one verb: shape the field ----
  magnetAt(x, y, r = 10) {
    let best = null; let bd = r * r;
    for (const m of this.magnets) { const d = (m.x - x) ** 2 + (m.y - y) ** 2; if (d <= bd) { bd = d; best = m; } }
    return best;
  }

  place(x, y, sign = 1) {
    if (this.phase !== 'run' || this.magnetsLeft <= 0) return null;
    const m = { id: this.nextId++, x: clamp(x, 0, WORLD.w), y: clamp(y, 0, WORLD.h), sign: sign >= 0 ? 1 : -1 };
    this.magnets.push(m);
    this.events.push({ type: 'place', id: m.id, x: m.x, y: m.y, sign: m.sign });
    return m;
  }

  flip(id) {
    const m = this.magnets.find((k) => k.id === id);
    if (!m || this.phase !== 'run') return false;
    m.sign = -m.sign;
    this.events.push({ type: 'flip', id, x: m.x, y: m.y, sign: m.sign });
    return true;
  }

  move(id, x, y) {
    const m = this.magnets.find((k) => k.id === id);
    if (!m || this.phase !== 'run') return false;
    m.x = clamp(x, 0, WORLD.w); m.y = clamp(y, 0, WORLD.h);
    return true;
  }

  remove(id) {
    const i = this.magnets.findIndex((k) => k.id === id);
    if (i < 0 || this.phase !== 'run') return false;
    const [m] = this.magnets.splice(i, 1);
    this.events.push({ type: 'remove', id, x: m.x, y: m.y });
    return true;
  }

  // ---- simulation ----
  step(dt = RULES.dt) {
    this.events = [];
    if (this.over) return;
    this.elapsed += dt;
    if (this.phase === 'break') {
      this.flyAll(dt);
      this.breakLeft -= dt;
      if (this.breakLeft <= 0) this.loadLevel(this.levelIndex + 1);
      return;
    }
    this.emit(dt);
    this.flyAll(dt);
    this.timeLeft -= dt;
    if (this.isCleared()) this.clear();
    else if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.phase = 'over';
      this.over = true;
      this.events.push({ type: 'over' });
    }
  }

  emit(dt) {
    const lv = this.level;
    lv.emitters.forEach((e, i) => {
      this.emitAcc[i] += e.rate * dt;
      const ids = Object.keys(e.mix);
      const total = ids.reduce((t, k) => t + e.mix[k], 0);
      while (this.emitAcc[i] >= 1) {
        this.emitAcc[i] -= 1;
        if (this.parts.length >= RULES.maxParticles) continue;
        let r = this.rng.next() * total; let s = ids[0];
        for (const k of ids) { r -= e.mix[k]; if (r <= 0) { s = k; break; } }
        const ang = e.angle + (this.rng.next() - 0.5) * 2 * e.spread;
        const p = makeParticle(s, e.x, e.y + (this.rng.next() - 0.5) * 2, ang, SPECIES[s].v * (0.94 + this.rng.next() * 0.12));
        p.id = this.nextId++;
        this.parts.push(p);
      }
    });
  }

  flyAll(dt) {
    const lv = this.level;
    const keep = [];
    const born = [];
    for (const p of this.parts) {
      p.px = p.x; p.py = p.y;
      advance(p, this.magnets, dt);
      p.age += dt;
      if (p.s === 'g' && this.rng.next() < RULES.pairRate * dt) {
        const ang = Math.atan2(p.vy, p.vx);
        for (const [s, d] of [['em', -1], ['ep', 1]]) {
          const q = makeParticle(s, p.x, p.y, ang + d * RULES.pairSplit / 2);
          q.id = this.nextId++;
          born.push(q);
        }
        this.stats.pairs++;
        this.events.push({ type: 'pair', x: p.x, y: p.y });
        continue;
      }
      const res = outcome(p, lv) || (p.age > RULES.maxLife ? { kind: 'stop' } : null);
      if (!res) { keep.push(p); continue; }
      if (res.kind === 'hit') this.hit(p, res.det);
      else { this.stats.lost++; if (res.kind === 'lead') this.events.push({ type: 'absorb', x: p.x, y: p.y, s: p.s }); }
    }
    this.parts = keep.concat(born);
  }

  hit(p, det) {
    const d = this.level.detectors[det];
    const good = d.accept.includes(p.s);
    if (this.phase === 'run') {
      if (good) {
        this.filled[det] = Math.min(d.need, this.filled[det] + 1);
        this.score += SPECIES[p.s].points || 1;
        this.stats.good++;
      } else {
        this.filled[det] = Math.max(0, this.filled[det] - RULES.wrongPenalty);
        this.stats.wrong++;
      }
    }
    this.events.push({ type: 'hit', det, s: p.s, good, x: p.x, y: p.y });
  }

  isCleared() {
    return this.level.detectors.every((d, i) => this.filled[i] >= d.need);
  }

  clear() {
    const bonus = Math.ceil(this.timeLeft) * RULES.bonusPerSecond;
    this.score += bonus;
    this.stars = starsFor(this.level, this.timeLeft);
    this.events.push({ type: 'clear', level: this.levelIndex, bonus, stars: this.stars });
    if (this.single || this.levelIndex >= LEVELS.length - 1) {
      this.phase = 'won';
      this.won = true;
      this.over = true;
      this.events.push({ type: 'won' });
    } else {
      this.phase = 'break';
      this.breakLeft = RULES.breakTime;
    }
  }
}

// Stars for clearing a level with timeLeft seconds to spare: 1 for a clear, more for speed.
export function starsFor(level, timeLeft) {
  const f = timeLeft / level.time;
  return f >= RULES.star3 ? 3 : f >= RULES.star2 ? 2 : 1;
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
