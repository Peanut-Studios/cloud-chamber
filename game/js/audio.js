// Cloud Chamber audio: everything synthesized with WebAudio, no files.
// Safe everywhere: in Node, before init(), or when AudioContext is blocked, every call is a no-op.
//
// API: audio.init()  (call on the first user gesture)
//      audio.handle(events, game)  (game events from Game.step)
//      audio.update(dt, game)  (every frame: ambience follows the game)
//      audio.ui('click' | 'hover' | 'open' | 'start')
//      audio.setMuted(bool), audio.muted

const MUTE_KEY = 'cloud-chamber.muted';
const MASTER = 0.8;

let ctx = null;          // AudioContext
let out = null;          // master gain (mute lives here)
let sfx = null;          // effects bus
let amb = null;          // ambience bus
let verb = null;         // reverb send input
let noiseBuf = null;
let clickBufs = null;    // { good: [AudioBuffer], wrong: [AudioBuffer] }
let ambNodes = null;     // { hiss, humA, humB, humGain, hissGain, breath }
let muted = readMuted();
let voices = 0;          // live one-shot voices (pool cap)
const MAX_VOICES = 48;

// Rate limiting: token buckets per sound family, refilled by wall clock.
const buckets = {
  good: { rate: 70, cap: 14, t: 14 },
  wrong: { rate: 22, cap: 6, t: 6 },
  pair: { rate: 7, cap: 3, t: 3 },
  absorb: { rate: 6, cap: 3, t: 3 },
  hover: { rate: 14, cap: 3, t: 3 },
};
let lastRefill = 0;
let flow = 0;            // smoothed hits per second (drives a faint crackle bed)
let hitCount = 0;        // hits since last update
let tickPhase = -1;      // last half-second index for the clock tick
let lastPhase = null;

function readMuted() {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
}
function writeMuted(v) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(MUTE_KEY, v ? '1' : '0'); } catch { /* private mode */ }
}

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const panOf = (x) => clamp(((x ?? 160) / 320) * 1.6 - 0.8, -0.8, 0.8);
const now = () => ctx.currentTime;

// ---------- building blocks ----------

function makeNoise(seconds) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function makeImpulse(seconds, decay) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
  }
  return b;
}

// Pre-rendered Geiger clicks: tiny buffers are far cheaper than building oscillator graphs per hit.
function makeClick(kind, variant) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * (kind === 'good' ? 0.012 : 0.045));
  const b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  if (kind === 'good') {
    // sharp impulse + a short metallic ring (tube clicking)
    const f = 3200 + variant * 450;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 900);
      const imp = i < 3 ? (i === 0 ? 1 : -0.6) : 0;
      d[i] = imp * 0.9 + env * (Math.sin(2 * Math.PI * f * t) * 0.5 + (Math.random() * 2 - 1) * 0.35);
    }
  } else {
    // dull buzzy tick: clipped low square with a noisy edge
    const f = 150 + variant * 22;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 85) * Math.min(1, i / 30);
      const sq = Math.sin(2 * Math.PI * f * t) > 0 ? 1 : -1;
      d[i] = env * (sq * 0.55 + Math.sin(2 * Math.PI * f * 2.01 * t) * 0.25 + (Math.random() * 2 - 1) * 0.2);
    }
  }
  return b;
}

function take(name) {
  const b = buckets[name];
  if (b.t >= 1) { b.t -= 1; return true; }
  return false;
}

function refill() {
  const t = now();
  const dt = lastRefill ? Math.min(0.5, t - lastRefill) : 0;
  lastRefill = t;
  for (const k in buckets) { const b = buckets[k]; b.t = Math.min(b.cap, b.t + b.rate * dt); }
}

// Track a one-shot voice for the pool; returns false if the pool is full.
function claim(node, endsAt) {
  if (voices >= MAX_VOICES) return false;
  voices++;
  let done = false;
  const free = () => { if (!done) { done = true; voices = Math.max(0, voices - 1); } };
  node.onended = free;
  setTimeout(free, Math.max(0, (endsAt - now()) * 1000) + 300);
  return true;
}

function panner(pan) {
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; return p; }
  return ctx.createGain();
}

// Enveloped oscillator: freq can glide to f1. Routes to dest (+ optional reverb send).
function tone({ type = 'sine', f0, f1 = f0, t = now(), dur = 0.2, vol = 0.2, attack = 0.005, pan = 0, dest = sfx, send = 0, detune = 0, glide = 'exp' }) {
  const o = ctx.createOscillator();
  o.type = type;
  o.detune.value = detune;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) {
    if (glide === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    else o.frequency.linearRampToValueAtTime(f1, t + dur);
  }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  if (!claim(o, t + dur)) return null;
  const p = panner(pan);
  o.connect(g).connect(p).connect(dest);
  if (send > 0 && verb) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(verb); }
  o.start(t);
  o.stop(t + dur + 0.05);
  return { o, g };
}

// Filtered noise burst.
function burst({ t = now(), dur = 0.08, vol = 0.1, type = 'bandpass', f = 2000, f1 = f, q = 1, pan = 0, dest = sfx, send = 0, attack = 0.003 }) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.loopStart = 0;
  const off = Math.random() * (noiseBuf.duration - dur - 0.1);
  const fl = ctx.createBiquadFilter();
  fl.type = type; fl.Q.value = q;
  fl.frequency.setValueAtTime(f, t);
  if (f1 !== f) fl.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  if (!claim(s, t + dur)) return;
  s.connect(fl).connect(g).connect(panner(pan)).connect(dest);
  if (send > 0 && verb) { const sg = ctx.createGain(); sg.gain.value = send; g.connect(sg).connect(verb); }
  s.start(t, Math.max(0, off), dur + 0.05);
}

function click(kind, x, s, t) {
  const list = clickBufs[kind];
  const src = ctx.createBufferSource();
  src.buffer = list[(Math.random() * list.length) | 0];
  // Pitch follows the detector's x across the chamber; heavier species click a little lower.
  const heavy = s === 'a' ? 0.82 : s === 'p' ? 0.92 : 1;
  src.playbackRate.value = (0.82 + 0.36 * clamp((x ?? 160) / 320, 0, 1)) * heavy * rnd(0.94, 1.06);
  const g = ctx.createGain();
  g.gain.value = kind === 'good' ? rnd(0.16, 0.24) : rnd(0.13, 0.17);
  if (!claim(src, t + src.buffer.duration + 0.02)) return;
  src.connect(g).connect(panner(panOf(x) * 0.9)).connect(sfx);
  src.start(t);
}

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12); // MIDI -> Hz

function bell(midi, t, vol = 0.09, dur = 1.2, pan = 0, send = 0.35) {
  const f = NOTE(midi);
  tone({ type: 'sine', f0: f, t, dur, vol, attack: 0.004, pan, send });
  tone({ type: 'sine', f0: f * 2.0, t, dur: dur * 0.45, vol: vol * 0.28, attack: 0.003, pan, send });
  tone({ type: 'triangle', f0: f, t, dur: dur * 0.3, vol: vol * 0.3, attack: 0.002, pan, detune: 4 });
}

// ---------- graph ----------

function build() {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return false;
  ctx = new AC();

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 6;
  comp.attack.value = 0.004; comp.release.value = 0.2;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -2; limit.knee.value = 0; limit.ratio.value = 20;
  limit.attack.value = 0.001; limit.release.value = 0.08;

  out = ctx.createGain();
  out.gain.value = muted ? 0 : MASTER;
  out.connect(comp).connect(limit).connect(ctx.destination);

  sfx = ctx.createGain(); sfx.gain.value = 0.9; sfx.connect(out);
  amb = ctx.createGain(); amb.gain.value = 0; amb.connect(out);
  amb.gain.setTargetAtTime(1, ctx.currentTime, 1.2); // fade the room in

  const conv = ctx.createConvolver();
  conv.buffer = makeImpulse(1.8, 3);
  verb = ctx.createGain(); verb.gain.value = 0.5;
  const verbOut = ctx.createGain(); verbOut.gain.value = 0.45;
  verb.connect(conv).connect(verbOut).connect(out);

  noiseBuf = makeNoise(2.5);
  clickBufs = {
    good: [0, 1, 2, 3].map((v) => makeClick('good', v)),
    wrong: [0, 1, 2].map((v) => makeClick('wrong', v)),
  };

  // Ambience: chamber hiss (looped filtered noise, breathing) + low hum (two detuned oscillators).
  const hiss = ctx.createBufferSource();
  hiss.buffer = noiseBuf; hiss.loop = true;
  const hissHP = ctx.createBiquadFilter(); hissHP.type = 'highpass'; hissHP.frequency.value = 500;
  const hissLP = ctx.createBiquadFilter(); hissLP.type = 'lowpass'; hissLP.frequency.value = 3200; hissLP.Q.value = 0.4;
  const hissGain = ctx.createGain(); hissGain.gain.value = 0.022;
  const breath = ctx.createOscillator(); breath.frequency.value = 0.09;
  const breathAmt = ctx.createGain(); breathAmt.gain.value = 0.009;
  breath.connect(breathAmt).connect(hissGain.gain);
  const breathF = ctx.createGain(); breathF.gain.value = 700;
  breath.connect(breathF).connect(hissLP.frequency);
  hiss.connect(hissHP).connect(hissLP).connect(hissGain).connect(amb);

  // Crackle bed: band-passed noise whose level follows the hit flow.
  const crackle = ctx.createBufferSource(); crackle.buffer = noiseBuf; crackle.loop = true; crackle.playbackRate.value = 0.7;
  const crackBP = ctx.createBiquadFilter(); crackBP.type = 'bandpass'; crackBP.frequency.value = 5200; crackBP.Q.value = 1.2;
  const crackGain = ctx.createGain(); crackGain.gain.value = 0;
  crackle.connect(crackBP).connect(crackGain).connect(amb);

  const humA = ctx.createOscillator(); humA.type = 'sine'; humA.frequency.value = 55;
  const humB = ctx.createOscillator(); humB.type = 'triangle'; humB.frequency.value = 110.4;
  const humLP = ctx.createBiquadFilter(); humLP.type = 'lowpass'; humLP.frequency.value = 260;
  const humGain = ctx.createGain(); humGain.gain.value = 0.03;
  const humBGain = ctx.createGain(); humBGain.gain.value = 0.35;
  const humLfo = ctx.createOscillator(); humLfo.frequency.value = 0.13;
  const humLfoAmt = ctx.createGain(); humLfoAmt.gain.value = 0.008;
  humLfo.connect(humLfoAmt).connect(humGain.gain);
  humA.connect(humLP);
  humB.connect(humBGain).connect(humLP);
  humLP.connect(humGain).connect(amb);

  const t = ctx.currentTime;
  for (const n of [hiss, crackle, humA, humB, humLfo, breath]) n.start(t);
  ambNodes = { hissGain, crackGain, humA, humB, humGain, humLP };

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      try { if (document.hidden) ctx.suspend(); else ctx.resume(); } catch { /* ignore */ }
    });
  }
  return true;
}

// ---------- event sounds ----------

function onPlace(e) {
  const t = now() + 0.005, pan = panOf(e.x) * 0.7;
  // thunk
  tone({ type: 'sine', f0: 150, f1: 48, t, dur: 0.18, vol: 0.32, attack: 0.002, pan });
  burst({ t, dur: 0.05, vol: 0.12, type: 'lowpass', f: 900, f1: 200, pan });
  // magnetic hum swell (a slightly buzzy saw through a rising filter)
  const o = ctx.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(72, t); o.frequency.exponentialRampToValueAtTime(96, t + 0.35);
  const o2 = ctx.createOscillator(); o2.type = 'sine';
  o2.frequency.setValueAtTime(144, t); o2.frequency.exponentialRampToValueAtTime(192, t + 0.35);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 6;
  lp.frequency.setValueAtTime(180, t); lp.frequency.exponentialRampToValueAtTime(900, t + 0.3); lp.frequency.exponentialRampToValueAtTime(300, t + 0.7);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.09, t + 0.2);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
  if (!claim(o, t + 0.75)) return;
  const p = panner(pan);
  o.connect(lp); o2.connect(lp); lp.connect(g).connect(p).connect(sfx);
  const s = ctx.createGain(); s.gain.value = 0.25; g.connect(s).connect(verb);
  o.start(t); o2.start(t); o.stop(t + 0.8); o2.stop(t + 0.8);
}

function onFlip(e) {
  const t = now() + 0.005, pan = panOf(e.x) * 0.7;
  const up = (e.sign ?? 1) > 0;
  const [a, b] = up ? [320, 820] : [820, 320];
  tone({ type: 'triangle', f0: a, f1: b, t, dur: 0.13, vol: 0.13, pan, send: 0.15 });
  tone({ type: 'sine', f0: a * 1.5, f1: b * 1.5, t: t + 0.01, dur: 0.11, vol: 0.05, pan });
  burst({ t, dur: 0.06, vol: 0.05, type: 'bandpass', f: up ? 1500 : 4000, f1: up ? 4000 : 1500, q: 3, pan });
}

function onRemove(e) {
  const t = now() + 0.005, pan = panOf(e.x) * 0.7;
  tone({ type: 'square', f0: 520, f1: 110, t, dur: 0.16, vol: 0.06, pan });
  tone({ type: 'sine', f0: 260, f1: 70, t, dur: 0.22, vol: 0.12, pan });
}

function onPair(e) {
  if (!take('pair')) return;
  burst({ t: now() + rnd(0, 0.02), dur: rnd(0.05, 0.08), vol: 0.045, type: 'bandpass', f: rnd(2500, 3800), f1: 6500, q: 1.5, pan: panOf(e.x) * 0.8 });
}

function onAbsorb(e) {
  if (!take('absorb')) return;
  const t = now() + rnd(0, 0.02), pan = panOf(e.x) * 0.6;
  const heavy = e.s === 'a' || e.s === 'p';
  tone({ type: 'sine', f0: heavy ? 95 : 120, f1: 45, t, dur: 0.09, vol: heavy ? 0.07 : 0.045, attack: 0.002, pan });
}

function onLevel() {
  const t = now() + 0.05;
  bell(76, t, 0.08, 1.1, -0.2);       // E5
  bell(83, t + 0.16, 0.07, 1.4, 0.2); // B5
}

function onClear(e) {
  const t = now() + 0.02;
  [72, 76, 79, 84].forEach((n, i) => bell(n, t + i * 0.075, 0.085, 0.9, (i - 1.5) * 0.25, 0.3)); // C E G C
  tone({ type: 'triangle', f0: NOTE(88), t: t + 0.3, dur: 0.8, vol: 0.04, send: 0.4 });
  // bonus: one tick per 10 points (seconds left), capped
  const n = Math.min(24, Math.round((e.bonus || 0) / 10));
  for (let i = 0; i < n; i++) {
    tone({ type: 'square', f0: 1800 + i * 40, t: t + 0.42 + i * 0.045, dur: 0.025, vol: 0.03, attack: 0.001, pan: rnd(-0.3, 0.3) });
  }
}

function onOver() {
  const t = now() + 0.02;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.connect(sfx);
  tone({ type: 'sawtooth', f0: NOTE(55), f1: NOTE(43), t, dur: 1.6, vol: 0.09, attack: 0.03, dest: lp, send: 0.3 });
  tone({ type: 'sawtooth', f0: NOTE(51), f1: NOTE(39), t: t + 0.35, dur: 1.6, vol: 0.07, attack: 0.03, dest: lp, detune: 7, send: 0.3 });
  tone({ type: 'sine', f0: NOTE(31), t: t + 0.1, dur: 1.8, vol: 0.12, attack: 0.05 });
}

function onWon() {
  const t = now() + 0.05;
  // G7sus4 -> C major, warm and resolving
  const sus = [55, 60, 62, 65];
  const res = [48, 60, 64, 67, 72, 76];
  sus.forEach((n, i) => {
    tone({ type: 'triangle', f0: NOTE(n), t: t + i * 0.03, dur: 0.9, vol: 0.05, attack: 0.04, pan: (i - 1.5) * 0.2, send: 0.4 });
  });
  res.forEach((n, i) => {
    const tt = t + 0.75 + i * 0.05;
    tone({ type: 'triangle', f0: NOTE(n), t: tt, dur: 2.8, vol: 0.055, attack: 0.03, pan: (i - 2.5) * 0.15, send: 0.5 });
    tone({ type: 'sine', f0: NOTE(n), t: tt, dur: 3.2, vol: 0.035, attack: 0.08, detune: 6, pan: -(i - 2.5) * 0.15, send: 0.4 });
  });
  [84, 88, 91, 96].forEach((n, i) => bell(n, t + 0.8 + i * 0.12, 0.045, 1.4, (i - 1.5) * 0.3, 0.5));
}

// ---------- public API ----------

function ready() { return !!ctx && !!out; }

export const audio = {
  init() {
    try {
      if (!ctx) { if (!build()) return false; }
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    } catch { ctx = null; out = null; return false; }
  },

  handle(events, game) {
    if (!ready() || !events || !events.length) return;
    try {
      refill();
      const base = now() + 0.01;
      for (const e of events) {
        switch (e.type) {
          case 'hit': {
            hitCount++;
            const kind = e.good ? 'good' : 'wrong';
            // Geiger: random arrival inside the next ~40 ms so bursts spread like real counts.
            if (take(kind)) click(kind, e.x, e.s, base + Math.random() * 0.04);
            break;
          }
          case 'pair': onPair(e); break;
          case 'absorb': onAbsorb(e); break;
          case 'place': onPlace(e); break;
          case 'flip': onFlip(e); break;
          case 'remove': onRemove(e); break;
          case 'level': onLevel(e); break;
          case 'clear': onClear(e); break;
          case 'over': onOver(e); break;
          case 'won': onWon(e); break;
          default: break;
        }
      }
    } catch { /* never break the game for sound */ }
  },

  update(dt, game) {
    if (!ready() || !ambNodes) return;
    try {
      const t = now();
      dt = dt > 0 ? Math.min(dt, 0.25) : 0;
      // Flow of hits (per second, smoothed) drives the crackle bed under the clicks.
      if (dt > 0) {
        const rate = hitCount / dt;
        flow += (rate - flow) * Math.min(1, dt * 2.5);
        hitCount = 0;
      }
      const g = game || {};
      const phase = g.phase;
      const running = phase === 'run';
      ambNodes.crackGain.gain.setTargetAtTime(running ? Math.min(0.03, flow * 0.0003) : 0, t, 0.25);

      // Hum follows the number of magnets on the field.
      const mags = Array.isArray(g.magnets) ? g.magnets.length : 0;
      ambNodes.humA.frequency.setTargetAtTime(55 * Math.pow(2, mags / 24), t, 0.4);
      ambNodes.humB.frequency.setTargetAtTime(110.4 * Math.pow(2, mags / 24), t, 0.4);
      ambNodes.humGain.gain.setTargetAtTime(0.026 + mags * 0.006, t, 0.5);
      ambNodes.humLP.frequency.setTargetAtTime(240 + mags * 60, t, 0.5);

      // Room ducks a little between experiments and after the run.
      const target = running ? 1 : phase === 'break' ? 0.7 : (phase === 'over' || phase === 'won') ? 0.45 : 0.8;
      amb.gain.setTargetAtTime(target, t, 0.6);

      // Ticking clock in the last 8 seconds (tick-tock every half second, louder near zero).
      if (running && typeof g.timeLeft === 'number' && g.timeLeft < 8 && g.timeLeft > 0) {
        const idx = Math.floor(g.timeLeft * 2);
        if (tickPhase !== -1 && idx < tickPhase) {
          const urgency = 1 - g.timeLeft / 8;
          const tock = idx % 2 === 1;
          tone({ type: 'square', f0: tock ? 1400 : 1900, t: t + 0.005, dur: 0.03, vol: 0.018 + urgency * 0.03, attack: 0.001 });
          tone({ type: 'sine', f0: tock ? 700 : 950, t: t + 0.005, dur: 0.06, vol: 0.02 + urgency * 0.03, attack: 0.001 });
        }
        tickPhase = idx;
      } else {
        tickPhase = -1;
      }
      if (phase !== lastPhase) { lastPhase = phase; tickPhase = -1; }
    } catch { /* ignore */ }
  },

  ui(name) {
    if (!ready()) return;
    try {
      const t = now() + 0.003;
      if (name === 'click') {
        tone({ type: 'square', f0: 1250, f1: 900, t, dur: 0.035, vol: 0.05, attack: 0.001 });
        burst({ t, dur: 0.02, vol: 0.04, type: 'highpass', f: 3000 });
      } else if (name === 'hover') {
        refill();
        if (!take('hover')) return;
        tone({ type: 'sine', f0: 2600, t, dur: 0.03, vol: 0.018, attack: 0.002 });
      } else if (name === 'open') {
        tone({ type: 'triangle', f0: 520, t, dur: 0.09, vol: 0.06 });
        tone({ type: 'triangle', f0: 780, t: t + 0.06, dur: 0.14, vol: 0.06, send: 0.2 });
        burst({ t, dur: 0.12, vol: 0.025, type: 'bandpass', f: 1200, f1: 3000, q: 0.8 });
      } else if (name === 'start') {
        tone({ type: 'sawtooth', f0: 90, f1: 180, t, dur: 0.45, vol: 0.05, attack: 0.08, send: 0.2 });
        burst({ t, dur: 0.5, vol: 0.05, type: 'bandpass', f: 600, f1: 5000, q: 0.7, attack: 0.2 });
        bell(72, t + 0.32, 0.07, 1.0, -0.15);
        bell(79, t + 0.44, 0.07, 1.3, 0.15);
      }
    } catch { /* ignore */ }
  },

  setMuted(v) {
    muted = !!v;
    writeMuted(muted);
    try { if (ready()) out.gain.setTargetAtTime(muted ? 0 : MASTER, now(), 0.05); } catch { /* ignore */ }
  },

  get muted() { return muted; },
};

export default audio;
