// Automated playtest for Cloud Chamber. Run: node tests/playtest.mjs
// Rule checks on the pure physics and game logic, then the bot plays experiments and
// whole runs (in parallel worker threads). Exit code 0 = pass, 1 = fail.
// Update the bot when the mechanic changes; never delete checks to make it pass.
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { RULES, SPECIES, LEVELS, WORLD } from '../game/js/data.js';
import { Game, fieldAt, advance, outcome, makeParticle, trace, starsFor } from '../game/js/logic.js';
import { Bot } from '../game/js/bot.js';

const STEP = RULES.dt;

// One bot game. single = level mode (one experiment, the game ends on its clear or its
// clock); otherwise the whole campaign from start. Returns a plain summary.
function play(seed, botOpts, start = 0, single = false, maxSeconds = 900) {
  const g = new Game(seed, start, { single });
  const bot = new Bot(botOpts);
  let peak = 0; let lvT0 = 0;
  const clearAt = [];
  while (!g.over && g.elapsed < maxSeconds) {
    g.step(STEP);
    if (g.parts.length > peak) peak = g.parts.length;
    let stop = false;
    for (const e of g.events) {
      if (e.type === 'clear') { clearAt.push(g.elapsed - lvT0); if (single) stop = true; }
      if (e.type === 'level') lvT0 = g.elapsed;
    }
    if (stop) break;
    const a = bot.decide(g, STEP);
    if (a) {
      if (a.type === 'place') g.place(a.x, a.y);
      else if (a.type === 'flip') g.flip(a.id);
      else if (a.type === 'remove') g.remove(a.id);
    }
  }
  const cleared = g.won ? LEVELS.length - start : clearAt.length;
  return {
    seed, start, won: g.won, over: g.over, score: g.score, elapsed: g.elapsed, levelIndex: g.levelIndex,
    cleared, clearAt, peak, filled: g.filled.slice(), magnets: g.magnets.length, stars: g.stars || 0, phase: g.phase,
    thinkMs: bot.thinkMs, plans: bot.plans,
  };
}

if (!isMainThread) {
  const { jobs } = workerData;
  parentPort.postMessage(jobs.map((j) => ({ ...play(j.seed, j.bot, j.start, j.single), full: !j.single })));
} else {
  await main();
}

// Runs jobs over worker threads (the full-run balance is the slow part).
async function runJobs(jobs) {
  const n = Math.max(1, Math.min(os.cpus().length, 8, jobs.length));
  const chunks = Array.from({ length: n }, () => []);
  jobs.forEach((j, i) => chunks[i % n].push(j));
  const parts = await Promise.all(chunks.map((c) => new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { jobs: c } });
    w.once('message', resolve); w.once('error', reject);
  })));
  return parts.flat().sort((a, b) => a.start - b.start || a.seed - b.seed);
}

async function main() {
  const t0 = Date.now();
  const failures = [];
  const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
  const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.abs(b);

  // ---------- physics ----------
  const B = RULES.field;
  const mag = (sign = 1) => [{ id: 1, x: 160, y: 90, sign }];
  // Flies a particle from the magnet centre heading right for t seconds.
  const fly = (s, mags, t) => { const p = makeParticle(s, 160, 90, 0); for (let i = 0; i < Math.round(t / STEP); i++) advance(p, mags, STEP); return p; };
  {
    const pos = fly('ep', mag(1), 0.1); const neg = fly('em', mag(1), 0.1);
    check(pos.vy > 0 && neg.vy < 0, 'in a +1 magnet positives and negatives curl opposite ways');
    check(pos.vy > 0, 'sign +1: a positive heading right turns down the screen, i.e. clockwise with y down');
    const flipped = fly('ep', mag(-1), 0.1);
    check(flipped.vy < 0, 'flipping a magnet reverses the curl');
  }
  // Local radius of curvature from three points of the track, against r = m v / (|q| B).
  for (const s of ['em', 'p', 'a']) {
    const p = makeParticle(s, 160, 90, 0.3);
    const pts = [];
    for (let i = 0; i <= 12; i++) { if (i % 6 === 0) pts.push({ x: p.x, y: p.y, v: Math.hypot(p.vx, p.vy) }); advance(p, mag(1), STEP); }
    const [a, b, c] = pts;
    const ab = Math.hypot(b.x - a.x, b.y - a.y); const bc = Math.hypot(c.x - b.x, c.y - b.y); const ca = Math.hypot(a.x - c.x, a.y - c.y);
    const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
    const r = (ab * bc * ca) / (2 * area2);
    const sp = SPECIES[s];
    const want = sp.m * b.v / (Math.abs(sp.q) * B);
    check(near(r, want, 0.1), `${sp.name} curl radius ${r.toFixed(1)} matches m v / (|q| B) = ${want.toFixed(1)}`);
  }
  {
    const g = fly('g', mag(1), 0.5);
    check(Math.abs(g.vy) < 1e-9 && near(g.vx, SPECIES.g.v, 1e-9), 'gammas ignore the field');
    const two = [{ x: 100, y: 90, sign: 1 }, { x: 110, y: 90, sign: 1 }];
    const anti = [{ x: 100, y: 90, sign: 1 }, { x: 110, y: 90, sign: -1 }];
    check(fieldAt(two, 105, 90) === 2 * B && fieldAt(anti, 105, 90) === 0 && fieldAt(two, 200, 90) === 0, 'overlapping magnets add their fields (and cancel when opposite)');
    const e = fly('em', [], 1);
    const v = Math.hypot(e.vx, e.vy);
    check(v < SPECIES.em.v * 0.9 && v > SPECIES.em.v * 0.7, `drag slows an electron (${SPECIES.em.v} -> ${v.toFixed(1)} after 1 s)`);
    // spiral: a slowing electron in one magnet circles tighter and tighter, never leaving the disk
    const sp = makeParticle('em', 160, 90 + SPECIES.em.v / B, 0);
    let maxD = 0; let late = 0;
    for (let i = 0; i < 6 * 60; i++) { advance(sp, mag(1), STEP); const d = Math.hypot(sp.x - 160, sp.y - 90); maxD = Math.max(maxD, d); if (i > 5 * 60) late = Math.max(late, d); }
    check(maxD < RULES.magnetR, `an electron fits a whole curl inside one magnet (r ${(SPECIES.em.v / B).toFixed(1)} < ${RULES.magnetR})`);
    check(SPECIES.p.m * SPECIES.p.v / (SPECIES.p.q * B) > 2 * RULES.magnetR, 'a proton only bends in one magnet (radius more than the disk)');
    const tr = trace(LEVELS[0], [], 'em', 160, 90, 0);
    check(tr.length === 1 && tr[0].kind === 'out', 'trace: with no magnets an electron flies out of the chamber');
    check(outcome(makeParticle('em', 400, 90, 0), LEVELS[0]).kind === 'out', 'outcome: off the chamber is out');
    check(sp.x > 0 && late < maxD * 0.85, 'electrons spiral inward as they slow');
  }
  {
    // pair production conserves charge: every conversion makes one e- and one e+
    const PP = LEVELS.findIndex((lv) => lv.name === 'Pair Production');
    const g = new Game(3, PP);
    const seen = new Map();
    for (let i = 0; i < 8 * 60; i++) { g.step(); for (const p of g.parts) if (!seen.has(p.id)) seen.set(p.id, p.s); }
    const n = (s) => [...seen.values()].filter((v) => v === s).length;
    check(g.stats.pairs > 50 && n('em') === n('ep') && n('em') === g.stats.pairs, `pair production makes e-/e+ in equal numbers (${g.stats.pairs} pairs, ${n('em')} e-, ${n('ep')} e+)`);
    const tr = trace(LEVELS[PP], [], 'g', 4, 90, 0, 0.5);
    check(tr.length === 2 && tr.map((o) => o.s).sort().join() === 'em,ep', 'trace: a converted gamma gives an e- and an e+');
  }

  // ---------- the verb ----------
  {
    const g = new Game(1, 0);
    const m = g.place(100, 60);
    check(m && m.sign === 1 && g.events.some((e) => e.type === 'place'), 'placing a magnet works and starts at sign +1');
    check(g.place(200, 60) === null && g.magnetsLeft === 0, 'the magnet budget is enforced');
    check(g.flip(m.id) && m.sign === -1 && g.events.some((e) => e.type === 'flip' && e.sign === -1), 'clicking a magnet flips it');
    check(g.move(m.id, 120, 70) && m.x === 120 && m.y === 70 && g.magnetAt(121, 71) === m, 'magnets can be moved and found');
    check(g.remove(m.id) && g.magnets.length === 0 && g.magnetsLeft === 1, 'removing gives the magnet back');
    check(!g.flip(999) && !g.remove(999), 'unknown magnets are ignored');
  }
  {
    // a wrong particle knocks a detector down; a right one fills it
    const g = new Game(1, 0);
    const d = LEVELS[0].detectors[0]; // wants e+
    g.filled[0] = 10;
    g.parts = [makeParticle('em', d.x + 20, d.y + d.h + 1, -Math.PI / 2)];
    for (let i = 0; i < 10 && g.filled[0] === 10; i++) g.step();
    check(g.filled[0] === 10 - RULES.wrongPenalty && g.stats.wrong >= 1, 'a wrong particle knocks the detector count down');
    g.parts = [makeParticle('ep', d.x + 20, d.y + d.h + 1, -Math.PI / 2)];
    const before = g.filled[0];
    for (let i = 0; i < 10 && g.filled[0] <= before; i++) g.step();
    check(g.filled[0] > before, 'a right particle fills the detector');
  }
  {
    // clearing: time bonus, short break, next experiment with a fresh chamber
    const g = new Game(1, 0);
    g.place(100, 60);
    for (let i = 0; i < 60; i++) g.step();
    g.filled = LEVELS[0].detectors.map((dd) => dd.need);
    const left = g.timeLeft; const sc = g.score;
    g.step();
    const ev = g.events.find((e) => e.type === 'clear');
    check(ev && ev.bonus === Math.ceil(left - STEP) * RULES.bonusPerSecond && g.score >= sc + ev.bonus, `a clear pays ${RULES.bonusPerSecond} per second left`);
    check(g.phase === 'break' && g.place(50, 50) === null, 'after a clear there is a short break with no placing');
    let lv = false;
    for (let i = 0; i < 600 && !lv; i++) { g.step(); lv = g.events.some((e) => e.type === 'level'); }
    check(lv && g.levelIndex === 1 && g.magnets.length === 0 && g.phase === 'run' && g.timeLeft === LEVELS[1].time, 'then the next experiment starts with no magnets');
    const w = new Game(1, LEVELS.length - 1);
    w.filled = LEVELS[LEVELS.length - 1].detectors.map((dd) => dd.need);
    w.step();
    check(w.won && w.over && w.phase === 'won' && w.events.some((e) => e.type === 'won'), 'clearing the last experiment wins the run');
  }
  {
    const g = new Game(1, 2);
    let n = 0;
    while (!g.over && n++ < 100000) g.step();
    check(g.over && !g.won && g.phase === 'over' && g.levelIndex === 2 && near(g.elapsed, LEVELS[2].time, 0.01), 'the clock running out ends the run');
    const e = g.elapsed; g.step();
    check(g.elapsed === e, 'nothing moves after the run is over');
  }
  {
    // with no magnets no detector gets anywhere
    let worst = 0;
    LEVELS.forEach((lv, L) => { const g = new Game(5, L); while (!g.over) g.step(); lv.detectors.forEach((d, i) => { worst = Math.max(worst, g.filled[i] / d.need); }); });
    check(worst < 0.05, `with zero magnets no detector fills (best ${(worst * 100).toFixed(1)}% of its need)`);
    // and level by level in level mode, with another seed
    const bad = [];
    LEVELS.forEach((lv, L) => {
      const g = new Game(11, L, { single: true });
      while (!g.over) g.step();
      const top = Math.max(...lv.detectors.map((d, i) => g.filled[i] / d.need));
      if (top >= 0.05 || g.won) bad.push(`${lv.name} ${(top * 100).toFixed(0)}%`);
    });
    check(!bad.length, `zero magnets fill nothing on every level, one at a time${bad.length ? ` (${bad.join(', ')})` : ''}`);
  }

  // ---------- level mode ----------
  {
    const L = 2;
    const g = new Game(1, L, { single: true });
    check(g.single && g.levelIndex === L && g.phase === 'run' && g.timeLeft === LEVELS[L].time, 'level mode starts the chosen experiment');
    g.place(100, 60);
    for (let i = 0; i < 60; i++) g.step();
    g.filled = LEVELS[L].detectors.map((d) => d.need);
    g.step();
    const types = g.events.map((e) => e.type);
    const ev = g.events.find((e) => e.type === 'clear');
    check(g.won && g.over && g.phase === 'won' && types.indexOf('clear') >= 0 && types.indexOf('clear') < types.indexOf('won'), 'in level mode a clear ends the game as won (clear, then won)');
    check(ev && ev.stars >= 1 && ev.stars <= 3 && g.stars === ev.stars && ev.level === L, `the clear carries 1 to 3 stars (${ev && ev.stars})`);
    const e = g.elapsed; g.step();
    check(g.elapsed === e && g.levelIndex === L, 'no next experiment follows in level mode');
    const t = new Game(1, LEVELS.length - 1, { single: true });
    while (!t.over) t.step();
    check(t.phase === 'over' && !t.won && near(t.elapsed, LEVELS[LEVELS.length - 1].time, 0.01), 'in level mode the clock running out still loses');
    const c = new Game(1, 0);
    c.filled = LEVELS[0].detectors.map((d) => d.need); c.step();
    check(!c.single && c.phase === 'break' && !c.won, 'campaign mode (no options) still goes on after a clear');
  }
  {
    const lv = { time: 40 };
    const s = (left) => starsFor(lv, left);
    check(s(0) === 1 && s(40 * RULES.star2 - 0.01) === 1, 'a slow clear is 1 star');
    check(s(40 * RULES.star2) === 2 && s(40 * RULES.star3 - 0.01) === 2, `2 stars from ${RULES.star2 * 100}% of the clock left`);
    check(s(40 * RULES.star3) === 3 && s(40) === 3, `3 stars from ${RULES.star3 * 100}% of the clock left`);
    check(RULES.star2 > 0 && RULES.star2 < RULES.star3 && RULES.star3 < 1, 'star thresholds are ordered fractions');
  }

  // ---------- content ----------
  {
    const rates = LEVELS.map((lv) => lv.emitters.reduce((t, e) => t + e.rate, 0));
    check(LEVELS.length === 12, `there are 12 experiments (${LEVELS.length})`);
    check(LEVELS.every((lv) => typeof lv.chapter === 'string' && lv.chapter.length > 0), 'every experiment has a chapter');
    const chapters = [...new Set(LEVELS.map((lv) => lv.chapter))];
    check(chapters.every((ch) => { const ix = LEVELS.map((lv, i) => (lv.chapter === ch ? i : -1)).filter((i) => i >= 0); return ix[ix.length - 1] - ix[0] === ix.length - 1; }), `chapters run in blocks (${chapters.join(', ')})`);
    check(new Set(LEVELS.map((lv) => lv.name)).size === LEVELS.length && LEVELS.every((lv) => lv.brief), 'experiments have unique names and a brief');
    check(LEVELS.every((lv) => lv.time >= 25 && lv.time <= 45), `each experiment's clock is 25 to 45 s (${LEVELS.map((lv) => lv.time).join(', ')})`);
    check(LEVELS.every((lv) => lv.emitters.every((e) => e.x >= 0 && e.y >= 0 && e.x <= WORLD.w && e.y <= WORLD.h)), 'every emitter is inside the chamber');
    check(rates.every((r) => r >= 60 && r <= 140), `emitters pour 60 to 140 particles a second (${rates.join(', ')})`);
    check(LEVELS.every((lv, i) => i === 0 || lv.magnets >= LEVELS[i - 1].magnets), 'the magnet budget never shrinks');
    const ok = LEVELS.every((lv) => lv.detectors.every((d) => d.need > 0 && d.accept.every((s) => SPECIES[s]) && d.x >= 0 && d.y >= 0 && d.x + d.w <= WORLD.w && d.y + d.h <= WORLD.h));
    check(ok, 'every detector is inside the chamber and accepts real species');
    const kinds = new Set(LEVELS[LEVELS.length - 1].emitters.flatMap((e) => Object.keys(e.mix)));
    check(['em', 'ep', 'p', 'a'].every((s) => kinds.has(s)), 'the last experiment has all four charged kinds');
  }

  // ---------- bot ----------
  {
    const idle = play(12345, { playing: false });
    check(idle.over && !idle.won && idle.levelIndex === 0 && idle.magnets === 0 && idle.elapsed <= LEVELS[0].time + 0.1, `the idle player never acts and loses experiment 1 (${idle.elapsed.toFixed(1)} s)`);
    const a = play(777, { seed: 9 }); const b = play(777, { seed: 9 });
    check(a.score === b.score && a.elapsed === b.elapsed && a.cleared === b.cleared, 'same seeds give the same run');
    const c = play(778, { seed: 10 });
    check(c.score !== a.score, 'different seeds give different runs');
  }

  // Level mode: each experiment alone, PER seeds. Campaign: RUNS whole runs of all 12.
  const PER = 20; const RUNS = 60;
  const jobs = [];
  for (let L = 0; L < LEVELS.length; L++) for (let s = 1; s <= PER; s++) jobs.push({ seed: s * 104729 + L, bot: { seed: s + 1000 * L }, start: L, single: true });
  for (let s = 1; s <= RUNS; s++) jobs.push({ seed: s * 7919, bot: { seed: s }, start: 0, single: false });
  const res = await runJobs(jobs);
  const runs = res.filter((r) => r.full);
  const singles = res.filter((r) => !r.full);

  const perLevel = [];
  for (let L = 0; L < LEVELS.length; L++) {
    const rs = singles.filter((r) => r.start === L);
    const wins = rs.filter((r) => r.cleared > 0);
    const times = wins.map((r) => r.clearAt[0]).sort((x, y) => x - y);
    const med = times.length ? times[times.length >> 1] : NaN;
    const think = rs.reduce((t, r) => t + r.thinkMs / Math.max(1, r.plans), 0) / rs.length;
    const stars = rs.reduce((t, r) => t + r.stars, 0) / rs.length;
    perLevel.push(wins.length / rs.length);
    console.log(`  exp ${String(L + 1).padStart(2)} ${LEVELS[L].chapter.padEnd(7)} ${LEVELS[L].name.padEnd(16)} bot clears ${wins.length}/${rs.length}, median ${med.toFixed(1)} s of ${LEVELS[L].time} s, avg stars ${stars.toFixed(2)}, search ${think.toFixed(0)} ms, peak ${Math.max(...rs.map((r) => r.peak))} particles`);
    check(rs.every((r) => r.over && (r.won ? r.phase === 'won' && r.stars >= 1 && r.stars <= 3 : r.phase === 'over')), `level mode ends experiment ${L + 1} as won (with stars) or over`);
    check(wins.length >= rs.length * (L < 9 ? 0.8 : 0.5), `the bot clears experiment ${L + 1} on its own in most seeds (${wins.length}/${rs.length})`);
    check(!times.length || med > 8, `experiment ${L + 1} is not instant for the bot (median ${med.toFixed(1)} s)`);
  }
  check(perLevel[0] >= perLevel[LEVELS.length - 1] && perLevel[0] >= 0.95, 'the first experiment is the easiest');

  const N = runs.length;
  const won = runs.filter((r) => r.won);
  const avg = (list, f) => list.reduce((t, r) => t + f(r), 0) / Math.max(1, list.length);
  const reached = LEVELS.map((_, L) => runs.filter((r) => r.cleared >= L).length);
  const medT = (L) => { const rs = singles.filter((r) => r.start === L && r.cleared > 0).map((r) => r.clearAt[0]).sort((x, y) => x - y); return rs.length ? rs[rs.length >> 1] / LEVELS[L].time : 0; };
  const firstHalf = LEVELS.slice(0, 6).reduce((t, _, L) => t + medT(L), 0) / 6;
  const secondHalf = LEVELS.slice(6).reduce((t, _, L) => t + medT(L + 6), 0) / (LEVELS.length - 6);
  check(secondHalf > firstHalf, `the curve rises: the bot needs more of the clock in experiments 7-12 (${(secondHalf * 100).toFixed(0)}%) than in 1-6 (${(firstHalf * 100).toFixed(0)}%)`);
  const passed = LEVELS.map((_, L) => runs.filter((r) => r.cleared > L).length);
  const peak = Math.max(...runs.map((r) => r.peak));
  const think = avg(runs, (r) => r.thinkMs / Math.max(1, r.plans));
  console.log(`balance: ${N} bot runs: win ${(100 * won.length / N).toFixed(0)}%, avg score ${avg(runs, (r) => r.score).toFixed(0)}, avg experiments cleared ${avg(runs, (r) => r.cleared).toFixed(2)}, avg run ${avg(runs, (r) => r.elapsed).toFixed(0)} s (won runs ${avg(won, (r) => r.elapsed).toFixed(0)} s), peak live particles ${peak}, search ${think.toFixed(0)} ms`);
  console.log(`  per experiment (cleared/reached): ${LEVELS.map((_, L) => `${L + 1}: ${passed[L]}/${reached[L]}`).join('  ')}`);
  check(N === RUNS && runs.every((r) => r.over), `all ${RUNS} bot runs end`);
  // A 12-experiment campaign: one slip anywhere ends it, so the band is wider than per level.
  check(won.length >= 0.25 * N && won.length <= 0.85 * N, `the bot wins 25 to 85% of whole campaigns (${won.length}/${N})`);
  const wonT = avg(won, (r) => r.elapsed);
  check(wonT >= 220 && wonT <= 420, `a winning campaign lasts 220 to 420 s (${wonT.toFixed(0)} s)`);
  check(avg(runs, (r) => r.cleared) >= 7, `the bot gets deep into the campaign on average (${avg(runs, (r) => r.cleared).toFixed(1)} of ${LEVELS.length})`);
  check(peak > 300 && peak < RULES.maxParticles, `the chamber is busy but under the particle cap (peak ${peak})`);
  check(think < 250, `the bot's search is quick (${think.toFixed(0)} ms per experiment)`);

  console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  if (failures.length) { console.log(`PLAYTEST FAIL (${failures.length})`); process.exit(1); }
  console.log('PLAYTEST PASS');
}
