// All tuning numbers and content for Cloud Chamber. Pure data, no logic.
// World units: the chamber is W x H units (320 x 180); the renderer scales it up.

export const WORLD = { w: 320, h: 180 };

export const RULES = {
  field: 3.0,          // magnetic field strength inside one magnet (B)
  magnetR: 30,         // radius of a magnet's field disk
  maxParticles: 4000,  // hard cap on live particles
  maxLife: 9,          // seconds a particle can live before it fades out
  minSpeed: 10,        // below this a particle has stopped (lost)
  pairRate: 0.35,      // chance per second that a gamma converts into an e- e+ pair
  pairSplit: 0.22,     // radians between the pair's tracks
  substeps: 2,         // integration substeps per game step
  breakTime: 2.2,      // seconds between experiments
  bonusPerSecond: 10,  // clear bonus per second left
  wrongPenalty: 1,     // a wrong particle knocks this many off the detector's count
  star2: 0.2,          // fraction of the clock left for 2 stars
  star3: 0.4,          // and for 3 stars
  dt: 1 / 60,
};

// Particles. q = charge, m = mass, v = launch speed, drag = speed lost per second (fraction).
// Radius of curl r = m v / (|q| B): electrons curl tight, protons wide, alphas barely.
export const SPECIES = {
  em: { name: 'Electron', sym: 'e⁻', q: -1, m: 1, v: 80, drag: 0.14, points: 1, tip: 'Light, negative. Curls tight, the opposite way to positives, and spirals as it slows.' },
  ep: { name: 'Positron', sym: 'e⁺', q: 1, m: 1, v: 80, drag: 0.14, points: 1, tip: 'The electron’s antiparticle. Same tight curl, the other way.' },
  p:  { name: 'Proton',   sym: 'p⁺', q: 1, m: 4, v: 66, drag: 0.03, points: 2, tip: 'Positive and heavy: four times the curl radius of a positron.' },
  a:  { name: 'Alpha',    sym: 'α',  q: 2, m: 16, v: 52, drag: 0.05, points: 3, tip: 'Two protons and two neutrons. Thick, stubborn track that hardly bends.' },
  g:  { name: 'Gamma',    sym: 'γ',  q: 0, m: 0, v: 90, drag: 0, points: 0, tip: 'Light, no charge, no track. Flies straight, and can turn into an e⁻ e⁺ pair.' },
};
export const SPECIES_IDS = Object.keys(SPECIES);

// Experiments. Level mode plays one at a time (pick any unlocked one); the campaign plays
// them in order. Each has a chapter (the idea it teaches), a one-line brief, a clock and a
// magnet budget.
// emitters: x, y, angle (radians, 0 = right, y grows down), spread (radians), rate (per second), mix (weights).
// detectors: rect x, y, w, h; accept = species ids it wants; need = correct hits to fill it.
// lead: rects that absorb particles. magnets: how many the player may place. time: seconds.
const DOWN = Math.PI / 2;
export const LEVELS = [
  // ---- Charge: the sign decides the turn ----
  {
    name: 'Split Decision', chapter: 'Charge', brief: 'Electrons and positrons share one beam. Bend them apart.',
    time: 32, magnets: 1,
    emitters: [{ x: 4, y: 90, angle: 0, spread: 0.05, rate: 70, mix: { em: 1, ep: 1 } }],
    detectors: [
      { x: 150, y: 0, w: 90, h: 6, accept: ['ep'], need: 220 },
      { x: 150, y: 174, w: 90, h: 6, accept: ['em'], need: 220 },
    ],
    lead: [],
  },
  {
    name: 'Downpour', chapter: 'Charge', brief: 'The beam rains from the ceiling. Positrons go left, electrons right.',
    time: 32, magnets: 1,
    emitters: [{ x: 160, y: 4, angle: DOWN, spread: 0.05, rate: 70, mix: { em: 1, ep: 1 } }],
    detectors: [
      { x: 0, y: 40, w: 6, h: 70, accept: ['ep'], need: 340 },
      { x: 314, y: 40, w: 6, h: 70, accept: ['em'], need: 340 },
    ],
    lead: [],
  },
  {
    name: 'U-Turn', chapter: 'Charge', brief: 'Send the positrons home to the wall they came from. Electrons fall to the floor.',
    time: 34, magnets: 2,
    emitters: [{ x: 4, y: 132, angle: 0, spread: 0.04, rate: 72, mix: { em: 1, ep: 1 } }],
    detectors: [
      { x: 0, y: 24, w: 6, h: 64, accept: ['ep'], need: 450 },
      { x: 80, y: 174, w: 110, h: 6, accept: ['em'], need: 450 },
    ],
    lead: [],
  },
  // ---- Mass: heavier means wider ----
  {
    name: 'Heavy Hand', chapter: 'Mass', brief: 'Protons and positrons bend the same way. Mass decides how far.',
    time: 34, magnets: 2,
    emitters: [{ x: 4, y: 60, angle: 0, spread: 0.05, rate: 80, mix: { p: 1, ep: 1 } }],
    detectors: [
      { x: 314, y: 98, w: 6, h: 58, accept: ['p'], need: 420 },
      { x: 60, y: 174, w: 90, h: 6, accept: ['ep'], need: 450 },
    ],
    lead: [{ x: 200, y: 60, w: 8, h: 60 }],
  },
  {
    name: 'Ratio Test', chapter: 'Mass', brief: 'Alphas and protons are both positive. Twice the mass per charge, half the bend.',
    time: 36, magnets: 2,
    emitters: [{ x: 4, y: 40, angle: 0, spread: 0.04, rate: 72, mix: { p: 1, a: 1 } }],
    detectors: [
      { x: 140, y: 174, w: 80, h: 6, accept: ['p'], need: 420 },
      { x: 314, y: 92, w: 6, h: 58, accept: ['a'], need: 420 },
    ],
    lead: [],
  },
  {
    name: 'Spiral Trap', chapter: 'Mass', brief: 'A source in mid-chamber. Electrons swarm it; only protons may reach the floor.',
    time: 36, magnets: 2,
    emitters: [{ x: 96, y: 80, angle: 0, spread: 0.05, rate: 84, mix: { em: 2, p: 1 } }],
    detectors: [
      { x: 180, y: 174, w: 70, h: 6, accept: ['p'], need: 490 },
    ],
    lead: [],
  },
  // ---- Light: gammas, no track, and pairs ----
  {
    name: 'Three Roads', chapter: 'Light', brief: 'Gammas fly straight. Clear their road and sort the rest.',
    time: 36, magnets: 2,
    emitters: [{ x: 4, y: 90, angle: 0, spread: 0.04, rate: 96, mix: { em: 1, ep: 1, g: 1 } }],
    detectors: [
      { x: 314, y: 70, w: 6, h: 40, accept: ['g'], need: 100 },
      { x: 120, y: 0, w: 100, h: 6, accept: ['ep'], need: 550 },
      { x: 120, y: 174, w: 100, h: 6, accept: ['em'], need: 520 },
    ],
    lead: [],
  },
  {
    name: 'Pair Production', chapter: 'Light', brief: 'Gammas turn into electron-positron pairs. Catch both halves.',
    time: 32, magnets: 3,
    emitters: [{ x: 4, y: 90, angle: 0, spread: 0.03, rate: 110, mix: { g: 1 } }],
    detectors: [
      { x: 0, y: 0, w: 120, h: 6, accept: ['ep'], need: 600 },
      { x: 0, y: 174, w: 120, h: 6, accept: ['em'], need: 600 },
    ],
    lead: [{ x: 300, y: 40, w: 20, h: 100 }],
  },
  {
    name: 'Corner Shot', chapter: 'Light', brief: 'A diagonal beam from the corner. Gammas keep the line; bend everything else off it.',
    time: 38, magnets: 3,
    emitters: [{ x: 8, y: 172, angle: -0.6, spread: 0.04, rate: 96, mix: { g: 1, p: 1, em: 1 } }],
    detectors: [
      { x: 236, y: 0, w: 50, h: 6, accept: ['g'], need: 130 },
      { x: 314, y: 84, w: 6, h: 64, accept: ['p'], need: 540 },
      { x: 0, y: 20, w: 6, h: 70, accept: ['em'], need: 430 },
    ],
    lead: [],
  },
  // ---- Mastery: put it all together ----
  {
    name: 'Slalom', chapter: 'Mastery', brief: 'Thread the protons through the slit, then back up. Positrons to the floor.',
    time: 40, magnets: 3,
    emitters: [{ x: 4, y: 40, angle: 0, spread: 0.04, rate: 76, mix: { p: 1, ep: 1 } }],
    detectors: [
      { x: 314, y: 16, w: 6, h: 60, accept: ['p'], need: 490 },
      { x: 40, y: 174, w: 100, h: 6, accept: ['ep'], need: 500 },
    ],
    lead: [{ x: 158, y: 0, w: 8, h: 94 }, { x: 158, y: 114, w: 8, h: 66 }],
  },
  {
    name: 'Crossfire', chapter: 'Mastery', brief: 'Two beams, four kinds. Every detector wants its own.',
    time: 40, magnets: 4,
    emitters: [
      { x: 4, y: 45, angle: 0.22, spread: 0.04, rate: 64, mix: { em: 1, p: 1 } },
      { x: 4, y: 135, angle: -0.22, spread: 0.04, rate: 64, mix: { ep: 1, a: 1 } },
    ],
    detectors: [
      { x: 314, y: 6, w: 6, h: 44, accept: ['a'], need: 500 },
      { x: 314, y: 130, w: 6, h: 44, accept: ['p'], need: 350 },
      { x: 150, y: 0, w: 80, h: 6, accept: ['ep'], need: 500 },
      { x: 150, y: 174, w: 80, h: 6, accept: ['em'], need: 300 },
    ],
    lead: [],
  },
  {
    name: 'Three Beams', chapter: 'Mastery', brief: 'Wall, ceiling and floor all fire at once. Sort all four kinds.',
    time: 45, magnets: 4,
    emitters: [
      { x: 4, y: 90, angle: 0, spread: 0.04, rate: 48, mix: { em: 1, ep: 1 } },
      { x: 230, y: 4, angle: DOWN, spread: 0.04, rate: 36, mix: { p: 1 } },
      { x: 96, y: 176, angle: -DOWN, spread: 0.04, rate: 36, mix: { a: 1 } },
    ],
    detectors: [
      { x: 20, y: 0, w: 60, h: 6, accept: ['em'], need: 600 },
      { x: 20, y: 174, w: 60, h: 6, accept: ['ep'], need: 600 },
      { x: 314, y: 96, w: 6, h: 56, accept: ['p'], need: 780 },
      { x: 130, y: 0, w: 70, h: 6, accept: ['a'], need: 860 },
    ],
    lead: [],
  },
];

// Canvas theme: cyanotype blueprint. Track tints stay pale so the sheet reads as one print.
export const THEME = {
  paper: '#0f3a6e', paperDeep: '#0a2a52', paperLight: '#1a4f8c',
  ink: '#e8f1ff', grid: 'rgba(220,235,255,0.10)', gridMajor: 'rgba(220,235,255,0.20)',
  tracks: { em: '#bfe6ff', ep: '#ffe2b8', p: '#ffffff', a: '#ffd0e0', g: '#9fb8d8' },
  lead: '#06182f', good: '#c8ffd8', bad: '#ffb0a8',
};
