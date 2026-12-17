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

// Experiments, played in order. One run = all of them (about 2 to 3 minutes).
// emitters: x, y, angle (radians, 0 = right, y grows down), spread (radians), rate (per second), mix (weights).
// detectors: rect x, y, w, h; accept = species ids it wants; need = correct hits to fill it.
// lead: rects that absorb particles. magnets: how many the player may place. time: seconds.
export const LEVELS = [
  {
    name: 'Split Decision', brief: 'Electrons and positrons share one beam. Bend them apart.',
    time: 32, magnets: 1,
    emitters: [{ x: 4, y: 90, angle: 0, spread: 0.05, rate: 70, mix: { em: 1, ep: 1 } }],
    detectors: [
      { x: 150, y: 0, w: 90, h: 6, accept: ['ep'], need: 220 },
      { x: 150, y: 174, w: 90, h: 6, accept: ['em'], need: 220 },
    ],
    lead: [],
  },
  {
    name: 'Heavy Hand', brief: 'Protons and positrons bend the same way. Mass decides how far.',
    time: 34, magnets: 2,
    emitters: [{ x: 4, y: 60, angle: 0, spread: 0.05, rate: 80, mix: { p: 1, ep: 1 } }],
    detectors: [
      { x: 314, y: 110, w: 6, h: 60, accept: ['p'], need: 450 },
      { x: 60, y: 174, w: 90, h: 6, accept: ['ep'], need: 480 },
    ],
    lead: [{ x: 200, y: 60, w: 8, h: 60 }],
  },
  {
    name: 'Three Roads', brief: 'Gammas fly straight. Clear their road and sort the rest.',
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
    name: 'Pair Production', brief: 'Gammas turn into electron-positron pairs. Catch both halves.',
    time: 32, magnets: 3,
    emitters: [{ x: 4, y: 90, angle: 0, spread: 0.03, rate: 110, mix: { g: 1 } }],
    detectors: [
      { x: 0, y: 0, w: 120, h: 6, accept: ['ep'], need: 600 },
      { x: 0, y: 174, w: 120, h: 6, accept: ['em'], need: 600 },
    ],
    lead: [{ x: 300, y: 40, w: 20, h: 100 }],
  },
  {
    name: 'Crossfire', brief: 'Two beams, four kinds. Every detector wants its own.',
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
];

// Canvas theme: cyanotype blueprint. Track tints stay pale so the sheet reads as one print.
export const THEME = {
  paper: '#0f3a6e', paperDeep: '#0a2a52', paperLight: '#1a4f8c',
  ink: '#e8f1ff', grid: 'rgba(220,235,255,0.10)', gridMajor: 'rgba(220,235,255,0.20)',
  tracks: { em: '#bfe6ff', ep: '#ffe2b8', p: '#ffffff', a: '#ffd0e0', g: '#9fb8d8' },
  lead: '#06182f', good: '#c8ffd8', bad: '#ffb0a8',
};
