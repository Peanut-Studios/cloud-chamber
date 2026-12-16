// The chamber: a WebGL2 cloud chamber (gl/renderer.js) under a crisp 2D overlay of line
// drawings (gl/drafting.js). Falls back to plain 2D canvas when WebGL2 is missing.
// World units are 320x180 (WORLD); the box is 16:9 and fills its CSS size at css*dpr pixels.
import { WORLD, RULES, SPECIES, THEME } from './data.js';
import { fieldAt } from './logic.js';
import { GLRenderer, SEG_FLOATS, BURST_FLOATS, MAX_SEGS, MAX_BURSTS } from './gl/renderer.js';
import { hexRgb } from './gl/util.js';
import { drawPaperLayer, drawLevelLayer, drawLive, detSide, SIDE_NORMAL } from './gl/drafting.js';

const MAX_W = 2560;
const TRAIL_TAU = 0.5;      // seconds: trails fall to 5% in ~1.5 s
const MIST = 42000;         // ambient droplets
const SLOTS = 16384;        // last-drawn position per particle id (id & (SLOTS-1))

// How each species condenses: width in world units, brightness, style (segment shader:
// 0 neutral, 1 dashed gamma, 2 negative, 3 positive), wiggle = multiple-scattering jitter.
const STYLE = {
  a: { w: 1.9, i: 0.66, dash: 3, wig: 0 },
  p: { w: 0.95, i: 0.42, dash: 3, wig: 0 },
  em: { w: 0.5, i: 0.44, dash: 2, wig: 0.42 },
  ep: { w: 0.5, i: 0.44, dash: 3, wig: 0.42 },
  g: { w: 0.34, i: 0.12, dash: 1, wig: 0 },
};
// THEME track tints, pushed away from white so each species reads at a glance in the glow:
// e⁻ cyan, e⁺ amber, p white, α pink.
const saturate = (c, s) => { const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2]; return c.map((v) => Math.max(0, Math.min(1, l + (v - l) * s))); };
const SAT = { em: 3.3, ep: 3.3, p: 1.0, a: 5.6, g: 2.2 };
const COL = Object.fromEntries(Object.keys(THEME.tracks).map((k) => [k, saturate(hexRgb(THEME.tracks[k]), SAT[k] || 2.6)]));
// e⁺: THEME's pale peach saturates to yellow; lean it to amber so it never reads as a proton or e⁻
COL.ep = [1.0, 0.66, 0.26];
// Cosmetic particles (delta rays, clear fountains, the win show): never touch the rules.
const MAX_FX = 2400;
// Delta rays per second of track, per species (knock-on electrons, purely visual)
const DELTA = { em: 0.4, ep: 0.4, p: 0.8, a: 1.8 };
const HINT_KEY = 'cloud-chamber.hints';
const HINT_MAX = 4;
const GOOD = hexRgb(THEME.good); const BAD = hexRgb(THEME.bad);
const PAIR = [1.0, 0.93, 0.78]; const LEADC = [1.0, 0.8, 0.55]; const PLACE = [0.8, 0.9, 1.0];
// burst kinds (shaders.js): 0 hit good, 1 hit wrong, 2 pair, 3 lead, 4 magnet
const BURST_LIFE = 1.0;

export class Scene {
  constructor(glCanvas, overlayCanvas) {
    this.glCanvas = glCanvas;
    this.ov = overlayCanvas;
    this.oc = overlayCanvas.getContext('2d');
    this.mode = '2d';
    try {
      this.gl = new GLRenderer(glCanvas);
      this.mode = 'webgl2';
    } catch (e) {
      this.gl = null;
      this.fc = glCanvas.getContext('2d');
    }
    const mk = () => (typeof document !== 'undefined' ? document.createElement('canvas') : null);
    this.paperCanvas = mk();     // grid + title block (under the tracks)
    this.levelCanvas = mk();     // emitters, detector housings, lead (over the tracks)
    this.v = { pw: 2, ph: 1, k: 0.01, bx: 0, by: 0, dpr: 1, cssW: 1, cssH: 1 };
    this.time = 0;
    this.segs = new Float32Array(MAX_SEGS * SEG_FLOATS);
    this.burstData = new Float32Array(MAX_BURSTS * BURST_FLOATS);
    this.bursts = [];
    this.slotId = new Int32Array(SLOTS).fill(-1);
    this.slotX = new Float32Array(SLOTS);
    this.slotY = new Float32Array(SLOTS);
    this.det = [];
    this.ripples = [];
    this.floaters = [];
    this.pulse = new Map();
    this.hoverPoint = null; this.hoverId = null; this.dragId = null;
    this.reveal = 1;
    this.sweep = -1;
    this.gridBoost = 1;
    this.game = null; this.levelIndex = -1;
    this.seed = 1;
    this.sized = false;
    this.slotO = new Float32Array(SLOTS);
    this.fx = [];
    this.party = -1; this.partyT = 0; this.fanfareT = 0;
    this.hintFor = null; this.hintT = 0; this.hintOn = false; this.hintA = 0;
    this.hints = 0;
    try { this.hints = Number(localStorage.getItem(HINT_KEY) || 0); } catch (e) { this.hints = 0; }
    this.glScale = 1; this.mist = MIST; this.dtAvg = 1 / 60; this.slowT = 0;
    if (typeof document !== 'undefined' && document.fonts) {
      document.fonts.addEventListener?.('loadingdone', () => { if (this.sized) this.bakeLayers(true); });
    }
  }

  get renderer() { return this.mode; }
  get quality() { return this.glScale; }

  // ---------------- geometry ----------------
  resize(cssW, cssH, dpr = 1) {
    cssW = Math.max(1, cssW); cssH = Math.max(1, cssH);
    let pw = Math.round(cssW * dpr);
    if (pw > MAX_W) pw = MAX_W;
    const eff = pw / cssW;
    const ph = Math.max(1, Math.round(cssH * eff));
    const k = Math.min(pw / WORLD.w, ph / WORLD.h);
    const v = { pw, ph, k, bx: (pw - WORLD.w * k) / 2, by: (ph - WORLD.h * k) / 2, dpr: eff, cssW, cssH };
    const same = this.sized && v.pw === this.v.pw && v.ph === this.v.ph;
    this.v = v;
    if (same) return;
    for (const c of [this.ov, this.levelCanvas]) { if (c) { c.width = pw; c.height = ph; } }
    this.sized = true;
    this.applyGL();
  }

  // The GL layers may render below the overlay's resolution when the machine is slow (glScale).
  applyGL() {
    const v = this.v; const s = this.gl ? this.glScale : 1;
    const gv = { ...v, pw: Math.max(1, Math.round(v.pw * s)), ph: Math.max(1, Math.round(v.ph * s)), k: v.k * s, bx: v.bx * s, by: v.by * s, dpr: v.dpr * s };
    this.gv = gv;
    for (const c of [this.glCanvas, this.paperCanvas]) { if (c) { c.width = gv.pw; c.height = gv.ph; } }
    if (this.gl) {
      this.gl.resize(gv, {
        deep: hexRgb(THEME.paperDeep), mid: hexRgb(THEME.paper), light: hexRgb(THEME.paperLight),
        warm: hexRgb(THEME.tracks.ep), cool: hexRgb(THEME.tracks.em),
      });
    } else this.make2dTrail();
    this.bakeLayers(true);
  }

  // Frame-time governor: after ~1.5 s of sustained low frame rate, render the GL layers smaller.
  govern(real) {
    if (!this.gl || real <= 0) return;
    this.dtAvg += (real - this.dtAvg) * 0.08;
    this.slowT = this.dtAvg > 1 / 40 ? this.slowT + real : 0;
    if (this.slowT > 1.5 && this.glScale > 0.5) {
      this.glScale = this.glScale > 0.8 ? 0.75 : 0.5;
      this.mist = Math.round(this.mist * 0.6);
      this.slowT = 0;
      this.dtAvg = 1 / 60;
      this.applyGL();
    }
  }

  toWorld(px, py) {
    const v = this.v;
    return { x: (px * v.dpr - v.bx) / v.k, y: (py * v.dpr - v.by) / v.k };
  }

  toCss(x, y) {
    const v = this.v;
    return { x: (x * v.k + v.bx) / v.dpr, y: (y * v.k + v.by) / v.dpr };
  }

  // ---------------- layers ----------------
  bakeLayers(paper) {
    if (!this.sized || !this.paperCanvas) return;
    const li = this.game ? this.game.levelIndex : 0;
    if (paper) {
      drawPaperLayer(this.paperCanvas.getContext('2d'), this.gv || this.v, li);
      if (this.gl) this.gl.setGridLayer(this.paperCanvas);
    }
    if (this.game) drawLevelLayer(this.levelCanvas.getContext('2d'), this.v, this.game.level);
    else this.levelCanvas.getContext('2d').clearRect(0, 0, this.v.pw, this.v.ph);
  }

  syncGame(game) {
    if (!game) return;
    if (game === this.game && game.levelIndex === this.levelIndex) return;
    const fresh = game !== this.game;
    this.game = game;
    this.levelIndex = game.levelIndex;
    this.det = game.level.detectors.map((d, i) => ({ disp: game.filled[i] || 0, good: 0, bad: 0, bump: 0, full: 0, stamp: -1 }));
    this.pulse.clear();
    this.reveal = 0;
    if (fresh) {
      this.slotId.fill(-1);
      this.bursts.length = 0;
      this.ripples.length = 0;
      this.fx.length = 0;
      this.party = -1;
      if (this.gl) this.gl.clearTrails(); else if (this.trail2d) this.trail2d.getContext('2d').clearRect(0, 0, this.trail2d.width, this.trail2d.height);
    }
    this.bakeLayers(true);
  }

  // ---------------- input feedback ----------------
  setHover(info) {
    if (!info) { this.hoverPoint = null; this.hoverId = null; return; }
    if (info.id != null) { this.hoverId = info.id; this.hoverPoint = null; return; }
    this.hoverId = null;
    this.hoverPoint = { x: info.x, y: info.y };
  }

  setDrag(id) { this.dragId = id == null ? null : id; }

  // ---------------- events ----------------
  burst(kind, x, y, dir, cone, power, col, n) {
    if (this.bursts.length >= MAX_BURSTS) this.bursts.shift();
    this.seed = (this.seed * 16807) % 2147483647;
    this.bursts.push({ x, y, t0: this.time, kind, dir, seed: (this.seed % 100000) / 100000 * 97.3, cone, power, col, n });
  }

  handle(events, game) {
    if (!events || !events.length) return;
    this.syncGame(game);
    let hits = 0;
    for (const e of events) {
      switch (e.type) {
        case 'level': this.syncGame(game); break;
        case 'hit': {
          const st = this.det[e.det];
          if (st) { if (e.good) { st.good = 1; st.bump = 1; } else st.bad = 1; }
          if (hits++ > 6) break;
          const d = game.level.detectors[e.det];
          const [nx, ny] = d ? SIDE_NORMAL[detSide(d)] : [0, 1];
          this.burst(e.good ? 0 : 1, e.x, e.y, Math.atan2(ny, nx), e.good ? 2.2 : 2.8, e.good ? 0.7 : 0.9, e.good ? GOOD : BAD, e.good ? 6 : 11);
          break;
        }
        case 'pair': {
          let dir = 0;
          let best = 1e9;
          for (const p of game.parts) { const dd = (p.x - e.x) ** 2 + (p.y - e.y) ** 2; if (dd < best && p.s !== 'g') { best = dd; dir = Math.atan2(p.vy, p.vx); } }
          this.burst(2, e.x, e.y, dir, 0.9, 0.55, PAIR, 5);
          break;
        }
        case 'absorb': {
          // sparks kick back out of the nearest face of the lead block
          let dir = Math.PI; let ex = e.x; let ey = e.y;
          const r = game.level.lead.find((b) => e.x >= b.x - 1 && e.x <= b.x + b.w + 1 && e.y >= b.y - 1 && e.y <= b.y + b.h + 1);
          if (r) {
            const faces = [[e.x - r.x, Math.PI, r.x, e.y], [r.x + r.w - e.x, 0, r.x + r.w, e.y], [e.y - r.y, -Math.PI / 2, e.x, r.y], [r.y + r.h - e.y, Math.PI / 2, e.x, r.y + r.h]];
            faces.sort((a, b) => a[0] - b[0]);
            [, dir, ex, ey] = faces[0];
          }
          if (hits++ > 10) break;
          this.burst(3, ex, ey, dir, 2.6, e.s === 'a' ? 1.1 : 0.8, LEADC, e.s === 'a' ? 10 : 6);
          break;
        }
        case 'place':
          this.pulse.set(e.id, 0);
          this.ripples.push({ x: e.x, y: e.y, sign: e.sign, kind: 'place', t: 0, life: 0.8 });
          this.burst(4, e.x, e.y, 0, 6.3, 0.5, PLACE, 14);
          break;
        case 'flip':
          this.noteInteraction();
          this.pulse.set(e.id, 0);
          this.ripples.push({ x: e.x, y: e.y, sign: e.sign, kind: 'flip', t: 0, life: 0.7 });
          break;
        case 'remove':
          this.noteInteraction();
          this.pulse.delete(e.id);
          this.ripples.push({ x: e.x, y: e.y, sign: 1, kind: 'remove', t: 0, life: 0.5 });
          if (this.hoverId === e.id) this.hoverId = null;
          if (this.dragId === e.id) this.dragId = null;
          break;
        case 'clear':
          this.sweep = 0;
          this.fanfareT = 1.2;
          game.level.detectors.forEach((d) => {
            const [nx, ny] = SIDE_NORMAL[detSide(d)];
            const cx = d.x + d.w / 2; const cy = d.y + d.h / 2;
            this.burst(0, cx, cy, Math.atan2(ny, nx), 2.4, 1.3, GOOD, 16);
            this.burst(2, cx + nx * 4, cy + ny * 4, Math.atan2(ny, nx), 1.4, 0.9, GOOD, 12);
            this.fountain(cx, cy, Math.atan2(ny, nx), d.accept, 40, Math.max(d.w, d.h));
          });
          break;
        case 'won': {
          // the run is won: open with a volley of showers across the whole chamber
          this.party = 0; this.partyT = 0;
          for (let k = 0; k < 7; k++) this.shower(30 + (k + 0.5) / 7 * (WORLD.w - 60) + (this.rnd() - 0.5) * 20, 30 + this.rnd() * (WORLD.h - 60));
          game.level.emitters.forEach((em) => this.burst(2, em.x + 6, em.y, em.angle, 1.2, 1.2, [1, 1, 1], 16));
          break;
        }
        default: break;
      }
    }
  }

  // ---------------- cosmetic particles ----------------
  rnd() { this.seed = (this.seed * 16807) % 2147483647; return (this.seed - 1) / 2147483646; }

  // one curling cosmetic track: s species (colour/width), w turn rate (rad/s), drag (1/s)
  spawnFx(s, x, y, ang, spd, w, drag, life, wm = 1, im = 1) {
    if (this.fx.length >= MAX_FX) return;
    this.fx.push({ s, x, y, lx: x, ly: y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, w, drag, age: 0, life, wm, im });
  }

  // a fan of curling tracks out of a detector (or any point), in the given species' colours
  fountain(x, y, dir, species, n, span = 10) {
    const along = Math.abs(Math.cos(dir)) > 0.5 ? [0, 1] : [1, 0];
    for (let i = 0; i < n; i++) {
      const s = species[i % species.length];
      const q = SPECIES[s].q || 1;
      const off = (this.rnd() - 0.5) * span * 0.9;
      const spd = 50 + 70 * this.rnd();
      const turn = Math.sign(q) * (2.2 + 5 * this.rnd()) * (this.rnd() < 0.5 ? 1 : -1);
      this.spawnFx(s, x + along[0] * off, y + along[1] * off, dir + (this.rnd() - 0.5) * 1.7, spd, turn, 0.9 + 0.8 * this.rnd(), 1.1 + 0.9 * this.rnd(), s === 'a' ? 0.8 : 1.4, 2.4);
    }
  }

  // a cosmic-ray shower for the win show: a burst point spraying every species, curling hard
  shower(x, y) {
    const kinds = ['em', 'ep', 'p', 'a', 'em', 'ep'];
    const n = 14 + Math.floor(this.rnd() * 10);
    const base = this.rnd() * Math.PI * 2;
    const hue = [0.75 + 0.25 * this.rnd(), 0.75 + 0.25 * this.rnd(), 0.75 + 0.25 * this.rnd()];
    this.burst(2, x, y, base, 6.3, 0.9, hue, 16);
    for (let i = 0; i < n; i++) {
      const s = kinds[i % kinds.length];
      const sp = SPECIES[s];
      const ang = base + (i / n) * Math.PI * 2 + (this.rnd() - 0.5) * 0.4;
      const spd = 45 + 70 * this.rnd();
      const turn = Math.sign(sp.q) * (3.2 + 4 * this.rnd()) / Math.sqrt(sp.m / Math.abs(sp.q));
      this.spawnFx(s, x, y, ang, spd, turn, 0.6 + 0.9 * this.rnd(), 1.4 + this.rnd(), 1.5, 2.6);
    }
  }

  stepFx(dt) {
    if (dt <= 0) return;
    const keep = [];
    for (const f of this.fx) {
      f.age += dt;
      if (f.age > f.life) continue;
      const a = f.w * dt; const c = Math.cos(a); const s = Math.sin(a);
      const vx = f.vx * c - f.vy * s; f.vy = f.vx * s + f.vy * c; f.vx = vx;
      const k = Math.max(0, 1 - f.drag * dt); f.vx *= k; f.vy *= k;
      f.w *= 1 + f.drag * dt * 0.6; // slowing tracks spiral in tighter
      f.x += f.vx * dt; f.y += f.vy * dt;
      if (f.x < -5 || f.y < -5 || f.x > WORLD.w + 5 || f.y > WORLD.h + 5) continue;
      keep.push(f);
    }
    this.fx = keep;
  }

  noteInteraction() {
    this.hints++;
    try { localStorage.setItem(HINT_KEY, String(this.hints)); } catch (e) { /* private mode */ }
  }

  // The "CLICK flip · DRAG move · RIGHT-CLICK remove" hint: only while hovering a magnet,
  // after a short rest, for a few seconds, and only for the first few interactions overall.
  updateHint(real) {
    const id = this.dragId == null ? this.hoverId : null;
    if (id !== this.hintFor) {
      if (this.hintFor != null && this.hintT > 1.2 && this.hintOn) this.noteInteraction();
      this.hintFor = id; this.hintT = 0;
      this.hintOn = id != null && this.hints < HINT_MAX;
    }
    if (id != null) this.hintT += real;
    const want = this.hintOn && this.hintT > 0.35 && this.hintT < 4.5 ? 1 : 0;
    this.hintA += (want - this.hintA) * Math.min(1, real * 10);
    if (this.hintA < 0.01) this.hintA = want ? this.hintA : 0;
  }

  // ---------------- animation ----------------
  update(dt, game) {
    this.syncGame(game);
    const real = Math.min(0.1, Math.max(0, dt));
    this.time += real;
    this.dt = real;
    this.govern(real);
    if (this.reveal < 1) {
      const r0 = this.reveal;
      this.reveal = Math.min(1, this.reveal + real / 1.3);
      // the pen that draws the hardware throws a few sparks as it passes
      if (real > 0 && game && this.gl) {
        const e = 1 - (1 - this.reveal) ** 3; const e0 = 1 - (1 - r0) ** 3;
        const x = WORLD.w * e;
        if (e - e0 > 0.002 && this.rnd() < 0.8) this.burst(4, x, 8 + this.rnd() * (WORLD.h - 16), Math.PI, 2.4, 0.6, PLACE, 7);
      }
    }
    if (this.sweep >= 0) { this.sweep += real / 1.3; if (this.sweep > 1) this.sweep = -1; }
    this.fanfareT = Math.max(0, this.fanfareT - real);
    // the win show: showers of curling tracks all over the chamber for a few seconds
    if (this.party >= 0 && real > 0) {
      this.partyT += real;
      const P = this.partyT;
      this.party = P < 0.6 ? P / 0.6 : P < 5 ? 1 : Math.max(0, 1 - (P - 5) / 2.5);
      if (P < 5.5) {
        const rate = P < 1.2 ? 12 : 6;
        if (this.rnd() < rate * real) this.shower(30 + this.rnd() * (WORLD.w - 60), 20 + this.rnd() * (WORLD.h - 40));
        if (game && this.rnd() < 3 * real) {
          const d = game.level.detectors[Math.floor(this.rnd() * game.level.detectors.length)];
          if (d) { const [nx, ny] = SIDE_NORMAL[detSide(d)]; this.fountain(d.x + d.w / 2, d.y + d.h / 2, Math.atan2(ny, nx), d.accept, 10, Math.max(d.w, d.h)); }
        }
      }
      if (this.sweep < 0 && P < 4) this.sweep = 0;
      if (P > 8) this.party = -1;
    }
    const swing = this.sweep >= 0 ? 0.6 * Math.sin(Math.PI * this.sweep) : 0;
    const revealGlow = this.reveal < 1 ? 0.5 * Math.sin(Math.PI * this.reveal) : 0;
    this.gridBoost = 1 + Math.max(swing, revealGlow) + (this.party > 0 ? 0.35 * this.party * (0.6 + 0.4 * Math.sin(this.time * 5)) : 0);
    this.stepFx(real);
    this.updateHint(real);
    for (const r of this.ripples) r.t += real;
    this.ripples = this.ripples.filter((r) => r.t < r.life);
    for (const [id, t] of this.pulse) this.pulse.set(id, t + real);
    this.bursts = this.bursts.filter((b) => this.time - b.t0 < BURST_LIFE);
    if (game) {
      this.det.forEach((st, i) => {
        const target = game.filled[i] || 0;
        st.disp += (target - st.disp) * Math.min(1, real * 12);
        if (Math.abs(target - st.disp) < 0.02) st.disp = target;
        st.good = Math.max(0, st.good - real * 3.5);
        st.bad = Math.max(0, st.bad - real * 3);
        st.bump = Math.max(0, st.bump - real * 6);
        const d = game.level.detectors[i];
        const isFull = d && game.filled[i] >= d.need;
        if (isFull && st.stamp < 0) {
          // just filled: stamp it, and (mid-experiment) a fountain of its own species
          st.stamp = 0;
          if (game.phase === 'run') {
            const [nx, ny] = SIDE_NORMAL[detSide(d)];
            this.burst(0, d.x + d.w / 2, d.y + d.h / 2, Math.atan2(ny, nx), 2.6, 1.1, GOOD, 16);
            this.fountain(d.x + d.w / 2, d.y + d.h / 2, Math.atan2(ny, nx), d.accept, 14, Math.max(d.w, d.h));
          }
        }
        if (!isFull) st.stamp = -1; else st.stamp = Math.min(1, st.stamp + real / 0.45);
        st.full = isFull ? Math.min(1, st.full + real * 3) : 0;
      });
    }
    for (const f of this.floaters) f.t += real;
    this.floaters = this.floaters.filter((f) => f.t < f.life);
  }

  // Packs one segment per live particle: from where it was last drawn to where it is now.
  packSegments(game) {
    const S = this.segs; let n = 0;
    const parts = game ? game.parts : [];
    const sid = this.slotId; const sx = this.slotX; const sy = this.slotY; const so = this.slotO;
    const dt = this.dt || 0;
    let deltas = 0;
    for (let i = 0; i < parts.length && n < MAX_SEGS; i++) {
      const p = parts[i];
      const slot = p.id & (SLOTS - 1);
      let x0; let y0;
      if (sid[slot] === p.id) { x0 = sx[slot]; y0 = sy[slot]; } else { x0 = p.px; y0 = p.py; sid[slot] = p.id; so[slot] = 0; }
      const st = STYLE[p.s]; const c = COL[p.s]; const sp = SPECIES[p.s];
      // light tracks wander a little (multiple scattering): drawn position = true one + a drifting sideways offset
      let x1 = p.x; let y1 = p.y;
      if (st.wig) {
        const v = Math.hypot(p.vx, p.vy) || 1;
        const o = so[slot] * 0.82 + (this.rnd() - 0.5) * st.wig * Math.min(1, dt * 60);
        so[slot] = o;
        x1 += (-p.vy / v) * o; y1 += (p.vx / v) * o;
      }
      const dx = x1 - x0; const dy = y1 - y0;
      if (dx * dx + dy * dy < 1e-6) continue;
      sx[slot] = x1; sy[slot] = y1;
      if (dx * dx + dy * dy > 400) continue; // teleport guard
      // delta rays: now and then a knock-on electron kinks off the track
      const dr = DELTA[p.s];
      if (dr && dt > 0 && deltas < 6 && this.fx.length < MAX_FX - 200 && p.age > 0.08 && this.rnd() < dr * dt) {
        deltas++;
        const b = this.game ? fieldAt(this.game.magnets, p.x, p.y) : 0;
        const side = this.rnd() < 0.5 ? 1 : -1;
        const ang = Math.atan2(p.vy, p.vx) + side * (0.9 + 0.6 * this.rnd());
        const turn = b ? -b * (5 + 4 * this.rnd()) : side * (2 + 5 * this.rnd()) * (this.rnd() < 0.5 ? 1 : -1);
        this.spawnFx('em', p.x, p.y, ang, 30 + 35 * this.rnd(), turn, 1.8 + 1.5 * this.rnd(), 0.25 + 0.35 * this.rnd(), 0.8, 1.9);
      }
      // ionisation grows as the particle slows (denser droplets near the end of a track)
      let inten = st.i;
      if (sp.q) {
        const v = Math.hypot(p.vx, p.vy);
        inten *= Math.min(1.9, Math.pow(sp.v / Math.max(v, 1), 0.6));
      }
      // fresh tracks fade in over their first few frames, like vapour condensing
      inten *= Math.min(1, 0.35 + p.age * 8);
      const o = n * SEG_FLOATS;
      S[o] = x0; S[o + 1] = y0; S[o + 2] = x1; S[o + 3] = y1;
      S[o + 4] = c[0]; S[o + 5] = c[1]; S[o + 6] = c[2]; S[o + 7] = inten;
      S[o + 8] = st.w; S[o + 9] = st.dash;
      n++;
    }
    // cosmetic tracks
    for (const f of this.fx) {
      if (n >= MAX_SEGS) break;
      const dx = f.x - f.lx; const dy = f.y - f.ly;
      if (dx * dx + dy * dy < 1e-6) continue;
      const st = STYLE[f.s]; const c = COL[f.s];
      const e = f.age / f.life;
      const o = n * SEG_FLOATS;
      S[o] = f.lx; S[o + 1] = f.ly; S[o + 2] = f.x; S[o + 3] = f.y;
      f.lx = f.x; f.ly = f.y;
      S[o + 4] = c[0]; S[o + 5] = c[1]; S[o + 6] = c[2];
      S[o + 7] = st.i * f.im * Math.min(1, f.age * 20) * (1 - e * e);
      S[o + 8] = st.w * f.wm; S[o + 9] = st.dash;
      n++;
    }
    return n;
  }

  packBursts() {
    const B = this.burstData; let n = 0;
    for (const b of this.bursts) {
      const o = n * BURST_FLOATS;
      B[o] = b.x; B[o + 1] = b.y; B[o + 2] = b.t0; B[o + 3] = b.kind;
      B[o + 4] = b.dir; B[o + 5] = b.seed; B[o + 6] = b.cone; B[o + 7] = b.power;
      B[o + 8] = b.col[0]; B[o + 9] = b.col[1]; B[o + 10] = b.col[2]; B[o + 11] = Math.min(16, b.n);
      n++;
    }
    return n;
  }

  // the bright band across the grid: the clear sweep, or the pen drawing a new level in
  sweepNow() {
    if (this.sweep >= 0) return this.sweep;
    if (this.reveal < 1) return (1 - (1 - this.reveal) ** 3 + 0.25) / 1.5;
    return -1;
  }

  // ---------------- drawing ----------------
  draw(game) {
    if (!this.sized) return;
    this.syncGame(game);
    if (this.gl) {
      const nSegs = this.packSegments(game);
      const nBursts = this.packBursts();
      const mags = game ? game.magnets.map((m) => ({ x: m.x, y: m.y, sign: m.sign, pulse: this.pulse.get(m.id) ?? 9 })) : [];
      this.gl.frame({
        time: this.time, dt: this.dt || 1 / 60, frozen: !this.dt,
        decay: Math.exp(-(this.dt || 1 / 60) / TRAIL_TAU),
        segs: this.segs, nSegs, bursts: this.burstData, nBursts,
        magnets: mags, R: RULES.magnetR, sweep: this.sweepNow(), gridBoost: this.gridBoost, mist: this.mist,
        party: Math.max(0, this.party),
      });
    } else this.draw2d(game);
    if (game) drawLive(this.oc, this.v, this, game);
    else this.oc.clearRect(0, 0, this.v.pw, this.v.ph);
  }

  // ---------------- 2D fallback ----------------
  make2dTrail() {
    this.trail2d = document.createElement('canvas');
    this.trail2d.width = this.v.pw; this.trail2d.height = this.v.ph;
  }

  draw2d(game) {
    const c = this.fc; const v = this.v;
    if (!c) return;
    const t = this.trail2d.getContext('2d');
    if (!this.dt) { this.compose2d(game); return; }
    // fade
    t.globalCompositeOperation = 'destination-out';
    t.fillStyle = `rgba(0,0,0,${1 - Math.exp(-(this.dt || 1 / 60) / TRAIL_TAU)})`;
    t.fillRect(0, 0, v.pw, v.ph);
    t.globalCompositeOperation = 'lighter';
    t.setTransform(v.k, 0, 0, v.k, v.bx, v.by);
    t.lineCap = 'round';
    const n = this.packSegments(game);
    const S = this.segs;
    for (let i = 0; i < n; i++) {
      const o = i * SEG_FLOATS;
      const a = Math.min(1, S[o + 7]) * 0.5;
      t.strokeStyle = `rgba(${(S[o + 4] * 255) | 0},${(S[o + 5] * 255) | 0},${(S[o + 6] * 255) | 0},${a})`;
      t.lineWidth = Math.max(S[o + 8], 1 / v.k);
      t.beginPath(); t.moveTo(S[o], S[o + 1]); t.lineTo(S[o + 2], S[o + 3]); t.stroke();
    }
    for (const b of this.bursts) {
      const age = this.time - b.t0; if (age > 0.3) continue;
      const k = 1 - age / 0.3;
      t.fillStyle = `rgba(${(b.col[0] * 255) | 0},${(b.col[1] * 255) | 0},${(b.col[2] * 255) | 0},${0.1 * k})`;
      t.beginPath(); t.arc(b.x, b.y, 1.5 + age * 10, 0, Math.PI * 2); t.fill();
    }
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.globalCompositeOperation = 'source-over';
    this.compose2d(game);
  }

  compose2d(game) {
    const c = this.fc; const v = this.v;
    // paper, field disks, grid, trails
    c.setTransform(1, 0, 0, 1, 0, 0);
    const g = c.createRadialGradient(v.pw / 2, v.ph / 2, v.ph * 0.1, v.pw / 2, v.ph / 2, v.pw * 0.65);
    g.addColorStop(0, THEME.paperLight); g.addColorStop(0.45, THEME.paper); g.addColorStop(1, THEME.paperDeep);
    c.fillStyle = g; c.fillRect(0, 0, v.pw, v.ph);
    if (game) {
      c.setTransform(v.k, 0, 0, v.k, v.bx, v.by);
      for (const m of game.magnets) {
        c.fillStyle = m.sign > 0 ? 'rgba(255,226,184,0.07)' : 'rgba(191,230,255,0.07)';
        c.beginPath(); c.arc(m.x, m.y, RULES.magnetR, 0, Math.PI * 2); c.fill();
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    c.drawImage(this.paperCanvas, 0, 0);
    c.globalCompositeOperation = 'lighter';
    c.drawImage(this.trail2d, 0, 0);
    c.globalCompositeOperation = 'source-over';
  }
}
